// Port of apps/android/sync/src/test/kotlin/com/todopia/sync/FakeServer.kt: an in-process stand-in for the Go server's
// sync engine (server/internal/sync/engine, the idea of server/internal/sync/simclient_test.go and
// web/test/sync-harness.ts): mutations applied in arrival order with field-level last-writer-wins under the mask,
// server-owned fields, gapless sync ids, full post-images in every change, idempotent results by client_mut_id, the
// reject codes, trash cascades, batch RESTORE / PURGE (ADR 0016), idempotent link CREATE (ADR 0007), bootstrap, paged
// pull, ResetRequired. Rows are walked in id order (Kotlin's TreeMap), so a seed replays exactly.
import Foundation
@testable import TPSync
import TPProto

let INBOX = "01900000-0000-7000-8000-0000000000a1"
let SETTINGS = "01900000-0000-7000-8000-0000000000a2"

@MainActor
final class FakeServer {
    let ws: String
    let userID: String
    private(set) var rows: [Kind: [String: Row]] = Dictionary(uniqueKeysWithValues: Kind.allCases.map { ($0, [:]) })
    private(set) var log: [PbChange] = []
    private(set) var lastSyncID: UInt64 = 0

    /// A pull or Hello with `since` below this answers ResetRequired (the change log was pruned).
    var resetBelow: UInt64 = 0
    private var results: [String: PbMutationResult] = [:]
    private var clockMs: Int64 = 1_800_000_000_000
    private var listeners: [Int: ([PbChange]) -> Void] = [:]
    private var nextListener = 0

    /// Tests: force a verdict before the rules run.
    var override: ((PbMutation) -> PbRejectCode?)?

    init(ws: String = WS, userID: String = USER) {
        self.ws = ws
        self.userID = userID
        // The workspace's own rows, as CreatePersonalWorkspaceTx writes them.
        let now = tick()
        commit([
            put(.list, .list(PbList.with {
                $0.id = INBOX
                $0.workspaceID = ws
                $0.name = "Inbox"
                $0.kind = .inbox
                $0.sortKey = "V"
                $0.createdAt = now
                $0.updatedAt = now
            }), .create, ""),
            put(.userSettings, .userSettings(PbUserSettings.with {
                $0.id = SETTINGS
                $0.workspaceID = ws
                $0.userID = userID
                $0.createdAt = now
                $0.updatedAt = now
            }), .create, ""),
        ])
    }

    /// Called with every committed group of changes (the hub). Returns the unsubscribe.
    func subscribe(_ l: @escaping ([PbChange]) -> Void) -> () -> Void {
        nextListener += 1
        let id = nextListener
        listeners[id] = l
        return { [weak self] in self?.listeners.removeValue(forKey: id) }
    }

    private func tick() -> Google_Protobuf_Timestamp {
        defer { clockMs += 1 }
        return Google_Protobuf_Timestamp(epochMillis: clockMs)
    }

    func table(_ kind: Kind) -> [String: Row] { rows[kind] ?? [:] }

    private func sorted(_ kind: Kind) -> [Row] { table(kind).sorted { $0.key < $1.key }.map(\.value) }

    // MARK: reads

    func snapshot() -> PbSnapshot {
        PbSnapshot.with {
            $0.workspace = PbWorkspace.with {
                $0.id = ws
                $0.name = "Personal"
                $0.kind = "personal"
            }
            $0.lists = sorted(.list).compactMap(\.list)
            $0.tasks = sorted(.task).compactMap(\.task)
            $0.syncID = lastSyncID
            $0.tags = sorted(.tag).compactMap(\.tag)
            $0.taskTags = sorted(.taskTag).compactMap(\.taskTag)
            $0.userSettings = sorted(.userSettings).compactMap(\.settings)
            $0.attachments = sorted(.attachment).compactMap(\.attachment)
        }
    }

    func needsReset(_ since: UInt64) -> Bool { since > lastSyncID || since < resetBelow }

    func pull(_ since: UInt64, limit: Int = 1000) -> PbPullResponse {
        let after = log.filter { $0.syncID > since }
        let page = Array(after.prefix(limit))
        return PbPullResponse.with {
            $0.changes = page
            $0.toSyncID = page.last?.syncID ?? since
            $0.hasMore_p = after.count > limit
        }
    }

    // MARK: writes

