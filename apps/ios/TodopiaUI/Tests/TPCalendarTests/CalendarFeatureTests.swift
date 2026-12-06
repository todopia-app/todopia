// The calendar's glue (Feature/): the snapshot a store makes, the commands a drop runs (Kotlin's CalendarHost.kt, with
// the instants GestureLayer.kt makes: CalendarGestureTest.kt's `timedWall` / `fitSpan` cases on the model's side), and
// the style a theme makes.
import Foundation
import Testing
import TPCommands
import TPCore
import TPDesign
import TPModel
import TPProto
import TPSync
import UIKit
@testable import TPCalendar

private let zone = CalendarPreviewData.zone
private let monday = CalendarPreviewData.today
private let us = Locale(identifier: "en_US")

/// Records every command the host runs, runs none.
@MainActor
private final class RecordingRunner: CalendarCommandRunner {
    var runs: [(id: String, args: Any)] = []

    func execute<A>(_ command: Command<A>, _ args: A) -> RunOutcome {
        runs.append((command.id, args))
        return .unavailable
    }
}

@MainActor
private final class Rig {
    let runner = RecordingRunner()
    var opened: [(String, String?)] = []
    var drafts: [CalendarDraft] = []
    private var sessions: [String]
    private(set) var host: CalendarHost!

    init(reader: MapPlannerReader = CalendarPreviewData.reader(), sessions: [String] = ["s1", "s2", "s3"]) {
        self.sessions = sessions
        host = CalendarHost(
            runner: runner,
            reader: { reader },
            zone: { zone },
            session: { [unowned self] in self.sessions.removeFirst() },
            open: { [unowned self] in self.opened.append(($0, $1)) },
            newTask: { [unowned self] in self.drafts.append($0) }
        )
    }
}

