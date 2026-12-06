// Port of apps/android/app/src/main/kotlin/com/todopia/app/wiring/PlannerSession.kt: one signed-in account's engine
// over its SQLite journal and its transport, the model's reader and the command runner (`planner`), the undo surface
// (`commands`), the session's reminders, the revisions the screens observe, the sync status, the launch path (hydrate
// off the main actor, then connect), the scene's foreground / background, and the widgets' and notifications' done
// toggle (`setDone`). The snapshot the screens read per frame is a later round's.
import Foundation
public import Observation
public import TPAuth
public import TPComponents
import os
import TPCore
import TPProto
public import TPSync
public import TPCommands
import TPDesign
import TPModel
public import TPReminders

/// What a session tells the shell (main actor).
@MainActor
struct SessionEvents {
    /// The engine halted on a 401 / close 4401: the account's session is gone.
    var sessionLost: @MainActor () -> Void = {}
    /// The link reached `.synced` (Android writes the reminder zone then).
    var synced: @MainActor (PlannerSession) -> Void = { _ in }
    /// The signed-in user's settings row changed (also once after hydrate); nil until a bootstrap delivered it.
    var settingsChanged: @MainActor (PbUserSettings?) -> Void = { _ in }
    /// The store is hydrated and the engine started: the drains may run.
    var ready: @MainActor (PlannerSession) -> Void = { _ in }
    /// The stored rows could not be read.
    var hydrateFailed: @MainActor (PlannerSession, any Error) -> Void = { _, _ in }
}

/// One signed-in account's planner. Main actor only. Made by `AppShell` when an account signs in; closed on sign-out,
/// on another user's sign-in and when its database proves unreadable. The UI comes up with it at once: the store is
/// empty until `isHydrated` (a few milliseconds of a background read), then fills in one change.
@Observable
@MainActor
public final class PlannerSession {
    /// The account the session belongs to (a new token after a lost session is signed in again by the same user).
    public private(set) var account: StoredAccount

    /// The store and its sync. Every data change goes through the command runner (`planner.runner`), never `mutate`
    /// from a feature (apps/ios/AGENTS.md invariant 2).
    @ObservationIgnored public let engine: Engine

    /// The store's revision per kind, observable: what a SwiftUI view reads to recompute when a kind changed.
    @ObservationIgnored public let revisions: StoreRevisions

    /// The sync link's state for the UI (the quiet status in the top bar, the Settings → Account "unsynced" count).
    public private(set) var status: SyncStatus = .offline
    /// Local changes the server has not acknowledged.
    public private(set) var pending = 0
    /// The store holds the device's rows (a command needs a hydrated store: `mutate` refuses before).
    public private(set) var isHydrated = false

    /// The features' planner: the model's reader over the engine (with its secondary indexes), the command runner whose
    /// sink is `engine.mutate`, the revisions, the clock and the device environment.
    @ObservationIgnored public let planner: PlannerContext

    /// The undo surface: the snackbar after a step, "Couldn't do that", a reject's notice; undo / redo for the keys and
    /// shake. Mounted once at the shell's root (`undoSurface`).
    @ObservationIgnored public let commands: CommandHost

    /// The session's local reminders (made by the shell once the session exists; stopped when it ends).
    @ObservationIgnored public internal(set) var reminders: Reminders?
    /// The reminders' host (they hold it weakly).
    @ObservationIgnored var reminderHost: ShellReminderHost?
    /// The session's screens (the Tasks model, the search index, the calendar's memo), made by the shell with it.
    @ObservationIgnored public internal(set) var screens: SessionScreens?
    /// The widgets' snapshot writer (nil without an App Group), started once the session is ready.
    @ObservationIgnored var widgets: SessionWidgets?

    /// Which panel the Tasks screen shows (commands read it: a new task in the backlog is a backlog task).
    @ObservationIgnored public var panel: Panel = .lists
    /// The sidebar's device preference: scheduled tasks stay on the calendar, out of the lists (Android's default).
    @ObservationIgnored public var hideScheduled = true

    @ObservationIgnored private let link: SessionNetwork
    @ObservationIgnored private let events: SessionEvents
    @ObservationIgnored private var tokens: [ListenerToken] = []
    @ObservationIgnored private var hydration: Task<Void, Never>?
    @ObservationIgnored private var foreground: Bool
    @ObservationIgnored private var closed = false
    @ObservationIgnored private var hydrateInterval: OSSignpostIntervalState?

