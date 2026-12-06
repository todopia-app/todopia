// The plan: the earliest fires of every reminder, with the server's semantics (`ReminderFires`), as notification
// requests. Ports the cases of apps/android/feature/reminders `ReminderDeliveryTest` that are about what is shown
// (the title and when, the list, the occurrence, an all-day fire, lateness) and `ReminderSchedulerTest`'s choice of
// the earliest.
import Foundation
import Testing
import TPCore
import TPProto
@testable import TPReminders

struct ReminderPlannerTests {
    @Test func aTimedTaskPlansItsRemindersEarliestFirstWithTheWebsWords() {
        // Call mum at 12:00 Berlin, reminders 10 and 60 minutes before.
        let t = timedTask("t1", reminders: ["b10", "b30"], title: "Call mum")
        let out = plan(tasks(t), lists: ["l1": list("l1", name: "Family")])
        #expect(out.map(\.fireAt) == [at("2026-11-23T10:30:00Z"), at("2026-11-23T10:50:00Z")])
        #expect(out.map(\.title) == ["Call mum · 12:00 PM", "Call mum · 12:00 PM"])
        #expect(out.map(\.subtitle) == ["Family", "Family"])
        #expect(out.allSatisfy { $0.kind == .planned && $0.target == ReminderTarget(taskId: "t1", occurrence: nil) })
    }

    @Test func theIdentifierIsTheTaskTheOccurrenceAndTheFireInstant() {
        let out = plan(tasks(timedTask("t1", reminders: ["b10"])))
        #expect(out.map(\.id) == ["tp.reminder.t1.2026-11-23.\(Int64(at("2026-11-23T10:50:00Z").timeIntervalSince1970))"])
        // The same data plans the same identifiers.
        #expect(plan(tasks(timedTask("t1", reminders: ["b10"]))).map(\.id) == out.map(\.id))
        // Another fire instant is another request.
        #expect(plan(tasks(timedTask("t1", reminders: ["b15"]))).map(\.id) != out.map(\.id))
    }

    @Test func onlyTheEarliestFewAreKept() {
        // 100 tasks, task n starting n minutes + 1 h from now, a reminder at the start.
        var all: [String: PbTask] = [:]
        for n in 0..<100 {
            let start = NOW.addingTimeInterval(TimeInterval(3600 + n * 60))
            var t = timedTask("t\(String(format: "%03d", n))", reminders: ["b0"])
            t.startAt = ts(start)
            t.endAt = ts(start.addingTimeInterval(3600))
            all[t.id] = t
        }
        let out = plan(all)
        #expect(out.count == ReminderPlanner.limit)
        #expect(ReminderPlanner.limit == 60)
        #expect(out.map(\.target.taskId) == (0..<60).map { "t\(String(format: "%03d", $0))" })
        #expect(plan(all, limit: 5).count == 5)
        #expect(plan(all, limit: 0).isEmpty)
    }

    @Test func aFireAtOrBeforeNowIsNotPlanned() {
        // 11:00Z start: b30 fired at 10:30Z (future), b60 at 10:00Z = now, b120 at 09:00Z (past).
        let out = plan(tasks(timedTask("t1", reminders: ["b120", "b60", "b30"])))
        #expect(out.map(\.fireAt) == [at("2026-11-23T10:30:00Z")])
    }

