// The calendar's glue to the store and the commands (no single Kotlin twin): the snapshot half is what Android's
// CalendarScreen.kt reads from `CalendarData` during composition (its `DataKey` from the synced preferences, the
// device zone and today), handed to the renderer here as one `CalendarSnapshot` per change; the actions half is
// apps/android/app/src/main/kotlin/com/todopia/app/shell/CalendarHost.kt (a gesture is one command, a fresh session
// each, so two drags are two undo steps; `task.headerMove` for a drop among the all-day bars) with the instants
// Kotlin's gesture layer makes (`CalendarDrops`).
public import Foundation
public import TPCommands
public import TPCore
public import TPModel
import TPProto

/// What runs the calendar's commands: the session's `Runner`, or the shell's host around it (its `run` says what
/// happened with Undo).
public protocol CalendarCommandRunner: AnyObject {
    @discardableResult
    func execute<A>(_ command: Command<A>, _ args: A) -> RunOutcome
}

extension Runner: CalendarCommandRunner {}

/// The calendar's snapshots of a store: `CalendarData` memoised per `DataKey` (a new zone, day, clock, title case,
/// celebrations or locale starts afresh; anything else is the store's revision). Main actor, as the store it reads.
public final class CalendarFeature {
    private let labels: ItemLabels
    private var data: CalendarData?
    private var dataKey: DataKey?

    public init(labels: ItemLabels = ItemLabels()) {
        self.labels = labels
    }

    /// The renderer's input for the days `from` ... `to` of `reader` at `now` in the device `zone`: each day's placed
    /// cards and progress, the header over the window (`rest`: the ribbon's rests so far, a new one packs the lanes
    /// afresh), the now line and the synced preferences. `dayRings` is the device's "day progress" view setting.
    public func snapshot(
        _ reader: any PlannerReader,
        from: EpochDay,
        to: EpochDay,
        now: Date,
        zone: TimeZone,
        locale: Locale,
        rest: Int = 0,
        dayRings: Bool = true
    ) -> CalendarSnapshot {
        let prefs = preferences(reader, locale)
        let wall = wallClock(now, zone)
        let d = data(DataKey(
            zone: zone, today: wall.day, hour12: prefs.hour12, titleCase: prefs.titleCase,
            celebrations: prefs.celebrations, locale: locale
        ), now)
        let shown = CalendarPrefs(
            hour12: prefs.hour12,
            weekStart: prefs.weekStart,
            highlightWeekends: prefs.highlightWeekends,
            dayRings: dayRings,
            ringsTodayOnly: prefs.dayProgressTodayOnly,
            defaultDurationMin: prefs.defaultDurationMin,
            locale: locale,
            night: prefs.night
        )
        guard from <= to else {
            return .empty(today: wall.day, nowMinute: wall.minute, prefs: shown)
        }
        var days: [CalendarDay] = []
        days.reserveCapacity(to - from + 1)
        for day in from...to {
            let built = d.day(reader, day)
            // A day with nothing is left out (the snapshot's missing day is empty).
            if !built.cards.isEmpty || built.progress.present { days.append(built) }
        }
        return CalendarSnapshot(
            from: from,
            to: to,
            days: days,
            header: d.header(reader, from: from, to: to, rest: rest),
            today: wall.day,
            nowMinute: wall.minute,
            prefs: shown
        )
    }

    /// The look of task `id` as the calendar draws it (the editor's strip, a drag from elsewhere).
    public func look(_ reader: any PlannerReader, _ id: String, now: Date, zone: TimeZone, locale: Locale) -> TaskLook {
        let prefs = preferences(reader, locale)
        let key = DataKey(
            zone: zone, today: wallClock(now, zone).day, hour12: prefs.hour12, titleCase: prefs.titleCase,
            celebrations: prefs.celebrations, locale: locale
        )
        return data(key, now).look(reader, id)
    }

    private func data(_ key: DataKey, _ now: Date) -> CalendarData {
        if let data, dataKey == key { return data }
        let made = CalendarData(key: key, now: now, labels: labels)
        data = made
        dataKey = key
        return made
    }
}

