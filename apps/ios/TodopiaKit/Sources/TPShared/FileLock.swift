// Cross-process coordination in the App Group container: an advisory `flock` on a lock file, and the directory's
// attributes. iOS kills a suspended process that holds a file lock in a shared container (0xdead10cc): callers in the
// app run queue and snapshot operations inside a background-task assertion (TPShared/AGENTS.md).
import Foundation

enum SharedFiles {
    /// Creates `directory` if needed and excludes it from backups: the queues and the snapshot hold task titles, and a
    /// restored device must not show the previous account's tasks on its home screen before the app runs.
    static func prepare(_ directory: URL) throws {
        let fm = FileManager.default
        if !fm.fileExists(atPath: directory.path) {
            try fm.createDirectory(at: directory, withIntermediateDirectories: true)
        }
        var url = directory
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? url.setResourceValues(values) // best effort: some volumes (tests' tmp) refuse it
    }

    /// Runs `body` holding an exclusive `flock` on `lockURL` (created if needed). Blocks until the lock is free.
    static func withLock<T>(_ lockURL: URL, _ body: () throws -> T) throws -> T {
        try prepare(lockURL.deletingLastPathComponent())
        let fd = open(lockURL.path, O_RDWR | O_CREAT | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw QueueError.io("open lock", errno) }
        defer { close(fd) }
        while flock(fd, LOCK_EX) != 0 {
            guard errno == EINTR else { throw QueueError.io("flock", errno) }
        }
        defer { flock(fd, LOCK_UN) }
        return try body()
    }
}
