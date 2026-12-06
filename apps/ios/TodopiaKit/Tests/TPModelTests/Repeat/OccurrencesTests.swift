// Port of apps/android/model/src/test/kotlin/com/todopia/model/repeat/OccurrencesTest.kt
// The occurrence operations of web/src/lib/model/repeat.test.ts, as the pure value results they are here (the mutation
// builders and their masks are OccurrenceMutationsTests).
import Foundation
import Testing
import TPCore
import TPProto
@testable import TPModel

struct OccurrencesTests {
    private let berlin = zone("Europe/Berlin")
    private let ny = zone("America/New_York")
    private let today = day("2026-11-16")

    private func date(_ iso: String) -> Schedule { .days(iso, iso) }

    private func timedAt(
        _ rule: String,
        _ iso: String,
        _ minute: Int,
        _ durationMin: Int,
        _ z: TimeZone? = nil,
        reminders: [String] = []
    ) -> PbTask {
        let z = z ?? berlin
        let start = atWallTime(day(iso), minute, z)
        var t = timed(rule, rfc3339(start), rfc3339(start.addingTimeInterval(TimeInterval(durationMin * 60))), z.identifier)
        t.reminders = toPb(reminders.map(reminder))
        return t
    }

    private func wall(_ s: Schedule) -> WallAt {
        guard let t = s.asTimed else { preconditionFailure("not timed: \(s)") }
        return wallAt(t.startAt, zone(t.tz))
    }

    /// What the builder writes into the series: the update applied to the task's repeat and schedule fields.
    private func apply(_ t: PbTask, _ u: SeriesUpdate) -> PbTask {
        var r = t
        switch u.schedule {
        case let .allDay(d)?:
            r.startDate = d.start
            r.endDate = d.end
        case let .timed(s)?:
            r.startAt = ts(s.startAt)
            r.endAt = ts(s.endAt)
            r.tz = s.tz
        default:
            break
        }
        if let w = u.rule {
            r.rrule = w.rrule
            r.repeatMode = w.mode == .completion ? .completion : .due
        }
        if let x = u.exdates { r.exdates = x }
        return r
    }

    private func ownTimed(_ t: PbTask) -> Schedule { .at(Instants.date(t.startAt), Instants.date(t.endAt), t.tz) }

    // ---- closeOccurrence ----

    private func weekly() -> PbTask { allDay("FREQ=WEEKLY;BYDAY=MO;COUNT=3", "2026-11-16", exdates: ["2026-11-23"]) }