/// The calendar's callbacks as commands (Kotlin's `CalendarHost`): a checkbox `task.toggleDone`, a drop in the grid or
/// a stretched bar `task.setSchedule`, a drop in the all-day lanes `task.headerMove`; each with a fresh session (two
/// gestures are two undo steps) and the occurrence an item stands for (a change of one detaches it: the command's
/// rule). A tap opens the editor and a held empty slot drafts a new task through the host's closures.
public final class CalendarHost {
    private let runner: any CalendarCommandRunner
    private let reader: () -> any PlannerReader
    private let zone: () -> TimeZone
    private let session: () -> String
    private let open: (_ task: String, _ occurrence: String?) -> Void
    private let newTask: (CalendarDraft) -> Void
    private let toggleNight: () -> Void

    /// - Parameters:
    ///   - reader: the store as it is now (the schedule a resize keeps one end of).
    ///   - zone: the device zone the grid's wall minutes are in.
    ///   - session: a gesture's session id (UUIDv7).
    ///   - open: the compact editor on a task (and the occurrence of a repeating one).
    ///   - newTask: the editor on a new task with a schedule.
    ///   - toggleNight: flips the device's open state of the hidden night (`calendar.toggleNightOpen`'s effect).
    public init(
        runner: any CalendarCommandRunner,
        reader: @escaping () -> any PlannerReader,
        zone: @escaping () -> TimeZone = { .current },
        session: @escaping () -> String = { Ids.uuidv7() },
        open: @escaping (_ task: String, _ occurrence: String?) -> Void,
        newTask: @escaping (CalendarDraft) -> Void,
        toggleNight: @escaping () -> Void = {}
    ) {
        self.runner = runner
        self.reader = reader
        self.zone = zone
        self.session = session
        self.open = open
        self.newTask = newTask
        self.toggleNight = toggleNight
    }

    /// The renderer's callbacks; `visibleDaysChanged` and `viewStateChanged` are the host's own (the window it builds
    /// snapshots for, the view state it keeps per device), `look` the look of a task carried in from the Tasks panel
    /// (`CalendarFeature.look`).
    public func actions(
        visibleDaysChanged: @escaping (ClosedRange<EpochDay>) -> Void = { _ in },
        viewStateChanged: @escaping (CalendarViewState) -> Void = { _ in },
        nightOpenChanged: @escaping (Bool) -> Void = { _ in },
        look: @escaping (String) -> TaskLook = { TaskLook(title: $0, hue: .neutral) }
    ) -> CalendarActions {
        CalendarActions(
            open: { [weak self] item in self?.open(item.task, item.occ) },
            toggle: { [weak self] item in self?.toggle(item) },
            move: { [weak self] item, move in self?.move(item, move) },
            headerMove: { [weak self] item, move in self?.headerMove(item, move) },
            draft: { [weak self] day, startMin, endMin in self?.draft(day: day, startMin: startMin, endMin: endMin) },
            allDayDraft: { [weak self] from, to in self?.newTask(CalendarDrops.allDayDraft(from: from, to: to)) },
            visibleDaysChanged: visibleDaysChanged,
            viewStateChanged: viewStateChanged,
            carried: { [weak self] task in self?.carried(task, look: look) },
            moveCarried: { [weak self] task, move in self?.moveCarried(task, move) },
            headerMoveCarried: { [weak self] task, move in self?.headerMoveCarried(task, move) },
            toggleNightOpen: { [weak self] in self?.toggleNightOpen() },
            nightOpenChanged: nightOpenChanged,
            nightHours: { [weak self] start, end in self?.nightHours(start: start, end: end) ?? false }
        )
    }

    /// The night's control tapped: `calendar.toggleNightOpen`, whose effect flips the device's open state.
    func toggleNightOpen() {
        if case .effect(.toggleNightOpen) = runner.execute(SettingsCommands.toggleNightOpen, ()) { toggleNight() }
    }

