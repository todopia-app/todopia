// Port of apps/android/sync/src/main/kotlin/com/todopia/sync/Outbox.kt (web/src/lib/sync/outbox.ts).
import TPProto

/// Pending mutations in send order. `seq` fixes the order within this instance and is never persisted: a restored
/// outbox is ordered by `client_mut_id` (UUIDv7: unique and time-ordered). Indexed by entity id and trash batch id, so
/// overlay lookups stay O(1). Not thread-safe (the engine's main actor owns it).
///
/// Swift has no insertion-ordered dictionary, so the send order is an array of `(id, seq)` with lazy deletion: an entry
/// that left the outbox stays in `order` until a compaction (when the dead outnumber the live), so an ack or a reject
/// is O(1) amortized and a walk in send order skips the dead.
final class Outbox {
    private final class Entry {
        let seq: Int
        let mutation: PbMutation

        init(seq: Int, mutation: PbMutation) {
            self.seq = seq
            self.mutation = mutation
        }
    }

    private var entries: [String: Entry] = [:]
    private var order: [(id: String, seq: Int)] = []
    private var dead = 0
    private var byEntity: [String: [Entry]] = [:]
    private var byBatch: [String: [Entry]] = [:]
    private var next = 1

    var count: Int { entries.count }

    @discardableResult
    func enqueue(_ mutation: PbMutation) -> Int {
        let e = Entry(seq: next, mutation: mutation)
        next += 1
        if let old = entries[mutation.clientMutID] { drop(old) }
        entries[mutation.clientMutID] = e
        order.append((mutation.clientMutID, e.seq))
        byEntity[mutation.id, default: []].append(e)
        if mutation.isBatchOp { byBatch[mutation.trashBatchID, default: []].append(e) }
        return e.seq
    }

    func has(_ clientMutID: String) -> Bool { entries[clientMutID] != nil }

    func get(_ clientMutID: String) -> PbMutation? { entries[clientMutID]?.mutation }

    /// The server accepted the mutation: drop it. Returns whether it was pending (duplicate acks are safe).
    @discardableResult
    func ack(_ clientMutID: String) -> Bool { reject(clientMutID) != nil }

    /// Drop the mutation and return it (nil if it is not pending).
    @discardableResult
    func reject(_ clientMutID: String) -> PbMutation? {
        guard let e = entries.removeValue(forKey: clientMutID) else { return nil }
        drop(e)
        return e.mutation
    }

    private func drop(_ e: Entry) {
        Self.remove(e, from: &byEntity, key: e.mutation.id)
        if e.mutation.isBatchOp { Self.remove(e, from: &byBatch, key: e.mutation.trashBatchID) }
        dead += 1
        if dead > 32, dead > entries.count { compact() }
    }

    private static func remove(_ e: Entry, from map: inout [String: [Entry]], key: String) {
        guard var l = map[key], let i = l.firstIndex(where: { $0 === e }) else { return }
        l.remove(at: i)
        if l.isEmpty { map.removeValue(forKey: key) } else { map[key] = l }
    }

    private func compact() {
        order.removeAll { entries[$0.id]?.seq != $0.seq }
        dead = 0
    }

    func pendingFor(_ id: String) -> [PbMutation] { byEntity[id]?.map(\.mutation) ?? [] }

    /// Pending mutations of entity `id` plus the batch ops of `batch`, in send order, each once.
    func pendingForWithBatch(_ id: String, _ batch: String) -> [PbMutation] {
        let a = byEntity[id]
        let b = batch.isEmpty ? nil : byBatch[batch]
        guard let b else { return a?.map(\.mutation) ?? [] }
        guard let a else { return b.map(\.mutation) }
        var merged = a
        for e in b where !a.contains(where: { $0 === e }) { merged.append(e) }
        merged.sort { $0.seq < $1.seq }
        return merged.map(\.mutation)
    }

    /// Walks the pending mutations in send order until `body` returns false.
    func forEachInOrder(_ body: (PbMutation) -> Bool) {
        for (id, seq) in order {
            guard let e = entries[id], e.seq == seq else { continue }
            if !body(e.mutation) { return }
        }
    }

    func all() -> [PbMutation] {
        var out: [PbMutation] = []
        out.reserveCapacity(entries.count)
        forEachInOrder {
            out.append($0)
            return true
        }
        return out
    }

    /// Replace the contents with persisted mutations, ordered by `client_mut_id` (code units, as the web's sort).
    func restore(_ mutations: [PbMutation]) {
        next = 1
        entries = [:]
        order = []
        dead = 0
        byEntity = [:]
        byBatch = [:]
        for m in mutations.sorted(by: { $0.clientMutID.utf16.lexicographicallyPrecedes($1.clientMutID.utf16) }) {
            enqueue(m)
        }
    }
}
