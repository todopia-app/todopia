// Port of apps/android/sync/src/main/kotlin/com/todopia/sync/SyncState.kt (the state machine of
// web/src/lib/sync/engine.ts): confirmed rows, the outbox, acked-awaiting-delta, the overlay and the applies (mutate,
// push results, deltas, a bootstrap replace, hydrate). No I/O: writes go to `persist`, which only queues. The web's
// archive (ADR 0014) and its cross-tab guards are left out (Android spec §5.1).
import TPCore
import TPProto

struct Acked {
    let mutation: PbMutation
    let syncID: UInt64
}

/// One of the six entity messages, as the typed maps of a `KindStore` hold it.
protocol EntityRow: Equatable, Sendable {
    static func from(_ row: Row) -> Self?
    var asRow: Row { get }
    var id: String { get }
}

extension PbList: EntityRow {
    static func from(_ row: Row) -> PbList? { if case .list(let r) = row { r } else { nil } }
    var asRow: Row { .list(self) }
}

extension PbTask: EntityRow {
    static func from(_ row: Row) -> PbTask? { if case .task(let r) = row { r } else { nil } }
    var asRow: Row { .task(self) }
}

extension PbTag: EntityRow {
    static func from(_ row: Row) -> PbTag? { if case .tag(let r) = row { r } else { nil } }
    var asRow: Row { .tag(self) }
}

extension PbTaskTag: EntityRow {
    static func from(_ row: Row) -> PbTaskTag? { if case .taskTag(let r) = row { r } else { nil } }
    var asRow: Row { .taskTag(self) }
}

extension PbUserSettings: EntityRow {
    static func from(_ row: Row) -> PbUserSettings? { if case .userSettings(let r) = row { r } else { nil } }
    var asRow: Row { .userSettings(self) }
}

extension PbAttachment: EntityRow {
    static func from(_ row: Row) -> PbAttachment? { if case .attachment(let r) = row { r } else { nil } }
    var asRow: Row { .attachment(self) }
}

/// The kind-erased face of a `KindStore`, for the code that walks every kind.
protocol AnyKindStore: AnyObject {
    func confirmedRow(_ id: String) -> Row?
    func hasConfirmed(_ id: String) -> Bool
    var hasAnyConfirmed: Bool { get }
    var confirmedIDs: [String] { get }
    var visibleIDs: [String] { get }
    /// Store (or, for nil, remove) a confirmed row; a row of another kind is ignored.
    func storeConfirmed(_ row: Row?, _ id: String)
    /// Rebase one entity; true when its visible value changed.
    func recompute(_ id: String, _ overlay: [PbMutation]) -> Bool
    /// Rebase every confirmed entity not in `skip`; the changed ids are added to `changed`.
    func recomputeConfirmed(skipping skip: [String: Kind], _ overlays: [String: [PbMutation]], _ changed: inout Set<String>)
    /// Every row leaves (a wipe); returns the ids that were visible.
    func clear() -> Set<String>
}

/// One kind: `confirmed` is the last server state; `visible` is confirmed with the pending mutations on top. Both
/// maps are changed in place (the engine never holds a second reference to them across an apply, so no copy).
final class KindStore<E: EntityRow>: AnyKindStore {
    var confirmed: [String: E] = [:]
    var visible: [String: E] = [:]

    func confirmedRow(_ id: String) -> Row? { confirmed[id]?.asRow }

    func hasConfirmed(_ id: String) -> Bool { confirmed[id] != nil }

    var hasAnyConfirmed: Bool { !confirmed.isEmpty }

    var confirmedIDs: [String] { Array(confirmed.keys) }

    var visibleIDs: [String] { Array(visible.keys) }

    func storeConfirmed(_ row: Row?, _ id: String) {
        if let row {
            if let r = E.from(row) { confirmed[id] = r }
        } else {
            confirmed.removeValue(forKey: id)
        }
    }

    func recompute(_ id: String, _ overlay: [PbMutation]) -> Bool {
        let base = confirmed[id]
        let next: E? = overlay.isEmpty ? base : Rebase.rebase(base?.asRow, overlay).flatMap(E.from)
        if next == visible[id] { return false }
        if let next { visible[id] = next } else { visible.removeValue(forKey: id) }
        return true
    }