private func card(_ key: String, _ day: EpochDay = monday) throws -> TPCalendar.CalendarItem {
    let d = CalendarFeature().snapshot(
        CalendarPreviewData.reader(), from: monday, to: monday + 6, now: CalendarPreviewData.now, zone: zone, locale: us
    )
    return .card(try #require(d.days[day]?.card(key)))
}

private func bar(_ key: String) throws -> TPCalendar.CalendarItem {
    let d = CalendarFeature().snapshot(
        CalendarPreviewData.reader(), from: monday, to: monday + 6, now: CalendarPreviewData.now, zone: zone, locale: us
    )
    return .bar(try #require(d.header.bar(key)))
}

private func instant(_ t: Google_Protobuf_Timestamp) -> Date { Instants.date(t) }

@MainActor
struct CalendarHostTests {
    @Test func aCheckboxTogglesTheTaskOrItsOccurrence() throws {
        let rig = Rig()
        rig.host.toggle(try card("gym"))
        rig.host.toggle(try card("standup/2026-11-24", monday + 1))
        #expect(rig.runner.runs.map(\.id) == ["task.toggleDone", "task.toggleDone"])
        #expect(rig.runner.runs[0].args as? Subject == Subject("gym"))
        #expect(rig.runner.runs[1].args as? Subject == Subject("standup", occurrence: "2026-11-24"))
    }

    @Test func aMoveIsOneSetScheduleWithAFreshSessionAndTheDeviceZonesInstants() throws {
        let rig = Rig()
        let budget = try card("budget")
        rig.host.move(budget, CalendarMove(span: .timed(startDay: monday + 1, startMin: 13 * 60, endDay: monday + 1, endMin: 14 * 60), edge: .both))
        rig.host.move(budget, CalendarMove(span: .timed(startDay: monday, startMin: 9 * 60, endDay: monday, endMin: 10 * 60), edge: .both))
        let first = try #require(rig.runner.runs[0].args as? TaskSchedule)
        #expect(rig.runner.runs[0].id == "task.setSchedule")
        #expect(first.id == "budget")
        #expect(first.occurrence == nil)
        #expect(first.session == "s1")
        #expect(first.schedule == .at(atWallTime(monday + 1, 13 * 60, zone), atWallTime(monday + 1, 14 * 60, zone), "Europe/Berlin"))
        // Two drags are two sessions (two undo steps).
        #expect((rig.runner.runs[1].args as? TaskSchedule)?.session == "s2")
    }

    @Test func aResizeKeepsTheStoredInstantOfTheEndItDidNotMove() throws {
        // The stored start one second past the minute: a wall-minute round trip would lose it.
        var tasks = CalendarPreviewData.reader().tasks
        let start = atWallTime(monday, 10 * 60, zone).addingTimeInterval(1)
        tasks["design-review"]?.startAt = Instants.timestamp(of: start)
        let r = MapPlannerReader(lists: CalendarPreviewData.reader().lists, tasks: tasks, settings: CalendarPreviewData.reader().settings)
        let rig = Rig(reader: r)
        rig.host.move(try card("design-review"), CalendarMove(
            span: .timed(startDay: monday, startMin: 10 * 60, endDay: monday, endMin: 12 * 60), edge: .end
        ))
        let s = try #require((rig.runner.runs[0].args as? TaskSchedule)?.schedule.asTimed)
        #expect(s.startAt == start)
        #expect(s.endAt == atWallTime(monday, 12 * 60, zone))
    }

    @Test func aMoveOfAnUpcomingOccurrenceNamesItAndKeepsItsOwnEnd() throws {
        let rig = Rig()
        let occ = try card("standup/2026-11-24", monday + 1)
        rig.host.move(occ, CalendarMove(
            span: .timed(startDay: monday + 1, startMin: 9 * 60 + 30, endDay: monday + 1, endMin: 9 * 60 + 45), edge: .start
        ))
        let a = try #require(rig.runner.runs[0].args as? TaskSchedule)
        #expect(a.id == "standup")
        #expect(a.occurrence == "2026-11-24")
        // The occurrence's own end (Tuesday 9:15), not the series' (Monday's).
        let s = try #require(a.schedule.asTimed)
        #expect(s.endAt == atWallTime(monday + 1, 9 * 60 + 15, zone))
        // A start past the kept end: the shortest span before it.
        #expect(s.startAt == s.endAt.addingTimeInterval(-15 * 60))
    }

    @Test func aStretchedBarIsAnAllDaySchedule() throws {
        let rig = Rig()
        rig.host.move(try bar("offsite"), CalendarMove(span: .allDay(from: monday + 2, to: monday + 4), edge: .end))
        let a = try #require(rig.runner.runs[0].args as? TaskSchedule)
        #expect(a.schedule == .days("2026-11-25", "2026-11-27"))
    }

    @Test func aHeaderDropIsOneHeaderMoveWithItsPlaceAndSchedule() throws {
        let rig = Rig()
        rig.host.headerMove(try card("budget"), CalendarHeaderMove(
            span: .allDay(from: monday + 2, to: monday + 2), startDay: monday + 2, after: "offsite", group: []
        ))
        rig.host.headerMove(try bar("parcel"), CalendarHeaderMove(span: nil, startDay: monday + 2, after: nil, group: []))
        #expect(rig.runner.runs.map(\.id) == ["task.headerMove", "task.headerMove"])
        let made = try #require(rig.runner.runs[0].args as? TaskHeaderMove)
        #expect(made == TaskHeaderMove("budget", day: monday + 2, after: "offsite", session: "s1", schedule: .days("2026-11-25", "2026-11-25")))
        // A reorder on the same day: no schedule.
        let reorder = try #require(rig.runner.runs[1].args as? TaskHeaderMove)
        #expect(reorder == TaskHeaderMove("parcel", day: monday + 2, after: nil, session: "s2"))
    }

    @Test func aTapOpensAndAHeldSlotDraftsANewTaskWithoutACommand() throws {
        let rig = Rig()
        let actions = rig.host.actions()
        actions.open(try card("standup/2026-11-24", monday + 1))
        actions.draft(monday, 14 * 60, 15 * 60)
        actions.allDayDraft(monday + 3, monday + 2)
        #expect(rig.runner.runs.isEmpty)
        #expect(rig.opened.map { "\($0.0) \($0.1 ?? "-")" } == ["standup 2026-11-24"])
        #expect(rig.drafts == [
            CalendarDraft(schedule: .at(atWallTime(monday, 14 * 60, zone), atWallTime(monday, 15 * 60, zone), "Europe/Berlin")),
            CalendarDraft(schedule: .days("2026-11-25", "2026-11-26")),
        ])
    }
}

