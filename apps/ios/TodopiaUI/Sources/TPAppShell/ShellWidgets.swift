// The widgets' snapshot of a signed-in session (spec §8, ADR 0047 §8; Android's WidgetUpdater.kt calls, which iOS turns
// into a file): `widgets.snapshot` rebuilt from the store after a data change (debounced 500 ms), at local midnight and
// on a significant time change (a new day, a zone or clock change), and at once after the action drain; written off the
// main actor inside a background-task assertion, the timelines reloaded only when what a widget draws changed.
import Foundation
import TPCore
import TPDesign
import TPPlatform
import TPShared
import TPSync
import TPWidgets
import TPWidgetsUI
import UIKit

/// One session's widget snapshot writer. Main actor; made by the shell with the session, started once it is ready,
/// stopped (and its write in flight awaited) before the session's data goes.
@MainActor
final class SessionWidgets {
    /// The pause after a store change before the snapshot is rebuilt (a burst of changes is one write).
    static let debounceMs: Int64 = 500

    private let writer: WidgetSnapshotWriter
    private let assertions: any BackgroundAssertions
    private let scheduler: any SyncScheduler
    private let now: () -> Date
    private weak var session: PlannerSession?
    private var token: ListenerToken?
    private var observer: (any NSObjectProtocol)?
    private var pending: (any ScheduledAction)?
    private var midnight: (any ScheduledAction)?
    private var writing: Task<Void, Never>?
    private var again = false
    private var stopped = false
    /// Writes that reached the file (tests).
    private(set) var writes = 0

    init(
        writer: WidgetSnapshotWriter,
        assertions: any BackgroundAssertions,
        scheduler: any SyncScheduler,
        now: @escaping () -> Date = Date.init
    ) {
        self.writer = writer
        self.assertions = assertions
        self.scheduler = scheduler
        self.now = now
    }

    /// The session is ready (hydrated, its engine started): follow its store and the clock, and write once now.
    func start(_ session: PlannerSession) {
        guard !stopped, self.session == nil else { return }
        self.session = session
        token = session.engine.addListener { [weak self] _ in self?.changed() }
        observer = NotificationCenter.default.addObserver(
            forName: UIApplication.significantTimeChangeNotification, object: nil, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.dayChanged() }
        }
        armMidnight()
        rebuild()
    }

    /// The store changed: rebuild once the burst settles.
    func changed() {
        guard !stopped, pending == nil else { return }
        pending = scheduler.schedule(afterMs: Self.debounceMs) { [weak self] in
            self?.pending = nil
            self?.rebuild()
        }
    }

    /// A new day, a zone or clock change: the window moves now, and the next midnight is armed again.
    func dayChanged() {
        guard !stopped else { return }
        armMidnight()
        rebuild()
    }

    /// Builds the snapshot of the store as it is now and writes it. Nothing before the store holds the account's data
    /// (`hasData`: a fresh sign-in's empty store is not "nothing planned"). A rebuild asked for while a write runs runs
    /// once more after it.
    func rebuild() {
        guard !stopped, let session, session.hasData else { return }
        if writing != nil {
            again = true
            return
        }
        let snapshot = WidgetSnapshotBuilder.build(
            session.planner.reader, now: now(), zone: .current, locale: .current,
            theme: { WidgetTheme(themeID: $0) }
        )
        let writer = writer
        let assertions = assertions
        writing = Task { [weak self] in
            do {
                _ = try await assertions.run("widgets.write") { try await writer.writeInBackground(snapshot) }
                self?.writes += 1
            } catch is CancellationError {
                // The system took the time back; the next change writes again.
            } catch {
                Faults.report(area: "widgets.write", error: error)
            }
            guard let self else { return }
            self.writing = nil
            if self.again {
                self.again = false
                self.rebuild()
            }
        }
    }

    /// Waits for the write in flight (tests).
    func awaitWrite() async { await writing?.value }

    /// The session ends: nothing more is written; returns once a write in flight has finished (a sign-out writes the
    /// signed-out snapshot after it, never under it).
    func stop() async {
        cancel()
        await writing?.value
    }

    /// `stop` without waiting (a session closed for another one: its last write may finish on its own).
    func cancel() {
        stopped = true
        pending?.cancel()
        pending = nil
        midnight?.cancel()
        midnight = nil
        token?.cancel()
        token = nil
        if let observer { NotificationCenter.default.removeObserver(observer) }
        observer = nil
    }

    private func armMidnight() {
        midnight?.cancel()
        let at = now()
        let next = Calendar.current.nextDate(
            after: at, matching: DateComponents(hour: 0, minute: 0, second: 0), matchingPolicy: .nextTime
        ) ?? at.addingTimeInterval(24 * 3600)
        // A second after midnight, so the new day is today in every zone computation.
        let ms = Int64(max(next.timeIntervalSince(at), 0) * 1000) + 1000
        midnight = scheduler.schedule(afterMs: ms) { [weak self] in
            self?.midnight = nil
            self?.dayChanged()
        }
    }

    /// The snapshot a signed-out device shows ("Sign in to todopia", no data): the device's zone and clock, the theme
    /// the device shows (Quick add on the home screen reads only the themes).
    nonisolated static func signedOut(now: Date, theme: ThemeChoice, locale: Locale, zone: TimeZone) -> WidgetSnapshot {
        WidgetSnapshot(
            generatedAt: now,
            signedIn: false,
            timeZone: zone.identifier,
            hour12: localeHour12(locale),
            weekStart: localeWeekStart(locale),
            highlightWeekends: false,
            lightTheme: WidgetTheme(themeID: resolveTheme(theme, systemDark: false)),
            darkTheme: WidgetTheme(themeID: resolveTheme(theme, systemDark: true)),
            days: []
        )
    }
}
