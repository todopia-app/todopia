// The error journal on the device, the iOS twin of apps/android/app/src/main/kotlin/com/todopia/app/journal/Journal.kt
// (Android reliability spec §C): every isolated failure (`Faults`, §B) and every crash MetricKit reports is one text
// file, rotated, and one line in the unified log under the subsystem `com.todopia.app`, category `journal`.
public import Foundation
public import TPCore
import MetricKit
import os

/// What every entry says about the build and the device.
public nonisolated struct BuildInfo: Sendable, Equatable {
    public let version: String
    public let build: String
    public let configuration: String
    public let device: String
    public let os: String

    public init(version: String, build: String, configuration: String, device: String, os: String) {
        self.version = version
        self.build = build
        self.configuration = configuration
        self.device = device
        self.os = os
    }

    public static var current: BuildInfo {
        let info = Bundle.main.infoDictionary ?? [:]
        var system = utsname()
        uname(&system)
        let machine = withUnsafeBytes(of: &system.machine) { raw in
            String(decoding: raw.prefix { $0 != 0 }, as: UTF8.self)
        }
        #if DEBUG
        let configuration = "debug"
        #else
        let configuration = "release"
        #endif
        return BuildInfo(
            version: info["CFBundleShortVersionString"] as? String ?? "?",
            build: info["CFBundleVersion"] as? String ?? "?",
            configuration: configuration,
            device: machine,
            os: ProcessInfo.processInfo.operatingSystemVersionString
        )
    }
}

/// An entry as read back.
public nonisolated struct JournalEntry: Sendable, Equatable {
    public let name: String
    public let crash: Bool
    public let area: String?
    public let summary: String
    public let text: String
}

/// The journal: at most `maxEntries` files and `maxBytes` in all, oldest dropped first. Thread-safe (one lock); writes
/// touch the disk, so callers off the main actor (`Faults` reports from anywhere) are fine.
public nonisolated final class Journal: FaultReporter, @unchecked Sendable {
    public static let maxEntries = 50
    public static let maxBytes = 1_000_000

    private let directory: URL
    private let build: @Sendable () -> BuildInfo
    private let clock: any Clock
    private let lock = NSLock()
    private let log = Logger(subsystem: "com.todopia.app", category: "journal")
    private var counter = 0

    public init(directory: URL, build: @escaping @Sendable () -> BuildInfo = { .current }, clock: any Clock = SystemClock()) {
        self.directory = directory
        self.build = build
        self.clock = clock
    }

    // FaultReporter
    public func report(area: String, error: any Error) {
        record(crash: false, area: area, summary: String(describing: type(of: error)), detail: String(reflecting: error))
    }

    /// A crash or hang MetricKit delivered (from the previous process, at the next launch).
    public func recordDiagnostic(summary: String, detail: String) {
        record(crash: true, area: nil, summary: summary, detail: detail)
    }

    /// Every entry, newest first.
    public func entries() -> [JournalEntry] {
        lock.withLock {
            files().compactMap { url in
                guard let text = try? String(contentsOf: url, encoding: .utf8) else { return nil }
                return Self.parse(name: url.lastPathComponent, text: text)
            }
        }
    }

    /// Deletes every entry.
    public func clear() {
        lock.withLock { for url in files() { try? FileManager.default.removeItem(at: url) } }
    }

    private func record(crash: Bool, area: String?, summary: String, detail: String) {
        let now = clock.now()
        let b = build()
        let kind = crash ? "crash" : "failure"
        let text = """
        kind: \(kind)
        area: \(area ?? "-")
        at: \(ISO8601DateFormatter().string(from: now))
        summary: \(summary)
        version: \(b.version) (\(b.build)) \(b.configuration)
        device: \(b.device), \(b.os)

        \(detail)
        """
        log.error("\(kind, privacy: .public) \(area ?? "-", privacy: .public): \(summary, privacy: .public)")
        lock.withLock {
            do {
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                counter += 1
                let name = String(format: "%013lld-%04d-%@.txt", now.epochMillis, counter % 10_000, kind)
                try Data(text.utf8).write(to: directory.appendingPathComponent(name), options: .atomic)
                rotate()
            } catch {
                // The journal could not write: the failure is in the unified log line above; never throw from here.
            }
        }
    }

    /// Newest first (names start with the time).
    private func files() -> [URL] {
        let urls = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.fileSizeKey]))
            ?? []
        return urls.filter { $0.pathExtension == "txt" }.sorted { $0.lastPathComponent > $1.lastPathComponent }
    }

    private func rotate() {
        var total = 0
        for (index, url) in files().enumerated() {
            let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            total += size
            if index >= Self.maxEntries || total > Self.maxBytes { try? FileManager.default.removeItem(at: url) }
        }
    }

    static func parse(name: String, text: String) -> JournalEntry {
        var fields: [String: String] = [:]
        for line in text.split(separator: "\n", maxSplits: 6, omittingEmptySubsequences: false).prefix(6) {
            if let colon = line.firstIndex(of: ":") {
                fields[String(line[..<colon])] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
            }
        }
        let area = fields["area"].flatMap { $0 == "-" ? nil : $0 }
        return JournalEntry(name: name, crash: fields["kind"] == "crash", area: area, summary: fields["summary"] ?? "",
                            text: text)
    }
}

/// Receives MetricKit's diagnostics (crashes, hangs, CPU / disk exceptions of earlier processes) and journals them.
public nonisolated final class DiagnosticsSubscriber: NSObject, MXMetricManagerSubscriber, @unchecked Sendable {
    private let journal: Journal

    public init(journal: Journal) {
        self.journal = journal
        super.init()
    }

    public func start() { MXMetricManager.shared.add(self) }

    public func didReceive(_ payloads: [MXDiagnosticPayload]) {
        for payload in payloads {
            for crash in payload.crashDiagnostics ?? [] {
                let reason = crash.terminationReason ?? crash.exceptionType.map { "exception \($0)" } ?? "crash"
                journal.recordDiagnostic(summary: reason, detail: String(decoding: crash.jsonRepresentation(), as: UTF8.self))
            }
            for hang in payload.hangDiagnostics ?? [] {
                journal.recordDiagnostic(summary: "hang \(hang.hangDuration)",
                                         detail: String(decoding: hang.jsonRepresentation(), as: UTF8.self))
            }
        }
    }
}