    /// - Parameters:
    ///   - token: the bearer of the signed-in session, read before every request (the account controller keeps it).
    ///   - foreground: whether the app is on screen now (a background launch pauses the link once idle).
    init(
        account: StoredAccount,
        serverURL: URL,
        persistence: any Persistence,
        link: SessionNetwork,
        scheduler: any SyncScheduler,
        connectivity: (any Connectivity)?,
        token: @escaping @Sendable () -> String?,
        foreground: Bool,
        events: SessionEvents
    ) {
        self.account = account
        self.link = link
        self.events = events
        self.foreground = foreground
        let base = serverURL.absoluteString.hasSuffix("/")
            ? String(serverURL.absoluteString.dropLast()) : serverURL.absoluteString
        engine = Engine(
            config: EngineConfig(baseURL: base, workspaceID: account.workspaceId, userID: account.userId, token: token),
            persistence: persistence,
            network: link.network,
            scheduler: scheduler,
            connectivity: connectivity
        )
        revisions = StoreRevisions(store: engine)
        let engine = engine
        let reader = StorePlannerReader(engine)
        let clock = SystemClock()
        var environment: () -> CommandEnvironment = {
            CommandEnvironment(zone: .current, locale: .current, themeScheme: PlannerSession.themeScheme)
        }
        let runner = Runner(
            sink: { mutations throws(MutationError) in try engine.mutate(mutations) },
            reader: { reader },
            rejections: { engine.addRejectListener($0) },
            clock: clock,
            environment: { environment() }
        )
        planner = PlannerContext(
            reader: reader, runner: runner, revisions: revisions, clock: clock, environment: { environment() }
        )
        commands = CommandHost(runner: runner, rejections: { engine.addRejectListener($0) })
        environment = { [weak self] in
            CommandEnvironment(
                zone: .current,
                locale: .current,
                themeScheme: PlannerSession.themeScheme,
                panel: self?.panel ?? .lists,
                hideScheduled: self?.hideScheduled ?? true
            )
        }
        tokens.append(engine.addSyncListener { [weak self] _ in self?.syncChanged() })
        tokens.append(engine.addListener { [weak self] change in
            guard let self, !change[.userSettings].isEmpty else { return }
            self.events.settingsChanged(self.engine.settings)
        })
    }

    /// Light or dark for a theme id (`settings.theme*` picks), from TPDesign's catalog; nil for an unknown id.
    nonisolated static func themeScheme(_ id: String) -> TPModel.ThemeScheme? {
        guard let theme = ThemeID(rawValue: id) else { return nil }
        return theme.scheme == .dark ? .dark : .light
    }

    /// The launch path: the store is read and decoded off the main actor and swapped in (`Engine.hydrate`), then the
    /// link starts. Returns at once.
    func open(after previous: Task<Void, Never>? = nil) {
        guard hydration == nil, !closed else { return }
        hydrateInterval = Startup.signposter.beginInterval(Startup.hydrate)
        hydration = Task { [weak self] in
            await previous?.value // the same database's previous session releases it first
            // Closed or wiped while waiting: opening the database now would leave a connection nothing closes.
            guard let self, !self.closed else { return }
            await self.hydrate()
        }
    }

    private func hydrate() async {
        do {
            try await engine.hydrate()
        } catch {
            endHydrateInterval()
            if !closed { events.hydrateFailed(self, error) }
            return
        }
        endHydrateInterval()
        if closed { return }
        isHydrated = true
        events.settingsChanged(engine.settings)
        engine.setForeground(foreground)
        engine.start()
        events.ready(self)
    }

    private func endHydrateInterval() {
        if let state = hydrateInterval { Startup.signposter.endInterval(Startup.hydrate, state) }
        hydrateInterval = nil
    }

    /// Waits for the launch path's hydrate (done or failed).
    public func awaitHydrated() async { await hydration?.value }

    /// The session ended (closed or wiped): nothing may run a command through it any more.
    var isClosed: Bool { closed }

    /// The store holds the account's data: hydrated, and bootstrapped at least once (the Inbox exists). A hydrated
    /// store of a fresh sign-in is empty until its first bootstrap arrives: a captured task has no Inbox to go to, and
    /// every widget action would read as a task that is gone.
    var hasData: Bool {
        isHydrated && !closed && planner.reader.lists.values.contains { $0.kind == .inbox }
    }