    @Test func aClosedTrashedBacklogOrNoteTaskHasNone() {
        let cases = [
            timedTask("done", status: .done),
            timedTask("wont", status: .wontDo),
            timedTask("note", status: .note),
            timedTask("backlog", status: .backlog),
            timedTask("trash", deleted: true),
        ]
        for t in cases { #expect(plan(tasks(t)).isEmpty, "\(t.id)") }
    }

    @Test func aTaskWithoutAScheduleOrWithAnUnknownZoneHasNone() {
        var none = timedTask("t1")
        none.scheduleKind = .none
        #expect(plan(tasks(none)).isEmpty)
        #expect(plan(tasks(timedTask("t2", tz: "Nowhere/Land"))).isEmpty)
    }

    @Test func aReminderOfTheOtherKindThanTheScheduleIsIgnored() {
        #expect(plan(tasks(timedTask("t1", reminders: ["d0m540"]))).isEmpty)
        #expect(plan(tasks(allDayTask("t2", reminders: ["b10"]))).isEmpty)
    }

    /// Sunday 22 November 2026, 11:00 in Berlin: the day before the all-day fires below.
    private let sunday = at("2026-11-22T10:00:00Z")

    @Test func anAllDayReminderFiresOnTheUsersZoneNotTheServersOrUTC() {
        // Pay rent on Tue 24 Nov, reminder on the day before at 09:00.
        let t = allDayTask("t1", day: "2026-11-24", reminders: ["d1m540"])
        let inBerlin = plan(tasks(t), now: sunday)
        #expect(inBerlin.map(\.fireAt) == [at("2026-11-23T08:00:00Z")])
        // The same data on a phone in New York fires at 09:00 there.
        let inNewYork = plan(tasks(t), now: sunday, format: format(zone: newYork))
        #expect(inNewYork.map(\.fireAt) == [at("2026-11-23T14:00:00Z")])
    }

    @Test func anAllDayFireNamesTheDayRelativeToTheFire() {
        // The day before at 09:00, shown at 09:00 on Mon 23: the task is "Tomorrow".
        let out = plan(tasks(allDayTask("t1", day: "2026-11-24", reminders: ["d1m540"], title: "Pay rent")), now: sunday)
        #expect(out.map(\.title) == ["Pay rent · Tomorrow"])
        // On the day itself: "Today".
        let today = plan(tasks(allDayTask("t2", day: "2026-11-24", reminders: ["d0m540"], title: "Pay rent")), now: sunday)
        #expect(today.map(\.title) == ["Pay rent · Today"])
        // A week before: the weekday and the date.
        let later = plan(tasks(allDayTask("t4", day: "2026-12-05", reminders: ["d7m540"], title: "Visa")), now: sunday)
        #expect(later.map(\.title) == ["Visa · Sat 5 Dec"])
    }

    @Test func theWhenIsReadAsOfTheFireNotAsOfThePlan() {
        // A day before a 09:00 start: planned today, it shows tomorrow at 9:00 AM when it fires.
        var t = timedTask("t1", start: "2026-11-25T08:00:00Z", reminders: ["b1440"])
        t.title = "Dentist"
        #expect(plan(tasks(t)).map(\.title) == ["Dentist · Tomorrow 9:00 AM"])
    }

    @Test func aDueSeriesPlansOccurrenceAfterOccurrenceAndNamesEach() {
        let daily = timedTask("t1", start: "2026-11-23T11:00:00Z", reminders: ["b10"], rrule: "FREQ=DAILY")
        let out = plan(tasks(daily), limit: 4)
        #expect(out.map(\.fireAt) == [
            at("2026-11-23T10:50:00Z"), at("2026-11-24T10:50:00Z"), at("2026-11-25T10:50:00Z"), at("2026-11-26T10:50:00Z"),
        ])
        #expect(out.map(\.target.occurrence) == ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"])
        #expect(Set(out.map(\.id)).count == 4)
    }

    @Test func aCompletionSeriesNamesTheTaskAlone() {
        let after = timedTask("t1", reminders: ["b10"], rrule: "FREQ=DAILY", mode: .completion)
        let out = plan(tasks(after), limit: 5)
        #expect(out.count == 1)
        #expect(out.map(\.target.occurrence) == [nil])
    }

    @Test func everyFireOfASeriesCarriesItsOccurrencesDayAsTheAnchor() {
        // Repeating after completion: the series stays open when completed, so its notification names its day.
        let after = timedTask("after", start: "2026-11-23T11:00:00Z", reminders: ["b10"], rrule: "FREQ=DAILY", mode: .completion)
        #expect(plan(tasks(after)).map(\.target.anchor) == ["2026-11-23"])
        let daily = allDayTask("daily", day: "2026-11-24", reminders: ["d0m540"], rrule: "FREQ=DAILY")
        let out = plan(tasks(daily), limit: 3)
        #expect(out.map(\.target.anchor) == ["2026-11-24", "2026-11-25", "2026-11-26"])
        #expect(out.map(\.target.anchor) == out.map(\.target.occurrence))
        // A task that does not repeat has none.
        #expect(plan(tasks(timedTask("once"))).map(\.target.anchor) == [nil])
    }

    @Test func aSeriesAndOtherTasksShareTheCapByTheEarliest() {
        let daily = timedTask("daily", start: "2026-11-23T11:00:00Z", reminders: ["b10"], rrule: "FREQ=DAILY")
        let one = timedTask("one", start: "2026-11-24T14:00:00Z", reminders: ["b10"])
        let out = plan(tasks(daily, one), limit: 3)
        #expect(out.map(\.target.taskId) == ["daily", "daily", "one"])
        #expect(out.map(\.fireAt) == [at("2026-11-23T10:50:00Z"), at("2026-11-24T10:50:00Z"), at("2026-11-24T13:50:00Z")])
    }

    @Test func aSeriesThatEndsStopsPlanning() {
        let three = timedTask("t1", reminders: ["b10"], rrule: "FREQ=DAILY;COUNT=3")
        #expect(plan(tasks(three), limit: 60).count == 3)
    }

    @Test func theListNameIsTheSubtitleAndNoListMeansNone() {
        let named = timedTask("a", list: "l2")
        let unknown = timedTask("b", list: "gone")
        let unnamed = timedTask("c", list: "l3")
        let out = plan(tasks(named, unknown, unnamed), lists: ["l2": list("l2", name: "Work"), "l3": list("l3", name: "")])
        let bySubtitle = Dictionary(uniqueKeysWithValues: out.map { ($0.target.taskId, $0.subtitle) })
        #expect(bySubtitle["a"] == "Work")
        #expect(bySubtitle["b"] == .some(nil))
        #expect(bySubtitle["c"] == .some(nil))
    }

    @Test func aBlankTitleReadsUntitledTask() {
        let out = plan(tasks(timedTask("t1", title: "  ")))
        #expect(out.map(\.title) == ["Untitled task · 12:00 PM"])
    }

    @Test func twoRemindersOfOneOccurrenceAreTwoRequestsOfOneThread() {
        let out = plan(tasks(timedTask("t1", reminders: ["b10", "b0"])))
        #expect(out.count == 2)
        #expect(Set(out.map(\.threadIdentifier)) == ["tp.task.t1"])
    }

    @Test func theClockStyleAndLocaleShapeTheWords() {
        let t = timedTask("t1", start: "2026-11-27T08:00:00Z", reminders: ["b4320"])
        let h24 = plan(tasks(t), format: format(hour12: false))
        #expect(h24.map(\.title) == ["Call mum · Fri 27 Nov 09:00"])
        let words = ReminderWords(today: "Сегодня", tomorrow: "Завтра", untitled: "Без названия")
        let ru = plan(tasks(timedTask("t2", start: "2026-11-24T08:00:00Z", reminders: ["b960"], title: "")),
                      format: format(words: words))
        #expect(ru.map(\.title) == ["Без названия · Завтра 9:00 AM"])
    }

    @Test func aFireMoreThanAnHourLateIsTooLate() {
        let fire = at("2026-11-23T10:00:00Z")
        #expect(!ReminderPlanner.isTooLate(fireAt: fire, now: fire.addingTimeInterval(3600)))
        #expect(ReminderPlanner.isTooLate(fireAt: fire, now: fire.addingTimeInterval(3601)))
        #expect(!ReminderPlanner.isTooLate(fireAt: fire, now: fire.addingTimeInterval(-5)))
    }

    @Test func aTenThousandTaskStorePlansFast() {
        // 10 000 tasks, 200 of them with a reminder: a replan is a scan, not work per task.
        var all: [String: PbTask] = [:]
        for n in 0..<10_000 {
            var t = timedTask("t\(n)", reminders: n % 50 == 0 ? ["b10"] : [])
            let start = NOW.addingTimeInterval(TimeInterval(3600 + n * 600))
            t.startAt = ts(start)
            t.endAt = ts(start.addingTimeInterval(3600))
            all[t.id] = t
        }
        let began = ContinuousClock.now
        let out = plan(all)
        #expect(out.count == 60)
        #expect(ContinuousClock.now - began < .seconds(2))
    }
}