    func recomputeConfirmed(skipping skip: [String: Kind], _ overlays: [String: [PbMutation]], _ changed: inout Set<String>) {
        for id in confirmed.keys {
            if !skip.isEmpty, skip[id] != nil { continue }
            if recompute(id, overlays[id] ?? []) { changed.insert(id) }
        }
    }

    func clear() -> Set<String> {
        let ids = Set(visible.keys)
        confirmed = [:]
        visible = [:]
        return ids
    }
}

enum DeltaOutcome { case ignored, gap, applied }

/// Not thread-safe: the engine's main actor owns it (hydrate builds a fresh one off the main actor and hands it over).
final class SyncState {
    private let workspaceID: String
    /// Queues the writes of one apply together (`Persistence.queue(contentsOf:)`): a command's mutations or a delta's
    /// rows and cursor are written in one transaction or not at all.
    private let persist: @Sendable ([PersistOp]) -> Void

    let lists = KindStore<PbList>()
    let tasks = KindStore<PbTask>()
    let tags = KindStore<PbTag>()
    let taskTags = KindStore<PbTaskTag>()
    let settings = KindStore<PbUserSettings>()
    let attachments = KindStore<PbAttachment>()
    let outbox = Outbox()

    // Acked by the server but whose change has not reached the cursor yet: still part of the overlay, so the entity
    // does not flicker whichever of Ack and Delta arrives first.
    private var acked: [Acked] = []
    private var ackedByID: [String: Acked] = [:]

    // Mutations whose own change (Change.client_mut_id) reached us; they no longer mask the row.
    private var applied: Set<String> = []

    // Confirmed trashed rows of trashable kinds by `trash_batch_id`: batch ops touch O(batch) rows.
    private var confirmedByBatch: [String: [String: Kind]] = [:]
    private var changed: [Set<String>] = Array(repeating: [], count: Kind.allCases.count)

    private(set) var cursor: UInt64 = 0
    var needsBootstrap = true

    var ackedCount: Int { acked.count }

    init(workspaceID: String, persist: @escaping @Sendable ([PersistOp]) -> Void) {
        self.workspaceID = workspaceID
        self.persist = persist
    }

    func store(_ kind: Kind) -> any AnyKindStore {
        switch kind {
        case .list: lists
        case .task: tasks
        case .tag: tags
        case .taskTag: taskTags
        case .userSettings: settings
        case .attachment: attachments
        }
    }

    /// True when the server has the row: confirmed, or this device's acked CREATE whose change is still to come.
    func isConfirmed(_ kind: Kind, _ id: String) -> Bool {
        if store(kind).hasConfirmed(id) { return true }
        return acked.contains { $0.mutation.op == .create && $0.mutation.entity == kind.entity && $0.mutation.id == id }
    }

    // MARK: hydrate

    /// Load the stored state (off the main actor, into a fresh instance).
    func hydrate(_ loaded: Loaded) {
        if let stored = loaded.meta[Meta.cursor(workspaceID)], let cur = UInt64(stored) {
            cursor = cur
            // A cursor with a different (or no) known-kind set: changes of kinds this build did not understand were
            // skipped, so a catch-up cannot be trusted. Re-bootstrap.
            needsBootstrap = loaded.meta[Meta.kinds(workspaceID)] != Kind.snapshotShape
        }
        for r in loaded.rows where r.row.workspaceID == workspaceID {
            setConfirmed(r.kind, r.row, r.row.id)
        }
        outbox.restore(loaded.outbox)
        // A clock that went backwards across the restart must not order new mutations before these.
        let newest = loaded.outbox.map { Ids.millisOfOrNil($0.clientMutID) ?? -1 }.max() ?? -1
        if newest >= 0 { Ids.floorMillis(newest) }
        recomputeAll([:], overlays())
    }

    // MARK: local mutations

