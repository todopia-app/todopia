// Port of apps/android/model/src/test/kotlin/com/todopia/model/reminders/ReminderFiresTest.kt
// server/internal/planner/series/fire_test.go (TestFireAt, TestNextFire, TestNextFireReachesPastThePeriod, TestDesired,
// TestNextFireAgreesWithAWalk, TestMayKeepDue), the semantics of docs/specs/2026-11-17-m5c-reminders-design.md §4.
import Foundation
import Testing
import TPCore
import TPProto
@testable import TPModel

struct ReminderFiresTests {
    private let berlin = zone("Europe/Berlin")
    private let noZone: TimeZone? = nil

    private func before(_ m: Int) -> Reminder { .timed(beforeMin: m) }
    private func onDay(_ days: Int, _ minute: Int) -> Reminder { .allDay(daysBefore: days, minute: minute) }

    private func berlinTimed(_ rule: String, _ start: String, _ end: String, _ exdates: String..., tz: String = "Europe/Berlin") -> PbTask {
        timed(rule, start, end, tz, exdates: exdates)
    }

    private func withReminders(_ t: PbTask, _ r: Reminder...) -> PbTask { with(t) { $0.reminders = toPb(r) } }

    // ---- FireAt ----

    private struct FireAtCase {
        let name: String
        let t: PbTask
        let day: String
        let r: Reminder
        let zone: TimeZone?
        let want: String?
    }