    func push(_ p: PbPush) -> PbPushResult { PbPushResult.with { $0.results = p.mutations.map(apply) } }

    func apply(_ m: PbMutation) -> PbMutationResult {
        if let r = results[m.clientMutID] { return r }
        var out: [PbChange] = []
        let code = override?(m) ?? exec(m, &out)
        let r: PbMutationResult
        if let code {
            r = PbMutationResult.with {
                $0.clientMutID = m.clientMutID
                $0.reject = PbReject.with {
                    $0.code = code
                    $0.message = "\(code)"
                }
            }
        } else {
            commit(out)
            let sync = lastSyncID
            r = PbMutationResult.with {
                $0.clientMutID = m.clientMutID
                $0.ack = PbAck.with { $0.syncID = sync }
            }
        }
        results[m.clientMutID] = r
        return r
    }

    /// Row writes are applied to `rows` at once by `put`; `commit` numbers and publishes their changes.
    private func commit(_ changes: [PbChange]) {
        let numbered = changes.map { c -> PbChange in
            lastSyncID += 1
            var n = c
            n.syncID = lastSyncID
            return n
        }
        log.append(contentsOf: numbered)
        for (_, l) in listeners.sorted(by: { $0.key < $1.key }) { l(numbered) }
    }

    private func put(_ kind: Kind, _ row: Row?, _ op: PbOp, _ cmid: String, id: String? = nil) -> PbChange {
        let rid = id ?? row?.id ?? ""
        rows[kind, default: [:]][rid] = row
        var c = change(0, row, op: op, clientMutID: cmid, id: rid, kind: kind)
        c.op = op
        return c
    }

    private struct Rejected: Error {
        let code: PbRejectCode
    }

    private func exec(_ m: PbMutation, _ out: inout [PbChange]) -> PbRejectCode? {
        do {
            if m.clientMutID.isEmpty || m.id.isEmpty { throw Rejected(code: .invalid) }
            guard let kind = Kind.of(m.entity) else { throw Rejected(code: .invalid) }
            switch m.op {
            case .create: try create(kind, m, &out)
            case .update: try update(kind, m, &out)
            case .delete: try delete(kind, m, &out)
            case .restore: try restore(kind, m, &out)
            case .purge: try purge(kind, m, &out)
            case .unspecified, .UNRECOGNIZED: throw Rejected(code: .invalid)
            }
            return nil
        } catch let r as Rejected {
            return r.code
        } catch {
            preconditionFailure("fake server: \(error)")
        }
    }

    private static let owned: Set<String> = [
        "id", "workspace_id", "created_at", "updated_at", "deleted_at", "trash_batch_id", "completed_at", "user_id",
    ]
    private static let allowed: [Kind: Set<String>] = [
        .list: ["parent_id", "name", "color", "emoji", "sort_key", "kind"],
        .task: [
            "list_id", "parent_task_id", "title", "description_md", "status", "priority", "sort_key",
            "schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz", "rrule", "repeat_mode",
            "exdates", "header_sort_key", "reminders", "cover",
        ],
        .tag: ["name", "color", "sort_key"],
        .taskTag: ["task_id", "tag_id"],
        .userSettings: Set(Masks.settingsPaths).subtracting(owned),
    ]

    private func paths(_ kind: Kind, _ m: PbMutation) throws -> [String] {
        guard m.hasMask, let ok = Self.allowed[kind] else { throw Rejected(code: .invalid) }
        let paths = m.mask.paths
        if paths.contains(where: { !ok.contains($0) }) { throw Rejected(code: .invalid) }
        return paths
    }

    private func live(_ kind: Kind, _ id: String) throws -> Row {
        guard let r = table(kind)[id] else { throw Rejected(code: .notFound) }
        if r.trashed { throw Rejected(code: .deleted) }
        return r
    }

