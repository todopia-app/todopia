// The cold path to "store hydrated" through the shell's real launch path (the reinstall rule, the prepared read, the
// account's start, the session, the engine's hydrate) over a 10 000-task database (spec §11.1's hydrate budget), and
// the longest the main actor went without running while it happened (the UI never waits on the disk). Printed, not
// asserted against a number: a debug build on a shared machine measures the shape, the release budget is D1's.
// `TEST_RUNNER_TP_MEASURE_FILE=<path>` writes the line to a file.
import Foundation
import Testing
import TPProto
import TPSync
@testable import TPAppShell

@MainActor
@Suite(.serialized)
struct StartupMeasureTests {
    @Test func aTenThousandTaskStoreHydratesOffTheMainActor() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        let root = rig.databases
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let file = try DatabaseLocations { root }.file(userID: userA)
        let seed = SqlitePersistence(fileURL: file)
        seed.queue(.putMeta(key: "cursor:\(workspaceA)", value: "1"))
        for i in 0..<10_000 {
            let task = PbTask.with {
                $0.id = String(format: "01900000-0000-7000-8000-%012d", i)
                $0.workspaceID = workspaceA
                $0.listID = "inbox"
                $0.title = "Task number \(i) with a realistic title"
                $0.sortKey = "a\(i)"
            }
            seed.queue(.putEntity(kind: .task, row: .task(task), rev: 1))
        }
        await seed.close()

        let ticker = MainTicker()
        ticker.start()
        let clock = ContinuousClock()
        let started = clock.now
        await rig.launch()
        let elapsed = clock.now - started
        ticker.stop()

        let session = try #require(rig.shell.session)
        #expect(session.isHydrated)
        #expect(session.engine.tasks.count == 10_000)
        #expect(rig.counter["load"] == 1)
        let line = "launch→hydrated, 10000 tasks: \(elapsed); longest main-actor gap: \(ticker.longest)\n"
        print(line)
        // `TEST_RUNNER_TP_MEASURE_FILE=<path> xcodebuild test …` keeps the numbers (the console is not in the result).
        if let path = ProcessInfo.processInfo.environment["TP_MEASURE_FILE"] {
            try Data(line.utf8).write(to: URL(fileURLWithPath: path))
        }
    }
}

/// Runs on the main actor every millisecond and remembers the longest gap between two runs.
@MainActor
final class MainTicker {
    private var task: Task<Void, Never>?
    private(set) var longest: Duration = .zero

    func start() {
        task = Task { @MainActor in
            let clock = ContinuousClock()
            var last = clock.now
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(1))
                let now = clock.now
                longest = max(longest, now - last)
                last = now
            }
        }
    }

    func stop() { task?.cancel() }
}
