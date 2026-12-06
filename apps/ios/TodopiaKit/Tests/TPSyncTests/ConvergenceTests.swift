// Port of apps/android/sync/src/test/kotlin/com/todopia/sync/ConvergenceTest.kt (the convergence property of
// web/test/sync-e2e/convergence.test.ts and server/internal/sync/convergence_integration_test.go), against the
// in-process FakeServer: N engines issue random mutations over lists, tasks, tags and links (create, update, move,
// delete, restore, batch purge, row purge, settings) while links break, connects fail, the HTTP fallback takes over, the
// server resets cursors, deliveries interleave at random, engines restart from SQLite, processes are killed with writes
// still queued and disks fail for a while (review finding 9). Afterwards every engine's visible state equals the
// server's, and so does every engine rebooted from its database alone. Seeded and reproducible: a failure names its seed
// (TP_SEED=<seed> replays one; TP_SEEDS=<n> runs seeds 1...n, default 250).
import Foundation
import Testing
@testable import TPSync
import TPCore
import TPProto

/// Deterministic, time-ordered UUIDv7s from a seeded random (so a seed replays exactly).
struct TestIds {
    private var rnd: SeededRandom
    private var ms: UInt64 = 1_700_000_000_000

    init(_ rnd: SeededRandom) { self.rnd = rnd }

    mutating func next() -> String {
        ms += 1
        let a = UInt64(rnd.int(0x1000))
        let b = UInt64(0x8000 | rnd.int(0x4000))
        let c = rnd.next() & 0xffff_ffff_ffff
        return String(format: "%08llx-%04llx-7%03llx-%04llx-%012llx", ms >> 16, ms & 0xffff, a, b, c)
    }
}

private let linkNamespace = "b22bf3e1-46d9-4d64-85c8-2ba2376bf4b2"

/// Write errors of a client's persistence (`onError` runs on the writer's queue).
// @unchecked Sendable: `items` is guarded by `lock`.
private final class WriteErrors: @unchecked Sendable {
    private let lock = NSLock()
    private var items: [String] = []

    func add(_ s: String) { lock.withLock { items.append(s) } }

    var all: [String] { lock.withLock { items } }
}

@MainActor
private final class Client {
    let name: String
    let file: String
    var persistence: SqlitePersistence?
    /// The writer's coalescing and retry delays, on the simulation's time: a write happens only when time passes.
    var timer: ManualWriteTimer?
    var engine: Engine?
    var log: [String] = []
    var tokens: [ListenerToken] = []
    let errors = WriteErrors()

    init(name: String, file: String) {
        self.name = name
        self.file = file
    }

    var e: Engine {
        guard let engine else { preconditionFailure("\(name) not booted") }
        return engine
    }
}

@MainActor
struct ConvergenceTests {
    /// What the runs exercised (printed, so a generator that stops reaching a path is visible).
    private final class Stats {
        var counts: [String: Int] = [:]

        func count(_ key: String, _ n: Int = 1) { counts[key, default: 0] += n }
    }

    @Test(.timeLimit(.minutes(20)))
    func everyEngineConvergesOnTheServerState() async throws {
        let env = ProcessInfo.processInfo.environment
        let seeds: [UInt64]
        if let only = env["TP_SEED"].flatMap(UInt64.init) {
            seeds = [only]
        } else {
            seeds = Array(1...(env["TP_SEEDS"].flatMap(UInt64.init) ?? 250))
        }
        let stats = Stats()
        let started = ContinuousClock.now
        for seed in seeds {
            let dir = try TempDir("tp-conv")
            defer { dir.remove() }
            if let failure = try await simulate(seed: seed, n: 3 + Int(seed % 2), steps: 600, dir: dir, stats: stats) {
                Issue.record("convergence failed for seed \(seed) (TP_SEED=\(seed) replays it):\n\(failure)")
                return
            }
        }
        let summary = stats.counts.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined(separator: ", ")
        print("convergence: \(seeds.count) seeds in \(ContinuousClock.now - started); \(summary)")
    }