    private func stamped(_ row: Row, _ now: Google_Protobuf_Timestamp, _ created: Google_Protobuf_Timestamp?) -> Row {
        let c = created ?? now
        switch row {
        case .list(var r):
            r.workspaceID = ws
            r.createdAt = c
            r.updatedAt = now
            return .list(r)
        case .tag(var r):
            r.workspaceID = ws
            r.createdAt = c
            r.updatedAt = now
            return .tag(r)
        case .taskTag(var r):
            r.workspaceID = ws
            r.createdAt = c
            r.updatedAt = now
            return .taskTag(r)
        case .userSettings(var r):
            r.workspaceID = ws
            r.createdAt = c
            r.updatedAt = now
            return .userSettings(r)
        case .task(var r):
            let closed = r.status == .done || r.status == .wontDo
            r.workspaceID = ws
            r.createdAt = c
            r.updatedAt = now
            if closed {
                if !r.hasCompletedAt { r.completedAt = now }
            } else {
                r.clearCompletedAt()
            }
            return .task(r)
        case .attachment:
            preconditionFailure("kind attachment")
        }
    }

    private func checkRefs(_ row: Row) throws {
        switch row {
        case .task(let t):
            _ = try live(.list, t.listID)
            if !t.parentTaskID.isEmpty {
                if t.parentTaskID == t.id || ancestors(t.parentTaskID).contains(t.id) { throw Rejected(code: .cycle) }
                _ = try live(.task, t.parentTaskID)
            }
        case .list(let l):
            if !l.parentID.isEmpty { _ = try live(.list, l.parentID) }
        case .taskTag(let tt):
            guard table(.task)[tt.taskID] != nil, table(.tag)[tt.tagID] != nil else { throw Rejected(code: .notFound) }
        default:
            break
        }
    }

    private func ancestors(_ taskID: String) -> [String] {
        var out: [String] = []
        var seen: Set<String> = []
        var cur = table(.task)[taskID]?.task?.parentTaskID ?? ""
        while !cur.isEmpty, seen.insert(cur).inserted {
            out.append(cur)
            cur = table(.task)[cur]?.task?.parentTaskID ?? ""
        }
        return out
    }

    private func create(_ kind: Kind, _ m: PbMutation, _ out: inout [PbChange]) throws {
        if kind == .userSettings || kind == .attachment { throw Rejected(code: .invalid) }
        guard let patch = Rows.patchRow(m), patch.kind == kind else { throw Rejected(code: .invalid) }
        let paths = try paths(kind, m)
        if let existing = table(kind)[m.id] {
            // A link CREATE of an existing id is an idempotent ack (ADR 0007, rule 1).
            guard kind == .taskTag, var tt = existing.taskTag else { throw Rejected(code: .invalid) }
            tt.updatedAt = tick()
            out.append(put(kind, .taskTag(tt), .create, m.clientMutID))
            return
        }
        if Kind.allCases.contains(where: { $0 != kind && table($0)[m.id] != nil }) { throw Rejected(code: .invalid) }
        let merged: Row
        switch kind {
        case .taskTag:
            guard let p = patch.taskTag else { throw Rejected(code: .invalid) }
            merged = .taskTag(PbTaskTag.with {
                $0.id = m.id
                $0.taskID = p.taskID
                $0.tagID = p.tagID
            })
        case .list: merged = Masks.apply(.list(PbList.with { $0.id = m.id }), patch, paths)
        case .task: merged = Masks.apply(.task(PbTask.with { $0.id = m.id }), patch, paths)
        default: merged = Masks.apply(.tag(PbTag.with { $0.id = m.id }), patch, paths)
        }
        if let t = merged.task, t.listID.isEmpty { throw Rejected(code: .invalid) }
        if let l = merged.list, l.kind == .inbox { throw Rejected(code: .inboxImmutable) }
        try checkRefs(merged)
        out.append(put(kind, stamped(merged, tick(), nil), .create, m.clientMutID))
    }

    private func createdAt(_ r: Row) -> Google_Protobuf_Timestamp? {
        switch r {
        case .list(let x): x.hasCreatedAt ? x.createdAt : nil
        case .task(let x): x.hasCreatedAt ? x.createdAt : nil
        case .tag(let x): x.hasCreatedAt ? x.createdAt : nil
        case .userSettings(let x): x.hasCreatedAt ? x.createdAt : nil
        default: nil
        }
    }

