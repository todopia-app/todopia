// Port of apps/android/model/src/test/kotlin/com/todopia/model/schedule/ScheduleTest.kt
// web/src/lib/model/schedule.test.ts and schedule-panel's cases (the panel transitions it covers).
import Foundation
import Testing
import TPCore
import TPProto
@testable import TPModel

let berlinTZ = "Europe/Berlin"
let nyTZ = "America/New_York"
let berlinZone = zone(berlinTZ)
let nyZone = zone(nyTZ)

func at(_ d: String, _ minute: Int, _ z: TimeZone = berlinZone) -> Date { atWallTime(day(d), minute, z) }

/// A timed schedule on the wall clock of `tz` (Kotlin's schedule-test `timed`).
func sTimed(_ d: String, _ from: Int, _ to: Int, _ endDay: String? = nil, _ tz: String = berlinTZ) -> Schedule.Timed {
    Schedule.Timed(startAt: at(d, from, zone(tz)), endAt: at(endDay ?? d, to, zone(tz)), tz: tz)
}

func sAllDay(_ start: String, _ end: String? = nil) -> Schedule { .days(start, end ?? start) }

func h(_ hh: Int, _ mm: Int = 0) -> Int { hh * 60 + mm }

func ctx(
    zone: TimeZone = berlinZone,
    now: Date = at("2026-11-16", 14 * 60 + 20),
    defaultDurationMin: Int = 60,
    weekStart: Int = 1
) -> ScheduleCtx {
    ScheduleCtx(zone: zone, now: now, defaultDurationMin: defaultDurationMin, weekStart: weekStart)
}

struct Wall2: Hashable, CustomStringConvertible {
    let start: WallAt
    let end: WallAt
    let tz: String

    init(_ start: WallAt, _ end: WallAt, _ tz: String) {
        self.start = start
        self.end = end
        self.tz = tz
    }

    var description: String { "\(start)-\(end) \(tz)" }
}

func w(_ d: String, _ m: Int) -> WallAt { WallAt(d, m) }

func timedWall(_ s: Schedule?, _ z: TimeZone = berlinZone) -> Wall2? {
    guard let t = s?.asTimed else { return nil }
    return Wall2(wallAt(t.startAt, z), wallAt(t.endAt, z), t.tz)
}

func schedTask(_ id: String, _ status: PbTaskStatus = .todo, _ schedule: Schedule = .none) -> PbTask {
    var t = PbTask()
    t.id = id
    t.status = status
    return t.withSchedule(schedule)
}

let scheduleFields = ["schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"]

struct ScheduleReadTests {
    @Test func readsEachKindFromTheTask() {
        var a = PbTask()
        a.id = "a"
        #expect(scheduleOf(a) == .none)
        a.scheduleKind = .none
        #expect(scheduleOf(a) == .none)
        #expect(scheduleOf(schedTask("a", .todo, sAllDay("2026-11-16", "2026-11-18"))) == sAllDay("2026-11-16", "2026-11-18"))
        let s = Schedule.timed(sTimed("2026-11-16", h(10), h(11)))
        #expect(scheduleOf(schedTask("a", .todo, s)) == s)
    }

    @Test func comparesKindDatesInstantsAndZone() {
        #expect(sameSchedule(.none, .none))
        #expect(!sameSchedule(.none, sAllDay("2026-11-16")))
        #expect(sameSchedule(sAllDay("2026-11-16"), sAllDay("2026-11-16")))
        #expect(!sameSchedule(sAllDay("2026-11-16"), sAllDay("2026-11-16", "2026-11-17")))
        #expect(sameSchedule(.timed(sTimed("2026-11-16", h(10), h(11))), .timed(sTimed("2026-11-16", h(10), h(11)))))
        #expect(!sameSchedule(.timed(sTimed("2026-11-16", h(10), h(11))), .timed(sTimed("2026-11-16", h(10), h(12)))))
        // The same instants in another zone are another schedule: the zone is part of what is stored.
        let b = sTimed("2026-11-16", h(10), h(11))
        #expect(!sameSchedule(.timed(b), .at(b.startAt, b.endAt, nyTZ)))
    }
}

struct ValidScheduleTests {
    @Test func acceptsNoneAndASoundAllDayOrTimedSchedule() {
        #expect(validSchedule(.none))
        #expect(validSchedule(sAllDay("2026-11-16")))
        #expect(validSchedule(.timed(sTimed("2026-11-16", h(10), h(11)))))
    }

    @Test func allDayEndNotBeforeStartAtMost366DaysApart() {
        #expect(!validSchedule(sAllDay("2026-11-17", "2026-11-16")))
        #expect(validSchedule(sAllDay("2026-01-01", "2027-01-02")))
        #expect(!validSchedule(sAllDay("2026-01-01", "2027-01-03")))
        #expect(!validSchedule(sAllDay("not-a-date", "2026-11-16")))
    }

