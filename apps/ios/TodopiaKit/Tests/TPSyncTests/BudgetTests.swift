// Port of apps/android/sync/src/test/kotlin/com/todopia/sync/BudgetTest.kt (the idea of
// web/src/lib/sync/engine.budget.test.ts): loose budgets that print the timings and fail only on a regression by an
// order of magnitude, never on a slow machine; plus the cost of one `mutate` on a store of 10 000 tasks.
import Foundation
import Testing
@testable import TPSync
import TPProto

@MainActor
struct BudgetTests {
    // An order-of-magnitude bound, not the spec's budget (that is measured in release on the host: ~23 ms). A debug build
    // under the simulator decodes Protobuf several times slower than on the host, so its bound is wider.
    #if targetEnvironment(simulator)
    private let limit: Duration = .seconds(10)
    #else
    private let limit: Duration = .seconds(3)
    #endif

    private static func ms(_ d: Duration) -> Double {
        Double(d.components.seconds) * 1000 + Double(d.components.attoseconds) / 1e15
    }

    private static let tasks: [PbTask] = (0..<10_000).map { i in
        var t = task(String(format: "t%05d", i), "task \(i)")
        t.descriptionMd = String(repeating: "some words ", count: 10)
        t.sortKey = "a\(i)"
        return t
    }

    /// A database holding the 10 000 tasks at cursor 10, with the stored kind set (no bootstrap needed).
    private func seeded(_ dir: TempDir) async -> String {
        let file = dir.file("tp.db")
        let seed = SqlitePersistence(path: file)
        seed.queue(.replaceWorkspace(workspaceID: WS, rows: Self.tasks.map(Row.task), cursor: 10))
        seed.queue(.putMeta(key: Meta.kinds(WS), value: Kind.snapshotShape))
        await seed.close()
        return file
    }

    @Test func hydrate10000TasksFromSqliteAndRebase1000DeltasOverPendingEdits() async throws {
        let dir = try TempDir("tp-budget")
        defer { dir.remove() }
        let r = Rig(file: await seeded(dir))
        let clock = ContinuousClock()
        let hydrate = try await clock.measure { try await r.engine.hydrate() }
        #expect(r.engine.tasks.count == 10_000)

        r.engine.start()
        await r.run()
        await r.handshake()
        try r.engine.mutate((0..<1_000).map { update(Self.tasks[$0].id, String(format: "m%04d", $0), "edited \($0)") })
        let deltas = await clock.measure {
            for i in 0..<1_000 {
                var row = Self.tasks[i]
                row.priority = 3
                await r.delta(10 + UInt64(i), 11 + UInt64(i), change(11 + UInt64(i), row))
            }
        }
        #expect(r.engine.tasks[Self.tasks[999].id]?.title == "edited 999")
        #expect(r.engine.tasks[Self.tasks[999].id]?.priority == 3)
        print(String(
            format: "budget: hydrate 10 000 tasks %.1f ms; 1 000 deltas over 1 000 pending edits %.1f ms",
            Self.ms(hydrate), Self.ms(deltas)
        ))
        #expect(hydrate < limit, "hydrate took \(hydrate)")
        #expect(deltas < limit, "1 000 deltas took \(deltas)")
        await r.finish()
        await r.persistence.close()
    }

    /// One `mutate` (validate, outbox, rebase of the entity, change report, status, persistence queue) on a store of
    /// 10 000 tasks, with a reader holding nothing across it: no full copy of a visible map (that alone would cost
    /// milliseconds per call at this size).
    @Test func oneMutateOnAStoreOf10000Tasks() async throws {
        let dir = try TempDir("tp-budget")
        defer { dir.remove() }
        let r = Rig(file: await seeded(dir))
        try await r.engine.hydrate()
        let clock = ContinuousClock()
        let n = 2_000
        var worst: Duration = .zero
        let total = try clock.measure {
            for i in 0..<n {
                let m = update(Self.tasks[i % Self.tasks.count].id, String(format: "x%05d", i), "edit \(i)")
                let one = try clock.measure { try r.engine.mutate([m]) }
                worst = max(worst, one)
            }
        }
        #expect(r.engine.pending == n)
        let mean = Self.ms(total) / Double(n)
        print(String(
            format: "budget: one mutate on 10 000 tasks: mean %.3f ms, worst %.3f ms (%d calls, outbox up to %d)",
            mean, Self.ms(worst), n, n
        ))
        #expect(mean < 1.0, "a mutate took \(mean) ms on average")
        await r.persistence.close()
    }
}
