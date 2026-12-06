// The composition root (spec §4.1; the port of apps/android/app/src/main/kotlin/com/todopia/app/wiring/AppGraph.kt):
// the process-wide object graph, made once before the first scene connects. It follows the account: a signed-in
// account gets its `PlannerSession`, sign-out and deletion wipe the device, a lost session halts the link.
public import Foundation
public import Observation
public import SwiftUI
public import TPAccount
import TPAuth
public import TPCapture
import TPComponents
import TPCore
import TPDesign
import TPModel
public import TPPlatform
import TPReminders
import TPShared
import TPSync
import TPWidgets
import UIKit

/// The app's phase as the shell acts on it (SwiftUI's `ScenePhase` of the whole app).
public enum AppPhase: Equatable, Sendable {
    case active, inactive, background

    public init(_ phase: ScenePhase) {
        switch phase {
        case .active: self = .active
        case .background: self = .background
        default: self = .inactive
        }
    }
}

/// The process's objects: configuration, the error journal, the account, the theme, the navigation and the signed-in
/// session. Main actor.
@Observable
@MainActor
public final class AppShell {
    public let config: AppConfig
    @ObservationIgnored public let journal: Journal?
    /// The completion sound, one per process (its engine is built on the first sound and stops when idle).
    @ObservationIgnored let completionSound = CompletionSound()
    /// Who is signed in.
    public let account: AccountController
    public let theme: ThemeState
    /// The home-screen icon of the synced style and theme (nil without the system's alternate icons: tests, the
    /// fixture).
    @ObservationIgnored let appIcons: AppIconApplier?
    public let router: ShellRouter
    /// The signed-in account's planner; nil while signed out (and while a session cannot open: see `reopen`).
    public private(set) var session: PlannerSession?
    /// The capture screen's model while it is up.
    public private(set) var captureModel: CaptureModel?

    /// The queues drained into the session (activation, ready, capture closed, a change of the App Group directory in
    /// the foreground, refresh): the capture queue into `task.create`, the action queue into `task.toggleDone`.
    @ObservationIgnored public var drains: [any SessionDrain] = []
    /// A ＋ in a tab's top bar: the editor on a draft of the tab's context (`ShellRouter.draft(for:)`). Nil opens the
    /// capture screen instead (the task lands in Inbox through the capture queue).
    @ObservationIgnored public var newTask: (@MainActor (NewTaskContext) -> Void)?
    /// Whether the editor is open on a task (its reminder then shows no banner): the router's editor.
    @ObservationIgnored public var isEditing: (@MainActor (_ taskId: String) -> Bool)?
    /// The action drain changed tasks the widgets show: the session's widget writer rebuilds `widgets.snapshot` now.
    @ObservationIgnored public var rebuildWidgetSnapshot: (@MainActor (PlannerSession) -> Void)?
    /// The cover photos of every screen (one memory cache per process).
    @ObservationIgnored public let covers = CoverImages()
    /// The fixture of the UI tests and demos (`-tp-ui-test`): no network, no Keychain, a seeded store.
    public var isFixture: Bool { env.fixture }
    /// `UNUserNotificationCenter.current().delegate`, set by the app delegate before launch ends; forwards to the
    /// session's reminders.
    @ObservationIgnored public let notificationRelay = NotificationRelay()

    @ObservationIgnored let env: ShellEnvironment
    @ObservationIgnored private let preparedStores = PreparedStores()
    @ObservationIgnored private(set) var phase: AppPhase = .inactive
    @ObservationIgnored private var started = false
    @ObservationIgnored private var launching = true
    @ObservationIgnored private var accountStart: Task<Void, Never>?
    /// The launch's read of the stored account's database, done once it was offered (or there was none).
    @ObservationIgnored private var preparing: Task<Void, Never>?
    @ObservationIgnored private var backgroundWork: Task<Void, Never>?
    @ObservationIgnored private var drainWork: Task<Void, Never>?
    /// A drain was asked for while one ran: it runs once more (an append may have landed after its read).
    @ObservationIgnored private var drainAgain = false
    /// The App Group directory while the app is on screen (another process appended to a queue).
    @ObservationIgnored private var watcher: GroupWatcher?
    /// The last session's release of its database (a new session of the same file waits for it).
    @ObservationIgnored private var sessionClosing: Task<Void, Never>?
    /// A signed-in account whose session could not open (its directory, or a database locked before the first unlock):
    /// opened again on activation and when protected data becomes available.
    @ObservationIgnored private(set) var reopen: StoredAccount?
    /// Users whose unreadable database was already dropped in this process (once: a second failure waits for `reopen`).
    @ObservationIgnored private var recreated: Set<String> = []
    /// Users whose database got its one delayed reopen in this process (later ones wait for an activation).
    @ObservationIgnored private var retried: Set<String> = []
    @ObservationIgnored private var observers: [any NSObjectProtocol] = []
    @ObservationIgnored private var coldSession: PlannerSession?