    /// Validate (throws on a programmer error, before anything applies), enqueue and apply.
    func mutate(_ ms: [PbMutation]) throws(MutationError) {
        var seen: Set<String> = []
        for m in ms {
            if m.clientMutID.isEmpty { throw .invalid("mutation without client_mut_id") }
            if m.id.isEmpty { throw .invalid("mutation without entity id") }
            if m.op == .unspecified { throw .invalid("mutation without op") }
            if case .UNRECOGNIZED = m.op { throw .invalid("mutation with an unknown op") }
            guard let kind = Kind.of(m.entity) else { throw .invalid("mutation without entity kind") }
            switch Rows.patchOf(m) {
            case .none: break
            case .row(let p): if p.kind != kind { throw .invalid("mutation patch does not match entity kind") }
            case .foreign: throw .invalid("mutation patch does not match entity kind")
            }
            if !seen.insert(m.clientMutID).inserted || outbox.has(m.clientMutID) {
                throw .invalid("duplicate client_mut_id \(m.clientMutID)")
            }
        }
        for m in ms { outbox.enqueue(m) }
        persist(ms.map { .putOutbox(workspaceID: workspaceID, mutation: $0) })
        for (id, kind) in touched(ms) { recompute(kind, id) }
    }

    // MARK: push results

    /// Settle the mutations a push result names; returns the rejects in order, each already rolled back.
    func onPushResult(_ r: PbPushResult) -> [Rejection] {
        var settled: [PbMutation] = []
        var rejects: [Rejection] = []
        var writes: [PersistOp] = []
        defer { if !writes.isEmpty { persist(writes) } }
        for res in r.results {
            guard let verdict = res.result else { continue } // no verdict: keep the mutation
            guard let m = outbox.reject(res.clientMutID) else { continue } // duplicate result: already handled
            writes.append(.delOutbox(clientMutID: res.clientMutID))
            let wasApplied = applied.remove(res.clientMutID) != nil
            switch verdict {
            case .ack(let ack):
                if wasApplied { continue } // its change already arrived; the overlay no longer held it
                // Keep the effect in the overlay until the cursor reaches the ack's sync id.
                if ack.syncID > cursor {
                    let a = Acked(mutation: m, syncID: ack.syncID)
                    acked.append(a)
                    ackedByID[m.clientMutID] = a
                } else {
                    settled.append(m)
                }
            case .reject(let reject):
                settled.append(m)
                rejects.append(Rejection(mutation: m, code: reject.code, message: reject.message))
            }
        }
        if !settled.isEmpty { for (id, kind) in touched(settled) { recompute(kind, id) } }
        return rejects
    }

    // MARK: deltas

    func onDelta(_ d: PbDelta) -> DeltaOutcome {
        if d.workspaceID != workspaceID { return .ignored }
        if d.toSyncID <= cursor { return .ignored } // duplicate or stale
        // A gap would lose changes. The server never produces one; re-sync from the cursor.
        if d.fromSyncID > cursor { return .gap }
        let floor = cursor
        var touched: [String: Kind] = [:]
        var unmasked: [PbMutation] = []
        var writes: [PersistOp] = []
        for ch in d.changes {
            if ch.syncID <= floor { continue }
            guard let kind = Kind.of(ch.entity) else { continue }
            let row: Row?
            switch Rows.rowOf(ch) {
            case .none: row = nil
            // A row of another kind than the change names is malformed: skipped like an unknown kind.
            case .row(let r): if r.kind != kind { continue } else { row = r }
            case .foreign: continue
            }
            setConfirmed(kind, row, ch.entityID)
            if let row {
                writes.append(.putEntity(kind: kind, row: row, rev: ch.syncID))
            } else {
                writes.append(.delEntity(kind: kind, id: ch.entityID))
            }
            touched[ch.entityID] = kind
            // The author's own change: its mutation no longer masks the row (the server may have normalized it); it
            // stays in the outbox until its Ack.
            if !ch.clientMutID.isEmpty {
                let a = ackedByID[ch.clientMutID]
                let pending = outbox.get(ch.clientMutID)
                // An acked batch op keeps masking until the cursor reaches its ack (`pruneAcked`): the ack's sync id
                // is the batch's last change, so a catch-up page that splits the batch never shows its later rows in
                // their old state. A batch op not acked yet unmasks with its root's change.
                if let a, ch.entityID == a.mutation.id, !a.mutation.isBatchOp {
                    ackedByID.removeValue(forKey: ch.clientMutID)
                    if let i = acked.firstIndex(where: { $0.mutation.clientMutID == ch.clientMutID }) {
                        acked.remove(at: i)
                    }
                    unmasked.append(a.mutation)
                } else if a == nil, let pending, ch.entityID == pending.id, !applied.contains(ch.clientMutID) {
                    applied.insert(ch.clientMutID)
                    unmasked.append(pending)
                }
            }
        }
        cursor = d.toSyncID
        writes.append(.putMeta(key: Meta.cursor(workspaceID), value: String(d.toSyncID)))
        persist(writes) // the rows and the cursor that covers them: one transaction
        // After the changes: a batch's members are its confirmed rows as they are now.
        touched = self.touched(unmasked, into: touched)
        touched.merge(pruneAcked()) { _, new in new }
        for (id, kind) in touched { recompute(kind, id) }
        return .applied
    }