    @Test func timedEndAfterStartAtMost14DaysAZone() {
        #expect(!validSchedule(.timed(sTimed("2026-11-16", h(10), h(10)))))
        #expect(!validSchedule(.timed(sTimed("2026-11-16", h(11), h(10)))))
        #expect(validSchedule(.timed(sTimed("2026-11-16", h(10), h(10), "2026-11-30"))))
        #expect(!validSchedule(.timed(sTimed("2026-11-16", h(10), h(11), "2026-11-30"))))
        let s = sTimed("2026-11-16", h(10), h(11))
        #expect(!validSchedule(.at(s.startAt, s.endAt, "")))
    }
}

struct SchedulePanelTests {
    @Test func allDayOffPutsTheFirstDayAtTheNextRoundHourWhenItIsTodayElseAt0900() {
        let today = setAllDay(sAllDay("2026-11-16"), on: false, ctx())
        #expect(timedWall(today) == Wall2(w("2026-11-16", h(15)), w("2026-11-16", h(16)), berlinTZ))
        let later = setAllDay(sAllDay("2026-11-18", "2026-11-19"), on: false, ctx())
        #expect(timedWall(later) == Wall2(w("2026-11-18", h(9)), w("2026-11-18", h(10)), berlinTZ))
        #expect(timedWall(setAllDay(sAllDay("2026-11-18"), on: false, ctx(defaultDurationMin: 90)))?.end == w("2026-11-18", h(10, 30)))
    }

    @Test func allDayOffLateInTheEveningStaysOnTheDay() {
        let late = ctx(now: at("2026-11-16", h(23, 30)))
        #expect(timedWall(setAllDay(sAllDay("2026-11-16"), on: false, late))?.start == w("2026-11-16", h(23)))
    }

    @Test func allDayOnTurnsATimedScheduleIntoTheLocalDatesItCovers() {
        #expect(setAllDay(.timed(sTimed("2026-11-16", h(23), h(1), "2026-11-17")), on: true, ctx()) == sAllDay("2026-11-16", "2026-11-17"))
        #expect(setAllDay(.timed(sTimed("2026-11-16", h(10), h(11))), on: true, ctx()) == sAllDay("2026-11-16"))
        // An end at midnight closes the day before: it does not cover the next one.
        #expect(setAllDay(.timed(sTimed("2026-11-16", h(10), 1440)), on: true, ctx()) == sAllDay("2026-11-16"))
    }

    @Test func allDayOnOffThatAlreadyHoldChangeNothing() {
        let a = sAllDay("2026-11-16")
        let t = Schedule.timed(sTimed("2026-11-16", h(10), h(11)))
        #expect(setAllDay(a, on: true, ctx()) == a)
        #expect(setAllDay(t, on: false, ctx()) == t)
    }

    @Test func withNoDateAllDayOnIsTodayAndOffIsTodayAtTheNextRoundHour() {
        #expect(setAllDay(.none, on: true, ctx()) == sAllDay("2026-11-16"))
        #expect(timedWall(setAllDay(.none, on: false, ctx()))?.start == w("2026-11-16", h(15)))
    }

    @Test func pickDayKeepsTheTimeOfDayAndTheDuration() {
        let s = pickDay(.timed(sTimed("2026-11-16", h(10), h(11))), day("2026-11-18"), ctx())
        #expect(timedWall(s) == Wall2(w("2026-11-18", h(10)), w("2026-11-18", h(11)), berlinTZ))
    }

    @Test func pickDayOnAnAllDayOrEmptyScheduleIsThatSingleDay() {
        #expect(pickDay(sAllDay("2026-11-16", "2026-11-19"), day("2026-11-18"), ctx()) == sAllDay("2026-11-18"))
        #expect(pickDay(.none, day("2026-11-18"), ctx()) == sAllDay("2026-11-18"))
    }

    @Test func pickDayIntoTheSpringForwardGapResolves() {
        let s = pickDay(.timed(sTimed("2026-11-16", h(2, 30), h(3, 30))), day("2026-03-29"), ctx())
        #expect(s.asTimed != nil)
        #expect(validSchedule(s))
    }

    @Test func setStartKeepsTheDuration() {
        let s = setStart(.timed(sTimed("2026-11-16", h(10), h(11, 30))), minute: h(14), ctx())
        #expect(timedWall(s) == Wall2(w("2026-11-16", h(14)), w("2026-11-16", h(15, 30)), berlinTZ))
        #expect(timedWall(setStart(.timed(sTimed("2026-11-16", h(10), h(11))), minute: h(23, 30), ctx()))?.end == w("2026-11-17", h(0, 30)))
    }

