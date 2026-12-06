// Port of apps/android/sync/src/main/kotlin/com/todopia/sync/Rebase.kt (web/src/lib/sync/rebase.ts `rebase`).
public import TPProto
import TPCore

public enum Rebase {
    /// Pure: the visible state of one entity = the confirmed row with the pending mutations applied in order (nil: no
    /// row). Wire messages are values, so inputs are never changed. Deterministic: a pending DELETE stamps `deleted_at`
    /// with the time in its UUIDv7 `client_mut_id` (when `mutate` ran), so recomputes are stable; `fallbackMs` is used
    /// only for an id that is not a UUIDv7. With nothing pending the confirmed row comes back as it is (no copy).
    public static func rebase(_ confirmed: Row?, _ pending: [PbMutation], fallbackMs: Int64 = 0) -> Row? {
        if pending.isEmpty { return confirmed }
        // Fast path: start at the last op that replaces or clears the row (a PURGE, or a CREATE with a patch).
        var start = 0
        var cur = confirmed
        for i in pending.indices.reversed() {
            let m = pending[i]
            if m.op == .purge {
                start = i + 1
                cur = nil
                break
            }
            if m.op == .create, Rows.patchRow(m) != nil {
                start = i
                break
            }
        }
        var i = start
        while i < pending.count {
            let m = pending[i]
            i += 1
            switch m.op {
            case .create:
                if let p = Rows.patchRow(m) { cur = p }
            case .update:
                // The server rejects an UPDATE of a trashed row (DELETED) and of a link (INVALID); mirror that.
                if let c = cur, let p = Rows.patchRow(m), m.hasMask, !c.kind.immutable, !c.trashed {
                    cur = Masks.apply(c, p, m.mask.paths)
                }
            case .delete:
                if let c = cur, c.kind.trashable, !c.trashed {
                    cur = c.trashed(at: deleteTime(m, fallbackMs), batch: m.trashBatchID)
                }
            case .restore:
                if let c = cur, c.kind.trashable, c.trashed, c.batch == m.trashBatchID {
                    cur = c.restored()
                }
            case .purge:
                cur = nil
            case .unspecified, .UNRECOGNIZED:
                break
            }
        }
        return cur
    }

    private static func deleteTime(_ m: PbMutation, _ fallbackMs: Int64) -> Google_Protobuf_Timestamp {
        Google_Protobuf_Timestamp(epochMillis: Ids.millisOfOrNil(m.clientMutID) ?? fallbackMs)
    }
}