    // MARK: bootstrap

    /// Replace the confirmed state wholesale; the outbox is kept and re-applied on top. The cursor may move backwards
    /// (a server restore); persistence replaces the workspace in one transaction.
    func applySnapshot(_ s: PbSnapshot) {
        // Every row visible before the replace is recomputed, not only the confirmed ones (the web's `before`): a row
        // visible only through an acked CREATE that the prune below drops would otherwise stay on screen.
        var before: [String: Kind] = [:]
        var rows: [Row] = []
        for kind in Kind.allCases {
            let store = store(kind)
            for id in store.visibleIDs { before[id] = kind }
            let incoming = Rows.snapshotRows(s, kind)
            if store.hasAnyConfirmed {
                let next = Set(incoming.map(\.id))
                for id in store.confirmedIDs {
                    before[id] = kind
                    if !next.contains(id) { setConfirmed(kind, nil, id) }
                }
            }
            for row in incoming {
                setConfirmed(kind, row, row.id)
                rows.append(row)
            }
        }
        // The kind set after the replace, never before, and in its transaction.
        persist([
            .replaceWorkspace(workspaceID: workspaceID, rows: rows, cursor: s.syncID),
            .putMeta(key: Meta.kinds(workspaceID), value: Kind.snapshotShape),
        ])
        cursor = s.syncID
        needsBootstrap = false
        before.merge(pruneAcked()) { _, new in new }
        recomputeAll(before, overlays())
    }

    // MARK: wipe

    /// Forget everything (sign-out): every visible row is reported removed.
    func wipe() {
        for kind in Kind.allCases { changed[kind.ordinal].formUnion(store(kind).clear()) }
        outbox.restore([])
        acked = []
        ackedByID = [:]
        applied = []
        confirmedByBatch = [:]
        cursor = 0
        needsBootstrap = true
    }

    // MARK: changes

    /// The ids collected by the applies since the last drain; nil when nothing changed.
    func drainChanges() -> StoreChange? {
        var out: [Kind: Set<String>] = [:]
        for kind in Kind.allCases where !changed[kind.ordinal].isEmpty {
            out[kind] = changed[kind.ordinal]
            changed[kind.ordinal] = []
        }
        return out.isEmpty ? nil : StoreChange(ids: out)
    }

    // MARK: helpers

    /// Update a store's confirmed row and keep `confirmedByBatch` in step for trashable kinds.
    private func setConfirmed(_ kind: Kind, _ row: Row?, _ id: String) {
        let store = store(kind)
        let oldBatch = store.confirmedRow(id)?.batch ?? ""
        let newBatch = row?.batch ?? ""
        if oldBatch != newBatch {
            if !oldBatch.isEmpty, var members = confirmedByBatch[oldBatch] {
                members.removeValue(forKey: id)
                confirmedByBatch[oldBatch] = members.isEmpty ? nil : members
            }
            if !newBatch.isEmpty { confirmedByBatch[newBatch, default: [:]][id] = kind }
        }
        store.storeConfirmed(row, id)
    }