/// The host against the real runner: a drop is one valid step of the command it names.
@MainActor
struct CalendarHostRunnerTests {
    private final class Sent {
        var steps: [[PbMutation]] = []
    }

    private func runner(_ sent: Sent, _ r: MapPlannerReader) -> Runner {
        Runner(
            sink: { sent.steps.append($0) },
            reader: { r },
            rejections: { _ in ListenerToken {} },
            clock: FixedClock(CalendarPreviewData.now),
            environment: { CommandEnvironment(zone: zone, locale: us, themeScheme: { _ in nil }) }
        )
    }

    @Test func aMoveSendsOneUpdateOfTheTasksSchedule() throws {
        let sent = Sent()
        let r = CalendarPreviewData.reader()
        let host = CalendarHost(runner: runner(sent, r), reader: { r }, zone: { zone }, open: { _, _ in }, newTask: { _ in })
        host.move(try card("budget"), CalendarMove(
            span: .timed(startDay: monday, startMin: 16 * 60, endDay: monday, endMin: 17 * 60), edge: .both
        ))
        let step = try #require(sent.steps.first)
        #expect(sent.steps.count == 1)
        let m = try #require(step.first)
        #expect(m.op == .update)
        #expect(m.task.id == "budget")
        #expect(instant(m.task.startAt) == atWallTime(monday, 16 * 60, zone))
        #expect(instant(m.task.endAt) == atWallTime(monday, 17 * 60, zone))
    }

    @Test func aCheckboxClosesTheTask() throws {
        let sent = Sent()
        let r = CalendarPreviewData.reader()
        let host = CalendarHost(runner: runner(sent, r), reader: { r }, zone: { zone }, open: { _, _ in }, newTask: { _ in })
        host.toggle(try card("budget"))
        let m = try #require(sent.steps.first?.first)
        #expect(m.task.id == "budget")
        #expect(m.task.status == .done)
    }

    @Test func aHeaderDropMakesATimedTaskAllDay() throws {
        let sent = Sent()
        let r = CalendarPreviewData.reader()
        let host = CalendarHost(runner: runner(sent, r), reader: { r }, zone: { zone }, open: { _, _ in }, newTask: { _ in })
        host.headerMove(try card("budget"), CalendarHeaderMove(
            span: .allDay(from: monday + 2, to: monday + 2), startDay: monday + 2, after: nil, group: []
        ))
        let step = try #require(sent.steps.first)
        let m = try #require(step.first { $0.task.id == "budget" })
        #expect(m.task.scheduleKind == .allDay)
        #expect(m.task.startDate == "2026-11-25")
    }
}

struct CalendarDropsTests {
    private static let springForward = epochDayOfCivil(2027, 3, 28) // Berlin: 2:00 → 3:00