    /// One seeded run; nil when every engine converged, else the problems and the history of the first ids in them.
    private func simulate(seed: UInt64, n: Int, steps: Int, dir: TempDir, stats: Stats) async throws -> String? {
        var rnd = SeededRandom(seed)
        var ids = TestIds(SeededRandom(seed &* 31 &+ 7))
        let server = FakeServer()
        let scheduler = VirtualScheduler()
        let nets = (0..<n).map { SimNet(server: server, seed: seed &* 17 &+ UInt64($0)) }
        let cs = (0..<n).map { Client(name: "engine\($0)", file: dir.file("c\($0).db")) }

        func boot(_ i: Int, start: Bool = true) {
            let c = cs[i]
            let errors = c.errors
            let timer = ManualWriteTimer()
            let p = SqlitePersistence(path: c.file, timer: timer, onError: { e in
                let text = "\(e)"
                if !text.contains("(injected)") { errors.add(text) } // an injected disk failure is the weather
            })
            let random = RandomBox(seed &* 101 &+ UInt64(i))
            let e = Engine(
                config: EngineConfig(baseURL: "https://tp.test", workspaceID: WS, userID: USER) { "token" },
                persistence: p,
                network: nets[i].network,
                scheduler: scheduler,
                random: { random.double() }
            )
            c.tokens = [e.addRejectListener { [unowned c] r in
                stats.count("rejects")
                c.log.append("reject \(r.code) \(r.mutation.op) \(r.mutation.id) all")
            }]
            c.persistence = p
            c.timer = timer
            c.engine = e
            if start { e.start() }
        }

        /// Time passes for the writers too: each runs its coalesced writes and retries due by then, one at a time.
        func tickWriters(_ ms: Int64) async {
            for c in cs {
                guard let timer = c.timer, let p = c.persistence else { continue }
                await timer.advance(by: ms) { await p.idle() }
            }
        }

        /// Kotlin's `runCurrent`: the hydrates that `start` began, then every action due now.
        func runCurrent() async {
            for c in cs { await c.engine?.awaitStarting() }
            scheduler.runCurrent()
        }

        func settle() async {
            await runCurrent()
            for net in nets { net.openPending() }
            await runCurrent()
        }

        for i in 0..<n { boot(i) }
        await runCurrent()
        var problems: [String] = []

        for step in 0..<steps {
            let i = rnd.int(n)
            let c = cs[i]
            let net = nets[i]
            switch rnd.int(100) {
            case 0...34:
                let ms = try generate(c.e, &rnd, &ids)
                if !ms.isEmpty, c.e.isHydrated {
                    for m in ms {
                        c.log.append(
                            "#\(step) \(m.op) \(m.entity) \(m.id) \(m.mask.paths) mut=\(m.clientMutID) "
                                + "\(m.taskTag.taskID) \(m.task.parentTaskID) b=\(m.trashBatchID)"
                        )
                    }
                    try c.e.mutate(ms)
                    stats.count("mutations", ms.count)
                }
            case 35...54:
                if let l = rnd.pick(net.live()) { l.deliverToServer(1 + rnd.int(3)) }
            case 55...79:
                if let l = rnd.pick(net.live()) { l.deliverToClient(1 + rnd.int(4)) }
            case 80...83:
                rnd.pick(net.live())?.kill()
            case 84...85:
                net.failConnects = 1 + rnd.int(4)
            case 86:
                net.httpDown.toggle() // enough to reach the HTTP fallback
            case 87:
                if rnd.int(4) == 0 { server.resetBelow = server.lastSyncID } // prune the change log
            case 88:
                // Restart: a graceful stop (the outbox and the cursor are on disk), then a fresh engine.
                c.log.append("#\(step) restart all")
                stats.count("restarts")
                c.e.stop()
                await runCurrent()
                await c.persistence?.close()
                for l in net.links { l.kill() }
                boot(i)
            case 89:
                c.e.onConnectivity(rnd.bool())
            case 90:
                // A crash: the process dies with writes still queued (no stop, no flush, no close), then starts again.
                c.log.append("#\(step) kill all")
                stats.count("kills")
                let inMemory = c.e.syncState.outbox.all().map(\.clientMutID)
                let queued = Set(c.persistence?.queuedOutboxIDs ?? [])
                weak let dead = c.engine
                c.engine = nil
                c.tokens = []
                c.persistence = nil // its queued writes die with it
                c.timer = nil
                if dead != nil { problems.append("\(c.name): #\(step) a dropped engine is still alive") }
                for l in net.links { l.kill() }
                boot(i)
                await runCurrent()
                // An unsent edit may be lost only in the window of writes still queued (review finding 1).
                let stored = Set(c.e.syncState.outbox.all().map(\.clientMutID))
                for id in inMemory where !stored.contains(id) && !queued.contains(id) {
                    problems.append("\(c.name): #\(step) unsent mutation \(id) neither on disk nor queued at the kill")
                }
            case 91:
                // The disk fails for a while (full, busy), all writes or those of rows only, and recovers.
                let fault: SqlitePersistence.WriteFault = [.none, .none, .every, .rows][rnd.int(4)]
                c.log.append("#\(step) write fault \(fault) all")
                stats.count("write fault \(fault)")
                c.persistence?.setWriteFault(fault)
            default:
                let ms = Int64(rnd.int(in: 1...2_999))
                scheduler.advance(by: ms)
                await tickWriters(ms)
            }
            await settle()
            for net2 in nets { net2.prune() }
        }

        /// Every frame arrives and time passes until every engine equals the server (or the rounds run out).
        func converge() async -> [String] {
            var left: [String] = []
            for _ in 0..<300 {
                for _ in 0..<4 {
                    for net in nets {
                        for l in net.live() {
                            l.deliverToServer()
                            await runCurrent()
                            l.deliverToClient()
                            await runCurrent()
                        }
                    }
                    await settle()
                }
                left = cs.flatMap { diff($0, server) }
                if left.isEmpty { break }
                scheduler.advance(by: 1_000)
                await tickWriters(1_000)
                await settle()
                for net in nets { net.prune() }
            }
            return left
        }

        // Heal: the network and the disks work again and every frame arrives.
        for net in nets {
            net.failConnects = 0
            net.httpDown = false
        }
        server.resetBelow = 0
        for c in cs {
            c.persistence?.setWriteFault(.none)
            c.e.onConnectivity(true)
        }
        problems += await converge()

        // Reboot every engine from its database alone: what memory hid must show now. A graceful close, then a
        // hydrate with no network: a stored cursor must be the server's and its rows the server's rows, and every
        // delivered mutation must be gone from the stored outbox. Then online again, converging once more.
        if problems.isEmpty {
            for c in cs {
                c.e.stop()
                await runCurrent()
                await c.persistence?.close()
            }
            for net in nets { for l in net.links { l.kill() } }
            for i in 0..<n {
                let c = cs[i]
                c.log.append("#end reboot all")
                boot(i, start: false)
                try await c.e.hydrate()
                let st = c.e.syncState
                if c.e.pending != 0 { problems.append("\(c.name): rebooted with \(c.e.pending) delivered mutations stored") }
                if st.needsBootstrap {
                    stats.count("reboot bootstraps") // a dropped batch deleted the cursor: it starts over
                } else if st.cursor != server.lastSyncID {
                    problems.append("\(c.name): rebooted at stored cursor \(st.cursor), the server is at \(server.lastSyncID)")
                } else {
                    problems += dataDiff(c, server).map { "rebooted offline: \($0)" }
                }
                c.e.start()
            }
            await runCurrent()
            problems += await converge().map { "rebooted: \($0)" }
        }
        for c in cs {
            for e in c.errors.all { problems.append("\(c.name): write failed: \(e)") }
        }
        if !problems.isEmpty {
            let report = problems.prefix(20).joined(separator: "\n") + "\n" + dump(problems, cs, server)
            for c in cs { c.e.stop() }
            return report
        }
        stats.count("changes", server.log.count)
        for op in [PbOp.create, .update, .delete, .restore, .purge] {
            stats.count("\(op)", server.log.count { $0.op == op })
        }
        for net in nets {
            stats.count("bootstraps", net.http.requests.count { $0.url.contains("/sync/bootstrap") })
            stats.count("http pulls", net.http.requests.count { $0.url.contains("/sync/pull") })
            stats.count("http pushes", net.http.requests.count { $0.url.contains("/sync/push") })
            stats.count("sockets", net.sockets.sockets.count)
        }
        for c in cs {
            c.e.stop()
            await runCurrent()
            await c.persistence?.close()
        }
        return nil
    }

