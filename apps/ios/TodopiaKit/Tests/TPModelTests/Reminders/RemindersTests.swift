// Port of apps/android/model/src/test/kotlin/com/todopia/model/reminders/RemindersTest.kt
// web/src/lib/model/reminders.test.ts (labels excluded: presentation) and the Go reminder tests' ordering.
import Foundation
import Testing
import TPProto
@testable import TPModel

struct RemindersTests {
    private func r(_ code: String) -> Reminder { reminder(code) }
    private func codes(_ list: [Reminder]?) -> [String]? { list?.map(\.code) }

    private func undated(_ reminders: [PbReminder] = []) -> PbTask {
        var t = PbTask()
        t.id = "t"
        t.scheduleKind = .none
        t.reminders = reminders
        return t
    }

    private func allDayTask(_ reminders: [PbReminder] = []) -> PbTask {
        var t = PbTask()
        t.id = "t"
        t.scheduleKind = .allDay
        t.startDate = "2026-11-16"
        t.endDate = "2026-11-16"
        t.reminders = reminders
        return t
    }

    private func timedTask(_ reminders: [PbReminder] = []) -> PbTask {
        var t = PbTask()
        t.id = "t"
        t.scheduleKind = .timed
        t.startAt = ts(instant(ms: 1_800_000_000_000))
        t.endAt = ts(instant(ms: 1_800_003_600_000))
        t.tz = "Europe/Berlin"
        t.reminders = reminders
        return t
    }

    private func defaults(_ timed: [String], _ allDay: [String]) -> ReminderDefaults {
        ReminderDefaults(timed: timed.map(reminder), allDay: allDay.map(reminder))
    }

    private let timedNext = Schedule.at(instant(ms: 0), instant(ms: 3_600_000), "Europe/Berlin")
    private let allDayNext = Schedule.days("2026-11-16", "2026-11-16")

    @Test func codesAreBeforeMinAndDaysBeforeMinute() {
        #expect(Reminder.timed(beforeMin: 15).code == "b15")
        #expect(Reminder.allDay(daysBefore: 1, minute: 540).code == "d1m540")
    }

    @Test func presetsPerKind() {
        #expect(codes(presets(.timed)) == ["b0", "b5", "b10", "b15", "b30", "b60", "b120", "b1440"])
        #expect(codes(presets(.allDay)) == ["d0m540", "d1m540", "d2m540", "d7m540"])
    }

    @Test func theBasicRemindersAndTheEmptyDefaults() {
        #expect(basicReminder(.timed) == .timed(beforeMin: 0))
        #expect(basicReminder(.allDay) == .allDay(daysBefore: 0, minute: 540))
        #expect(ReminderDefaults.none == ReminderDefaults(timed: [], allDay: []))
        #expect(maxReminders == 5)
    }

    @Test func canonicalSortsByTheEarliestFireFirst() {
        #expect(codes(canonical(["b0", "b60", "b15"].map(r))) == ["b60", "b15", "b0"])
        #expect(codes(canonical(["d0m540", "d1m600", "d1m540", "d7m0"].map(r))) == ["d7m0", "d1m540", "d1m600", "d0m540"])
        #expect(canonical([]) == [])
    }

    @Test func canonicalRefusesSixRemindersDuplicatesMixedKindsAndOutOfBoundsValues() {
        #expect(canonical(["b0", "b5", "b10", "b15", "b30"].map(r))?.count == 5)
        #expect(canonical(["b0", "b5", "b10", "b15", "b30", "b60"].map(r)) == nil)
        #expect(canonical(["b15", "b15"].map(r)) == nil)
        #expect(canonical(["b15", "d0m540"].map(r)) == nil)
        #expect(canonical([r("b40320")]) != nil)
        #expect(canonical([r("b40321")]) == nil)
        #expect(canonical([r("d28m1439")]) != nil)
        #expect(canonical([r("d29m540")]) == nil)
        #expect(canonical([r("d0m1440")]) == nil)
        #expect(canonical([.timed(beforeMin: -1)]) == nil)
    }

    @Test func theCanonicalOrderIsTheServersLess() {
        // The server's reminder.Less: timed first, timed by before_min descending, all-day by days_before descending
        // then minute ascending.
        let sorted = ["d0m0", "b0", "d2m10", "b60", "d2m5"].map(r).sorted { compareReminders($0, $1) < 0 }
        #expect(codes(sorted) == ["b60", "b0", "d2m5", "d2m10", "d0m0"])
    }

