// Port of apps/android/model/src/test/kotlin/com/todopia/model/repeat/SeriesTest.kt
// The series cases of web/src/lib/model/repeat.test.ts and server/internal/planner/series/series_test.go.
import Foundation
import Testing
import TPCore
import TPProto
@testable import TPModel

struct SeriesTests {
    private let berlin = zone("Europe/Berlin")
    private let ny = zone("America/New_York")
    private let today = day("2026-11-16")

    private func days(_ ns: [Int]) -> [String] { ns.map(isoOfEpochDay) }

    /// A timed schedule's task: starting at `minute` of `iso` on the wall clock of `zone`.
    private func timedAt(_ rule: String, _ iso: String, _ minute: Int, _ durationMin: Int, _ z: TimeZone? = nil) -> PbTask {
        let z = z ?? berlin
        let start = atWallTime(day(iso), minute, z)
        return timed(rule, rfc3339(start), rfc3339(start.addingTimeInterval(TimeInterval(durationMin * 60))), z.identifier)
    }

    @Test func aSeriesNeedsALiveNotClosedScheduledTaskWithAValidRuleASubtaskIsOne() {
        let ok = "2026-11-16"
        #expect(Series.of(allDay("FREQ=DAILY", ok)) != nil)
        #expect(Series.of(allDay("", ok)) == nil, "plain")
        #expect(Series.of(with(allDay("FREQ=DAILY", ok)) { $0.status = .done }) == nil, "done")
        #expect(Series.of(with(allDay("FREQ=DAILY", ok)) { $0.status = .wontDo }) == nil, "won't do")
        #expect(Series.of(with(allDay("FREQ=DAILY", ok)) { $0.deletedAt = ts(instant("2026-01-01T00:00:00Z")) }) == nil, "trashed")
        #expect(Series.of(with(allDay("FREQ=DAILY", ok)) { $0.parentTaskID = "p" }) != nil, "a subtask (ADR 0068)")
        var undated = PbTask()
        undated.id = "u"
        undated.status = .todo
        undated.rrule = "FREQ=DAILY"
        #expect(Series.of(undated) == nil, "undated")
        #expect(Series.of(allDay("FREQ=DAILY;INTERVAL=1", ok)) == nil, "unparseable")
        #expect(Series.of(allDay("FREQ=WEEKLY;BYDAY=MO", ok, mode: .completion)) == nil, "completion with BY parts")
        #expect(Series.of(allDay("FREQ=DAILY", ok, "2026-11-15")) == nil, "end before start")
        // A row from before M5b (mode unspecified) reads as due.
        #expect(Series.of(allDay("FREQ=DAILY", ok, mode: .unspecified))?.mode == .due)
    }

    @Test func aTimedSeriesNeedsAKnownZoneAndAPositiveDuration() {
        let s = "2026-11-23T09:00:00Z"
        let e = "2026-11-23T10:00:00Z"
        for tz in ["Mars/Olympus", "", "Local", "Europe/./Berlin", "Europe//Berlin"] {
            #expect(Series.of(timed("FREQ=DAILY", s, e, tz)) == nil, "zone '\(tz)'")
        }
        #expect(Series.of(timed("FREQ=DAILY", s, s, "UTC")) == nil, "empty")
        #expect(Series.of(timed("FREQ=DAILY", s, e, "Europe/Berlin")) != nil)
    }