    @Test func setEndMovesTheEndOnItsOwnDayBeforeOrAtTheStartIsRefused() {
        let s = Schedule.timed(sTimed("2026-11-16", h(10), h(11)))
        #expect(timedWall(setEnd(s, minute: h(12), ctx())) == Wall2(w("2026-11-16", h(10)), w("2026-11-16", h(12)), berlinTZ))
        #expect(setEnd(s, minute: h(9), ctx()) == nil)
        #expect(setEnd(s, minute: h(10), ctx()) == nil)
        #expect(timedWall(setEnd(s, minute: 1440, ctx()))?.end == w("2026-11-17", 0))
        let range = Schedule.timed(sTimed("2026-11-16", h(10), h(11), "2026-11-18"))
        #expect(timedWall(setEnd(range, minute: h(9), ctx()))?.end == w("2026-11-18", h(9)))
        #expect(timedWall(setEnd(.timed(sTimed("2026-11-16", h(10), 1440)), minute: h(12), ctx()))?.end == w("2026-11-16", h(12)))
    }

    @Test func setStartIgnoresAMinuteOutside0To1439() {
        let s = Schedule.timed(sTimed("2026-11-16", h(10), h(11)))
        for m in [-1, 1440] { #expect(setStart(s, minute: m, ctx()) == s) }
    }

    @Test func setStartAndSetEndLeaveAnAllDayScheduleAlone() {
        let a = sAllDay("2026-11-16")
        #expect(setStart(a, minute: h(10), ctx()) == a)
        #expect(setEnd(a, minute: h(10), ctx()) == a)
    }

    @Test func pickRangeOfATimedScheduleIsOneTaskFromTheFirstStartToTheLastEnd() {
        let s = pickRange(.timed(sTimed("2026-11-16", h(10), h(11))), from: day("2026-11-17"), to: day("2026-11-20"), ctx())
        #expect(timedWall(s) == Wall2(w("2026-11-17", h(10)), w("2026-11-20", h(11)), berlinTZ))
        #expect(validSchedule(s))
        #expect(pickRange(.timed(sTimed("2026-11-16", h(10), h(11))), from: day("2026-11-20"), to: day("2026-11-17"), ctx()) == s)
    }

    @Test func pickRangeOfOneDayIsPickDay() {
        let night = Schedule.timed(sTimed("2026-11-16", h(23), h(1), "2026-11-17"))
        #expect(pickRange(night, from: day("2026-11-18"), to: day("2026-11-18"), ctx()) == pickDay(night, day("2026-11-18"), ctx()))
    }

    @Test func pickRangeOfAnAllDayOrEmptyScheduleIsTheDates() {
        #expect(pickRange(sAllDay("2026-11-16"), from: day("2026-11-17"), to: day("2026-11-19"), ctx()) == sAllDay("2026-11-17", "2026-11-19"))
        #expect(pickRange(.none, from: day("2026-11-17"), to: day("2026-11-19"), ctx()) == sAllDay("2026-11-17", "2026-11-19"))
    }

    @Test func rangeLimits() {
        let t = Schedule.timed(sTimed("2026-11-16", h(10), h(11)))
        #expect(!validSchedule(pickRange(t, from: day("2026-11-16"), to: day("2026-11-30"), ctx())))
        #expect(validSchedule(pickRange(t, from: day("2026-11-16"), to: day("2026-11-29"), ctx())))
        func days(_ n: Int) -> Schedule { pickRange(sAllDay("2026-01-01"), from: day("2026-01-01"), to: day("2026-01-01") + n, ctx()) }
        #expect(validSchedule(days(366)))
        #expect(!validSchedule(days(367)))
    }

    @Test func editsATaskScheduledInAnotherZoneInTheDeviceZonesWallTimeAndWritesThatZone() {
        let inNy = Schedule.timed(sTimed("2026-11-16", h(10), h(11), "2026-11-16", nyTZ)) // 16:00-17:00 in Berlin
        let moved = pickDay(inNy, day("2026-11-18"), ctx())
        #expect(timedWall(moved) == Wall2(w("2026-11-18", h(16)), w("2026-11-18", h(17)), berlinTZ))
        let t = schedTask("a", .todo, inNy)
        #expect(setSchedule(t, moved)?.task.tz == berlinTZ)
        // Merely reading is not rewriting: nothing changes until an edit.
        #expect(setSchedule(t, scheduleOf(t)) == nil)
    }

    @Test func quickPresets() {
        let c = ctx()
        #expect(preset(.today, .none, c) == sAllDay("2026-11-16"))
        #expect(preset(.tomorrow, .none, c) == sAllDay("2026-11-17"))
        #expect(preset(.nextWeek, .none, c) == sAllDay("2026-11-23"))
        #expect(preset(.nextWeek, .none, ctx(weekStart: 7)) == sAllDay("2026-11-22"))
        #expect(preset(.nextWeek, .none, ctx(weekStart: 3)) == sAllDay("2026-11-18"))
        #expect(preset(.clear, sAllDay("2026-11-16"), c) == .none)
        let s = preset(.tomorrow, .timed(sTimed("2026-11-16", h(10), h(11))), c)
        #expect(timedWall(s) == Wall2(w("2026-11-17", h(10)), w("2026-11-17", h(11)), berlinTZ))
    }

    @Test func presetsFollowTheDeviceZonesToday() {
        let c = ctx(now: at("2026-11-17", h(0, 30)))
        #expect(preset(.today, .none, c) == sAllDay("2026-11-17"))
        let inNy = ctx(zone: nyZone, now: at("2026-11-17", h(0, 30)))
        #expect(preset(.today, .none, inNy) == sAllDay("2026-11-16"))
    }
}

struct SetScheduleTests {
    @Test func isOneUpdateMaskingExactlyTheSixScheduleFields() throws {
        let m = try #require(setSchedule(schedTask("a"), sAllDay("2026-11-16", "2026-11-17")))
        #expect(m.op == .update)
        #expect(m.id == "a")
        #expect(m.paths == scheduleFields)
        let t = m.task
        #expect(t.scheduleKind == .allDay)
        #expect(t.startDate == "2026-11-16")
        #expect(t.endDate == "2026-11-17")
        #expect(t.tz == "")
    }