    private func update(_ kind: Kind, _ m: PbMutation, _ out: inout [PbChange]) throws {
        if kind.immutable { throw Rejected(code: .invalid) }
        guard let patch = Rows.patchRow(m), patch.kind == kind else { throw Rejected(code: .invalid) }
        let paths = try paths(kind, m)
        if kind == .list, paths.contains("kind") { throw Rejected(code: .invalid) }
        let cur = try live(kind, m.id)
        if let s = cur.settings, s.userID != userID { throw Rejected(code: .forbidden) }
        if let l = cur.list, l.kind == .inbox, paths.contains(where: { $0 != "sort_key" }) {
            throw Rejected(code: .inboxImmutable)
        }
        let merged = Masks.apply(cur, patch, paths)
        if let t = merged.task, t.listID.isEmpty { throw Rejected(code: .invalid) }
        try checkRefs(merged)
        let now = tick()
        out.append(put(kind, stamped(merged, now, createdAt(cur)), .update, m.clientMutID))
        // A task that moves to another list takes its live subtree with it.
        if let c = cur.task, let n = merged.task, c.listID != n.listID {
            for d in descendantTasks([m.id], liveOnly: true) {
                guard var t = table(.task)[d]?.task else { continue }
                t.listID = n.listID
                t.updatedAt = now
                out.append(put(.task, .task(t), .update, m.clientMutID))
            }
        }
    }

    private func descendantLists(_ roots: [String], liveOnly: Bool) -> [String] {
        var out: [String] = []
        var frontier = roots
        while !frontier.isEmpty {
            let f = Set(frontier)
            let next = sorted(.list).compactMap(\.list)
                .filter { f.contains($0.parentID) && (!liveOnly || !$0.hasDeletedAt) && !out.contains($0.id) }
                .map(\.id)
            out.append(contentsOf: next)
            frontier = next
        }
        return out
    }

    private func descendantTasks(_ roots: [String], liveOnly: Bool) -> [String] {
        var out: [String] = []
        var frontier = roots
        while !frontier.isEmpty {
            let f = Set(frontier)
            let next = sorted(.task).compactMap(\.task)
                .filter { f.contains($0.parentTaskID) && (!liveOnly || !$0.hasDeletedAt) && !out.contains($0.id) }
                .map(\.id)
            out.append(contentsOf: next)
            frontier = next
        }
        return out
    }

    private func tasksIn(_ lists: [String], liveOnly: Bool) -> [String] {
        let l = Set(lists)
        return sorted(.task).compactMap(\.task).filter { l.contains($0.listID) && (!liveOnly || !$0.hasDeletedAt) }
            .map(\.id)
    }

    private func withUpdated(_ r: Row, _ now: Google_Protobuf_Timestamp) -> Row {
        switch r {
        case .list(var x):
            x.updatedAt = now
            return .list(x)
        case .task(var x):
            x.updatedAt = now
            return .task(x)
        case .tag(var x):
            x.updatedAt = now
            return .tag(x)
        default:
            return r
        }
    }

    private func delete(_ kind: Kind, _ m: PbMutation, _ out: inout [PbChange]) throws {
        if !kind.trashable || m.trashBatchID.isEmpty { throw Rejected(code: .invalid) }
        if rows.values.contains(where: { $0.values.contains { $0.batch == m.trashBatchID } }) {
            throw Rejected(code: .invalid)
        }
        let cur = try live(kind, m.id)
        if let l = cur.list, l.kind == .inbox { throw Rejected(code: .inboxImmutable) }
        let now = tick()
        var members: [(Kind, String)] = [(kind, m.id)]
        switch kind {
        case .list:
            let lists = [m.id] + descendantLists([m.id], liveOnly: true)
            for l in lists.dropFirst() { members.append((.list, l)) }
            for t in tasksIn(lists, liveOnly: true) { members.append((.task, t)) }
        case .task:
            for t in descendantTasks([m.id], liveOnly: true) { members.append((.task, t)) }
        default:
            break
        }
        for (k, id) in members {
            guard let r = table(k)[id] else { continue }
            out.append(put(k, withUpdated(r, now).trashed(at: now, batch: m.trashBatchID), .delete, m.clientMutID))
        }
    }

    private func batchRows(_ batch: String) -> [(Kind, String)] {
        [Kind.list, .task, .tag].flatMap { k in sorted(k).filter { $0.batch == batch }.map { (k, $0.id) } }
    }

