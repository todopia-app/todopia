// The App Group's append-only queues (ADR 0047 §8–9): a line per entry, shared by processes. The iOS twin of
// apps/android/feature/capture/src/main/kotlin/com/todopia/feature/capture/CaptureQueue.kt, generalised: the app, the
// widget extension and App Intents append; only the app drains.
public import Foundation

/// An append-only queue of JSON lines in a directory several processes share. A save appends one line and `fsync`s,
/// so an entry written from the lock screen survives the process being killed a moment later. A drain renames the file
/// to `<name>.draining` (atomic), hands the entries to the sink, and deletes the file only after the sink took them; a
/// `.draining` file left by a crash is drained first. A corrupt or torn line is skipped and counted, never thrown.
///
/// Processes coordinate through an advisory `flock` on `<name>.lock` held around every append and around the rename
/// and read of a drain, so an append can never land in a file a drain has already read. The sink runs outside the
/// lock: a slow sink never blocks a save.
public struct LineQueue<Entry: Codable & Sendable>: Sendable {
    public let directory: URL
    public let name: String

    public init(directory: URL, name: String) {
        self.directory = directory
        self.name = name
    }

    var queueURL: URL { directory.appendingPathComponent(name) }
    var drainingURL: URL { directory.appendingPathComponent(name + ".draining") }
    var lockURL: URL { directory.appendingPathComponent(name + ".lock") }

    /// The outcome of a drain.
    public struct DrainResult: Equatable, Sendable {
        public let delivered: Int
        public let skipped: Int
        /// Entries are still queued (the sink refused, or saves arrived meanwhile).
        public let pending: Bool
    }

    /// Appends one entry and syncs it to disk. Throws when the disk refused (the caller keeps what the user typed).
    public func append(_ entry: Entry) throws {
        var line = try Self.encoder.encode(entry)
        line.append(UInt8(ascii: "\n"))
        try withLock {
            let fd = open(queueURL.path, O_RDWR | O_CREAT | O_CLOEXEC, 0o600)
            guard fd >= 0 else { throw QueueError.io("open", errno) }
            defer { close(fd) }
            let length = lseek(fd, 0, SEEK_END)
            guard length >= 0 else { throw QueueError.io("seek", errno) }
            var bytes = line
            if length > 0 {
                // A torn last line (a crash mid-write) must not swallow this entry: start on a fresh line.
                var last: UInt8 = 0
                if pread(fd, &last, 1, length - 1) == 1, last != UInt8(ascii: "\n") {
                    bytes.insert(UInt8(ascii: "\n"), at: 0)
                }
            }
            try bytes.withUnsafeBytes { raw in
                var offset = 0
                while offset < raw.count {
                    let n = pwrite(fd, raw.baseAddress! + offset, raw.count - offset, length + off_t(offset))
                    if n < 0 {
                        if errno == EINTR { continue }
                        throw QueueError.io("write", errno)
                    }
                    offset += n
                }
            }
            guard fsync(fd) == 0 else { throw QueueError.io("fsync", errno) }
        }
    }

    /// Every queued entry, oldest first, without taking any (tests and diagnostics).
    public func peek() throws -> [Entry] {
        try withLock {
            var all: [Entry] = []
            for url in [drainingURL, queueURL] {
                if let data = try? Data(contentsOf: url) { all += Self.parse(data).entries }
            }
            return all
        }
    }

    /// True when a save or an interrupted drain left entries behind.
    public func hasPending() -> Bool {
        let fm = FileManager.default
        func size(_ url: URL) -> Int { (try? fm.attributesOfItem(atPath: url.path)[.size] as? Int) ?? 0 }
        return size(queueURL) > 0 || size(drainingURL) > 0
    }

    /// Deletes the queue and any leftover `.draining` file (a sign-out: the entries belong to the account that left).
    public func clear() throws {
        try withLock {
            try? FileManager.default.removeItem(at: queueURL)
            try? FileManager.default.removeItem(at: drainingURL)
        }
    }

    /// Hands everything queued to `sink`, oldest first, in at most two batches (a leftover `.draining`, then the file).
    /// The sink returns false to keep the batch for the next drain.
    ///
    /// Only one process (the app) drains, and in it one drain of a queue runs at a time: a drain that finds another in
    /// progress (scene activation, background refresh and a notification action can coincide) returns at once with
    /// `pending`. The sink must be idempotent by the entry's id: a crash between the sink taking a batch and the
    /// batch's deletion delivers it again at the next drain, by design.
    public func drain(_ sink: ([Entry]) -> Bool) throws -> DrainResult {
        guard DrainGate.begin(queueURL.path) else { return DrainResult(delivered: 0, skipped: 0, pending: true) }
        defer { DrainGate.end(queueURL.path) }
        var delivered = 0
        var skipped = 0
        for _ in 0..<2 {
            guard let batch = try withLock({ try takeBatch() }) else {
                return DrainResult(delivered: delivered, skipped: skipped, pending: hasPending())
            }
            skipped += batch.skipped
            if !batch.entries.isEmpty {
                guard sink(batch.entries) else {
                    return DrainResult(delivered: delivered, skipped: skipped, pending: true)
                }
                delivered += batch.entries.count
            }
            try withLock { try? FileManager.default.removeItem(at: drainingURL) }
        }
        return DrainResult(delivered: delivered, skipped: skipped, pending: hasPending())
    }

    private struct Batch {
        let entries: [Entry]
        let skipped: Int
    }

    /// The next batch: the leftover `.draining` file, else the queue renamed to it; nil when nothing is queued.
    private func takeBatch() throws -> Batch? {
        let fm = FileManager.default
        if !fm.fileExists(atPath: drainingURL.path) {
            guard fm.fileExists(atPath: queueURL.path) else { return nil }
            guard rename(queueURL.path, drainingURL.path) == 0 else { throw QueueError.io("rename", errno) }
        }
        return Self.parse(try Data(contentsOf: drainingURL))
    }

    private static func parse(_ data: Data) -> Batch {
        var entries: [Entry] = []
        var skipped = 0
        var start = data.startIndex
        while start < data.endIndex {
            let end = data[start...].firstIndex(of: UInt8(ascii: "\n")) ?? data.endIndex
            let terminated = end < data.endIndex
            if end > start {
                if terminated, let entry = try? decoder.decode(Entry.self, from: data[start..<end]) {
                    entries.append(entry)
                } else {
                    skipped += 1 // a torn tail or a corrupt line
                }
            }
            start = terminated ? data.index(after: end) : data.endIndex
        }
        return Batch(entries: entries, skipped: skipped)
    }

    private func withLock<T>(_ body: () throws -> T) throws -> T { try SharedFiles.withLock(lockURL, body) }

    private static var encoder: JSONEncoder {
        let e = JSONEncoder()
        e.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return e
    }

    private static var decoder: JSONDecoder { JSONDecoder() }
}

/// The queues being drained in this process (by file path).
private enum DrainGate {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var active: Set<String> = []

    static func begin(_ path: String) -> Bool { lock.withLock { active.insert(path).inserted } }

    static func end(_ path: String) { _ = lock.withLock { active.remove(path) } }
}

/// A file operation of a queue failed; `code` is the `errno`.
public enum QueueError: Error, Equatable, Sendable {
    case io(String, Int32)
}