    @Test func sameRemindersComparesByCodeInOrder() {
        #expect(sameReminders([r("b15")], [r("b15")]))
        #expect(!sameReminders([r("b15"), r("b0")], [r("b0"), r("b15")]))
        #expect(!sameReminders([], [r("b0")]))
    }

    @Test func remindersOfAndToPbRoundTripBothKinds() {
        let list = ["d1m540", "d0m600"].map(r)
        #expect(remindersOf(toPb(list)) == list)
        let pb = toPb([r("b15")])
        #expect(pb[0].beforeMin == 15)
        #expect(remindersOf(pb) == [r("b15")])
    }

    @Test func remindersOfSkipsAnArmLessEntry() {
        #expect(remindersOf([PbReminder()] + pbReminders("b5")) == [r("b5")])
    }

    @Test func defaultsAreEmptyWhileTheSettingsRowIsAbsent() { #expect(reminderDefaults(nil) == .none) }

    @Test func defaultsReadBothListsOfTheUsersRow() {
        var s = PbUserSettings()
        s.defaultRemindersTimed = pbReminders("b15")
        s.defaultRemindersAllDay = pbReminders("d1m540")
        #expect(reminderDefaults(s) == defaults(["b15"], ["d1m540"]))
    }

    @Test func defaultsDropAListThatIsNotValidForItsKind() {
        var s = PbUserSettings()
        s.defaultRemindersTimed = pbReminders("d1m540")
        s.defaultRemindersAllDay = pbReminders("d1m540", "d1m540")
        #expect(reminderDefaults(s) == .none)
    }

    @Test func convertKeepsEmptyAndSameKindListsAndTakesTheKindsDefaultOrTheBasicOneOtherwise() {
        let d = defaults(["b15"], ["d1m540"])
        #expect(convertReminders([], .allDay, d) == [])
        #expect(codes(convertReminders(["b30", "b0"].map(r), .timed, d)) == ["b30", "b0"])
        #expect(codes(convertReminders([r("b30")], .allDay, d)) == ["d1m540"])
        #expect(codes(convertReminders([r("d0m540")], .timed, d)) == ["b15"])
        #expect(codes(convertReminders([r("b30")], .allDay, .none)) == ["d0m540"])
        #expect(codes(convertReminders([r("d0m540")], .timed, .none)) == ["b0"])
    }

    private var d: ReminderDefaults { defaults(["b15"], ["d1m540"]) }

    @Test func aFirstDateOfATaskWithNoneGetsTheKindsDefaultNothingWhenItIsEmpty() {
        #expect(codes(remindersFor(undated(), timedNext, d)) == ["b15"])
        #expect(codes(remindersFor(undated(), allDayNext, d)) == ["d1m540"])
        #expect(remindersFor(undated(), timedNext, .none) == nil)
    }

    @Test func aMoveWithinAKindLeavesThemAlone() {
        #expect(remindersFor(timedTask(pbReminders("b15")), timedNext, d) == nil)
        #expect(remindersFor(timedTask(), timedNext, d) == nil)
        #expect(remindersFor(allDayTask(pbReminders("d0m540")), allDayNext, d) == nil)
    }

    @Test func aKindChangeOfATaskWithRemindersGetsTheNewKindsDefaultElseTheBasicOne() {
        #expect(codes(remindersFor(timedTask(pbReminders("b15")), allDayNext, d)) == ["d1m540"])
        #expect(codes(remindersFor(timedTask(pbReminders("b15")), allDayNext, .none)) == ["d0m540"])
        #expect(codes(remindersFor(allDayTask(pbReminders("d1m540")), timedNext, .none)) == ["b0"])
    }

    @Test func aKindChangeOfATaskWithNoneWritesNothing() {
        #expect(remindersFor(timedTask(), allDayNext, d) == nil)
        #expect(remindersFor(allDayTask(), timedNext, d) == nil)
    }

    @Test func noDateClearsTheRemindersWhenTheTaskHasThem() {
        #expect(remindersFor(timedTask(pbReminders("b15")), .none, d) == [])
        #expect(remindersFor(timedTask(), .none, d) == nil)
        #expect(remindersFor(undated(), .none, d) == nil)
    }
}