    @Test func aWallTimeInASpringForwardGapMovesForward() throws {
        let day = Self.springForward
        let s = try #require(CalendarDrops.schedule(
            .timed(startDay: day, startMin: 2 * 60 + 30, endDay: day, endMin: 4 * 60), edge: .both, current: .none,
            zone: zone
        ).asTimed)
        #expect(s.startAt == atWallTime(day, 3 * 60 + 30, zone))
        #expect(s.tz == "Europe/Berlin")
    }

    @Test func aGapThatSwallowsTheSpanKeepsTheShortestOne() throws {
        let day = Self.springForward
        let end = atWallTime(day, 3 * 60 + 10, zone)
        // The start dragged to 2:30 (in the gap: 3:30), past the kept end at 3:10.
        let s = try #require(CalendarDrops.schedule(
            .timed(startDay: day, startMin: 2 * 60 + 30, endDay: day, endMin: 3 * 60 + 10), edge: .start,
            current: .at(atWallTime(day, 60, zone), end, "Europe/Berlin"), zone: zone
        ).asTimed)
        #expect(s.endAt == end)
        #expect(s.startAt == end.addingTimeInterval(-15 * 60))
    }

    @Test func aSpanTheFineStepMadeShortKeepsItsLength() throws {
        // A second finger's 5-minute step: ten minutes stay ten, not the grid's fifteen.
        let s = try #require(CalendarDrops.schedule(
            .timed(startDay: monday, startMin: 9 * 60, endDay: monday, endMin: 9 * 60 + 10), edge: .end,
            current: .at(atWallTime(monday, 9 * 60, zone), atWallTime(monday, 10 * 60, zone), "Europe/Berlin"), zone: zone
        ).asTimed)
        #expect(s.endAt.timeIntervalSince(s.startAt) == 10 * 60)
        #expect(CalendarDrops.minimumMinutes(wallMinutes: 3) == 3)
        #expect(CalendarDrops.minimumMinutes(wallMinutes: 40) == 15)
    }

    @Test func aMidnightEndIsTheNextDaysStart() throws {
        let s = try #require(CalendarDrops.schedule(
            .timed(startDay: monday, startMin: 23 * 60, endDay: monday, endMin: 1440), edge: .both, current: .none, zone: zone
        ).asTimed)
        #expect(s.endAt == atWallTime(monday + 1, 0, zone))
    }

    @Test func anAllDayDraftIsOrdered() {
        #expect(CalendarDrops.allDayDraft(from: monday + 2, to: monday) == CalendarDraft(schedule: allDayOn(monday, monday + 2)))
    }
}

@MainActor
struct CalendarFeatureTests {
    private func snapshot(_ r: MapPlannerReader = CalendarPreviewData.reader(), from: EpochDay = monday, to: EpochDay = monday + 9, feature: CalendarFeature = CalendarFeature()) -> CalendarSnapshot {
        feature.snapshot(r, from: from, to: to, now: CalendarPreviewData.now, zone: zone, locale: us)
    }

    @Test func aSnapshotHoldsTheWindowsDaysWithAnythingTheHeaderNowAndThePreferences() {
        let s = snapshot()
        #expect(s.from == monday)
        #expect(s.to == monday + 9)
        // Every day of the preview week has a card or a bar; the three days after it have nothing.
        #expect(Set(s.days.keys) == Set(monday...(monday + 6)))
        #expect(s.header.from == monday)
        #expect(s.header.bar("offsite") != nil)
        #expect(s.today == monday)
        #expect(s.nowMinute == 10 * 60 + 40)
        #expect(s.prefs.weekStart == 1)
        #expect(s.prefs.highlightWeekends)
        #expect(s.prefs.defaultDurationMin == 60)
        #expect(s.prefs.hour12) // en_US with no synced time format
        #expect(!s.prefs.ringsTodayOnly)
        #expect(s.progress(monday).total > 0)
    }

    @Test func syncedPreferencesReachTheSnapshotAndTheTitles() throws {
        let base = CalendarPreviewData.reader()
        var settings = try #require(base.settings)
        settings.timeFormat = .h24
        settings.titleCase = true
        settings.dayProgressTodayOnly = true
        let r = MapPlannerReader(lists: base.lists, tasks: base.tasks, settings: settings, revision: 2)
        let feature = CalendarFeature()
        _ = snapshot(base, feature: feature)
        let s = snapshot(r, feature: feature)
        #expect(!s.prefs.hour12)
        #expect(s.prefs.ringsTodayOnly)
        let report = try #require(s.days[monday + 1]?.card("report"))
        #expect(report.look.title == "Write The Quarterly Report")
        #expect(report.start == "14:00")
    }