    /// A night handle released (or stepped): one `calendar.nightHours`; whether it wrote anything.
    func nightHours(start: Int, end: Int) -> Bool {
        runner.execute(SettingsCommands.nightHours, NightHours(start: start, end: end)).didSomething
    }

    /// A task carried in from the Tasks panel as the calendar takes it (Kotlin's `enter`, the web's zone `accepts`): a
    /// live open task that is not a note, with its schedule in the device zone's wall terms; nil otherwise (a closed
    /// task and a note take no date by a drop). A repeating task moves its series' current schedule (the rule stays),
    /// as a dragged card of it would.
    func carried(_ task: String, look: (String) -> TaskLook) -> CarriedTask? {
        guard let t = reader().tasks[task], !t.hasDeletedAt, t.status == .todo else { return nil }
        let current: CalendarSpan?
        switch scheduleOf(t) {
        case .none:
            current = nil
        case let .allDay(a):
            guard let from = epochDayOfIso(a.start), let to = epochDayOfIso(a.end) else { return nil }
            current = .allDay(from: from, to: to)
        case let .timed(timed):
            let w = wallOf(timed, zone())
            current = .timed(startDay: w.startDay, startMin: w.startMinute, endDay: w.endDay, endMin: w.endMinute)
        }
        return CarriedTask(task: task, look: look(task), current: current)
    }

    /// A carried task dropped in the grid: one `task.setSchedule` (its own schedule: the panel shows tasks, never an
    /// occurrence).
    func moveCarried(_ task: String, _ move: CalendarMove) {
        let current = reader().tasks[task].map(scheduleOf) ?? .none
        let schedule = CalendarDrops.schedule(move.span, edge: move.edge, current: current, zone: zone())
        runner.execute(TaskScheduleCommands.setSchedule, TaskSchedule(task, schedule, session: session()))
    }

    /// A carried task dropped in the all-day lanes: one `task.headerMove` (all-day that day, at its place there).
    func headerMoveCarried(_ task: String, _ move: CalendarHeaderMove) {
        let current = reader().tasks[task].map(scheduleOf) ?? .none
        let schedule = move.span.map { CalendarDrops.schedule($0, edge: .both, current: current, zone: zone()) }
        runner.execute(TaskScheduleCommands.headerMove, TaskHeaderMove(
            task, day: move.startDay, after: move.after, session: session(), schedule: schedule
        ))
    }

    func toggle(_ item: CalendarItem) {
        runner.execute(TaskCloseCommands.toggleDone, Subject(item.task, occurrence: item.occ))
    }

    func move(_ item: CalendarItem, _ move: CalendarMove) {
        let schedule = CalendarDrops.schedule(move.span, edge: move.edge, current: current(item), zone: zone())
        runner.execute(TaskScheduleCommands.setSchedule, TaskSchedule(
            item.task, schedule, session: session(), occurrence: item.occ
        ))
    }

    func headerMove(_ item: CalendarItem, _ move: CalendarHeaderMove) {
        // A reorder on the same day carries no span; the command finds the start group itself (`HeaderGroup`).
        let schedule = move.span.map { CalendarDrops.schedule($0, edge: .both, current: current(item), zone: zone()) }
        runner.execute(TaskScheduleCommands.headerMove, TaskHeaderMove(
            item.task, day: move.startDay, after: move.after, session: session(), schedule: schedule,
            occurrence: item.occ
        ))
    }

    func draft(day: EpochDay, startMin: Int, endMin: Int) {
        newTask(CalendarDrops.draft(day: day, startMin: startMin, endMin: endMin, zone: zone()))
    }

    /// The stored schedule an item stands for: a virtual occurrence's (its series' rule on its day), else the task's.
    private func current(_ item: CalendarItem) -> Schedule {
        guard let t = reader().tasks[item.task] else { return .none }
        if item.state.virtual, let occ = item.occ, let day = epochDayOfIso(occ), let series = Series.of(t) {
            return series.occurrenceSchedule(day)
        }
        return scheduleOf(t)
    }
}