    private func restore(_ kind: Kind, _ m: PbMutation, _ out: inout [PbChange]) throws {
        if !kind.trashable || m.trashBatchID.isEmpty { throw Rejected(code: .invalid) }
        guard let cur = table(kind)[m.id] else { throw Rejected(code: .notFound) }
        if cur.batch != m.trashBatchID { throw Rejected(code: .notFound) }
        // The root: its container is not in the batch, and must be live.
        switch cur {
        case .list(let l):
            if !l.parentID.isEmpty {
                guard let p = table(.list)[l.parentID] else { throw Rejected(code: .deleted) }
                if p.batch == m.trashBatchID { throw Rejected(code: .invalid) }
                if p.trashed { throw Rejected(code: .deleted) }
            }
        case .task(let t):
            guard let l = table(.list)[t.listID] else { throw Rejected(code: .deleted) }
            if !t.parentTaskID.isEmpty {
                guard let p = table(.task)[t.parentTaskID] else { throw Rejected(code: .deleted) }
                if p.batch == m.trashBatchID { throw Rejected(code: .invalid) }
                if p.trashed { throw Rejected(code: .deleted) }
            }
            if l.batch == m.trashBatchID { throw Rejected(code: .invalid) }
            if l.trashed { throw Rejected(code: .deleted) }
        default:
            break
        }
        let now = tick()
        for (k, id) in batchRows(m.trashBatchID) {
            guard let r = table(k)[id] else { continue }
            out.append(put(k, withUpdated(r, now).restored(), .restore, m.clientMutID))
        }
    }

    private func purge(_ kind: Kind, _ m: PbMutation, _ out: inout [PbChange]) throws {
        if kind == .userSettings { throw Rejected(code: .invalid) }
        guard let cur = table(kind)[m.id] else { throw Rejected(code: .notFound) }
        if let l = cur.list, l.kind == .inbox { throw Rejected(code: .inboxImmutable) }
        var lists: [String] = []
        var tasks: [String] = []
        var tags: [String] = []
        var other: [(Kind, String)] = []
        if !m.trashBatchID.isEmpty {
            if cur.batch != m.trashBatchID { throw Rejected(code: .notFound) }
            // The batch and everything nested in it (older batches included), leaf first.
            for (k, id) in batchRows(m.trashBatchID) {
                switch k {
                case .list: lists.append(id)
                case .task: tasks.append(id)
                default: tags.append(id)
                }
            }
            lists = Self.distinct(lists + descendantLists(lists, liveOnly: false))
            let allTasks = Self.distinct(tasks + tasksIn(lists, liveOnly: false))
            tasks = Self.distinct(allTasks + descendantTasks(allTasks, liveOnly: false))
        } else {
            switch cur {
            case .list:
                if !descendantLists([m.id], liveOnly: false).isEmpty || !tasksIn([m.id], liveOnly: false).isEmpty {
                    throw Rejected(code: .hasChildren)
                }
                lists.append(m.id)
            case .task:
                if !descendantTasks([m.id], liveOnly: false).isEmpty { throw Rejected(code: .hasChildren) }
                tasks.append(m.id)
            case .tag:
                tags.append(m.id)
            default:
                other.append((kind, m.id))
            }
        }
        let taskSet = Set(tasks)
        let tagSet = Set(tags)
        let links = sorted(.taskTag).compactMap(\.taskTag)
            .filter { taskSet.contains($0.taskID) || tagSet.contains($0.tagID) }
            .map(\.id)
        func depthOfList(_ id: String) -> Int {
            var d = 0
            var c = table(.list)[id]?.list?.parentID ?? ""
            while !c.isEmpty, d < 64 {
                d += 1
                c = table(.list)[c]?.list?.parentID ?? ""
            }
            return d
        }
        let order: [(Kind, String)] =
            links.map { (Kind.taskTag, $0) }
                + Self.byDepthDescending(tasks) { ancestors($0).count }.map { (Kind.task, $0) }
                + Self.byDepthDescending(lists, depthOfList).map { (Kind.list, $0) }
                + tags.map { (Kind.tag, $0) } + other
        for (k, id) in order { out.append(put(k, nil, .purge, m.clientMutID, id: id)) }
    }

    private static func distinct(_ xs: [String]) -> [String] {
        var seen: Set<String> = []
        return xs.filter { seen.insert($0).inserted }
    }

    /// Kotlin's stable `sortedByDescending`.
    private static func byDepthDescending(_ ids: [String], _ depth: (String) -> Int) -> [String] {
        ids.enumerated().map { ($0.offset, $0.element, depth($0.element)) }
            .sorted { $0.2 != $1.2 ? $0.2 > $1.2 : $0.0 < $1.0 }
            .map(\.1)
    }
}