    @Test func clearsTheFieldsOfTheOtherKind() throws {
        let s = sTimed("2026-11-16", h(10), h(11))
        let a = schedTask("a", .todo, sAllDay("2026-11-16"))
        let toTimed = a.applying(try #require(setSchedule(a, .timed(s))))
        #expect(toTimed.scheduleKind == .timed)
        #expect(toTimed.startDate == "")
        #expect(toTimed.endDate == "")
        #expect(toTimed.tz == berlinTZ)
        #expect(toTimed.startInstant == s.startAt)
        let toAllDay = toTimed.applying(try #require(setSchedule(toTimed, sAllDay("2026-11-20"))))
        #expect(toAllDay.scheduleKind == .allDay)
        #expect(toAllDay.startDate == "2026-11-20")
        #expect(toAllDay.tz == "")
        #expect(!toAllDay.hasStartAt)
        #expect(!toAllDay.hasEndAt)
        let cleared = toAllDay.applying(try #require(setSchedule(toAllDay, .none)))
        #expect(cleared.scheduleKind == .none)
        #expect(cleared.startDate == "")
        #expect(cleared.tz == "")
    }

    @Test func anUnchangedScheduleIsNoMutation() {
        #expect(setSchedule(schedTask("a"), .none) == nil)
        let t = schedTask("a", .todo, sAllDay("2026-11-16"))
        #expect(setSchedule(t, sAllDay("2026-11-16")) == nil)
        #expect(setSchedule(t, sAllDay("2026-11-17")) != nil)
    }

    @Test func givesABacklogTaskADateAndStatusTodoClearingKeepsTheBacklog() throws {
        let m = try #require(setSchedule(schedTask("a", .backlog), sAllDay("2026-11-16")))
        #expect(m.paths == scheduleFields + ["status"])
        #expect(m.task.status == .todo)
        let scheduled = schedTask("b", .backlog, sAllDay("2026-11-16"))
        #expect(setSchedule(scheduled, .none)?.paths == scheduleFields)
        #expect(setSchedule(schedTask("c", .done), sAllDay("2026-11-16"))?.paths == scheduleFields)
    }

    private var series: PbTask {
        var t = PbTask()
        t.id = "r"
        t.status = .todo
        t.rrule = "FREQ=WEEKLY;BYDAY=MO"
        t.exdates = ["2026-11-23"]
        return t.withSchedule(sAllDay("2026-11-16"))
    }

    @Test func clearingTheDateClearsTheRepeatInTheSameUpdateSoUndoRestoresIt() throws {
        let m = try #require(setSchedule(series, .none))
        #expect(repeatPaths == ["rrule", "repeat_mode", "exdates"])
        #expect(m.paths == scheduleFields + repeatPaths)
        let after = series.applying(m)
        #expect(after.scheduleKind == .none)
        #expect(after.rrule == "")
        #expect(after.exdates == [])
        #expect(after.repeatMode == .due)
    }

    @Test func aNewDateMovesTheSeriesStartAndKeepsTheRule() throws {
        let m = try #require(setSchedule(series, sAllDay("2026-11-18")))
        #expect(m.paths == scheduleFields)
        let after = series.applying(m)
        #expect(after.rrule == "FREQ=WEEKLY;BYDAY=MO")
        #expect(after.startDate == "2026-11-18")
    }

    @Test func aPlainTasksClearMasksNoRepeatPath() {
        let plain = schedTask("p", .todo, sAllDay("2026-11-16"))
        #expect(setSchedule(plain, .none)?.paths == scheduleFields)
    }

    private let defaults = ReminderDefaults(timed: [reminder("b15")], allDay: [reminder("d1m540")])

    private func dated(_ codes: String...) -> PbTask {
        with(schedTask("a", .todo, sAllDay("2026-11-16"))) { $0.reminders = toPb(codes.map(reminder)) }
    }

    @Test func aFirstDateAppliesTheKindsDefaultMaskingRemindersWithScheduleKind() throws {
        let m = try #require(setSchedule(schedTask("a"), .timed(sTimed("2026-11-16", h(10), h(11))), defaults))
        #expect(m.paths == scheduleFields + ["reminders"])
        #expect(remindersOf(m.task.reminders) == [reminder("b15")])
        let b = try #require(setSchedule(schedTask("b", .backlog), sAllDay("2026-11-16"), defaults))
        #expect(b.paths == scheduleFields + ["status", "reminders"])
        #expect(remindersOf(b.task.reminders) == [reminder("d1m540")])
    }

    @Test func withoutDefaultsAFirstDateWritesNoReminders() {
        #expect(setSchedule(schedTask("a"), sAllDay("2026-11-16"))?.paths == scheduleFields)
        #expect(setSchedule(schedTask("a"), sAllDay("2026-11-16"), .none)?.paths == scheduleFields)
    }

    @Test func aDateClearOnATaskWithRemindersMasksRemindersEmpty() throws {
        let t = dated("d1m540")
        let m = try #require(setSchedule(t, .none, defaults))
        #expect(m.paths == scheduleFields + ["reminders"])
        let after = t.applying(m)
        #expect(after.scheduleKind == .none)
        #expect(after.reminders.isEmpty)
        var r = PbTask()
        r.id = "r"
        r.rrule = "FREQ=DAILY"
        r.reminders = pbReminders("d0m540")
        r = r.withSchedule(sAllDay("2026-11-16"))
        #expect(setSchedule(r, .none)?.paths == scheduleFields + repeatPaths + ["reminders"])
    }

    @Test func aMoveKeepsTheRemindersAKindChangeConvertsThem() throws {
        let t = dated("d1m540")
        #expect(setSchedule(t, sAllDay("2026-11-20"), defaults)?.paths == scheduleFields)
        let toTimed = try #require(setSchedule(t, .timed(sTimed("2026-11-16", h(10), h(11))), defaults))
        #expect(toTimed.paths == scheduleFields + ["reminders"])
        #expect(remindersOf(toTimed.task.reminders) == [reminder("b15")])
        #expect(remindersOf(try #require(setSchedule(t, .timed(sTimed("2026-11-16", h(10), h(11))))).task.reminders) == [reminder("b0")])
        #expect(setSchedule(dated(), .timed(sTimed("2026-11-16", h(10), h(11))), defaults)?.paths == scheduleFields)
    }
}

struct DaysOfTests {
    private struct Span: Hashable {
        let from: String
        let to: String
    }

    private func span(_ s: Schedule, _ z: TimeZone = berlinZone) -> Span? {
        daysOf(s, z).map { Span(from: isoOfEpochDay($0.from), to: isoOfEpochDay($0.to)) }
    }

    @Test func isTheInclusiveDaysOfAnAllDayScheduleNoneForNoDate() {
        #expect(span(.none) == nil)
        #expect(span(sAllDay("2026-11-16")) == Span(from: "2026-11-16", to: "2026-11-16"))
        #expect(span(sAllDay("2026-11-16", "2026-11-18")) == Span(from: "2026-11-16", to: "2026-11-18"))
    }

    @Test func isTheDaysATimedScheduleShowsOnTheZonesWallClockAnEndAtMidnightClosesTheDayBefore() {
        #expect(span(.timed(sTimed("2026-11-16", h(10), h(11)))) == Span(from: "2026-11-16", to: "2026-11-16"))
        #expect(span(.timed(sTimed("2026-11-16", h(22), h(24)))) == Span(from: "2026-11-16", to: "2026-11-16"))
        #expect(span(.timed(sTimed("2026-11-16", h(10), h(11), "2026-11-18"))) == Span(from: "2026-11-16", to: "2026-11-18"))
        #expect(span(.timed(sTimed("2026-11-16", h(23, 30), h(24))), nyZone) == Span(from: "2026-11-16", to: "2026-11-16"))
    }
}

struct ScheduleLabelTests {
    private func label(_ s: Schedule, _ z: TimeZone = berlinZone, today: String? = nil) -> ScheduleLabel? {
        scheduleLabel(s, z, today: today.map(day))
    }

    @Test func noDateIsNil() { #expect(label(.none) == nil) }

    @Test func aDayARangeAndATimedDay() throws {
        let d = try #require(label(sAllDay("2026-11-16")))
        #expect(d.from == LabelDay(date: day("2026-11-16"), name: .date))
        #expect(!d.isRange)
        #expect(d.times == nil)
        let range = try #require(label(sAllDay("2026-11-16", "2026-11-18")))
        #expect(range.isRange)
        #expect(range.to.date == day("2026-11-18"))
        let timed = try #require(label(.timed(sTimed("2026-11-16", h(10), h(11)))))
        #expect(timed.times == LabelTimes(startMinute: h(10), endMinute: h(11)))
        #expect(!timed.isRange)
    }

    @Test func aMultiDayTimedScheduleKeepsEachEndsOwnTime() throws {
        let l = try #require(label(.timed(sTimed("2026-11-30", h(22), h(8), "2026-12-01"))))
        #expect(l.from.date == day("2026-11-30"))
        #expect(l.to.date == day("2026-12-01"))
        #expect(l.times == LabelTimes(startMinute: h(22), endMinute: h(8)))
    }

    @Test func theEndOfTheDayIsMinute1440() {
        #expect(label(.timed(sTimed("2026-11-16", h(22), h(24))))?.times == LabelTimes(startMinute: h(22), endMinute: 1440))
    }

    @Test func aTimedScheduleShowsOnTheGivenZonesWallClock() {
        #expect(label(.timed(sTimed("2026-11-16", h(10), h(11))), nyZone)?.times == LabelTimes(startMinute: h(4), endMinute: h(5)))
    }

    @Test func withTodayNamesASingleDayNearItAndKeepsTheDatesOfARangeAndOfFartherDays() throws {
        func near(_ s: Schedule) -> ScheduleLabel? { label(s, today: "2026-11-17") }
        #expect(near(sAllDay("2026-11-16"))?.from.name == .yesterday)
        #expect(near(sAllDay("2026-11-17"))?.from.name == .today)
        #expect(near(sAllDay("2026-11-18"))?.from.name == .tomorrow)
        #expect(near(sAllDay("2026-11-19"))?.from.name == .date)
        #expect(near(sAllDay("2026-11-15"))?.from.name == .date)
        let range = try #require(near(sAllDay("2026-11-17", "2026-11-18")))
        #expect(range.from.name == .date)
        #expect(range.to.name == .date)
        #expect(near(.timed(sTimed("2026-11-17", h(10), h(11))))?.from.name == .today)
        let across = try #require(near(.timed(sTimed("2026-11-17", h(22), h(2), "2026-11-18"))))
        #expect(across.from.name == .today)
        #expect(across.to.name == .tomorrow)
    }
}

struct ShiftScheduleTests {
    private func shifted(_ s: Schedule, minutes: Int = 0, days: Int = 0, _ z: TimeZone = berlinZone) -> Wall2? {
        timedWall(shiftSchedule(s, z, minutes: minutes, days: days), z)
    }

    private func tm(_ d: String, _ from: Int, _ to: Int, _ endDay: String? = nil, _ tz: String = berlinTZ) -> Schedule {
        .timed(sTimed(d, from, to, endDay, tz))
    }

    @Test func hasNothingToMoveWithoutADate() {
        #expect(shiftSchedule(.none, berlinZone, days: 1) == nil)
        #expect(shiftSchedule(.none, berlinZone, minutes: 15) == nil)
    }

    @Test func movesBothDatesOfAnAllDayScheduleByDaysAndRefusesMinutes() {
        #expect(shiftSchedule(sAllDay("2026-11-16", "2026-11-18"), berlinZone, days: 1) == sAllDay("2026-11-17", "2026-11-19"))
        #expect(shiftSchedule(sAllDay("2026-11-01"), berlinZone, days: -1) == sAllDay("2026-10-31"))
        #expect(shiftSchedule(sAllDay("2026-11-16"), berlinZone, minutes: 15) == nil)
    }

    @Test func movesATimedScheduleByDaysKeepingItsWallTimesAcrossADstChange() {
        #expect(shifted(tm("2026-03-28", h(10), h(11)), days: 1) == Wall2(w("2026-03-29", h(10)), w("2026-03-29", h(11)), berlinTZ))
        #expect(shifted(tm("2026-10-24", h(10), h(11)), days: 1) == Wall2(w("2026-10-25", h(10)), w("2026-10-25", h(11)), berlinTZ))
        #expect(shifted(tm("2026-10-25", h(10), h(11)), days: -1) == Wall2(w("2026-10-24", h(10)), w("2026-10-24", h(11)), berlinTZ))
        #expect(
            shifted(tm("2026-03-07", h(9), h(10), "2026-03-07", nyTZ), days: 1, nyZone)
                == Wall2(w("2026-03-08", h(9)), w("2026-03-08", h(10)), nyTZ)
        )
    }

    @Test func movesAMultiDayTimedScheduleByDaysAndAnEndAtMidnightStaysMidnight() {
        #expect(shifted(tm("2026-11-16", h(22), h(8), "2026-11-17"), days: 1) == Wall2(w("2026-11-17", h(22)), w("2026-11-18", h(8)), berlinTZ))
        #expect(shifted(tm("2026-11-16", h(22), h(24)), days: 1) == Wall2(w("2026-11-17", h(22)), w("2026-11-18", h(0)), berlinTZ))
    }

    @Test func writesTheDeviceZoneAsTz() {
        let r = shiftSchedule(tm("2026-11-16", h(10), h(11), "2026-11-16", nyTZ), berlinZone, days: 1)
        #expect(r?.asTimed?.tz == berlinTZ)
    }

    @Test func movesTheStartToTheNextGridLineInTheDirectionKeepingTheDuration() {
        #expect(shifted(tm("2026-11-16", h(10, 7), h(11, 7)), minutes: 15)?.start == w("2026-11-16", h(10, 15)))
        #expect(shifted(tm("2026-11-16", h(10, 7), h(11, 7)), minutes: 15)?.end == w("2026-11-16", h(11, 15)))
        #expect(shifted(tm("2026-11-16", h(10, 7), h(11, 7)), minutes: -15)?.start == w("2026-11-16", h(10)))
        #expect(shifted(tm("2026-11-16", h(10, 7), h(11, 7)), minutes: -15)?.end == w("2026-11-16", h(11)))
        #expect(shifted(tm("2026-11-16", h(10), h(11)), minutes: 15)?.start == w("2026-11-16", h(10, 15)))
        #expect(shifted(tm("2026-11-16", h(10), h(11)), minutes: -15)?.start == w("2026-11-16", h(9, 45)))
        #expect(shifted(tm("2026-11-16", h(10), h(11)), minutes: -15)?.end == w("2026-11-16", h(10, 45)))
    }

    @Test func movesTheEndByTheSameTimeAsTheStartAcrossADstChange() throws {
        // 25 Oct 2026: 02:50 CEST + 15 minutes of the grid is 03:00 CET, 70 real minutes later.
        let s = sTimed("2026-10-25", h(2, 50), h(5))
        let r = try #require(shiftSchedule(.timed(s), berlinZone, minutes: 15)?.asTimed)
        #expect(wallAt(r.startAt, berlinZone) == w("2026-10-25", h(3)))
        #expect(r.startAt.timeIntervalSince(s.startAt) == 70 * 60)
        #expect(r.endAt.timeIntervalSince(s.endAt) == 70 * 60)
    }

    @Test func neverMovesTheStartAgainstTheStepAcrossTheRepeatedHour() throws {
        func cet(_ hh: Int, _ mm: Int) -> Date { at("2026-10-25", h(hh, mm)).addingTimeInterval(3600) } // the second 02:xx
        func run(_ start: Date, _ minutes: Int) throws -> TimeInterval {
            let r = try #require(shiftSchedule(.at(start, start.addingTimeInterval(3600), berlinTZ), berlinZone, minutes: minutes)?.asTimed)
            return r.startAt.timeIntervalSince(start)
        }
        #expect(try run(cet(2, 10), 15) == 5 * 60) // 02:10 CET -> 02:15 CET, not the earlier 02:15 CEST
        #expect(try run(cet(2, 20), -15) == -5 * 60) // 02:20 CET -> 02:15 CET
        #expect(try run(at("2026-10-25", h(2, 20)), 15) == 10 * 60) // 02:20 CEST -> 02:30 CEST
    }

    @Test func isNilWhenTheShiftedEndLandsOnTheNextDayAcrossTheRepeatedHour() {
        #expect(shiftSchedule(tm("2026-10-25", h(2, 50), h(23, 50)), berlinZone, minutes: 15) == nil)
    }

    @Test func isNilForNoMove() {
        let s = tm("2026-11-16", h(10), h(11))
        #expect(shiftSchedule(s, berlinZone) == nil)
        #expect(shiftSchedule(s, berlinZone, minutes: 0, days: 0) == nil)
        #expect(shiftSchedule(sAllDay("2026-11-16"), berlinZone, days: 0) == nil)
    }

    @Test func isNilForAOneDayTaskWhoseStartWouldMoveToTheNextDay() {
        #expect(shiftSchedule(tm("2026-11-16", h(23, 45), h(24)), berlinZone, minutes: 15) == nil)
    }

    @Test func staysInsideTheDayOfAScheduleThatIsInsideOne() {
        #expect(shiftSchedule(tm("2026-11-16", h(23, 30), h(24)), berlinZone, minutes: 15) == nil)
        #expect(shiftSchedule(tm("2026-11-16", h(0), h(1)), berlinZone, minutes: -15) == nil)
        let a = shifted(tm("2026-11-16", h(22, 45), h(23, 45)), minutes: 15)
        #expect(a?.start == w("2026-11-16", h(23)))
        #expect(a?.end == w("2026-11-17", h(0)))
        #expect(shifted(tm("2026-11-16", h(0, 15), h(1)), minutes: -15)?.start == w("2026-11-16", h(0)))
    }

    @Test func movesAScheduleThatCrossesMidnightFreelyByTheSnappedStep() {
        let a = shifted(tm("2026-11-16", h(22, 7), h(1), "2026-11-17"), minutes: 15)
        #expect(a?.start == w("2026-11-16", h(22, 15)))
        #expect(a?.end == w("2026-11-17", h(1, 8)))
        let b = shifted(tm("2026-11-16", h(0), h(2), "2026-11-17"), minutes: -15)
        #expect(b?.start == w("2026-11-15", h(23, 45)))
        #expect(b?.end == w("2026-11-17", h(1, 45)))
    }

    @Test func aMinuteAndADayTogetherMoveBoth() {
        let a = shifted(tm("2026-11-16", h(10), h(11)), minutes: 15, days: 1)
        #expect(a?.start == w("2026-11-17", h(10, 15)))
        #expect(a?.end == w("2026-11-17", h(11, 15)))
    }
}

struct SlotScheduleTests {
    @Test func isTheWallTimeOnThatDayForTheDurationInTheZone() {
        let s = slotSchedule(day("2026-11-16"), h(9), 60, berlinZone)
        #expect(timedWall(s) == Wall2(w("2026-11-16", h(9)), w("2026-11-16", h(10)), berlinTZ))
        #expect(validSchedule(s))
    }

    @Test func allowsAnEndAt2400() {
        let s = slotSchedule(day("2026-11-16"), h(23), 60, berlinZone)
        #expect(timedWall(s)?.end == w("2026-11-17", h(0)))
        #expect(validSchedule(s))
    }

    @Test func readsTheMinuteOnADstDaysWallClock() {
        let wl = timedWall(slotSchedule(day("2026-03-29"), h(9), 30, berlinZone))
        #expect(wl?.start == w("2026-03-29", h(9)))
        #expect(wl?.end == w("2026-03-29", h(9, 30)))
    }
}

struct OffsetScheduleTests {
    private func offset(_ s: Schedule, _ days: Int, _ minutes: Int, _ z: TimeZone = berlinZone) -> Wall2? {
        timedWall(offsetSchedule(s, z, days: days, minutes: minutes), z)
    }

    private func tm(_ d: String, _ from: Int, _ to: Int, _ endDay: String? = nil, _ tz: String = berlinTZ) -> Schedule {
        .timed(sTimed(d, from, to, endDay, tz))
    }

    @Test func movesATimedScheduleExactlyDaysAndMinutesNoSnapToTheGrid() {
        #expect(offset(tm("2026-11-16", h(10, 7), h(11)), 1, 45) == Wall2(w("2026-11-17", h(10, 52)), w("2026-11-17", h(11, 45)), berlinTZ))
        let b = offset(tm("2026-11-16", h(10, 7), h(11)), 0, -7)
        #expect(b?.start == w("2026-11-16", h(10)))
        #expect(b?.end == w("2026-11-16", h(10, 53)))
    }

    @Test func keepsTheWallTimesAcrossTheDstChangesOfBerlin() {
        #expect(offset(tm("2026-03-28", h(10), h(11)), 1, 0)?.start == w("2026-03-29", h(10)))
        #expect(offset(tm("2026-03-28", h(10), h(11)), 1, 0)?.end == w("2026-03-29", h(11)))
        #expect(offset(tm("2026-10-24", h(10), h(11)), 1, 0)?.start == w("2026-10-25", h(10)))
        #expect(offset(tm("2026-10-25", h(10), h(11)), -1, 0)?.start == w("2026-10-24", h(10)))
        #expect(offset(tm("2026-10-25", h(10), h(11)), -1, 0)?.end == w("2026-10-24", h(11)))
    }

    @Test func carriesMinutesOverMidnightAndAnEndAtMidnightStaysMidnight() {
        let a = offset(tm("2026-11-16", h(23), h(24)), 0, 60)
        #expect(a?.start == w("2026-11-17", 0))
        #expect(a?.end == w("2026-11-17", h(1)))
        let b = offset(tm("2026-11-16", h(22), h(24)), 1, 0)
        #expect(b?.start == w("2026-11-17", h(22)))
        #expect(b?.end == w("2026-11-18", 0))
    }

    @Test func movesATimedScheduleAcrossDaysKeepingItsSpan() {
        let a = offset(tm("2026-11-16", h(22), h(2), "2026-11-17"), 2, 15)
        #expect(a?.start == w("2026-11-18", h(22, 15)))
        #expect(a?.end == w("2026-11-19", h(2, 15)))
    }

    @Test func writesTheZoneAsTz() {
        let r = offsetSchedule(tm("2026-11-16", h(10), h(11), "2026-11-16", nyTZ), berlinZone, days: 1, minutes: 0)
        #expect(r?.asTimed?.tz == berlinTZ)
    }

    @Test func movesAnAllDayScheduleByDaysOnlyAndHasNothingToMoveWithoutADate() {
        #expect(offsetSchedule(sAllDay("2026-11-16", "2026-11-18"), berlinZone, days: -2, minutes: 30) == sAllDay("2026-11-14", "2026-11-16"))
        #expect(offsetSchedule(.none, berlinZone, days: 1, minutes: 0) == nil)
    }
}