    @Test func fireAtTable() {
        let plain = berlinTimed("", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z")
        let doneT = with(plain) { $0.status = .done }
        let trashed = with(plain) { $0.deletedAt = ts(instant(ms: 0)) }
        let daily = berlinTimed("FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "2026-11-24")
        let cases = [
            FireAtCase(name: "timed 15 min before", t: plain, day: "2026-11-23", r: before(15), zone: berlin, want: "2026-11-23T08:45:00Z"),
            FireAtCase(name: "timed needs no zone", t: plain, day: "2026-11-23", r: before(0), zone: noZone, want: "2026-11-23T09:00:00Z"),
            FireAtCase(name: "all-day the day before at 09:00", t: allDay("", "2026-11-23"), day: "2026-11-23", r: onDay(1, 540), zone: berlin, want: "2026-11-22T08:00:00Z"),
            FireAtCase(name: "all-day in the spring gap moves forward", t: allDay("", "2026-03-29"), day: "2026-03-29", r: onDay(0, 150), zone: berlin, want: "2026-03-29T01:30:00Z"),
            FireAtCase(name: "timed in the fall overlap takes the earlier", t: berlinTimed("FREQ=DAILY", "2026-10-24T00:30:00Z", "2026-10-24T01:00:00Z"), day: "2026-10-25", r: before(0), zone: berlin, want: "2026-10-25T00:30:00Z"),
            FireAtCase(name: "all-day in the fall overlap takes the earlier", t: allDay("", "2026-10-25"), day: "2026-10-25", r: onDay(0, 150), zone: berlin, want: "2026-10-25T00:30:00Z"),
            FireAtCase(name: "all-day without a zone", t: allDay("", "2026-11-23"), day: "2026-11-23", r: onDay(0, 540), zone: noZone, want: nil),
            FireAtCase(name: "timed reminder on an all-day task", t: allDay("", "2026-11-23"), day: "2026-11-23", r: before(15), zone: berlin, want: nil),
            FireAtCase(name: "all-day reminder on a timed task", t: plain, day: "2026-11-23", r: onDay(0, 540), zone: berlin, want: nil),
            FireAtCase(name: "a plain task's other day", t: plain, day: "2026-11-24", r: before(15), zone: berlin, want: nil),
            FireAtCase(name: "done", t: doneT, day: "2026-11-23", r: before(15), zone: berlin, want: nil),
            FireAtCase(name: "trashed", t: trashed, day: "2026-11-23", r: before(15), zone: berlin, want: nil),
            FireAtCase(name: "a series' anchor", t: daily, day: "2026-11-23", r: before(15), zone: berlin, want: "2026-11-23T08:45:00Z"),
            FireAtCase(name: "a series' later occurrence", t: daily, day: "2026-11-25", r: before(15), zone: berlin, want: "2026-11-25T08:45:00Z"),
            FireAtCase(name: "a series' exdate", t: daily, day: "2026-11-24", r: before(15), zone: berlin, want: nil),
            FireAtCase(name: "before a series' anchor", t: daily, day: "2026-11-22", r: before(15), zone: berlin, want: nil),
        ]
        for c in cases {
            #expect(ReminderFires.fireAt(c.t, occurrence: day(c.day), c.r, userZone: c.zone) == c.want.map(instant), "\(c.name)")
        }
    }

    // ---- NextFire ----

    private struct NextCase {
        let name: String
        let t: PbTask
        let r: Reminder
        let zone: TimeZone?
        let after: String
        let occ: String?
        let fire: String?
    }

    @Test func nextFireTable() throws {
        let plain = berlinTimed("", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z")
        let weekly = berlinTimed("FREQ=WEEKLY;COUNT=4", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "2026-11-30")
        let completion = with(berlinTimed("FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z")) { $0.repeatMode = .completion }
        let overdue = berlinTimed("FREQ=DAILY", "2026-11-20T09:00:00Z", "2026-11-20T10:00:00Z")
        let twice = berlinTimed("FREQ=DAILY;COUNT=2", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z")
        let yearly = allDay("FREQ=YEARLY", "2027-01-10")
        let doneT = with(berlinTimed("FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z")) { $0.status = .done }
        let trashed = with(berlinTimed("FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z")) { $0.deletedAt = ts(instant(ms: 0)) }
        var unscheduled = PbTask()
        unscheduled.status = .todo
        unscheduled.scheduleKind = .none
        let cases = [
            NextCase(name: "plain, before its fire", t: plain, r: before(15), zone: berlin, after: "2026-11-23T08:00:00Z", occ: "2026-11-23", fire: "2026-11-23T08:45:00Z"),
            NextCase(name: "plain, at its fire", t: plain, r: before(15), zone: berlin, after: "2026-11-23T08:45:00Z", occ: nil, fire: nil),
            NextCase(name: "plain, after its fire", t: plain, r: before(15), zone: berlin, after: "2026-11-23T08:50:00Z", occ: nil, fire: nil),
            NextCase(name: "multi-day all-day reminds of its start", t: allDay("", "2026-11-23", "2026-11-25"), r: onDay(0, 540), zone: berlin, after: "2026-11-20T00:00:00Z", occ: "2026-11-23", fire: "2026-11-23T08:00:00Z"),
            NextCase(name: "multi-day all-day, start passed", t: allDay("", "2026-11-23", "2026-11-25"), r: onDay(0, 540), zone: berlin, after: "2026-11-23T08:00:00Z", occ: nil, fire: nil),
            NextCase(name: "all-day without a zone", t: allDay("", "2026-11-23"), r: onDay(0, 540), zone: noZone, after: "2026-11-20T00:00:00Z", occ: nil, fire: nil),
            NextCase(name: "all-day series without a zone", t: yearly, r: onDay(0, 540), zone: noZone, after: "2026-11-20T00:00:00Z", occ: nil, fire: nil),
            NextCase(name: "weekly: the anchor", t: weekly, r: before(15), zone: berlin, after: "2026-11-23T08:00:00Z", occ: "2026-11-23", fire: "2026-11-23T08:45:00Z"),
            NextCase(name: "weekly: past the exdate", t: weekly, r: before(15), zone: berlin, after: "2026-11-23T08:45:00Z", occ: "2026-12-07", fire: "2026-12-07T08:45:00Z"),
            NextCase(name: "weekly: the last by COUNT", t: weekly, r: before(15), zone: berlin, after: "2026-12-07T08:45:00Z", occ: "2026-12-14", fire: "2026-12-14T08:45:00Z"),
            NextCase(name: "weekly: after COUNT", t: weekly, r: before(15), zone: berlin, after: "2026-12-14T08:45:00Z", occ: nil, fire: nil),
            NextCase(name: "completion: the anchor", t: completion, r: before(15), zone: berlin, after: "2026-11-23T08:00:00Z", occ: "2026-11-23", fire: "2026-11-23T08:45:00Z"),
            NextCase(name: "completion: the anchor only", t: completion, r: before(15), zone: berlin, after: "2026-11-23T08:45:00Z", occ: nil, fire: nil),
            NextCase(name: "overdue current occurrence", t: overdue, r: before(15), zone: berlin, after: "2026-11-23T12:00:00Z", occ: "2026-11-24", fire: "2026-11-24T08:45:00Z"),
            NextCase(name: "28 days before across a year end", t: yearly, r: onDay(28, 540), zone: berlin, after: "2026-12-01T00:00:00Z", occ: "2027-01-10", fire: "2026-12-13T08:00:00Z"),
            NextCase(name: "28 days before, the next year", t: yearly, r: onDay(28, 540), zone: berlin, after: "2026-12-13T08:00:00Z", occ: "2028-01-10", fire: "2027-12-13T08:00:00Z"),
            NextCase(name: "COUNT=2: the last", t: twice, r: before(15), zone: berlin, after: "2026-11-24T08:44:00Z", occ: "2026-11-24", fire: "2026-11-24T08:45:00Z"),
            NextCase(name: "COUNT=2: after the last", t: twice, r: before(15), zone: berlin, after: "2026-11-24T08:45:00Z", occ: nil, fire: nil),
            NextCase(name: "done", t: doneT, r: before(15), zone: berlin, after: "2026-11-01T00:00:00Z", occ: nil, fire: nil),
            NextCase(name: "trashed", t: trashed, r: before(15), zone: berlin, after: "2026-11-01T00:00:00Z", occ: nil, fire: nil),
            NextCase(name: "unscheduled", t: unscheduled, r: before(15), zone: berlin, after: "2026-11-01T00:00:00Z", occ: nil, fire: nil),
            NextCase(name: "the other kind", t: plain, r: onDay(0, 540), zone: berlin, after: "2026-11-01T00:00:00Z", occ: nil, fire: nil),
        ]
        for c in cases {
            let e = ReminderFires.nextFire(c.t, c.r, userZone: c.zone, after: instant(c.after))
            guard let occ = c.occ, let fire = c.fire else {
                #expect(e == nil, "\(c.name): got \(String(describing: e)), want none")
                continue
            }
            let f = try #require(e, "\(c.name)")
            #expect(f.reminderCode == c.r.code, "\(c.name)")
            #expect(f.occurrence == day(occ), "\(c.name)")
            #expect(f.fireAt == instant(fire), "\(c.name)")
        }
    }

    @Test func aFireCarriesTheOccurrencesStartAndWhetherItBelongsToADueSeries() throws {
        let daily = berlinTimed("FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z")
        let f = try #require(ReminderFires.nextFire(with(daily) { $0.id = "x" }, before(15), userZone: berlin, after: instant("2026-11-23T09:00:00Z")))
        #expect(f.taskId == "x")
        #expect(f.start == .timed(day: day("2026-11-24"), at: instant("2026-11-24T09:00:00Z"), end: instant("2026-11-24T10:00:00Z")))
        #expect(f.dueSeries)
        let plain = try #require(
            ReminderFires.nextFire(berlinTimed("", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z"), before(15), userZone: berlin, after: instant(ms: 0))
        )
        #expect(!plain.dueSeries)
        let comp = with(daily) { $0.repeatMode = .completion }
        #expect(!(try #require(ReminderFires.nextFire(comp, before(15), userZone: berlin, after: instant(ms: 0)))).dueSeries)
        let allDayFire = try #require(ReminderFires.nextFire(allDay("", "2026-11-23"), onDay(0, 540), userZone: berlin, after: instant(ms: 0)))
        #expect(allDayFire.start == .allDay(day: day("2026-11-23")))
    }

    // ---- a reach longer than the period: every fire comes, in order, none skipped ----

    private func steps(_ t: PbTask, _ r: Reminder, _ after: Date, _ n: Int) throws -> [Fire] {
        var cur = after
        var out: [Fire] = []
        for _ in 0..<n {
            let e = try #require(ReminderFires.nextFire(t, r, userZone: berlin, after: cur), "no fire after \(cur)")
            #expect(e.fireAt > cur, "fire \(e.fireAt) not after \(cur)")
            cur = e.fireAt
            out.append(e)
        }
        return out
    }

    @Test func dailyTwoDaysBefore() throws {
        let t = berlinTimed("FREQ=DAILY", "2026-11-17T09:00:00Z", "2026-11-17T09:30:00Z")
        let got = try steps(t, before(2880), instant("2026-11-17T09:00:00Z"), 20)
        for (i, e) in got.enumerated() {
            #expect(e.occurrence == day("2026-11-20") + i, "step \(i)")
            #expect(e.fireAt == instant("2026-11-18T09:00:00Z").addingTimeInterval(TimeInterval(86_400 * i)), "step \(i)")
        }
    }

    @Test func weeklyAllDay28DaysBefore() throws {
        let t = allDay("FREQ=WEEKLY", "2026-11-17")
        let got = try steps(t, onDay(28, 540), instant("2026-11-17T07:00:00Z"), 6)
        for (i, e) in got.enumerated() {
            #expect(e.occurrence == day("2026-12-15") + 7 * i, "step \(i)") // four occurrences ahead of the anchor
            #expect(e.fireAt == instant("2026-11-17T08:00:00Z").addingTimeInterval(TimeInterval(7 * 86_400 * i)), "step \(i)")
        }
    }

    @Test func timedDailyAcrossTheSpringGap() throws {
        let t = berlinTimed("FREQ=DAILY", "2026-03-27T01:30:00Z", "2026-03-27T02:00:00Z")
        let got = try steps(t, before(0), instant("2026-03-27T01:00:00Z"), 5)
        let wall = ["02:30", "02:30", "03:30", "02:30", "02:30"]
        for (i, e) in got.enumerated() {
            #expect(e.occurrence == day("2026-03-27") + i, "step \(i)")
            let m = minuteOfDay(e.fireAt, berlin)
            let hhmm = String(format: "%02d:%02d", m / 60, m % 60)
            #expect(hhmm == wall[i], "step \(i)")
        }
    }

    // ---- Desired ----

    private let now = instant("2026-11-23T08:50:00Z")

    private func fire(_ code: String, _ occ: String, _ at: String) -> Fire {
        Fire(taskId: "t", reminderCode: code, occurrence: day(occ), fireAt: instant(at), start: .allDay(day: day(occ)), dueSeries: false)
    }

    private struct Row: Hashable, CustomStringConvertible {
        let code: String
        let occurrence: String
        let fireAt: Date

        init(_ code: String, _ occurrence: String, _ fireAt: String) {
            self.code = code
            self.occurrence = occurrence
            self.fireAt = instant(fireAt)
        }

        init(_ f: Fire) {
            code = f.reminderCode
            occurrence = isoOfEpochDay(f.occurrence)
            fireAt = f.fireAt
        }

        var description: String { "(\(code), \(occurrence), \(rfc3339(fireAt)))" }
    }

    /// The (code, occurrence, instant) of each desired row.
    private func rows(_ fires: [Fire]) -> [Row] { fires.map(Row.init) }

    @Test func keepDueAcrossATitleChange() {
        let tk = withReminders(with(berlinTimed("", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z")) { $0.title = "renamed" }, before(15))
        let row = fire("b15", "2026-11-23", "2026-11-23T08:45:00Z")
        #expect(rows(ReminderFires.desired(tk, userZone: berlin, now: now, existing: ["b15": row])) == [Row("b15", "2026-11-23", "2026-11-23T08:45:00Z")])
    }

    @Test func aDueRowIsReplacedAfterAMove() {
        let tk = withReminders(berlinTimed("", "2026-11-23T10:00:00Z", "2026-11-23T11:00:00Z"), before(15))
        let row = fire("b15", "2026-11-23", "2026-11-23T08:45:00Z")
        #expect(rows(ReminderFires.desired(tk, userZone: berlin, now: now, existing: ["b15": row])) == [Row("b15", "2026-11-23", "2026-11-23T09:45:00Z")])
    }

    @Test func aRowNotYetDueIsRecomputed() {
        let tk = withReminders(berlinTimed("", "2026-11-23T10:00:00Z", "2026-11-23T11:00:00Z"), before(15))
        let row = fire("b15", "2026-11-23", "2026-11-23T09:00:00Z")
        #expect(rows(ReminderFires.desired(tk, userZone: berlin, now: now, existing: ["b15": row])) == [Row("b15", "2026-11-23", "2026-11-23T09:45:00Z")])
    }

    @Test func aRowIsDroppedWhenItsOccurrenceWasExdated() {
        let later = instant("2026-11-23T09:05:00Z")
        let row = fire("b1440", "2026-11-24", "2026-11-23T09:00:00Z")
        let kept = withReminders(berlinTimed("FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z"), before(1440))
        #expect(rows(ReminderFires.desired(kept, userZone: berlin, now: later, existing: ["b1440": row])) == [Row("b1440", "2026-11-24", "2026-11-23T09:00:00Z")])
        let skipped = withReminders(berlinTimed("FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "2026-11-24"), before(1440))
        #expect(rows(ReminderFires.desired(skipped, userZone: berlin, now: later, existing: ["b1440": row])) == [Row("b1440", "2026-11-25", "2026-11-24T09:00:00Z")])
    }

    @Test func aRowIsDroppedWhenTheTaskCompleted() {
        let tk = with(withReminders(berlinTimed("", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z"), before(15))) { $0.status = .done }
        let row = fire("b15", "2026-11-23", "2026-11-23T08:45:00Z")
        #expect(ReminderFires.desired(tk, userZone: berlin, now: now, existing: ["b15": row]).isEmpty)
    }

    @Test func aScheduledTaskWithoutRemindersWantsNoRow() {
        let tk = berlinTimed("", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z")
        #expect(ReminderFires.next(tk, userZone: berlin, now: now).isEmpty)
        #expect(ReminderFires.desired(tk, userZone: berlin, now: now, existing: [:]).isEmpty)
    }

    @Test func aSeriesCompletedOccurrenceMovesToTheNext() {
        // The series advanced from 2026-11-23 to 2026-11-24: the old row's occurrence is gone.
        let tk = withReminders(berlinTimed("FREQ=DAILY", "2026-11-24T09:00:00Z", "2026-11-24T10:00:00Z"), before(15))
        let row = fire("b15", "2026-11-23", "2026-11-23T08:45:00Z")
        #expect(rows(ReminderFires.desired(tk, userZone: berlin, now: now, existing: ["b15": row])) == [Row("b15", "2026-11-24", "2026-11-24T08:45:00Z")])
    }

    @Test func aReminderTheTaskNoLongerHasIsNotDesiredAndTheOrderIsTheTasks() {
        let tk = withReminders(berlinTimed("", "2026-11-23T10:00:00Z", "2026-11-23T11:00:00Z"), before(30), before(15))
        let old = fire("b60", "2026-11-23", "2026-11-23T08:00:00Z")
        #expect(
            rows(ReminderFires.desired(tk, userZone: berlin, now: now, existing: ["b60": old])) == [
                Row("b30", "2026-11-23", "2026-11-23T09:30:00Z"),
                Row("b15", "2026-11-23", "2026-11-23T09:45:00Z"),
            ]
        )
    }

    @Test func aPassedFireNeverFiresAPlainTaskASeriesGetsTheNextOccurrence() {
        let tk = withReminders(berlinTimed("", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z"), before(15)) // 10 minutes before the start
        #expect(ReminderFires.desired(tk, userZone: berlin, now: now, existing: [:]).isEmpty)
        let series = with(tk) { $0.rrule = "FREQ=DAILY" }
        #expect(rows(ReminderFires.desired(series, userZone: berlin, now: now, existing: [:])) == [Row("b15", "2026-11-24", "2026-11-24T08:45:00Z")])
    }

    @Test func anAllDayTaskWithoutAZoneHasNoFires() {
        let tk = withReminders(allDay("", "2026-11-24"), onDay(0, 540))
        #expect(ReminderFires.desired(tk, userZone: noZone, now: now, existing: [:]).isEmpty)
    }

    @Test func nextIsOneFirePerReminderInTheTasksOrderTheEarliestIsTheOneToArm() {
        let tk = withReminders(berlinTimed("", "2026-11-23T10:00:00Z", "2026-11-23T11:00:00Z"), before(30), before(15), before(0))
        let fires = ReminderFires.next(tk, userZone: berlin, now: now)
        #expect(fires.map(\.reminderCode) == ["b30", "b15", "b0"])
        #expect(fires.min { $0.fireAt < $1.fireAt }?.reminderCode == "b30")
        var p = PbTask()
        p.id = "p"
        p.reminders = pbReminders("b5")
        #expect(ReminderFires.next(p, userZone: berlin, now: now).isEmpty)
    }

    // ---- the 1-hour-late rules ----

    @Test func aFireMoreThanAnHourLateIsNotDeliveredAndAfterASendTheNextIsComputedAfterMaxOfFireAtAndNowMinusAnHour() throws {
        let tk = withReminders(berlinTimed("FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z"), before(0))
        let first = fire("b0", "2026-11-23", "2026-11-23T09:00:00Z")
        #expect(!ReminderFires.isTooLate(first, now: instant("2026-11-23T10:00:00Z")))
        #expect(ReminderFires.isTooLate(first, now: instant("2026-11-23T10:00:01Z")))
        // On time: the next after the sent fire.
        let onTime = try #require(ReminderFires.nextAfterSend(tk, before(0), userZone: berlin, sent: first, now: instant("2026-11-23T09:00:05Z")))
        #expect(onTime.occurrence == day("2026-11-24"))
        // A device off for three days: the next after now - 1 h, not the missed days one by one.
        let off = try #require(ReminderFires.nextAfterSend(tk, before(0), userZone: berlin, sent: first, now: instant("2026-11-26T12:00:00Z")))
        #expect(off.fireAt == instant("2026-11-27T09:00:00Z"))
        // Within the hour after a late wake: the sent fire's own occurrence is still the floor.
        let late = try #require(ReminderFires.nextAfterSend(tk, before(0), userZone: berlin, sent: first, now: instant("2026-11-23T09:50:00Z")))
        #expect(late.occurrence == day("2026-11-24"))
    }

    // ---- NextFire's search start against a walk from the anchor ----

    @Test func nextFireAgreesWithAWalkFromTheAnchor() throws {
        let tasks = [
            berlinTimed("FREQ=DAILY", "2026-01-05T01:30:00Z", "2026-01-05T02:00:00Z", "2026-03-29", "2026-06-01"),
            berlinTimed("FREQ=WEEKLY;BYDAY=MO,WE,FR", "2026-01-05T22:15:00Z", "2026-01-05T23:45:00Z"),
            berlinTimed("FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=9", "2026-01-31T08:00:00Z", "2026-01-31T09:00:00Z", tz: "America/New_York"),
            allDay("FREQ=WEEKLY;INTERVAL=2", "2026-01-06", "2026-01-08", exdates: ["2026-02-03"]),
            allDay("FREQ=MONTHLY;BYDAY=-1FR", "2026-01-30"),
            allDay("FREQ=YEARLY", "2026-02-10"),
        ]
        let timedR = [0, 15, 1439, 1440, 2880, 10080, 40320].map(before)
        let allDayR = [onDay(0, 0), onDay(0, 150), onDay(1, 1439), onDay(2, 540), onDay(7, 540), onDay(28, 540)]

        func walkFire(_ tk: PbTask, _ r: Reminder, _ after: Date) throws -> (EpochDay, Date)? {
            let s = try #require(Series.of(tk))
            var d: EpochDay? = s.anchor
            while let n = d {
                if let f = ReminderFires.fireAt(tk, occurrence: n, r, userZone: berlin), f > after { return (n, f) }
                d = s.after(n)
            }
            return nil
        }
        let start = instant("2025-12-01T00:00:00Z")
        let end = instant("2027-02-01T00:00:00Z") // a year and two months later, in UTC
        for tk in tasks {
            let rs = tk.scheduleKind == .allDay ? allDayR : timedR
            for r in rs {
                var after = start
                while after < end {
                    let got = ReminderFires.nextFire(tk, r, userZone: berlin, after: after)
                    let want = try walkFire(tk, r, after)
                    #expect(got?.occurrence == want?.0, "\(tk.rrule) \(r.code) after \(after)")
                    #expect(got?.fireAt == want?.1, "\(tk.rrule) \(r.code) after \(after)")
                    after = after.addingTimeInterval(11 * 3600)
                }
            }
        }
    }

    // ---- MayKeepDue ----

    @Test func mayKeepDue() {
        let at = instant("2026-11-23T10:00:00Z")
        // Future timed series: earliest fire is 14:30Z > 10:00Z -> false.
        let future = withReminders(berlinTimed("FREQ=WEEKLY", "2026-11-23T15:00:00Z", "2026-11-23T16:00:00Z"), before(30), before(15))
        #expect(!ReminderFires.mayKeepDue(future, userZone: berlin, now: at))
        // Past/due anchor: earliest fire is 09:45Z <= 10:00Z -> true.
        let due = withReminders(berlinTimed("FREQ=WEEKLY", "2026-11-23T10:00:00Z", "2026-11-23T11:00:00Z"), before(15))
        #expect(ReminderFires.mayKeepDue(due, userZone: berlin, now: at))
        // Exact boundary (fire == now) must report true because keep-due uses <= now.
        let edge = withReminders(berlinTimed("", "2026-11-23T10:15:00Z", "2026-11-23T11:00:00Z"), before(15))
        #expect(ReminderFires.mayKeepDue(edge, userZone: berlin, now: at))
        // All-day task without zone cannot keep due.
        let ad = withReminders(allDay("", "2026-11-20"), onDay(0, 540))
        #expect(!ReminderFires.mayKeepDue(ad, userZone: noZone, now: at))
        #expect(ReminderFires.mayKeepDue(ad, userZone: berlin, now: at))
        var plainTodo = PbTask()
        plainTodo.status = .todo
        #expect(!ReminderFires.mayKeepDue(plainTodo, userZone: berlin, now: at))
    }
}
