import Foundation
import Testing
@testable import TPShared

private func tempDir() -> URL {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("tp-queue-\(UUID().uuidString)")
    try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    return url
}

struct LineQueueTests {
    @Test func appendThenDrainDeliversInOrderAndEmpties() throws {
        let q = LineQueue<CaptureEntry>(directory: tempDir(), name: "capture.queue")
        try q.append(CaptureEntry(id: "a", at: 1, title: "Buy milk"))
        try q.append(CaptureEntry(id: "b", at: 2, title: "Tab\there, newline\nthere, \"quotes\" and ключ"))
        #expect(q.hasPending())
        var got: [CaptureEntry] = []
        let result = try q.drain { got += $0; return true }
        #expect(got.map(\.id) == ["a", "b"])
        #expect(got[1].title == "Tab\there, newline\nthere, \"quotes\" and ключ")
        #expect(result == .init(delivered: 2, skipped: 0, pending: false))
        #expect(!q.hasPending())
        #expect(try q.drain { _ in true } == .init(delivered: 0, skipped: 0, pending: false))
    }

    @Test func aRefusingSinkKeepsTheBatchForTheNextDrain() throws {
        let q = LineQueue<CaptureEntry>(directory: tempDir(), name: "capture.queue")
        try q.append(CaptureEntry(id: "a", at: 1, title: "x"))
        #expect(try q.drain { _ in false }.pending)
        try q.append(CaptureEntry(id: "b", at: 2, title: "y")) // arrives while a batch is held
        var got: [String] = []
        let result = try q.drain { got += $0.map(\.id); return true }
        #expect(got == ["a", "b"]) // the leftover .draining batch first, then the new file
        #expect(result.delivered == 2 && !result.pending)
    }

    @Test func aTornTailIsSkippedAndTheNextAppendStartsAFreshLine() throws {
        let dir = tempDir()
        let q = LineQueue<CaptureEntry>(directory: dir, name: "capture.queue")
        try q.append(CaptureEntry(id: "a", at: 1, title: "x"))
        // a crash mid-write left half a line
        let handle = try FileHandle(forWritingTo: q.queueURL)
        try handle.seekToEnd()
        try handle.write(contentsOf: Data("{\"v\":1,\"id\":\"tor".utf8))
        try handle.close()
        try q.append(CaptureEntry(id: "b", at: 2, title: "y"))
        var got: [String] = []
        let result = try q.drain { got += $0.map(\.id); return true }
        #expect(got == ["a", "b"])
        #expect(result.skipped == 1)
    }

    @Test func corruptLinesAreCountedNotThrown() throws {
        let dir = tempDir()
        let q = LineQueue<CaptureEntry>(directory: dir, name: "capture.queue")
        try Data("garbage\n{\"v\":1,\"id\":\"ok\",\"at\":3,\"title\":\"t\"}\n\n".utf8).write(to: q.queueURL)
        var got: [String] = []
        let result = try q.drain { got += $0.map(\.id); return true }
        #expect(got == ["ok"])
        #expect(result.skipped == 1)
    }

    @Test func aSecondDrainWhileOneRunsReturnsPendingAndDeliversNothing() throws {
        let q = LineQueue<CaptureEntry>(directory: tempDir(), name: "capture.queue")
        try q.append(CaptureEntry(id: "a", at: 1, title: "x"))
        var inner: LineQueue<CaptureEntry>.DrainResult?
        var outer: [String] = []
        _ = try q.drain { batch in
            outer += batch.map(\.id)
            inner = try? q.drain { _ in Issue.record("a nested drain must not deliver"); return true }
            return true
        }
        #expect(outer == ["a"])
        #expect(inner == .init(delivered: 0, skipped: 0, pending: true))
        #expect(!q.hasPending())
    }

    @Test func clearForgetsEverything() throws {
        let q = LineQueue<ActionEntry>(directory: tempDir(), name: "action.queue")
        try q.append(ActionEntry(id: "1", kind: .complete, task: "t", occ: nil, at: 1))
        try q.clear()
        #expect(!q.hasPending())
        #expect(try q.peek().isEmpty)
    }

    @Test func concurrentAppendsFromManyThreadsAreAllKept() async throws {
        let q = LineQueue<CaptureEntry>(directory: tempDir(), name: "capture.queue")
        await withTaskGroup(of: Void.self) { group in
            for i in 0..<200 {
                group.addTask { try? q.append(CaptureEntry(id: "\(i)", at: Int64(i), title: "task \(i)")) }
            }
        }
        var got = Set<String>()
        _ = try q.drain { got.formUnion($0.map(\.id)); return true }
        #expect(got.count == 200)
    }
}

struct SnapshotStoreTests {
    private func theme() -> WidgetTheme {
        WidgetTheme(
            id: "default-light", dark: false, background: "#F4F1EA", surface: "#FFFFFF", ink: "#1D1B16",
            inkMuted: "#6B675E", line: "#E3DED3", brand: "#3E8A52", onBrand: "#FFFFFF", nowLine: "#D9480F",
            weekend: "#EFEBE2",
            hues: Dictionary(uniqueKeysWithValues: ["blue", "green", "red", "orange", "purple", "pink", "amber", "neutral"]
                .map { ($0, WidgetHue(surface: "#E0F0E3", ink: "#2F6B3F")) }),
            priorityHigh: "#D9480F", priorityMedium: "#E8A33D", priorityLow: "#4C7BD9", cardRadius: 6,
            wontDoOpacity: 0.5
        )
    }

    private func item(_ id: String, state: WidgetItem.State = .open, occ: String? = nil) -> WidgetItem {
        WidgetItem(
            id: id + (occ ?? ""), taskId: id, occurrence: occ, title: id, hue: "green", state: state, priority: 0,
            repeats: occ != nil, startMinute: 540, endMinute: 600, column: 0, columns: 1, firstDay: 0, lastDay: 0
        )
    }