    /// The app's shell: the live adapters, or the fixture when the process was launched with `-tp-ui-test` or
    /// `-tp-ui-test-signed-out` (the UI smoke suite, demos).
    public convenience init() {
        let arguments = ProcessInfo.processInfo.arguments
        if let mode = FixtureMode(arguments: arguments) {
            self.init(environment: .fixture(mode))
        } else {
            self.init(environment: .live())
        }
    }

    public init(environment env: ShellEnvironment) {
        self.env = env
        config = env.config
        journal = env.journal
        if let journal = env.journal { Faults.install(journal) }
        theme = ThemeState(defaults: env.defaults, systemDark: env.systemDark)
        appIcons = env.alternateIcons.map { AppIconApplier(icons: $0) }
        router = ShellRouter(defaults: env.defaults, narrowDevice: env.narrowDevice)
        let box = WeakShell()
        account = Self.makeAccount(env, box)
        if let group = env.group {
            drains = [
                CaptureQueueDrain(queue: group.captureQueue, sink: CommandCaptureSink(), assertions: env.assertions),
                ActionQueueDrain(queue: group.actionQueue, assertions: env.assertions) { session in
                    box.shell?.rebuildWidgetSnapshot?(session)
                },
            ]
            watcher = GroupWatcher(directory: group.directory, scheduler: env.scheduler) { box.shell?.queuesChanged() }
        }
        box.shell = self
        wire(account)
        newTask = { [weak self] context in
            guard let self else { return }
            let now = Date()
            self.router.openEditor(ShellRouter.draft(
                for: context, today: localToday(now: now), nowMinute: localMinute(now: now)
            ))
        }
        isEditing = { [weak self] id in self?.router.isEditing(id) ?? false }
        rebuildWidgetSnapshot = { session in session.widgets?.rebuild() }
    }

    private static func makeAccount(_ env: ShellEnvironment, _ box: WeakShell) -> AccountController {
        AccountController(
            api: AuthAPI(baseURL: env.config.serverURL, transport: env.authTransport),
            sessions: env.sessions,
            stores: env.accountStores,
            configuration: AccountConfiguration(serverURL: env.config.serverURL),
            wipeLocalData: { try await box.shell?.wipeLocalData() },
            webSession: env.webSession
        )
    }

    private func wire(_ controller: AccountController) {
        controller.onStateChange = { [weak self] state in self?.accountChanged(state) }
    }

    // MARK: - Launch

