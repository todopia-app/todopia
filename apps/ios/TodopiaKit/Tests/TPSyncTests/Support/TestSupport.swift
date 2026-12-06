// The test machinery the Kotlin gets from kotlinx-coroutines-test and kotlin.random: a virtual-time scheduler
// (StandardTestDispatcher + runCurrent / advanceTimeBy), a seeded random, the repository root and temporary directories.
import Foundation
@testable import TPSync

/// Kotlin's `StandardTestDispatcher` on a `TestCoroutineScheduler`: actions run only when the test says so, in due
/// order (FIFO within one instant). `runCurrent` runs what is due now (and what that schedules for now);
/// `advance(by:)` runs what is due strictly before now + ms, then moves the clock there (as `advanceTimeBy`: what is due
/// exactly then waits for the next `runCurrent`).
// @unchecked Sendable: `post` may be called from any thread (the protocol says so), so the job list and the clock are
// guarded by `lock`; jobs run only on the main actor, outside the lock.
final class VirtualScheduler: SyncScheduler, @unchecked Sendable {
    private enum Payload {
        case scheduled(VirtualAction)
        case posted(@MainActor @Sendable () -> Void)
    }

    private struct Job {
        let due: Int64
        let seq: Int
        let payload: Payload

        @MainActor
        func run() {
            switch payload {
            case .scheduled(let a): a.fire()
            case .posted(let f): f()
            }
        }
    }

    private let lock = NSLock()
    private var now: Int64 = 0
    private var seq = 0
    private var jobs: [Job] = []

    func nowMs() -> Int64 { lock.withLock { now } }

    @MainActor
    func schedule(afterMs ms: Int64, _ action: @escaping @MainActor () -> Void) -> any ScheduledAction {
        let token = VirtualAction(action)
        add(.scheduled(token), after: ms)
        return token
    }

    func post(_ action: @escaping @MainActor @Sendable () -> Void) { add(.posted(action), after: 0) }

    private func add(_ payload: Payload, after ms: Int64) {
        lock.withLock {
            seq += 1
            jobs.append(Job(due: now + max(ms, 0), seq: seq, payload: payload))
        }
    }

    /// The earliest job due at or before `limit` (strictly before when `strict`), removed from the list.
    private func take(upTo limit: Int64, strict: Bool) -> Job? {
        lock.withLock {
            var best: Int?
            for (i, j) in jobs.enumerated() where strict ? j.due < limit : j.due <= limit {
                if let b = best, (jobs[b].due, jobs[b].seq) <= (j.due, j.seq) { continue }
                best = i
            }
            guard let b = best else { return nil }
            let j = jobs.remove(at: b)
            if j.due > now { now = j.due }
            return j
        }
    }

    @MainActor
    func runCurrent() {
        while let j = take(upTo: nowMs(), strict: false) { j.run() }
    }

    @MainActor
    func advance(by ms: Int64) {
        let target = nowMs() + ms
        while let j = take(upTo: target, strict: true) { j.run() }
        lock.withLock { now = max(now, target) }
    }

    /// A suspended process: the clock (continuous, it counts while the device sleeps) moves by `ms`, but no timer
    /// runs and every timer is pushed back by as much (the main queue's timers count only while the process runs).
    func suspend(for ms: Int64) {
        lock.withLock {
            now += ms
            jobs = jobs.map { Job(due: $0.due + ms, seq: $0.seq, payload: $0.payload) }
        }
    }

    /// Jobs not run yet (cancelled ones included).
    var queued: Int { lock.withLock { jobs.count } }
}

@MainActor
final class VirtualAction: ScheduledAction {
    private var action: (@MainActor () -> Void)?

    init(_ action: @escaping @MainActor () -> Void) { self.action = action }

    func fire() {
        guard let a = action else { return }
        action = nil
        a()
    }

    func cancel() { action = nil }
}