    @Test func closingTheCurrentOccurrenceMakesADoneCopyAndAdvancesTheSeries() throws {
        let o = try #require(closeOccurrence(weekly(), .done, today: today))
        #expect(o.next == day("2026-11-30"))
        #expect(o.copy == OccurrenceCopy(schedule: date("2026-11-16"), status: .done, reminders: [], headerSortKey: ""))
        // COUNT decremented by the rule dates passed (the exdated one counting), the exdate dropped, subtasks reopened.
        #expect(
            o.update == SeriesUpdate(
                schedule: date("2026-11-30"),
                rule: RuleWrite("FREQ=WEEKLY;BYDAY=MO;COUNT=1", .due),
                exdates: []
            )
        )
        #expect(o.reopensClosedSubtasks)
        #expect(o.closeSeriesAs == nil)
    }

    @Test func closingAVirtualOccurrenceMakesACopyAtThatDateAndAnExdateTheSeriesStays() throws {
        let t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16", exdates: ["2026-12-14"])
        let o = try #require(closeOccurrence(t, .done, today: today, date: "2026-11-30"))
        #expect(o.copy == OccurrenceCopy(schedule: date("2026-11-30"), status: .done, reminders: [], headerSortKey: ""))
        #expect(o.update == SeriesUpdate(exdates: ["2026-11-30", "2026-12-14"]))
        #expect(o.next == day("2026-12-07")) // the next occurrence after the completed one
        #expect(!o.reopensClosedSubtasks)
    }

    @Test func closingTheLastOccurrenceClosesTheTaskAsAnyTask() throws {
        let o = try #require(closeOccurrence(allDay("FREQ=DAILY;COUNT=1", "2026-11-16"), .done, today: today))
        #expect(o == OccurrenceOutcome(copy: nil, update: nil, closeSeriesAs: .done, reopensClosedSubtasks: false, next: nil))
    }

    @Test func completionModeTheNextStartIsTodayPlusTheInterval() throws {
        let t = allDay("FREQ=MONTHLY", "2027-01-20", mode: .completion)
        let o = try #require(closeOccurrence(t, .done, today: day("2027-01-31")))
        #expect(iso(o.next) == "2027-02-28")
        #expect(o.copy?.schedule == date("2027-01-20")) // the copy is the occurrence as it was
        #expect(o.update == SeriesUpdate(schedule: date("2027-02-28")))
    }

    @Test func completionModeDecrementsCountByOnePerCompletionAndWritesTheModeWithTheRule() throws {
        let t = allDay("FREQ=MONTHLY;COUNT=3", "2027-01-20", mode: .completion)
        let o = try #require(closeOccurrence(t, .done, today: day("2027-01-25")))
        #expect(o.update == SeriesUpdate(schedule: date("2027-02-25"), rule: RuleWrite("FREQ=MONTHLY;COUNT=2", .completion)))
    }

    @Test func anAdvanceWritingTheRuleKeepsItWithItsMode() throws {
        let b = allDay("FREQ=WEEKLY;BYDAY=MO,TH;COUNT=4", "2026-11-16")
        let o = try #require(closeOccurrence(b, .done, today: today))
        #expect(o.update?.rule == RuleWrite("FREQ=WEEKLY;BYDAY=MO,TH;COUNT=3", .due))
        #expect(o.update?.schedule == date("2026-11-19"))
    }

    @Test func aTimedSeriesAdvancingOntoASpringForwardGapKeepsTheShiftedWallTime() throws {
        // Known cost: only the current occurrence is stored, so the shifted wall time carries on.
        var t = timedAt("FREQ=DAILY", "2027-03-27", 2 * 60 + 30, 30)
        for (iso, minute) in [("2027-03-28", 3 * 60 + 30), ("2027-03-29", 3 * 60 + 30)] {
            let o = try #require(closeOccurrence(t, .done, today: today))
            t = apply(t, try #require(o.update))
            #expect(wall(ownTimed(t)) == WallAt(iso, minute))
        }
    }

    @Test func aTimedSeriesAdvancesOnItsOwnWallClock() throws {
        let t = timedAt("FREQ=WEEKLY;BYDAY=MO", "2026-11-16", 22 * 60, 60, ny)
        let o = try #require(closeOccurrence(t, .done, today: today))
        let next = try #require(o.update?.schedule)
        #expect(wall(next) == WallAt("2026-11-23", 22 * 60))
        #expect(next.asTimed?.tz == "America/New_York")
        #expect(o.copy?.schedule == ownTimed(t))
    }

    @Test func closingIsNilForADateThatIsNotAnOccurrenceOrATaskThatIsNotASeries() {
        let t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16")
        #expect(closeOccurrence(t, .done, today: today, date: "2026-11-17") == nil)
        #expect(closeOccurrence(allDay("", "2026-11-16"), .done, today: today) == nil)
    }

    @Test func closingAsWontDoMakesAWontDoCopyWithoutRemindersAndTheAdvance() throws {
        let t = timedAt("FREQ=WEEKLY;BYDAY=MO", "2026-11-16", 10 * 60, 30, reminders: ["b15"])
        let o = try #require(closeOccurrence(t, .wontDo, today: today))
        #expect(o.next == day("2026-11-23"))
        #expect(o.copy?.status == .wontDo)
        #expect(o.copy?.reminders == [])
        #expect(wall(try #require(o.update?.schedule)) == WallAt("2026-11-23", 10 * 60))
        // The last occurrence: the task's own closing, won't do.
        #expect(closeOccurrence(allDay("FREQ=DAILY;COUNT=1", "2026-11-16"), .wontDo, today: today)?.closeSeriesAs == .wontDo)
        let v = try #require(closeOccurrence(allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16"), .wontDo, today: today, date: "2026-11-30"))
        #expect(v.copy?.status == .wontDo)
        #expect(v.update?.exdates == ["2026-11-30"])
    }

    // ---- skipOccurrence ----

    @Test func skippingTheCurrentOccurrenceIsTheAdvanceAloneWithNoCopy() throws {
        let t = allDay("FREQ=DAILY", "2026-11-16", exdates: ["2026-11-17"])
        let o = try #require(skipOccurrence(t, today: today))
        #expect(o.next == day("2026-11-18"))
        #expect(o.copy == nil)
        #expect(o.update == SeriesUpdate(schedule: date("2026-11-18"), exdates: []))
        #expect(o.reopensClosedSubtasks)
    }

    @Test func anAdvanceKeepsTheExdatesAfterTheNextDate() throws {
        let t = allDay("FREQ=DAILY", "2026-11-16", exdates: ["2026-11-20"])
        let o = try #require(skipOccurrence(t, today: today))
        #expect(o.next == day("2026-11-17"))
        #expect(o.update == SeriesUpdate(schedule: date("2026-11-17"))) // exdates not written
    }

    @Test func skippingAVirtualOccurrenceIsAnExdate() throws {
        let o = try #require(skipOccurrence(allDay("FREQ=DAILY", "2026-11-16"), today: today, date: "2026-11-18"))
        #expect(o.update == SeriesUpdate(exdates: ["2026-11-18"]))
        #expect(o.next == day("2026-11-19"))
    }

    @Test func completionModeSkipAheadOfTodayStepsFromTheOccurrenceNotFromToday() throws {
        // Just completed: the current occurrence is today + 3. From today it would be today + 2 (backward).
        let t = allDay("FREQ=DAILY;INTERVAL=2;COUNT=5", "2026-11-19", mode: .completion)
        let o = try #require(skipOccurrence(t, today: today))
        #expect(iso(o.next) == "2026-11-21")
        #expect(o.update?.rule == RuleWrite("FREQ=DAILY;INTERVAL=2;COUNT=4", .completion))
        #expect(o.update?.schedule == date("2026-11-21"))
        // An overdue one still steps from today.
        let late = allDay("FREQ=DAILY;INTERVAL=2", "2026-11-10", mode: .completion)
        #expect(iso(skipOccurrence(late, today: today)?.next) == "2026-11-18")
    }

    @Test func skippingIsNilAtTheLastOccurrenceOrForAStaleDate() {
        let t = allDay("FREQ=DAILY;UNTIL=20261116", "2026-11-16")
        #expect(skipOccurrence(t, today: today) == nil)
        #expect(skipOccurrence(t, today: today, date: "2026-11-17") == nil)
    }

    // ---- detachOccurrence ----

    private var moved: Schedule { date("2026-11-19") }

    @Test func detachingAVirtualOccurrenceMakesATodoCopyAtTheNewScheduleAndAnExdate() throws {
        let t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16")
        let o = try #require(detachOccurrence(t, today: today, date: "2026-11-23", schedule: moved))
        #expect(o.copy == OccurrenceCopy(schedule: moved, status: .todo, reminders: [], headerSortKey: ""))
        #expect(o.update == SeriesUpdate(exdates: ["2026-11-23"]))
        #expect(!o.reopensClosedSubtasks)
    }

    @Test func detachPassesTheHeaderKeyToTheCopy() {
        let t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16")
        #expect(detachOccurrence(t, today: today, date: "2026-11-23", schedule: moved, headerSortKey: "a5")?.copy?.headerSortKey == "a5")
        #expect(detachOccurrence(t, today: today, date: "2026-11-23", schedule: moved)?.copy?.headerSortKey == "")
    }

    @Test func theLastOccurrenceTakesTheHeaderKeyInItsOwnUpdate() throws {
        let t = allDay("FREQ=WEEKLY;BYDAY=MO;COUNT=1", "2026-11-16")
        let o = try #require(detachOccurrence(t, today: today, schedule: moved, headerSortKey: "a5"))
        #expect(o.copy == nil)
        #expect(o.update?.headerSortKey == "a5")
    }

    @Test func withoutAScheduleTheCopyTakesTheOccurrencesOwn() {
        let t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16")
        #expect(detachOccurrence(t, today: today, date: "2026-11-30")?.copy?.schedule == date("2026-11-30"))
    }

    @Test func detachingTheCurrentOccurrenceMakesATodoCopyAndAdvancesTheSeries() throws {
        let t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16")
        let o = try #require(detachOccurrence(t, today: today, schedule: moved))
        #expect(o.copy == OccurrenceCopy(schedule: moved, status: .todo, reminders: [], headerSortKey: ""))
        #expect(o.update == SeriesUpdate(schedule: date("2026-11-23")))
        #expect(o.reopensClosedSubtasks)
        #expect(o.next == day("2026-11-23"))
    }

    @Test func completionModeDetachAheadOfTodayAdvancesFromTheOccurrenceNotFromToday() {
        let t = allDay("FREQ=DAILY", "2026-11-20", mode: .completion)
        // From today it would be 17 Nov, before the current occurrence.
        #expect(detachOccurrence(t, today: today, schedule: moved)?.update?.schedule == date("2026-11-21"))
    }

    @Test func completionModeCompletingKeepsTodayAsTheBaseEvenAheadOfTheCurrentOccurrence() {
        let t = allDay("FREQ=DAILY;INTERVAL=2", "2026-11-19", mode: .completion)
        #expect(iso(closeOccurrence(t, .done, today: today)?.next) == "2026-11-18")
    }

    @Test func theLastOccurrenceDetachedIsOneUpdateMovingTheTaskWithTheRepeatCleared() throws {
        let t = allDay("FREQ=WEEKLY;BYDAY=MO;COUNT=1", "2026-11-16")
        let o = try #require(detachOccurrence(t, today: today, schedule: moved))
        #expect(o.copy == nil)
        #expect(o.update == SeriesUpdate(schedule: moved, clearRepeat: true))
        #expect(o.next == nil)
    }

    @Test func detachIsNilForNoDateAStaleOccurrenceOrANonSeries() {
        let t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16")
        #expect(detachOccurrence(t, today: today, date: "2026-11-23", schedule: Schedule.none) == nil)
        #expect(detachOccurrence(t, today: today, date: "2026-11-24") == nil)
        #expect(detachOccurrence(allDay("", "2026-11-16"), today: today) == nil)
    }

    // ---- endBefore ----

    @Test func endBeforeEndsTheRuleTheDayBeforeAVirtualOccurrence() throws {
        let t = allDay("FREQ=WEEKLY;BYDAY=MO;COUNT=5", "2026-11-16")
        let u = try #require(endBefore(t, "2026-11-30"))
        #expect(u == SeriesUpdate(rule: RuleWrite("FREQ=WEEKLY;BYDAY=MO;UNTIL=20261129", .due)))
        let after = try #require(Series.of(apply(t, u)))
        #expect(after.futureOccurrences(from: today, to: today + 60).map(isoOfEpochDay) == ["2026-11-23"])
    }

    @Test func endBeforeWritesAnUnspecifiedModeAsDue() {
        let t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16", mode: .unspecified)
        #expect(endBefore(t, "2026-11-30")?.rule?.mode == .due)
    }

    @Test func endBeforeIsNilAtTheCurrentOccurrenceOrADateThatIsNotOne() {
        let t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16")
        #expect(endBefore(t, "2026-11-16") == nil)
        #expect(endBefore(t, "2026-11-17") == nil)
    }

    // ---- setRepeat ----

    private let todayIso = "2026-11-16"

    private func plain(_ status: PbTaskStatus = .todo) -> PbTask {
        var t = PbTask()
        t.id = "a"
        t.status = status
        return t
    }

    @Test func anUndatedTaskIsDatedTodayInTheSameUpdateABacklogOneBecomesTodo() throws {
        let u = try #require(setRepeat(plain(), "FREQ=DAILY", .due, today: todayIso))
        #expect(u == SeriesUpdate(schedule: date(todayIso), rule: RuleWrite("FREQ=DAILY", .due), exdates: []))
        let b = try #require(setRepeat(plain(.backlog), "FREQ=DAILY", .due, today: todayIso))
        #expect(b.status == .todo)
    }

    @Test func theStartSnapsToTheFirstRuleDateOnOrAfterItKeepingTimeOfDayAndDuration() throws {
        let tue = allDay("", "2026-11-17", "2026-11-18")
        let u = try #require(setRepeat(tue, "FREQ=WEEKLY;BYDAY=MO,WE", .due, today: todayIso))
        #expect(u.schedule == .days("2026-11-18", "2026-11-19"))
        let tt = timedAt("", "2026-11-17", 9 * 60 + 15, 45)
        let s = try #require(setRepeat(tt, "FREQ=WEEKLY;BYDAY=MO,WE", .due, today: todayIso)?.schedule)
        #expect(wall(s) == WallAt("2026-11-18", 9 * 60 + 15))
        let timedS = try #require(s.asTimed)
        #expect(timedS.endAt.timeIntervalSince(timedS.startAt) == 45 * 60)
        // On a rule date already: no schedule change.
        let mon = allDay("", "2026-11-16")
        #expect(try #require(setRepeat(mon, "FREQ=WEEKLY;BYDAY=MO,WE", .due, today: todayIso)).schedule == nil)
    }

    @Test func aNewRuleClearsExdatesAModeChangeAloneIsAChange() {
        let t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16", exdates: ["2026-11-23"])
        #expect(setRepeat(t, "FREQ=DAILY", .due, today: todayIso)?.exdates == [])
        let d = allDay("FREQ=DAILY", "2026-11-16")
        #expect(setRepeat(d, "FREQ=DAILY", .completion, today: todayIso)?.rule?.mode == .completion)
    }

    @Test func clearingWritesTheRepeatFieldsClearedNothingToClearIsNil() {
        let t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16", exdates: ["2026-11-23"])
        #expect(setRepeat(t, "", .due, today: todayIso) == SeriesUpdate(clearRepeat: true))
        #expect(setRepeat(plain(), "", .due, today: todayIso) == nil)
    }

    @Test func setRepeatIsNilWhenUnchangedInvalidCompletionWithByPartsASubtaskOrWithNoRuleDate() {
        let t = allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16")
        #expect(setRepeat(t, "FREQ=WEEKLY;BYDAY=MO", .due, today: todayIso) == nil)
        #expect(setRepeat(t, "FREQ=DAILY;INTERVAL=1", .due, today: todayIso) == nil)
        #expect(setRepeat(t, "FREQ=WEEKLY;BYDAY=MO", .completion, today: todayIso) == nil)
        var sub = PbTask()
        sub.id = "s"
        sub.parentTaskID = "p"
        #expect(setRepeat(sub, "FREQ=DAILY", .due, today: todayIso) == nil)
        #expect(setRepeat(t, "FREQ=WEEKLY;BYDAY=TU;UNTIL=20261116", .due, today: todayIso) == nil)
    }

    // ---- repeatPresets ----

    @Test func presetsAreBuiltFromTheStartWithEveryByPartWrittenNoneOnlyWhenItRepeats() {
        let t = allDay("", "2026-11-18")
        #expect(
            repeatPresets(t, today: "2026-11-16") == [
                RepeatPresetRule(.daily, "FREQ=DAILY"),
                RepeatPresetRule(.weekly, "FREQ=WEEKLY;BYDAY=WE"),
                RepeatPresetRule(.weekdays, "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"),
                RepeatPresetRule(.monthly, "FREQ=MONTHLY;BYMONTHDAY=18"),
                RepeatPresetRule(.yearly, "FREQ=YEARLY;BYMONTHDAY=18;BYMONTH=11"),
            ]
        )
        #expect(repeatPresets(plain(), today: "2026-11-16").first { $0.preset == .weekly }?.rrule == "FREQ=WEEKLY;BYDAY=MO")
        let r = repeatPresets(timedAt("FREQ=DAILY", "2026-11-16", 22 * 60, 60, ny), today: "2026-11-20")
        #expect(r.first { $0.preset == .monthly }?.rrule == "FREQ=MONTHLY;BYMONTHDAY=16") // the tz date
        #expect(r.last == RepeatPresetRule(.none, ""))
    }

    // ---- reminders on copies and repeats ----

    private let defaults = ReminderDefaults(timed: [reminder("b30")], allDay: [reminder("d1m540")])
    private var header: Schedule { date("2026-11-24") }

    @Test func aDetachedOccurrenceKeepsTheSeriesRemindersTheClosedCopyHasNone() throws {
        let t = with(allDay("FREQ=WEEKLY;BYDAY=MO", "2026-11-16")) { $0.reminders = pbReminders("d0m540") }
        let o = try #require(detachOccurrence(t, today: today, date: "2026-11-23", schedule: date("2026-11-25"), defaults: defaults))
        #expect(o.copy?.reminders == [reminder("d0m540")])
        let tt = timedAt("FREQ=DAILY", "2026-11-16", 10 * 60, 30, reminders: ["b15"])
        #expect(detachOccurrence(tt, today: today, date: "2026-11-18")?.copy?.reminders == [reminder("b15")])
        for d in [nil, "2026-11-18"] as [String?] {
            let c = try #require(closeOccurrence(tt, .done, today: today, date: d)?.copy)
            #expect(c.status == .done)
            #expect(c.reminders == [])
        }
    }

    @Test func aTimedOccurrenceDetachedIntoTheHeaderGetsTheAllDayDefaultOrTheBasicOneTheSeriesAnExdate() throws {
        let t = timedAt("FREQ=DAILY", "2026-11-16", 10 * 60, 30, reminders: ["b15"])
        let o = try #require(detachOccurrence(t, today: today, date: "2026-11-24", schedule: header, defaults: defaults))
        #expect(o.copy == OccurrenceCopy(schedule: header, status: .todo, reminders: [reminder("d1m540")], headerSortKey: ""))
        #expect(o.update == SeriesUpdate(exdates: ["2026-11-24"]))
        let basic = try #require(detachOccurrence(t, today: today, date: "2026-11-24", schedule: header))
        #expect(basic.copy?.reminders == [reminder("d0m540")])
        // The current occurrence: the copy converts, the series advances with its own reminders untouched.
        let cur = try #require(detachOccurrence(t, today: today, schedule: header, defaults: defaults))
        #expect(cur.copy?.reminders == [reminder("d1m540")])
        #expect(try #require(cur.update).reminders == nil)
    }

    @Test func aSeriesWithoutRemindersDetachesIntoACopyWithoutAny() {
        let t = timedAt("FREQ=DAILY", "2026-11-16", 10 * 60, 30)
        #expect(detachOccurrence(t, today: today, date: "2026-11-24", schedule: header, defaults: defaults)?.copy?.reminders == [])
    }

    @Test func theLastOccurrenceDetachedIntoTheHeaderConvertsTheTasksOwnReminders() throws {
        let t = timedAt("FREQ=DAILY;COUNT=1", "2026-11-16", 10 * 60, 30, reminders: ["b15"])
        let o = try #require(detachOccurrence(t, today: today, schedule: header, defaults: defaults))
        #expect(o.copy == nil)
        #expect(o.update == SeriesUpdate(schedule: header, clearRepeat: true, reminders: [reminder("d1m540")]))
    }

    @Test func setRepeatDatingAnUndatedTaskAppliesTheDefaultsADatedOneKeepsItsReminders() throws {
        let u = try #require(setRepeat(plain(), "FREQ=DAILY", .due, today: todayIso, defaults: defaults))
        #expect(u.reminders == [reminder("d1m540")])
        #expect(try #require(setRepeat(plain(), "FREQ=DAILY", .due, today: todayIso)).reminders == nil)
        let tue = allDay("", "2026-11-17")
        #expect(try #require(setRepeat(tue, "FREQ=WEEKLY;BYDAY=MO", .due, today: todayIso, defaults: defaults)).reminders == nil)
        #expect(ReminderDefaults.none.timed.first == nil)
    }
}
