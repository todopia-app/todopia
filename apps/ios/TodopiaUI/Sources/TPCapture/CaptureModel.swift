// The capture screen's model (spec §9; the iOS twin of the saving half of
// apps/android/feature/capture/src/main/kotlin/com/todopia/feature/capture/CaptureActivity.kt): what is typed becomes
// one line in the App Group capture queue, never a store write — the screen shows before the store hydrates.
public import Foundation
public import Observation
import TPCore
public import TPShared

@MainActor
@Observable
public final class CaptureModel {
    /// What a save did.
    public enum Outcome: Equatable, Sendable {
        /// One entry is in the queue (on disk).
        case saved(CaptureEntry)
        /// Nothing to save (blank input): nothing written.
        case empty
        /// The disk refused: the text stays.
        case failed
    }

    /// What the screen says under the field.
    public enum Status: Equatable, Sendable {
        case ready
        /// The last ＋ saved: "Saved. Next task…".
        case saved
        /// The last save failed: "Could not save. Try again."
        case failed
    }

    /// The field's text.
    public var text = ""
    public private(set) var status = Status.ready
    /// Entries saved by this screen (its ＋ count).
    public private(set) var savedCount = 0

    @ObservationIgnored private let queue: LineQueue<CaptureEntry>?
    @ObservationIgnored private let now: () -> Date
    @ObservationIgnored private let makeID: (Date) -> String

    /// A model that appends to `queue` (nil: no App Group container — every save fails and says so).
    public init(
        queue: LineQueue<CaptureEntry>?, now: @escaping () -> Date = Date.init,
        makeID: @escaping (Date) -> String = { Ids.uuidv7(nowMs: $0.epochMillis) }
    ) {
        self.queue = queue
        self.now = now
        self.makeID = makeID
    }

    /// The real App Group's queue.
    public convenience init() {
        self.init(queue: AppGroup.container()?.captureQueue)
    }

    /// Appends what is typed as one entry: blank input appends nothing; a failed write keeps the text.
    @discardableResult
    public func save() -> Outcome {
        let title = CaptureTitle.clean(text)
        guard !title.isEmpty else { return .empty }
        let at = now()
        let entry = CaptureEntry(id: makeID(at), at: at.epochMillis, title: title)
        guard let queue else {
            status = .failed
            return .failed
        }
        do {
            try queue.append(entry)
        } catch {
            Faults.report(area: Self.faultArea, error: error)
            status = .failed
            return .failed
        }
        savedCount += 1
        status = .ready
        return .saved(entry)
    }

    /// Return: saves and answers whether the screen closes (saved, or nothing to save); a failure keeps it open.
    public func submit() -> Bool {
        save() != .failed
    }

    /// ＋: saves, clears the field for the next task and stays.
    public func addAnother() {
        if case .saved = save() {
            text = ""
            status = .saved
        }
    }

    /// The screen is leaving (Done, a swipe down): what is typed is saved — a thought lost is worse than a stray task.
    /// False when the save failed and the screen should stay with the text.
    public func close() -> Bool {
        save() != .failed
    }

    /// The fault seam's area for a refused write.
    public static let faultArea = "capture.save"
}