/// A seeded generator (SplitMix64), so a seed replays exactly (Kotlin's `Random(seed)`).
struct SeededRandom: RandomNumberGenerator {
    private var state: UInt64

    init(_ seed: UInt64) { state = seed &+ 0x9E37_79B9_7F4A_7C15 }

    mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }

    mutating func int(_ bound: Int) -> Int { Int.random(in: 0..<bound, using: &self) }

    mutating func int(in range: ClosedRange<Int>) -> Int { Int.random(in: range, using: &self) }

    mutating func bool() -> Bool { Bool.random(using: &self) }

    mutating func double() -> Double { Double.random(in: 0..<1, using: &self) }

    mutating func pick<T>(_ xs: [T]) -> T? { xs.isEmpty ? nil : xs[int(xs.count)] }
}

/// A reference to a `SeededRandom` for closures (`Engine(random:)`).
final class RandomBox {
    var rng: SeededRandom

    init(_ seed: UInt64) { rng = SeededRandom(seed) }

    func double() -> Double { rng.double() }
}

enum RepoRoot {
    /// The repository root, found from this file's path (the shared corpora and proto/ are read from there).
    static let url: URL = {
        var dir = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        while dir.path != "/" {
            if FileManager.default.fileExists(atPath: dir.appendingPathComponent("proto/todopia").path) { return dir }
            dir.deleteLastPathComponent()
        }
        preconditionFailure("repository root not found above \(#filePath)")
    }()
}

/// A fresh temporary directory, removed by `remove()`.
struct TempDir {
    let url: URL

    init(_ prefix: String) throws {
        url = FileManager.default.temporaryDirectory.appendingPathComponent("\(prefix)-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    }

    func file(_ name: String) -> String { url.appendingPathComponent(name).path }

    func remove() { try? FileManager.default.removeItem(at: url) }
}

/// A `WriteTimer` the test advances by hand (the Kotlin persistence runs on the test dispatcher).
// @unchecked Sendable: the job list is guarded by `lock`; jobs run outside it.
final class ManualWriteTimer: WriteTimer, @unchecked Sendable {
    private let lock = NSLock()
    private var now: Int64 = 0
    private var jobs: [(due: Int64, seq: Int, action: @Sendable () -> Void)] = []
    private var seq = 0

    func schedule(afterMs ms: Int64, _ action: @escaping @Sendable () -> Void) {
        lock.withLock {
            seq += 1
            jobs.append((now + ms, seq, action))
        }
    }

    /// `advance(by:)` one action at a time, awaiting `settle` after each (the writer's queue): an action's own retry
    /// is scheduled from the clock at its due time, never from a later one, so a simulation replays exactly.
    func advance(by ms: Int64, settle: @Sendable () async -> Void) async {
        let target = lock.withLock { now + ms }
        while true {
            let job: (@Sendable () -> Void)? = lock.withLock {
                guard let i = jobs.indices.filter({ jobs[$0].due <= target })
                    .min(by: { (jobs[$0].due, jobs[$0].seq) < (jobs[$1].due, jobs[$1].seq) })
                else { return nil }
                let j = jobs.remove(at: i)
                now = max(now, j.due)
                return j.action
            }
            guard let job else { break }
            job()
            await settle()
        }
        lock.withLock { now = max(now, target) }
    }

    /// Moves the clock by `ms`, running (in order) every action due by then.
    func advance(by ms: Int64) {
        let target = lock.withLock { now + ms }
        while true {
            let job: (@Sendable () -> Void)? = lock.withLock {
                guard let i = jobs.indices.filter({ jobs[$0].due <= target })
                    .min(by: { (jobs[$0].due, jobs[$0].seq) < (jobs[$1].due, jobs[$1].seq) })
                else { return nil }
                let j = jobs.remove(at: i)
                now = max(now, j.due)
                return j.action
            }
            guard let job else { break }
            job()
        }
        lock.withLock { now = max(now, target) }
    }
}