    @Test func writeReadRoundTrip() throws {
        let store = SnapshotStore(url: tempDir().appendingPathComponent("widgets.snapshot"))
        #expect(store.read() == nil)
        let snapshot = WidgetSnapshot(
            generatedAt: Date(epochMillisForTest: 1_795_000_000_123), signedIn: true, timeZone: "Europe/Berlin",
            hour12: false, weekStart: 1, highlightWeekends: true, lightTheme: theme(), darkTheme: theme(),
            days: [WidgetDay(epochDay: 20_000, done: 0, total: 2, allDay: [], timed: [item("a"), item("b")])]
        )
        try store.write(snapshot)
        #expect(store.read() == snapshot)
        #expect(store.read()?.day(20_000)?.timed.count == 2)
        #expect(store.read()?.day(20_001) == nil)
    }

    @Test func setStateUpdatesTheItemAndTheRing() throws {
        let store = SnapshotStore(url: tempDir().appendingPathComponent("widgets.snapshot"))
        let snapshot = WidgetSnapshot(
            generatedAt: .now, signedIn: true, timeZone: "UTC", hour12: true, weekStart: 7, highlightWeekends: false,
            lightTheme: theme(), darkTheme: theme(),
            days: [WidgetDay(epochDay: 1, done: 0, total: 2, allDay: [], timed: [item("a"), item("r", occ: "1970-01-02")])]
        )
        try store.write(snapshot)
        #expect(try store.setState(.done, taskId: "a", occurrence: nil))
        var day = try #require(store.read()?.days.first)
        #expect(day.timed[0].state == .done && day.done == 1 && day.total == 2)
        #expect(try store.setState(.done, taskId: "r", occurrence: nil)) // the series itself is not on this day
        day = try #require(store.read()?.days.first)
        #expect(day.timed[1].state == .open)
        try store.setState(.open, taskId: "a", occurrence: nil)
        #expect(store.read()?.days.first?.done == 0)
    }

    @Test func anotherVersionReadsAsNone() throws {
        let url = tempDir().appendingPathComponent("widgets.snapshot")
        var snapshot = WidgetSnapshot(
            generatedAt: .now, signedIn: true, timeZone: "UTC", hour12: true, weekStart: 7, highlightWeekends: false,
            lightTheme: theme(), darkTheme: theme(), days: []
        )
        snapshot.version = 99
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .millisecondsSince1970
        try encoder.encode(snapshot).write(to: url)
        #expect(SnapshotStore(url: url).read() == nil)
        snapshot.version = WidgetSnapshot.currentVersion
        try encoder.encode(snapshot).write(to: url)
        #expect(SnapshotStore(url: url).read() != nil) // the same file at the current version reads
    }

    @Test func pendingActionsFoldIntoARebuiltSnapshot() {
        let snapshot = WidgetSnapshot(
            generatedAt: .now, signedIn: true, timeZone: "UTC", hour12: true, weekStart: 7, highlightWeekends: false,
            lightTheme: theme(), darkTheme: theme(),
            days: [WidgetDay(epochDay: 1, done: 0, total: 2, allDay: [], timed: [item("a"), item("b")])]
        )
        let folded = snapshot.applying([
            ActionEntry(id: "1", kind: .complete, task: "a", occ: nil, at: 1),
            ActionEntry(id: "2", kind: .complete, task: "b", occ: nil, at: 2),
            ActionEntry(id: "3", kind: .reopen, task: "b", occ: nil, at: 3),
        ])
        #expect(folded.days[0].timed.map(\.state) == [.done, .open])
        #expect(folded.days[0].done == 1)
    }

    @Test func pageOffsetsExpireOnTheNextDay() throws {
        let store = WidgetStateStore(url: tempDir().appendingPathComponent("widgets.state"))
        #expect(store.offset("calendar.systemLarge", today: 100) == 0)
        try store.setOffset(3, for: "calendar.systemLarge", today: 100)
        #expect(store.offset("calendar.systemLarge", today: 100) == 3)
        #expect(store.offset("calendar.systemMedium", today: 100) == 0)
        #expect(store.offset("calendar.systemLarge", today: 101) == 0)
    }

    @Test func chosenDaysAreKeptBySizeAndBesideTheOffsets() throws {
        let store = WidgetStateStore(url: tempDir().appendingPathComponent("widgets.state"))
        #expect(store.read().days.isEmpty)
        try store.setOffset(2, for: "calendar.systemLarge", today: 100)
        try store.setDays(5, for: "calendar.systemLarge")
        #expect(store.read().days == ["calendar.systemLarge": 5])
        #expect(store.offset("calendar.systemLarge", today: 100) == 2)
        #expect(store.offset("calendar.systemLarge", today: 101) == 0) // a page expires, the choice does not
        #expect(store.read().days["calendar.systemLarge"] == 5)
    }

    @Test func aStateFileWrittenBeforeTheDaysChipStillReads() throws {
        let url = tempDir().appendingPathComponent("widgets.state")
        try SharedFiles.prepare(url.deletingLastPathComponent())
        try Data(#"{"offsets":{"calendar.systemLarge":3},"setOn":{"calendar.systemLarge":100}}"#.utf8).write(to: url)
        let store = WidgetStateStore(url: url)
        #expect(store.offset("calendar.systemLarge", today: 100) == 3)
        #expect(store.read().days.isEmpty)
    }
}

extension Date {
    init(epochMillisForTest ms: Int64) { self.init(timeIntervalSince1970: TimeInterval(ms) / 1000) }
}