    @Test func anUnchangedStoreAtANewRevisionKeepsEveryDaysValue() throws {
        let feature = CalendarFeature()
        let a = snapshot(CalendarPreviewData.reader(revision: 1), feature: feature)
        let b = snapshot(CalendarPreviewData.reader(revision: 2), feature: feature)
        #expect(a == b)
    }

    @Test func anEmptyWindowIsAnEmptySnapshot() {
        let s = snapshot(from: monday + 3, to: monday + 2)
        #expect(s.days.isEmpty)
        #expect(s.header.bars.isEmpty)
        #expect(s.today == monday)
    }
}

@MainActor
struct CalendarThemeTests {
    @Test func aThemesColoursAndShapesFillTheStyle() {
        for theme in ThemeID.allCases {
            let tokens = theme.tokens
            let style = CalendarStyle(theme: theme)
            #expect(style.hues.count == CalendarHue.allCases.count)
            #expect(style.background == tokens.colors.background.uiColor)
            // The renderer's fill is the theme's card fill (`--pop-<hue>-card`: the surface but in Neon).
            #expect(style.hue(.blue).surface == tokens.colors.hue(.blue).card.uiColor)
            #expect(style.hue(.neutral).ink == tokens.colors.hue(.neutral).ink.uiColor)
            #expect(style.priorityTone(.high) == tokens.colors.priorityTone(.high).uiColor)
            #expect(style.cardRadius == tokens.shapes.radiusCalendarCard)
            #expect(style.cardEdge == tokens.shapes.cardEdge)
            #expect(style.checkRadius == tokens.shapes.radiusCheck)
            #expect(style.wontDoOpacity == Float(tokens.shapes.wontDoOpacity))
        }
    }

    @Test func aThemesFontStandsInForItsFamily() {
        let paper = CalendarStyle(theme: .paper).cardTitle.base
        let plain = CalendarStyle(theme: .light).cardTitle.base
        #expect(paper.pointSize == plain.pointSize)
        #expect(paper.fontName != plain.fontName)
    }
}

// ---- Hide the night (spec 2026-11-30 §7) ----

@MainActor
private final class EffectRunner: CalendarCommandRunner {
    var runs: [(id: String, args: Any)] = []

    func execute<A>(_ command: Command<A>, _ args: A) -> RunOutcome {
        runs.append((command.id, args))
        return command.id == "calendar.toggleNightOpen" ? .effect(.toggleNightOpen) : .ran(nil)
    }
}

@MainActor
struct CalendarNightHostTests {
    @Test func theSnapshotCarriesTheSyncedNight() {
        let base = CalendarPreviewData.reader()
        var row = base.settings ?? PbUserSettings()
        row.nightHidden = true
        row.nightStartMin = 60
        row.nightEndMin = 420
        let r = MapPlannerReader(lists: base.lists, tasks: base.tasks, settings: row)
        let s = CalendarFeature().snapshot(r, from: monday, to: monday + 2, now: CalendarPreviewData.now, zone: zone, locale: us)
        #expect(s.prefs.night == Night(hidden: true, start: 60, end: 420))
        #expect(s.prefs.nightShown)
        let off = CalendarFeature().snapshot(base, from: monday, to: monday + 2, now: CalendarPreviewData.now, zone: zone, locale: us)
        #expect(!off.prefs.nightShown)
    }

    @Test func theNightsControlRunsToggleNightOpenAndCarriesOutItsEffect() {
        let runner = EffectRunner()
        var toggled = 0
        let host = CalendarHost(
            runner: runner, reader: { CalendarPreviewData.reader() }, zone: { zone }, open: { _, _ in }, newTask: { _ in },
            toggleNight: { toggled += 1 }
        )
        let actions = host.actions()
        actions.toggleNightOpen?()
        #expect(runner.runs.map(\.id) == ["calendar.toggleNightOpen"])
        #expect(toggled == 1)
        #expect(actions.nightHours(60, 480))
        #expect(runner.runs.last?.id == "calendar.nightHours")
        #expect(runner.runs.last?.args as? NightHours == NightHours(start: 60, end: 480))
        #expect(toggled == 1)
    }
}