    /// A widget's checkbox or a notification's Complete (Android's `setDone`): completes or reopens the task unless it
    /// already is in that state (a stale widget, a redelivered queue entry). Returns the task that now shows the state —
    /// the closed copy an occurrence's completion made, else `taskId` — or nil when nothing ran (the task gone, the
    /// occurrence stale).
    ///
    /// An occurrence (`occurrence`, `YYYY-MM-DD`) of a series is open while it is still one of the series' occurrences:
    /// completing it runs only then (Android runs `task.toggleDone` and lets the command refuse a stale one; here the
    /// state is checked first, since the same command on a closed series would reopen it). A closed occurrence is its
    /// own copy, which a reopen names by its id, so a reopen of an occurrence has nothing to do.
    ///
    /// A series that repeats after completion stays open when completed (its schedule moves on), so the state check
    /// cannot tell a stale Complete from a new one: `anchor` (`YYYY-MM-DD`, the day the task was on when the action was
    /// taken) runs it only while the series' current schedule still starts on that day. A notification's anchor is the
    /// series' own day (its floating date, or its start in the task's zone), a widget's the device-zone day: either
    /// matches. Without an anchor (an entry written before the field) the state check alone decides.
    @discardableResult
    func setDone(taskId: String, occurrence: String?, done: Bool, anchor: String? = nil) -> String? {
        guard isHydrated, !closed, let task = planner.reader.tasks[taskId] else { return nil }
        if let anchor, !task.rrule.isEmpty, !Self.startDays(task).contains(anchor) { return nil }
        if let occurrence {
            let open = !task.isClosed && isOccurrence(task, occurrence)
            guard open else { return nil }
            if !done { return taskId }
        } else if task.isClosed == done {
            return taskId
        }
        switch planner.run(TaskCloseCommands.toggleDone, Subject(taskId, occurrence: occurrence)) {
        case .ran(let info):
            if case .closed(let c)? = info, let copy = c.select { return copy }
            return taskId
        case .unavailable, .effect, .failed:
            return nil // a failure was reported by the runner (and its listeners said so)
        }
    }

    /// The days (`YYYY-MM-DD`) `task`'s schedule starts on: an all-day start date; a timed start in the task's own zone
    /// and in the device's `zone` (the same day almost always). Empty without a schedule.
    static func startDays(_ task: PbTask, zone: TimeZone = .current) -> Set<String> {
        switch scheduleOf(task) {
        case .none:
            return []
        case .allDay(let d):
            return [d.start]
        case .timed(let t):
            var days: Set<String> = [isoOfEpochDay(localDay(t.startAt, zone))]
            if let own = Zones.zone(named: t.tz) { days.insert(isoOfEpochDay(localDay(t.startAt, own))) }
            return days
        }
    }

    /// Rows in the store (the startup log's context).
    var rowCount: Int {
        engine.lists.count + engine.tasks.count + engine.tags.count + engine.taskTags.count + engine.attachments.count
    }

    /// The same user signed in again (a lost session): the new token is read by the engine on its own; restart the link.
    func resume(_ account: StoredAccount) {
        self.account = account
        if isHydrated, !closed { engine.start() }
    }

    /// The account's session was lost: the link stops, the store keeps working offline until the user signs in again.
    func halt() {
        if !closed { engine.stop() }
    }

    /// The app came to the screen (true) or left it (false). Coming back reconnects a paused link at once; leaving arms
    /// the 30 s pause, which closes the link once nothing is pending (the transport's `setForeground`, spec §5).
    func setForeground(_ foreground: Bool) {
        self.foreground = foreground
        if isHydrated, !closed { engine.setForeground(foreground) }
    }

    /// The app left the screen: everything queued reaches the disk, and what is pending is pushed while the system lets
    /// the process run (the caller holds a background-task assertion and cancels this when it expires). True when
    /// nothing is left to deliver.
    func settleInBackground(timeout: Duration) async -> Bool {
        if closed { return true }
        await engine.flush()
        guard isHydrated, engine.pending > 0, !Task.isCancelled else { return engine.pending == 0 }
        return await deliver(timeout: timeout)
    }

    /// Pushes what is pending until it is acknowledged, `timeout` passes or the calling task is cancelled; then flushes.
    /// For a background window (the refresh task, the background transition). True when everything was delivered.
    func deliver(timeout: Duration) async -> Bool {
        if closed { return true }
        let delivered: Bool
        do {
            delivered = try await engine.awaitIdle(timeout: timeout)
        } catch {
            // Only a failed hydrate throws here, and it was reported (and the session replaced) by the launch path.
            delivered = false
        }
        await engine.flush()
        return delivered
    }

    /// Ends the session: the link stops, what is queued is written and the database released.
    func close() async {
        let first = !closed
        if first { shutDown() }
        await engine.close()
        if first { link.release() }
    }

    /// Sign-out, deletion, another user: every row in memory and on disk goes, then the database is released.
    func wipe() async throws {
        let first = !closed
        if first { shutDown() }
        defer { if first { link.release() } }
        try await engine.wipe()
    }

    private func shutDown() {
        closed = true
        for t in tokens { t.cancel() }
        tokens = []
        reminders?.stop()
        widgets?.cancel()
        commands.release()
        planner.runner.close()
    }

    private func syncChanged() {
        let next = engine.status
        let previous = status
        let wasLost = previous == .sessionLost
        if status != next { status = next }
        if pending != engine.pending { pending = engine.pending }
        if next == .sessionLost, !wasLost, !closed { events.sessionLost() }
        if next == .synced, next != previous, !closed { events.synced(self) }
    }
}
