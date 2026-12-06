// The app's side of capture (spec §9; Android's `Capture.drain`,
// apps/android/feature/capture/src/main/kotlin/com/todopia/feature/capture/Capture.kt): the shell drains the App Group
// capture queue into a sink that creates each task through a command, idempotently by the entry's id.
public import TPShared
import TPCore

public nonisolated enum CaptureDrain {
    public struct Result: Equatable, Sendable {
        /// Entries the sink took in this drain (a re-delivered entry is counted again: the sink is idempotent).
        public let delivered: Int
        /// Lines dropped: torn or corrupt lines, an entry without a valid id or with a blank title.
        public let skipped: Int
        /// Entries are still queued (the sink refused, or saves arrived meanwhile).
        public let pending: Bool

        public init(delivered: Int, skipped: Int, pending: Bool) {
            self.delivered = delivered
            self.skipped = skipped
            self.pending = pending
        }
    }

    /// Hands every queued entry to `sink`, oldest first. The queue is a trust boundary (the extension and Siri write
    /// it), so each title is cleaned again (`CaptureTitle`) and an entry without a UUID id or a title is dropped. When
    /// the sink refuses an entry (the store is not ready), its whole batch stays queued for the next drain; the entries
    /// before it come again, which the sink ignores by id. Throws when the queue's files fail (the entries stay).
    public static func drain(_ queue: LineQueue<CaptureEntry>, into sink: (CaptureEntry) -> Bool) throws -> Result {
        var delivered = 0
        var invalid = 0
        let result = try queue.drain { entries in
            var dropped = 0
            for entry in entries {
                let title = CaptureTitle.clean(entry.title)
                guard !title.isEmpty, Ids.isUuid(entry.id) else {
                    dropped += 1
                    continue
                }
                let clean = title == entry.title ? entry : CaptureEntry(id: entry.id, at: entry.at, title: title)
                guard sink(clean) else { return false }
                delivered += 1
            }
            // Counted once the batch leaves the queue (a kept batch is looked at again).
            invalid += dropped
            return true
        }
        return Result(delivered: delivered, skipped: result.skipped + invalid, pending: result.pending)
    }
}