    /// The history of the first ids in `problems`: the server's changes and every client's log and state.
    private func dump(_ problems: [String], _ cs: [Client], _ server: FakeServer) -> String {
        let uuid = /[0-9a-f]{8}-[0-9a-f-]{27}/
        var seen: [String] = []
        for p in problems {
            if let m = p.firstMatch(of: uuid), !seen.contains(String(m.output)) { seen.append(String(m.output)) }
            if seen.count == 3 { break }
        }
        return seen.map { id in
            let changes = server.log.filter { $0.entityID == id || "\($0)".contains(id) }
                .map { "\($0.syncID) \($0.op) \($0.entity) \($0.entityID) cm=\($0.clientMutID)" }
                .joined(separator: "\n  ")
            let clients = cs.map { c in
                let st = c.e.syncState
                let confirmed = Kind.allCases.contains { st.store($0).hasConfirmed(id) }
                return " \(c.name): cursor=\(st.cursor) confirmed=\(confirmed) outbox=\(st.outbox.count) "
                    + "acked=\(st.ackedCount)\n   "
                    + c.log.filter { $0.contains(id) || $0.contains(" all") }.joined(separator: "\n   ")
            }.joined(separator: "\n")
            return "== \(id)\n server: \(changes)\n\(clients)"
        }.joined(separator: "\n")
    }