    /// Pending mutations of one entity in apply order: acked-awaiting-delta first, then the outbox. A batch op whose
    /// batch is the confirmed row's (ADR 0016) is among them, in its place.
    private func overlay(_ kind: Kind, _ id: String) -> [PbMutation] {
        if acked.isEmpty, outbox.count == 0 { return [] }
        let batch = store(kind).confirmedRow(id)?.batch ?? ""
        var out: [PbMutation]?
        for a in acked {
            let m = a.mutation
            if m.id == id || (!batch.isEmpty && m.trashBatchID == batch && m.isBatchOp) {
                if out == nil { out = [] }
                out?.append(m)
            }
        }
        let pending = outbox.pendingForWithBatch(id, batch)
        if !pending.isEmpty {
            if applied.isEmpty, out == nil { return pending }
            for m in pending where !applied.contains(m.clientMutID) {
                if out == nil { out = [] }
                out?.append(m)
            }
        }
        return out ?? []
    }

    private func recompute(_ kind: Kind, _ id: String) {
        if store(kind).recompute(id, overlay(kind, id)) { changed[kind.ordinal].insert(id) }
    }

    /// The entities whose overlay `ms` change, added to `into`: each one's entity and, for the batch ops among them,
    /// every confirmed row of their batches.
    private func touched(_ ms: [PbMutation], into: [String: Kind] = [:]) -> [String: Kind] {
        var into = into
        var batches: Set<String> = []
        for m in ms {
            guard let kind = Kind.of(m.entity) else { continue }
            into[m.id] = kind
            if m.isBatchOp { batches.insert(m.trashBatchID) }
        }
        for b in batches {
            if let members = confirmedByBatch[b] { into.merge(members) { _, new in new } }
        }
        return into
    }

    /// Pending mutations grouped by entity (a batch op is in the list of every confirmed row of its batch).
    private func overlays() -> [String: [PbMutation]] {
        var by: [String: [PbMutation]] = [:]
        if acked.isEmpty, outbox.count == 0 { return by }
        var pending = acked.map(\.mutation)
        outbox.forEachInOrder { m in
            if !applied.contains(m.clientMutID) { pending.append(m) }
            return true
        }
        for m in pending {
            by[m.id, default: []].append(m)
            if m.isBatchOp, let members = confirmedByBatch[m.trashBatchID] {
                for id in members.keys where id != m.id { by[id, default: []].append(m) }
            }
        }
        return by
    }

    /// Recompute every entity that is confirmed, was confirmed (`extra`), or has pending mutations.
    private func recomputeAll(_ extra: [String: Kind], _ overlays: [String: [PbMutation]]) {
        for (id, kind) in extra where store(kind).recompute(id, overlays[id] ?? []) {
            changed[kind.ordinal].insert(id)
        }
        for kind in Kind.allCases {
            store(kind).recomputeConfirmed(skipping: extra, overlays, &changed[kind.ordinal])
        }
        for (id, list) in overlays {
            guard let first = list.first, first.id == id, extra[id] == nil, let kind = Kind.of(first.entity) else {
                continue
            }
            let store = store(kind)
            if !store.hasConfirmed(id), store.recompute(id, list) { changed[kind.ordinal].insert(id) }
        }
    }

    /// Drop acked mutations the cursor has reached; returns the entities whose overlay changed.
    private func pruneAcked() -> [String: Kind] {
        var dropped: [PbMutation] = []
        var keep: [Acked] = []
        keep.reserveCapacity(acked.count)
        for a in acked {
            if a.syncID > cursor {
                keep.append(a)
            } else {
                ackedByID.removeValue(forKey: a.mutation.clientMutID)
                dropped.append(a.mutation)
            }
        }
        acked = keep
        return touched(dropped)
    }
}

/// A programmer error in a `mutate` call: nothing was applied.
public enum MutationError: Error, Equatable, Sendable {
    /// `mutate` before `hydrate` finished.
    case notHydrated
    /// A malformed mutation (no id, no op, a duplicate `client_mut_id`, a patch of another kind, …).
    case invalid(String)
}