    @Test func readsTheAnchorSpanExdatesAndLastOfAnAllDaySeries() throws {
        let s = try #require(
            Series.of(allDay("FREQ=WEEKLY;BYDAY=MO;COUNT=3", "2026-11-16", "2026-11-18", exdates: ["2026-11-23", "junk"]))
        )
        #expect(s.anchor == day("2026-11-16"))
        #expect(s.spanDays == 2)
        #expect(s.timed == nil)
        #expect(s.exdates == [day("2026-11-23")])
        #expect(s.last == day("2026-11-30")) // the current + 2 rule dates, the exdated one counting
        #expect(s.rule == parseRule("FREQ=WEEKLY;BYDAY=MO;COUNT=3"))
        #expect(Series.of(allDay("FREQ=DAILY;UNTIL=20261231", "2026-11-16"))?.last == day("2026-12-31"))
        #expect(try #require(Series.of(allDay("FREQ=DAILY", "2026-11-16"))).last == nil)
    }

    @Test func aTimedSeriesIsReadOnTheWallClockOfItsZone() throws {
        // 22:00 in New York on Monday 16 Nov is 04:00 on Tuesday in Berlin.
        let t = timedAt("FREQ=WEEKLY;BYDAY=MO", "2026-11-16", 22 * 60, 90, ny)
        let s = try #require(Series.of(t))
        #expect(s.anchor == day("2026-11-16"))
        let shape = try #require(s.timed)
        #expect(shape.startMinute == 22 * 60)
        #expect(shape.duration == 90 * 60)
        #expect(shape.tz == "America/New_York")
        #expect(s.spanDays == 0)
        #expect(currentOccurrence(t) == "2026-11-16")
        // Ending at 00:30 the next day.
        #expect(Series.of(timedAt("FREQ=DAILY", "2026-11-16", 23 * 60, 90, ny))?.spanDays == 1)
        // A timed task ending at midnight closes its day.
        #expect(Series.of(timedAt("FREQ=DAILY", "2026-11-16", 23 * 60, 60))?.spanDays == 0)
        #expect(currentOccurrence(allDay("", "2026-11-16")) == nil)
    }

    @Test func theSeriesShapeOfAnAnchorFromTheServersTestOfShape() throws {
        let t = timed(
            "FREQ=WEEKLY;BYDAY=MO;COUNT=3",
            "2026-11-23T08:45:00Z",
            "2026-11-24T00:15:00Z",
            "Europe/Berlin",
            exdates: ["2026-11-30"]
        )
        let s = try #require(Series.of(t))
        #expect(s.timed?.zone.identifier == "Europe/Berlin")
        #expect(s.timed?.startMinute == 9 * 60 + 45)
        #expect(s.timed?.duration == 15.5 * 3600)
        #expect(s.anchor == day("2026-11-23"))
        #expect(s.spanDays == 1)
        #expect(s.exdates == [day("2026-11-30")])
        #expect(s.last == day("2026-12-07")) // the anchor and two rule dates, the exdated one counting
        // An end at midnight closes the day before; an all-day span is end - start.
        let m = Series.of(timed("FREQ=DAILY", "2026-11-23T22:00:00Z", "2026-11-23T23:00:00Z", "Europe/Berlin"))
        #expect(m?.spanDays == 0)
        #expect(m?.anchor == day("2026-11-23"))
        let a = try #require(Series.of(allDay("FREQ=MONTHLY;UNTIL=20270131", "2026-11-23", "2026-11-25")))
        #expect(a.spanDays == 2)
        #expect(a.timed == nil)
        #expect(a.last == day("2027-01-31"))
        // An empty mode reads as due; completion mode with COUNT=1 ends at the anchor, a larger COUNT at some completion.
        let unspecified = try #require(Series.of(allDay("FREQ=DAILY", "2026-11-23", mode: .unspecified)))
        #expect(unspecified.mode == .due)
        #expect(unspecified.last == nil)
        let one = try #require(Series.of(allDay("FREQ=DAILY;COUNT=1", "2026-11-23", mode: .completion)))
        #expect(one.last == one.anchor)
        #expect(try #require(Series.of(allDay("FREQ=DAILY;COUNT=3", "2026-11-23", mode: .completion))).last == nil)
    }

    @Test func theCurrentOccurrenceIsTheStartEvenOffTheRulesDays() {
        let t = allDay("FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261209", "2026-11-17", exdates: ["2026-11-23"])
        #expect(currentOccurrence(t) == "2026-11-17")
        #expect(isOccurrence(t, "2026-11-17"))
    }

    @Test func aRuleDateAfterTheStartNotAnExdateWithinUntilIsAnOccurrence() {
        let t = allDay("FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261209", "2026-11-17", exdates: ["2026-11-23"])
        #expect(isOccurrence(t, "2026-11-18"))
        #expect(isOccurrence(t, "2026-11-25"))
        #expect(isOccurrence(t, "2026-12-09")) // UNTIL inclusive
        #expect(!isOccurrence(t, "2026-11-23")) // exdate
        #expect(!isOccurrence(t, "2026-11-19")) // off the rule
        #expect(!isOccurrence(t, "2026-11-16")) // before the start
        #expect(!isOccurrence(t, "2026-12-14")) // after UNTIL
        #expect(!isOccurrence(t, "2026-02-31"))
        #expect(!isOccurrence(t, ""))
    }

    @Test func countEndsItAndCompletionModeHasOnlyTheCurrentOccurrence() {
        let c = allDay("FREQ=DAILY;COUNT=3", "2026-11-16")
        #expect([isOccurrence(c, "2026-11-18"), isOccurrence(c, "2026-11-19")] == [true, false])
        let m = allDay("FREQ=DAILY", "2026-11-16", mode: .completion)
        #expect([isOccurrence(m, "2026-11-16"), isOccurrence(m, "2026-11-17")] == [true, false])
    }

    @Test func theAnchorIsTheCurrentOccurrenceEvenWhenMovedOrExdatedAndAfterSkipsExdates() throws {
        let s = try #require(Series.of(allDay("FREQ=WEEKLY;BYDAY=MO,WE;COUNT=5", "2026-11-23", exdates: ["2026-11-25"])))
        // Rule dates: 23 (anchor), 25 (exdated), 30, 2 Dec, 7 Dec = the 5th, the last.
        let expected: [(String, Bool)] = [
            ("2026-11-23", true),
            ("2026-11-25", false),
            ("2026-11-30", true),
            ("2026-12-02", true),
            ("2026-12-07", true),
            ("2026-12-09", false), // after Last
            ("2026-11-24", false), // no rule date
            ("2026-11-16", false), // before the anchor
        ]
        for (d, want) in expected { #expect(s.isOccurrence(day(d)) == want, "\(d)") }
        #expect(iso(s.after(day("2026-11-23"))) == "2026-11-30")
        #expect(s.after(day("2026-12-07")) == nil)
        let moved = try #require(Series.of(allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-24", exdates: ["2026-11-24"])))
        #expect(moved.isOccurrence(day("2026-11-24")) && !moved.isOccurrence(day("2026-11-23")) && moved.isOccurrence(day("2026-11-30")))
        let comp = try #require(Series.of(allDay("FREQ=DAILY", "2026-11-23", mode: .completion)))
        #expect(comp.isOccurrence(comp.anchor) && !comp.isOccurrence(comp.anchor + 1))
        #expect(comp.after(comp.anchor) == nil)
    }

    @Test func futureOccurrencesAreTheDatesAfterTheAnchorInTheWindowMinusExdatesUpToCountOrUntil() throws {
        let s = try #require(Series.of(allDay("FREQ=WEEKLY;BYDAY=TU,TH", "2026-11-17", exdates: ["2026-11-19"])))
        #expect(days(s.futureOccurrences(from: day("2026-11-01"), to: day("2026-11-30"))) == ["2026-11-24", "2026-11-26"])
        #expect(
            days(s.futureOccurrences(from: day("2026-11-26"), to: day("2026-12-03"))) == ["2026-11-26", "2026-12-01", "2026-12-03"]
        )
        #expect(s.futureOccurrences(from: day("2026-11-27"), to: day("2026-11-30")).isEmpty)
        let c = try #require(Series.of(allDay("FREQ=DAILY;COUNT=4", "2026-11-16", exdates: ["2026-11-17"])))
        #expect(days(c.futureOccurrences(from: day("2026-11-16"), to: day("2026-12-31"))) == ["2026-11-18", "2026-11-19"])
        let u = try #require(Series.of(allDay("FREQ=DAILY;UNTIL=20261118", "2026-11-16")))
        #expect(days(u.futureOccurrences(from: day("2026-11-01"), to: day("2026-12-31"))) == ["2026-11-17", "2026-11-18"])
    }

    @Test func noFutureOccurrencesInCompletionMode() throws {
        let s = try #require(Series.of(allDay("FREQ=DAILY", "2026-11-16", mode: .completion)))
        #expect(s.futureOccurrences(from: day("2026-11-16"), to: day("2026-12-31")).isEmpty)
    }

    @Test func anAllDayOccurrenceKeepsTheSpan() throws {
        let s = try #require(Series.of(allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16", "2026-11-17")))
        #expect(s.occurrenceSchedule(day("2026-11-30")) == .days("2026-11-30", "2026-12-01"))
    }

    @Test func aTimedOccurrenceStartsAtTheWallTimeInTzAndLastsTheDurationShownFromAnotherZone() throws {
        let t = timedAt("FREQ=WEEKLY;BYDAY=MO", "2026-11-16", 22 * 60, 90, ny)
        let s = try #require(Series.of(t))
        let o = try #require(s.occurrenceSchedule(day("2026-11-23")).asTimed)
        #expect(o.tz == "America/New_York")
        #expect(wallAt(o.startAt, ny) == WallAt("2026-11-23", 22 * 60))
        #expect(wallAt(o.startAt, berlin) == WallAt("2026-11-24", 4 * 60))
        #expect(o.endAt.timeIntervalSince(o.startAt) == 90 * 60)
        // The current occurrence is the task's own schedule.
        #expect(s.occurrenceSchedule(s.anchor) == scheduleOf(t))
    }

    @Test func theSpringForwardGapMovesTheStartForwardTheFallBackOverlapTakesTheEarlierInstant() throws {
        let gap = try #require(Series.of(timedAt("FREQ=WEEKLY;BYDAY=SU", "2027-03-21", 2 * 60 + 30, 60)))
        let g = try #require(gap.occurrenceSchedule(day("2027-03-28")).asTimed)
        #expect(wallAt(g.startAt, berlin) == WallAt("2027-03-28", 3 * 60 + 30))
        #expect(wallAt(g.endAt, berlin) == WallAt("2027-03-28", 4 * 60 + 30))
        let overlap = try #require(Series.of(timedAt("FREQ=WEEKLY;BYDAY=SU", "2026-10-18", 2 * 60 + 30, 60)))
        let o = try #require(overlap.occurrenceSchedule(day("2026-10-25")).asTimed)
        #expect(o.startAt == instant("2026-10-25T00:30:00Z")) // 02:30 CEST, the first of the two
        #expect(o.endAt == instant("2026-10-25T01:30:00Z")) // an hour later: 02:30 CET
    }

    @Test func aTimedOccurrenceDateOnAnotherClockIsItsStartInstantsDateThere() throws {
        // 09:00 in Tokyo on Tuesday 17 Nov is 19:00 on Monday 16 Nov in New York.
        let tokyo = zone("Asia/Tokyo")
        let s = try #require(Series.of(timedAt("FREQ=WEEKLY;BYDAY=TU", "2026-11-17", 9 * 60, 60, tokyo)))
        #expect(isoOfEpochDay(s.occurrenceDayIn(day("2026-11-17"), ny)) == "2026-11-16")
        #expect(isoOfEpochDay(s.occurrenceDayIn(day("2026-11-24"), ny)) == "2026-11-23")
        #expect(isoOfEpochDay(s.occurrenceDayIn(day("2026-11-24"), tokyo)) == "2026-11-24")
        let a = try #require(Series.of(allDay("FREQ=DAILY", "2026-11-16")))
        #expect(isoOfEpochDay(a.occurrenceDayIn(day("2026-11-18"), ny)) == "2026-11-18")
    }

    @Test func nextStartInDueModeIsTheNextOccurrenceSkippingExdatesWithinCount() {
        #expect(Series.of(allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16", exdates: ["2026-11-23"]))?.nextStart(today) == day("2026-11-30"))
        #expect(Series.of(allDay("FREQ=DAILY;COUNT=1", "2026-11-16"))?.nextStart(today) == nil)
    }

    @Test func nextStartInCompletionModeIsTodayPlusTheIntervalClampedAndCountOneAndUntilEndIt() throws {
        func m(_ rrule: String) throws -> Series { try #require(Series.of(allDay(rrule, "2027-01-31", mode: .completion))) }
        #expect(iso(try m("FREQ=MONTHLY").nextStart(day("2027-01-31"))) == "2027-02-28")
        #expect(iso(try m("FREQ=DAILY;INTERVAL=3").nextStart(day("2027-02-10"))) == "2027-02-13")
        #expect(try m("FREQ=MONTHLY;COUNT=1").nextStart(day("2027-01-31")) == nil)
        #expect(try m("FREQ=MONTHLY;UNTIL=20270227").nextStart(day("2027-01-31")) == nil)
        #expect(try m("FREQ=MONTHLY;UNTIL=20270228").nextStart(day("2027-01-31")) == day("2027-02-28"))
    }

    @Test func todayIsTheDevicesDateForAnAllDaySeriesAndTheDateInTzForATimedOne() {
        let now = atWallTime(epochDayOfCivil(2026, 11, 17), 3 * 60, berlin) // 03:00 Tue in Berlin = 21:00 Mon in New York
        #expect(isoOfEpochDay(seriesToday(allDay("FREQ=DAILY", "2026-11-16"), now, berlin)) == "2026-11-17")
        #expect(isoOfEpochDay(seriesToday(timedAt("FREQ=DAILY", "2026-11-16", 9 * 60, 30, ny), now, berlin)) == "2026-11-16")
        // A zone this device does not know: the device's date, no throw.
        let unknown = with(timedAt("FREQ=DAILY", "2026-11-16", 9 * 60, 30, ny)) { $0.tz = "Nowhere/Unknown" }
        #expect(isoOfEpochDay(seriesToday(unknown, now, berlin)) == "2026-11-17")
    }

    @Test func anAllDayTaskStaysAllDayWhenItsScheduleKindIsAllDay() {
        #expect(allDay("FREQ=DAILY", "2026-11-16").scheduleKind == .allDay)
        #expect(day("2026-11-16") == epochDayOfCivil(2026, 11, 16))
    }
}