    private func diff(_ c: Client, _ server: FakeServer) -> [String] {
        let e = c.e
        var out: [String] = []
        if e.status != .synced { out.append("\(c.name): status \(e.status)") }
        if e.pending != 0 { out.append("\(c.name): \(e.pending) pending") }
        return out + dataDiff(c, server)
    }

    /// The visible rows against the server's tables.
    private func dataDiff(_ c: Client, _ server: FakeServer) -> [String] {
        let e = c.e
        var out: [String] = []
        func cmp(_ kind: Kind, _ mine: [String: Row]) {
            let srv = server.table(kind)
            for (id, row) in mine.sorted(by: { $0.key < $1.key }) {
                if let o = srv[id] {
                    if o != row { out.append("\(c.name): \(kind) \(id) differs: \(row) vs server \(o)") }
                } else {
                    out.append("\(c.name): \(kind) \(id) not on server")
                }
            }
            for id in srv.keys.sorted() where mine[id] == nil { out.append("\(c.name): \(kind) \(id) missing") }
        }
        cmp(.list, e.lists.mapValues(Row.list))
        cmp(.task, e.tasks.mapValues(Row.task))
        cmp(.tag, e.tags.mapValues(Row.tag))
        cmp(.taskTag, e.taskTags.mapValues(Row.taskTag))
        if e.settings.map(Row.userSettings) != server.table(.userSettings)[SETTINGS] {
            out.append("\(c.name): settings differ")
        }
        return out
    }

    // MARK: random mutations (from what the engine shows, like a user)