    /// The launch path (`didFinishLaunching`; a background launch too): the reinstall rule, the stored account's
    /// database read off the main actor, the account's start. Returns at once; idempotent.
    public func start() {
        guard !started else { return }
        started = true
        phase = env.inBackground() ? .background : .inactive
        observers.append(NotificationCenter.default.addObserver(
            forName: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.protectedDataBecameAvailable() }
        })
        observers.append(NotificationCenter.default.addObserver(
            forName: .NSSystemTimeZoneDidChange, object: nil, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, let session = self.session else { return }
                self.syncReminderZone(session)
            }
        })
        accountStart = Task { await launch() }
    }

    private func launch() async {
        let sessions = env.sessions
        let signOuts = env.accountStores.signOuts
        let defaults = UncheckedDefaults(env.defaults)
        let unlocked = env.protectedDataAvailable()
        do {
            try await offMain {
                try Self.forgetSessionAfterReinstall(
                    sessions: sessions, signOuts: signOuts, defaults: defaults.value, protectedDataAvailable: unlocked
                )
            }
        } catch {
            Faults.report(area: "shell.reinstall", error: error)
        }
        prepareStore()
        let interval = Startup.signposter.beginInterval(Startup.account)
        await account.start()
        Startup.signposter.endInterval(Startup.account, interval)
        launching = false
    }

    /// Waits for the launch path's account start (the state is known after it).
    func awaitLaunch() async { await accountStart?.value }

    /// Generic-password Keychain items survive an uninstall; `UserDefaults` does not. The first launch after an
    /// install (no marker) forgets a session a previous install left, so a reinstall starts signed out; the dropped
    /// token is recorded as a pending sign-out so the account's start ends it on the server. Skipped while the device
    /// is locked before its first unlock (the defaults read empty then, and the Keychain refuses). The marker is set
    /// only once the session is gone (a failure tries again at the next launch).
    nonisolated static func forgetSessionAfterReinstall(
        sessions: any SessionStore,
        signOuts: any PendingSignOutStore,
        defaults: UserDefaults,
        protectedDataAvailable: Bool
    ) throws {
        guard protectedDataAvailable else { return }
        let marker = "tp.installed"
        guard !defaults.bool(forKey: marker) else { return }
        if let left = try sessions.load() {
            do {
                try signOuts.add(PendingSignOut(kind: .this, token: left.token))
            } catch {
                // Starting signed out matters more; the token then expires on the server on its own.
                Faults.report(area: "shell.reinstall.record", error: error)
            }
            try sessions.clear()
        }
        defaults.set(true, forKey: marker)
    }

    /// Reads the stored account's database off the main actor now, while the main actor brings the UI up: the session
    /// that the account's start opens finds the rows in memory (Android's `prepareStore`).
    private func prepareStore() {
        let sessions = env.sessions
        let databases = env.databases
        let make = env.persistence
        let stores = preparedStores
        preparing = Task.detached(priority: .userInitiated) {
            let interval = Startup.signposter.beginInterval(Startup.prepare)
            defer { Startup.signposter.endInterval(Startup.prepare, interval) }
            let found: (account: StoredAccount, file: URL)?
            do {
                found = try sessions.load().map { ($0, try databases.file(userID: $0.userId)) }
            } catch {
                return // the account's start reads the session again and reports; the session's open reports the file
            }
            guard let (stored, file) = found else { return }
            let prepared = PreparedStore(userID: stored.userId, workspaceID: stored.workspaceId, db: make(file))
            if let unused = stores.offer(prepared) { await unused.close() }
        }
    }

    // MARK: - The session follows the account

    private func accountChanged(_ state: AccountState) {
        switch state {
        case .signedIn(let account): openSession(account)
        case .sessionLost: session?.halt()
        case .signedOut:
            closeSession()
            notificationRelay.detach(signedOut: true)
        case .loading: break
        }
    }

    private func openSession(_ account: StoredAccount) {
        reopen = nil
        if let current = session {
            if current.account.userId == account.userId, current.account.workspaceId == account.workspaceId {
                current.resume(account)
                return
            }
            session = nil
            release(current)
        }
        let interval = Startup.signposter.beginInterval(Startup.sessionOpen)
        defer { Startup.signposter.endInterval(Startup.sessionOpen, interval) }
        let stores = preparedStores
        let preparing = preparing
        let databases = env.databases
        let make = env.persistence
        let persistence = DeferredPersistence {
            await preparing?.value
            let claim = stores.claim(userID: account.userId, workspaceID: account.workspaceId)
            if let unused = claim.unused { await unused.close() }
            if let prepared = claim.store { return prepared }
            return make(try databases.file(userID: account.userId))
        }
        let tokens = TokenTracker(self.account.tokens)
        let next = PlannerSession(
            account: account,
            serverURL: config.serverURL,
            persistence: persistence,
            link: env.network(),
            scheduler: env.scheduler,
            connectivity: env.connectivity(),
            token: { tokens.read() },
            foreground: phase != .background,
            events: events(tokens)
        )
        attachReminders(next)
        next.commands.sound = completionSound
        next.commands.voice = { [weak self, weak next] in next.flatMap { self?.completionVoice($0) } }
        next.screens = SessionScreens(session: next, router: router, covers: covers)
        if let group = env.group {
            let reload = env.reloadWidgets
            next.widgets = SessionWidgets(
                writer: WidgetSnapshotWriter(store: group.snapshotStore, actions: group.actionQueue, reload: reload),
                assertions: env.assertions,
                scheduler: env.scheduler
            )
        }
        session = next
        if launching { coldSession = next }
        next.open(after: sessionClosing)
    }

    /// The voice a completion of `session` plays now: the user's choice under the theme on screen (the theme's own voice
    /// replaces Bubble and Glass; Off is silent), and nothing while the app is in the background (a notification's
    /// Complete).
    func completionVoice(_ session: PlannerSession) -> Voice? {
        guard phase != .background else { return nil }
        let chosen = preferences(session.planner.reader.settings, .current).completionSound
        return TPComponents.completionVoice(chosen, theme: theme.resolved)
    }

    /// Readies the voice a completion would play now (the theme on screen changed, the store hydrated).
    func prepareCompletionVoice(_ session: PlannerSession) {
        if let voice = completionVoice(session) { completionSound.prepare(voice) }
    }

    /// The session's reminders (TPReminders' "What the shell does"): planned once the store has hydrated, the
    /// notifications' taps and actions handed to them through the relay.
    private func attachReminders(_ session: PlannerSession) {
        let reminders = Reminders(
            store: session.engine,
            center: env.reminderCenter(),
            actionQueue: env.group?.actionQueue,
            // Hydrated and bootstrapped once: a recreated empty database is not "no reminders" (it would remove every
            // pending one until the bootstrap).
            isReady: { [weak session] in session?.hasData ?? false },
            timers: env.scheduler
        )
        let host = ShellReminderHost(shell: self, session: session)
        session.reminderHost = host // the reminders hold it weakly
        reminders.host = host
        session.reminders = reminders
        reminders.start()
        notificationRelay.attach(reminders.delegate)
    }

    /// Writes the device's zone as the all-day reminders' zone when it should (`ReminderZone`): when the link is in
    /// step (the settings row is the server's) and when the device's zone changes.
    func syncReminderZone(_ synced: PlannerSession) {
        guard session === synced, synced.isHydrated, !synced.isClosed else { return }
        ReminderZone.sync(synced.planner, deviceZone: env.deviceZone(), defaults: env.defaults)
    }

    /// The link is in step: the zone, and the queues a fresh store had to keep until its first bootstrap.
    private func sessionSynced(_ synced: PlannerSession) {
        guard session === synced else { return }
        syncReminderZone(synced)
        drain(synced)
    }

    private func events(_ tokens: TokenTracker) -> SessionEvents {
        SessionEvents(
            // The token the engine's requests last carried: a late report about an earlier session ends nothing newer.
            sessionLost: { [weak self] in
                if let token = tokens.lastRead { self?.account.onSessionLost(token: token) }
            },
            synced: { [weak self] session in self?.sessionSynced(session) },
            settingsChanged: { [weak self] settings in
                self?.theme.update(from: settings)
                self?.appIcons?.settingsChanged(settings)
            },
            ready: { [weak self] session in self?.sessionReady(session) },
            hydrateFailed: { [weak self] session, error in self?.hydrateFailed(session, error) }
        )
    }

    private func sessionReady(_ ready: PlannerSession) {
        guard session === ready else { return }
        if coldSession === ready {
            coldSession = nil
            Startup.hydrated(rows: ready.rowCount)
        }
        drain(ready)
        ready.widgets?.start(ready)
        if let reminders = ready.reminders { Task { await reminders.replan() } }
    }

    /// The stored rows could not be read. Only a database that is corrupt (or not a database at all) is dropped, and
    /// only once the device is unlocked and once per user per process: the server is the authority and the account
    /// bootstraps afresh (Android's `recreateSession`). Anything else — locked before the first unlock, the disk full, an
    /// I/O error, a busy file — keeps the file, outbox included, and opens it again later: on activation, when protected
    /// data becomes available, and once after `reopenDelayMs`.
    private func hydrateFailed(_ failed: PlannerSession, _ error: any Error) {
        Faults.report(area: "session.hydrate", error: error)
        guard session === failed else { return }
        session = nil
        release(failed)
        let account = failed.account
        guard env.protectedDataAvailable(), Self.isCorruption(error), !recreated.contains(account.userId) else {
            reopen = account
            if retried.insert(account.userId).inserted {
                _ = env.scheduler.schedule(afterMs: Self.reopenDelayMs) { [weak self] in self?.reopenIfNeeded() }
            }
            return
        }
        recreated.insert(account.userId)
        let databases = env.databases
        let closing = sessionClosing
        sessionClosing = Task {
            await closing?.value
            do {
                try await offMain { try databases.remove(userID: account.userId) }
            } catch {
                Faults.report(area: "session.storage", error: error)
            }
        }
        openSession(account)
    }

    /// The pause before a database that failed to open for a passing reason is opened again (once per process).
    static let reopenDelayMs: Int64 = 30_000

    /// Whether a hydrate failure means the file itself is broken (TPSync's rule: `SQLITE_CORRUPT`, `SQLITE_NOTADB` or a
    /// schema this build cannot read); a full disk, a lock or a file not yet readable before the first unlock is not.
    nonisolated static func isCorruption(_ error: any Error) -> Bool { isStoreCorruption(error) }

    private func closeSession() {
        reopen = nil
        guard let current = session else { return }
        session = nil
        release(current)
    }

    /// The editor's "Show in calendar": the editor and the search close and the calendar shows the task's day (the
    /// occurrence's for one of a repeating task); a timed one of a day is revealed there, so a night that hides it opens
    /// (the reveal rule, spec 2026-11-30 §6).
    public func showInCalendar(taskId: String, occurrence: String?) {
        router.closeEditor()
        router.searching = false
        let task = session?.planner.reader.tasks[taskId]
        let occurrenceDay = occurrence.flatMap(epochDayOfIso)
        var schedule = task.map(scheduleOf) ?? .none
        if let task, let occurrenceDay, let series = Series.of(task) { schedule = series.occurrenceSchedule(occurrenceDay) }
        let day: EpochDay? = occurrenceDay ?? {
            switch schedule {
            case .none: nil
            case .allDay(let d): epochDayOfIso(d.start)
            case .timed(let t): localDay(t.startAt, .current)
            }
        }()
        guard let day else {
            router.tab = .calendar
            return
        }
        if case .timed(let t) = schedule {
            let w = wallOf(t, .current)
            if w.startDay == w.endDay {
                router.show(day: day, revealing: w.startMinute...max(w.startMinute, w.endMinute))
                return
            }
        }
        router.show(day: day)
    }

    private func release(_ closing: PlannerSession) {
        // A next session (or the sign-out) takes the notifications' responses over.
        if closing.reminders != nil { notificationRelay.detach(signedOut: false) }
        let previous = sessionClosing
        sessionClosing = Task {
            await previous?.value
            await closing.close()
        }
    }

    /// The account's wipe (`wipeLocalData`): every sign-out, a deletion, another user signing in over this one's data
    /// (ADR 0003: before the server hears of a sign-out). The session's engine is closed and its rows deleted, every
    /// database file goes, then the App Group's queues and the widgets' snapshot (inside a background-task assertion:
    /// their file locks), and the widgets are told to drop what they show. A failure throws (the account then treats
    /// the owner as unknown and wipes again at the next sign-in).
    func wipeLocalData() async throws {
        reopen = nil
        await preparing?.value
        if let prepared = preparedStores.discard() { await prepared.close() }
        if let current = session {
            session = nil
            // Its last widget write lands before the signed-out snapshot, never over it.
            await current.widgets?.stop()
            // Before the store goes: every reminder of the account that leaves, pending and delivered.
            if let reminders = current.reminders {
                reminders.stop()
                await reminders.clear()
            }
            do {
                try await current.wipe()
            } catch {
                Faults.report(area: "session.wipe", error: error) // the files are deleted below
            }
        } else {
            await Self.clearReminders(env.reminderCenter()) // a sign-out retried with no session open
        }
        await sessionClosing?.value
        let databases = env.databases
        let group = env.group
        let signedOut = SessionWidgets.signedOut(now: Date(), theme: theme.choice, locale: .current, zone: .current)
        try await env.assertions.run("shell.wipe") {
            try await offMain { try databases.removeAll() }
            if let group { try await offMain { try Self.clearGroup(group, signedOut: signedOut) } }
        }
        env.reloadWidgets()
    }

    /// Every notification of ours, pending and delivered, without a session's `Reminders` (`Reminders.clear`'s rule).
    static func clearReminders(_ center: any ReminderNotificationCenter) async {
        center.remove(ids: await center.pending().map(\.id).filter(ReminderIds.isOurs))
        center.removeDelivered(ids: await center.delivered().filter(ReminderIds.isOurs))
    }

    /// The queues of the account that leaves, and its snapshot replaced by `signedOut` (the widgets say "Sign in to
    /// todopia" instead of a placeholder). Anything that fails throws.
    nonisolated static func clearGroup(_ group: AppGroup, signedOut: WidgetSnapshot) throws {
        try group.captureQueue.clear()
        try group.actionQueue.clear()
        try group.snapshotStore.write(signedOut)
    }

    // MARK: - Lifecycle (spec §5)

    /// The app's scene phase (the `App`'s, which is active while any scene is).
    public func scenePhaseChanged(_ phase: ScenePhase) { phaseChanged(AppPhase(phase)) }

    func phaseChanged(_ next: AppPhase) {
        let previous = phase
        phase = next
        appIcons?.phaseChanged(next)
        switch next {
        case .active:
            guard previous != .active else { return }
            backgroundWork?.cancel()
            backgroundWork = nil
            session?.setForeground(true)
            reopenIfNeeded()
            recoverAccount()
            watcher?.start()
            if let session { drain(session) }
        case .background:
            guard previous != .background else { return }
            watcher?.stop()
            session?.setForeground(false)
            if let session {
                let assertions = env.assertions
                backgroundWork = Task {
                    await assertions.keepAlive("sync.background") {
                        _ = await session.settleInBackground(timeout: Self.backgroundDelivery)
                    }
                }
                scheduleRefresh()
            }
        case .inactive:
            break
        }
    }

    /// How long a background window waits for the server's acknowledgements (iOS grants about 30 s).
    static let backgroundDelivery: Duration = .seconds(25)

    /// The first unlock since boot: a session locked out of its database, or an account start refused by the Keychain,
    /// tries again.
    func protectedDataBecameAvailable() {
        reopenIfNeeded()
        recoverAccount()
    }

    private func reopenIfNeeded() {
        guard let pending = reopen, let current = account.state.signedInAccount, current.userId == pending.userId,
              session == nil else { return }
        openSession(current)
    }

    /// A launch whose Keychain read was refused (a locked device) reads the stored session again: on the first unlock
    /// and on activation (the controller does nothing unless that read failed).
    func recoverAccount() {
        guard started, !launching else { return }
        let controller = account
        Task { await controller.retryStart() }
    }

    private func drain(_ session: PlannerSession) {
        guard session.isHydrated else { return }
        guard drainWork == nil else {
            drainAgain = true
            return
        }
        let drains = drains
        drainWork = Task {
            defer { drainWork = nil }
            var target: PlannerSession? = session
            repeat {
                drainAgain = false
                guard let current = target, current.isHydrated, !current.isClosed else { break }
                for d in drains { await d.drain(into: current) }
                // A drain asked for meanwhile is for the session signed in now (another account's, after a switch).
                target = self.session
            } while drainAgain
        }
    }

    /// The App Group directory changed while the app is on screen (`GroupWatcher`): another process may have appended.
    func queuesChanged() {
        guard phase == .active, let session else { return }
        drain(session)
    }

    /// Waits for the drains started so far (tests, the refresh task).
    func awaitDrains() async { await drainWork?.value }

    private func scheduleRefresh() {
        let refresh = env.refresh
        Task.detached(priority: .utility) {
            do {
                try refresh.schedule(earliest: Date(timeIntervalSinceNow: Self.refreshInterval))
            } catch where BGRefreshScheduler.isUnavailable(error) {
                return // the simulator, or Background App Refresh switched off: nothing to report
            } catch {
                Faults.report(area: "shell.refresh.schedule", error: error)
            }
        }
    }

    /// The earliest next refresh (iOS decides; it runs by the user's habits, at most a few times an hour).
    nonisolated static let refreshInterval: TimeInterval = 15 * 60

    /// Registers the app-refresh task's handler (before launch ends).
    func registerRefresh() {
        let registered = env.refresh.register { [weak self] run in
            guard let self else { return run.complete(success: true) }
            self.performRefresh(run)
        }
        if !registered { Faults.report(area: "shell.refresh.register", error: RefreshNotRegistered()) }
    }

    /// One refresh run: the account is known, the store hydrated, the queues drained, what is pending pushed until it
    /// is acknowledged or the system takes the time back; then the next run is asked for.
    func performRefresh(_ run: any RefreshRun) {
        let work = Task { await self.refresh() }
        run.expirationHandler = { work.cancel() }
        Task {
            let delivered = await work.value
            if self.session != nil { self.scheduleRefresh() }
            run.complete(success: delivered)
        }
    }

    private func refresh() async -> Bool {
        await accountStart?.value
        guard let session else { return true }
        await session.awaitHydrated()
        guard session.isHydrated, !Task.isCancelled else { return false }
        drain(session)
        await drainWork?.value
        await session.reminders?.replan()
        return await session.deliver(timeout: Self.backgroundDelivery)
    }

    struct RefreshNotRegistered: Error, CustomStringConvertible {
        var description: String { "BGTaskScheduler refused com.todopia.app.refresh (not in the Info.plist?)" }
    }

    // MARK: - Routes

    /// Routes a URL the system handed the app; false when it is not ours.
    @discardableResult
    public func open(_ url: URL) -> Bool {
        guard let link = DeepLink(url: url) else { return false }
        if link == .capture { showCapture() } else { router.route(link) }
        return true
    }

    /// The capture screen over everything (a cold launch shows it in its first frame).
    public func showCapture() {
        if captureModel == nil { captureModel = CaptureModel(queue: env.group?.captureQueue) }
        router.route(.capture)
    }

    /// The capture screen is done: back to where the app was, and what was typed is drained.
    public func closeCapture() {
        router.endCapture()
        captureModel = nil
        if let session { drain(session) }
    }

    /// A ＋ of the tab bar.
    public func requestNewTask(_ context: NewTaskContext) {
        if let newTask { newTask(context) } else { showCapture() }
    }

    /// The home-screen quick action; false when the type is not ours.
    @discardableResult
    public func performShortcut(type: String) -> Bool {
        guard type == QuickActions.newTask else { return false }
        showCapture()
        return true
    }
}

/// The account's wipe closure is made before the shell exists; it reaches the shell through this.
@MainActor
final class WeakShell {
    weak var shell: AppShell?
}

/// The engine's bearer: the account's current token, read before every request, and the last one handed out (what a
/// 401 / 4401 is about).
// @unchecked Sendable: `last` is guarded by `lock`.
nonisolated final class TokenTracker: @unchecked Sendable {
    private let source: SessionTokenSource
    private let lock = NSLock()
    private var last: String?

    init(_ source: SessionTokenSource) { self.source = source }

    func read() -> String? {
        let token = source.token
        if let token { lock.withLock { last = token } }
        return token
    }

    var lastRead: String? { lock.withLock { last } }
}

/// `UserDefaults` handed to the reinstall rule off the main actor (the class is thread-safe; the SDK does not say so).
nonisolated struct UncheckedDefaults: @unchecked Sendable {
    let value: UserDefaults

    init(_ value: UserDefaults) { self.value = value }
}

/// Runs `body` off the main actor (file and Keychain calls of the shell).
@concurrent
nonisolated func offMain<T: Sendable>(_ body: @Sendable () throws -> T) async throws -> T {
    try body()
}