    private func generate(_ e: Engine, _ rnd: inout SeededRandom, _ ids: inout TestIds) throws -> [PbMutation] {
        let lists = e.lists.values.sorted { $0.id < $1.id }
        let tasks = e.tasks.values.sorted { $0.id < $1.id }
        let tags = e.tags.values.sorted { $0.id < $1.id }
        let links = e.taskTags.values.sorted { $0.id < $1.id }
        let liveLists = lists.filter { !$0.hasDeletedAt }
        let liveTasks = tasks.filter { !$0.hasDeletedAt }
        let liveTags = tags.filter { !$0.hasDeletedAt }
        let trashedRows: [Row] = (lists.filter(\.hasDeletedAt).map(Row.list) + tasks.filter(\.hasDeletedAt).map(Row.task)
            + tags.filter(\.hasDeletedAt).map(Row.tag)).sorted { $0.id < $1.id }
        func word(_ rnd: inout SeededRandom) -> String { "w\(rnd.int(1000))" }
        func m(
            _ ids: inout TestIds,
            _ op: PbOp,
            _ entity: PbEntityKind,
            _ id: String,
            _ patch: Row? = nil,
            _ paths: [String]? = nil,
            batch: String = ""
        ) -> PbMutation {
            mut(ids.next(), op, id, patch, paths, batch: batch, entity: entity)
        }
        let customLists = liveLists.filter { $0.kind != .inbox }
        switch rnd.int(20) {
        case 0:
            let id = ids.next()
            let parent = rnd.bool() ? (rnd.pick(customLists)?.id ?? "") : ""
            let name = word(&rnd)
            let l = PbList.with {
                $0.id = id
                $0.name = name
                $0.parentID = parent
                $0.color = "red"
                $0.sortKey = "V"
                $0.kind = .custom
            }
            return [m(&ids, .create, .list, id, .list(l), ["name", "parent_id", "color", "emoji", "sort_key", "kind"])]
        case 1, 2, 3:
            guard let l = rnd.pick(liveLists) else { return [] }
            let parent = rnd.int(3) == 0 ? (rnd.pick(liveTasks.filter { $0.listID == l.id })?.id ?? "") : ""
            let id = ids.next()
            let title = word(&rnd)
            let t = PbTask.with {
                $0.id = id
                $0.listID = l.id
                $0.parentTaskID = parent
                $0.title = title
                $0.status = .todo
                $0.sortKey = "V"
            }
            let create = m(&ids, .create, .task, id, .task(t),
                ["list_id", "parent_task_id", "title", "status", "priority", "schedule_kind", "sort_key"])
            if let g = rnd.pick(liveTags), rnd.int(3) == 0 {
                let link = try Ids.uuidv5(namespace: linkNamespace, name: try Ids.bytes(id) + Ids.bytes(g.id))
                let tt = PbTaskTag.with {
                    $0.id = link
                    $0.taskID = id
                    $0.tagID = g.id
                }
                return [create, m(&ids, .create, .taskTag, link, .taskTag(tt), ["task_id", "tag_id"])]
            }
            return [create]
        case 4:
            let id = ids.next()
            let name = word(&rnd)
            let g = PbTag.with {
                $0.id = id
                $0.name = name
                $0.color = "blue"
                $0.sortKey = "V"
            }
            return [m(&ids, .create, .tag, id, .tag(g), ["name", "color", "sort_key"])]
        case 5:
            guard let t = rnd.pick(liveTasks), let g = rnd.pick(liveTags) else { return [] }
            let link = try Ids.uuidv5(namespace: linkNamespace, name: try Ids.bytes(t.id) + Ids.bytes(g.id))
            let tt = PbTaskTag.with {
                $0.id = link
                $0.taskID = t.id
                $0.tagID = g.id
            }
            return [m(&ids, .create, .taskTag, link, .taskTag(tt), ["task_id", "tag_id"])]
        case 6:
            guard let l = rnd.pick(links) else { return [] }
            return [m(&ids, .purge, .taskTag, l.id)]
        case 7, 8, 9:
            // Sometimes a trashed task: the server answers DELETED and the edit rolls back.
            guard let t = rnd.pick(rnd.int(8) == 0 ? tasks : liveTasks) else { return [] }
            let all = ["title", "priority", "status", "description_md", "sort_key"]
            var paths: [String] = []
            for p in all where rnd.bool() { paths.append(p) }
            if paths.isEmpty { paths = ["title"] }
            let status: PbTaskStatus = [.todo, .done, .wontDo, .backlog][rnd.int(4)]
            let title = word(&rnd)
            let priority = UInt32(rnd.int(4))
            let description = word(&rnd)
            let sortKey = "V\(1 + rnd.int(9))"
            let patch = PbTask.with {
                $0.title = title
                $0.priority = priority
                $0.status = status
                $0.descriptionMd = description
                $0.sortKey = sortKey
            }
            return [m(&ids, .update, .task, t.id, .task(patch), paths)]
        case 10:
            guard let t = rnd.pick(liveTasks.filter { $0.parentTaskID.isEmpty }), let to = rnd.pick(liveLists) else {
                return []
            }
            let patch = PbTask.with {
                $0.listID = to.id
                $0.sortKey = "W"
            }
            return [m(&ids, .update, .task, t.id, .task(patch), ["list_id", "sort_key"])]
        case 11:
            guard let l = rnd.pick(customLists) else { return [] }
            let name = word(&rnd)
            let path = rnd.bool() ? "name" : "color"
            let patch = PbList.with {
                $0.name = name
                $0.color = "green"
            }
            return [m(&ids, .update, .list, l.id, .list(patch), [path])]
        case 12:
            guard let g = rnd.pick(liveTags) else { return [] }
            let name = word(&rnd)
            return [m(&ids, .update, .tag, g.id, .tag(PbTag.with { $0.name = name }), ["name"])]
        case 13:
            guard let s = e.settings else { return [] }
            var paths: [String] = []
            for p in ["week_start", "title_case", "motto"] where rnd.bool() { paths.append(p) }
            if paths.isEmpty { paths = ["motto"] }
            let week = UInt32(rnd.int(7))
            let titleCase = rnd.bool()
            let motto = word(&rnd)
            let patch = PbUserSettings.with {
                $0.weekStart = week
                $0.titleCase = titleCase
                $0.motto = motto
            }
            return [m(&ids, .update, .userSettings, s.id, .userSettings(patch), paths)]
        case 14, 15:
            let pools: [[Row]] = [customLists.map(Row.list), liveTasks.map(Row.task), liveTags.map(Row.tag)]
                .filter { !$0.isEmpty }
            guard let pool = rnd.pick(pools), let r = rnd.pick(pool) else { return [] }
            let batch = ids.next()
            return [m(&ids, .delete, r.kind.entity, r.id, batch: batch)]
        case 16, 17:
            guard let r = rnd.pick(trashedRows) else { return [] }
            return [m(&ids, .restore, r.kind.entity, r.id, batch: r.batch)]
        case 18:
            guard let r = rnd.pick(trashedRows) else { return [] }
            return [m(&ids, .purge, r.kind.entity, r.id, batch: r.batch)]
        default:
            // A per-row purge (the undo of a create): a leaf task or a tag; HAS_CHILDREN otherwise.
            let pool: [Row] = rnd.bool() ? liveTasks.map(Row.task) : liveTags.map(Row.tag)
            guard let r = rnd.pick(pool) else { return [] }
            return [m(&ids, .purge, r.kind.entity, r.id)]
        }
    }
}
