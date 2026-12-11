// Port of apps/android/model/src/test/kotlin/com/todopia/model/repeat/OccurrenceMutationsTest.kt
// The mutation shapes of web/src/lib/model/repeat.test.ts (closeOccurrence, skipOccurrence, detachOccurrence, endBefore,
// setRepeat, the won't-do variants, covers and reminders on copies); the values themselves are in OccurrencesTests.
import Foundation
import Testing
import TPCore
import TPProto
@testable import TPModel

private let berlinName = "Europe/Berlin"
private let nyName = "America/New_York"
private let copyId = "0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b"
private let g1 = "0193a1b2-c3d4-7e5f-8a9b-000000000001"
private let g2 = "0193a1b2-c3d4-7e5f-8a9b-000000000002"
private let g3 = "0193a1b2-c3d4-7e5f-8a9b-000000000003"
private let todayN = day("2026-11-16")

private func allDayS(_ iso: String, _ end: String? = nil) -> Schedule { .days(iso, end ?? iso) }

private func timedS(_ iso: String, _ minute: Int, _ durationMin: Int, _ z: String = berlinName) -> Schedule {
    let start = atWallTime(day(iso), minute, zone(z))
    return .at(start, start.addingTimeInterval(TimeInterval(durationMin * 60)), z)
}

private func repeating(
    _ id: String,
    _ rrule: String,
    _ schedule: Schedule,
    title: String = "",
    mode: PbRepeatMode = .due,
    exdates: [String] = [],
    key: String = "a",
    status: PbTaskStatus = .todo
) -> PbTask {
    with(tk(id, status: status, key: key, schedule: schedule, rrule: rrule)) {
        $0.title = title
        $0.repeatMode = mode
        $0.exdates = exdates
    }
}

/// A list with an earlier task, tags on the series (one trashed), subtasks: s1 done (child s4 done), s2 open, s3 done in
/// the trash.
private func workspace(_ series: PbTask) -> MapPlannerReader {
    reader(
        tk("other", key: "m"),
        series,
        tk("s1", status: .done, parent: series.id, key: "a"),
        tk("s2", status: .todo, parent: series.id, key: "b"),
        tk("s3", status: .done, parent: series.id, key: "c", deleted: true),
        tk("s4", status: .done, parent: "s1", key: "a"),
        lists: [lst("l1")],
        tags: [tg(g1, name: "a"), tg(g2, name: "b"), tg(g3, name: "c", deleted: true)],
        links: [link("k1", series.id, g1), link("k2", series.id, g2), link("k3", series.id, g3)]
    )
}

private func wall(_ t: Google_Protobuf_Timestamp, _ z: String) -> WallAt { wallAt(Instants.date(t), zone(z)) }

private func close(
    _ e: MapPlannerReader,
    _ t: PbTask,
    _ status: PbTaskStatus = .done,
    today: EpochDay = todayN,
    date: String? = nil
) throws -> OccurrenceStep? {
    try closeOccurrenceMutations(e, t, status, today: today, copyId: copyId, date: date)
}

private func detach(
    _ e: MapPlannerReader,
    _ t: PbTask,
    _ date: String? = nil,
    _ schedule: Schedule? = nil,
    _ defaults: ReminderDefaults = .none,
    headerSortKey: String = ""
) throws -> [PbMutation]? {
    try detachOccurrenceMutations(
        e,
        t,
        today: todayN,
        copyId: copyId,
        date: date,
        schedule: schedule,
        defaults: defaults,
        headerSortKey: headerSortKey
    )
}

private struct Shape3: Hashable {
    let entity: PbEntityKind
    let op: PbOp
    let what: String
}

struct CloseOccurrenceMutationsTests {
    private func series() -> PbTask {
        with(repeating("r", "FREQ=WEEKLY;BYDAY=MO;COUNT=3", allDayS("2026-11-16"), title: "Report", exdates: ["2026-11-23"], key: "c")) {
            $0.descriptionMd = "notes"
            $0.priority = 2
        }
    }

    @Test func theCurrentOccurrenceADoneCopyWithItsTagsTheSeriesAdvancedAndDoneSubtasksReopened() throws {
        let t = series()
        let r = try #require(try close(workspace(t), t))
        #expect(r.next == day("2026-11-30"))
        #expect(r.mutations.count == 6)
        let (copy, l1, l2, adv) = (r.mutations[0], r.mutations[1], r.mutations[2], r.mutations[3])
        #expect(copy.op == .create)
        #expect(copy.id == copyId)
        let c = copy.task
        #expect(c.listID == "l1")
        #expect(c.parentTaskID == "")
        #expect(c.title == "Report")
        #expect(c.descriptionMd == "notes")
        #expect(c.priority == 2)
        #expect(c.status == .done)
        #expect(c.scheduleKind == .allDay)
        #expect(c.startDate == "2026-11-16")
        #expect(c.rrule == "")
        #expect(c.sortKey > "m") // the end of the list
        #expect(copy.paths.contains("description_md"))
        #expect(!copy.paths.contains("parent_task_id"))
        #expect(!copy.paths.contains("rrule"))
        #expect([l1, l2].map(\.entity) == [.taskTag, .taskTag])
        #expect([l1, l2].map(\.op) == [.create, .create])
        #expect([l1, l2].map { "\($0.taskTag.taskID)/\($0.taskTag.tagID)" } == ["\(copyId)/\(g1)", "\(copyId)/\(g2)"])
        #expect(adv.op == .update)
        #expect(adv.id == "r")
        #expect(adv.paths == scheduleMask + ["rrule", "repeat_mode", "exdates"])
        let a = adv.task
        #expect(a.startDate == "2026-11-30")
        #expect(a.endDate == "2026-11-30")
        #expect(a.rrule == "FREQ=WEEKLY;BYDAY=MO;COUNT=1")
        #expect(a.repeatMode == .due)
        #expect(a.exdates == [])
        #expect(
            r.mutations.dropFirst(4).map { Summary($0.id, $0.task.status, $0.paths) }
                == [Summary("s1", .todo, ["status"]), Summary("s4", .todo, ["status"])]
        )
    }

    @Test func aVirtualOccurrenceADoneCopyAtThatDateAndAnExdateTheSeriesStays() throws {
        let t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDayS("2026-11-16"), exdates: ["2026-12-14"])
        let r = try #require(try close(workspace(t), t, date: "2026-11-30"))
        #expect(
            r.mutations.map { Shape3(entity: $0.entity, op: $0.op, what: $0.id == copyId || $0.id == "r" ? $0.id : "link") } == [
                Shape3(entity: .task, op: .create, what: copyId),
                Shape3(entity: .taskTag, op: .create, what: "link"),
                Shape3(entity: .taskTag, op: .create, what: "link"),
                Shape3(entity: .task, op: .update, what: "r"),
            ]
        )
        #expect(r.mutations[0].task.status == .done)
        #expect(r.mutations[0].task.startDate == "2026-11-30")
        #expect(r.mutations[3].paths == ["exdates"])
        #expect(r.mutations[3].task.exdates == ["2026-11-30", "2026-12-14"])
        #expect(r.next == day("2026-12-07"))
    }

    @Test func theLastOccurrenceCompletesTheTaskAsAnyTaskWithItsOpenSubtasks() throws {
        let t = repeating("r", "FREQ=DAILY;COUNT=1", allDayS("2026-11-16"))
        let r = try #require(try close(workspace(t), t))
        #expect(r.next == nil)
        #expect(r.mutations.map { "\($0.id):\($0.task.status)" } == ["r:done", "s2:done"])
    }

    @Test func completionModeTheNextStartIsTodayPlusTheInterval() throws {
        let t = repeating("r", "FREQ=MONTHLY", allDayS("2027-01-20"), mode: .completion)
        let r = try #require(try close(workspace(t), t, today: day("2027-01-31")))
        #expect(iso(r.next) == "2027-02-28")
        #expect(r.mutations[0].task.startDate == "2027-01-20") // the copy is the occurrence as it was
        #expect(r.mutations[3].task.startDate == "2027-02-28")
        #expect(r.mutations[3].task.endDate == "2027-02-28")
        #expect(r.mutations[3].paths == scheduleMask)
    }

    @Test func completionModeDecrementsCountByOnePerCompletion() throws {
        let t = repeating("r", "FREQ=MONTHLY;COUNT=3", allDayS("2027-01-20"), mode: .completion)
        let r = try #require(try close(workspace(t), t, today: day("2027-01-25")))
        let adv = r.mutations[3]
        #expect(adv.task.startDate == "2027-02-25")
        #expect(adv.task.rrule == "FREQ=MONTHLY;COUNT=2")
        #expect(adv.task.repeatMode == .completion)
        #expect(adv.paths == scheduleMask + ["rrule", "repeat_mode"])
    }

    @Test func anAdvanceWritingTheRuleKeepsItWithItsModeUnderLwwAModeSwitchOnAnotherDevice() throws {
        // Device B completes a due COUNT series with BY parts offline; device A meanwhile switched it to a simple
        // completion rule. B's advance arrives later: rule and mode travel together, so the merge is B's due series.
        let b = repeating("r", "FREQ=WEEKLY;BYDAY=MO,TH;COUNT=4", allDayS("2026-11-16"))
        let r = try #require(try close(workspace(b), b))
        let a = b.applying(try #require(setRepeatMutation(b, "FREQ=WEEKLY", .completion, today: "2026-11-16")))
        #expect(a.repeatMode == .completion)
        let merged = a.applying(try #require(r.mutations.first { $0.id == "r" }))
        #expect(merged.rrule == "FREQ=WEEKLY;BYDAY=MO,TH;COUNT=3")
        #expect(merged.repeatMode == .due)
        #expect(merged.startDate == "2026-11-19")
        #expect(Series.of(merged) != nil)
    }

    @Test func aTimedSeriesThatAdvancesOntoASpringForwardGapKeepsTheShiftedWallTime() throws {
        var t = repeating("r", "FREQ=DAILY", timedS("2027-03-27", 2 * 60 + 30, 30))
        for (iso, minute) in [("2027-03-28", 3 * 60 + 30), ("2027-03-29", 3 * 60 + 30)] {
            let r = try #require(try close(workspace(t), t))
            t = t.applying(try #require(r.mutations.first { $0.id == "r" }))
            #expect(wall(t.startAt, berlinName) == WallAt(iso, minute))
        }
    }

    @Test func aTimedSeriesAdvancesOnItsOwnWallClock() throws {
        let t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", timedS("2026-11-16", 22 * 60, 60, nyName))
        let r = try #require(try close(workspace(t), t))
        let adv = t.applying(r.mutations[3])
        #expect(wall(adv.startAt, nyName) == WallAt("2026-11-23", 22 * 60))
        #expect(adv.tz == nyName)
        #expect(r.mutations[0].task.startAt == t.startAt)
    }

    @Test func nilForADateThatIsNotAnOccurrenceOrATaskThatIsNotASeries() throws {
        let t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDayS("2026-11-16"))
        let e = workspace(t)
        #expect(try close(e, t, date: "2026-11-17") == nil)
        #expect(try close(e, tk("x")) == nil)
    }

    @Test func wontDoTheCurrentOccurrenceACopyWithItsScheduleAndTagsNoRemindersPlusTheAdvance() throws {
        let t = with(repeating("r", "FREQ=WEEKLY;BYDAY=MO", timedS("2026-11-16", 10 * 60, 30), title: "Report")) {
            $0.reminders = pbReminders("b15")
        }
        let r = try #require(try close(workspace(t), t, .wontDo))
        #expect(r.next == day("2026-11-23"))
        let (copy, l1, l2, adv) = (r.mutations[0], r.mutations[1], r.mutations[2], r.mutations[3])
        #expect(copy.op == .create)
        let c = copy.task
        #expect(c.id == copyId)
        #expect(c.title == "Report")
        #expect(c.status == .wontDo)
        #expect(c.scheduleKind == .timed)
        #expect(c.tz == berlinName)
        #expect(c.rrule == "")
        #expect(c.startAt == t.startAt)
        #expect(!copy.paths.contains("reminders"))
        #expect(c.reminders.isEmpty)
        #expect([l1, l2].map(\.taskTag.tagID) == [g1, g2])
        #expect(adv.id == "r")
        #expect(adv.paths == scheduleMask)
        #expect(wall(adv.task.startAt, berlinName) == WallAt("2026-11-23", 10 * 60))
    }

    @Test func wontDoAVirtualOccurrenceTheCopyAtThatDateAndItsExdate() throws {
        let t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDayS("2026-11-16"))
        let r = try #require(try close(workspace(t), t, .wontDo, date: "2026-11-30"))
        #expect(r.mutations.map(\.entity) == [.task, .taskTag, .taskTag, .task])
        #expect(r.mutations.map(\.op) == [.create, .create, .create, .update])
        #expect(r.mutations[0].task.status == .wontDo)
        #expect(r.mutations[0].task.startDate == "2026-11-30")
        #expect(r.mutations[3].task.exdates == ["2026-11-30"])
        #expect(r.next == day("2026-12-07"))
    }

    @Test func wontDoTheLastOccurrenceIsTheTasksOwnCloseTreeNextNil() throws {
        let t = repeating("r", "FREQ=DAILY;COUNT=1", allDayS("2026-11-16"))
        let r = try #require(try close(workspace(t), t, .wontDo))
        #expect(r.next == nil)
        #expect(r.mutations.map { "\($0.id):\($0.task.status)" } == ["r:wontDo", "s2:wontDo"])
    }

    @Test func theAdvanceReopensAWontDoSubtaskAsItReopensADoneOne() throws {
        let t = repeating("r", "FREQ=DAILY", allDayS("2026-11-16"))
        let e = reader(
            t,
            tk("d", status: .done, parent: "r", key: "a"),
            tk("w", status: .wontDo, parent: "r", key: "b"),
            tk("ww", status: .wontDo, parent: "d", key: "a"),
            tk("n", status: .note, parent: "r", key: "c")
        )
        for status in [PbTaskStatus.done, .wontDo] {
            let r = try #require(try close(e, t, status))
            #expect(
                r.mutations.filter { $0.id != copyId && $0.id != "r" }.map { Summary($0.id, $0.task.status, $0.paths) } == [
                    Summary("d", .todo, ["status"]),
                    Summary("ww", .todo, ["status"]),
                    Summary("w", .todo, ["status"]),
                ]
            )
        }
    }
}

struct SkipOccurrenceMutationsTests {
    private func skip(_ e: MapPlannerReader, _ t: PbTask, _ date: String? = nil, today: EpochDay = todayN) -> OccurrenceStep? {
        skipOccurrenceMutations(e, t, today: today, date: date)
    }

    @Test func theCurrentOccurrenceTheAdvanceAloneNoCopyDoneSubtasksReopened() throws {
        let t = repeating("r", "FREQ=DAILY", allDayS("2026-11-16"), exdates: ["2026-11-17"])
        let r = try #require(skip(workspace(t), t))
        #expect(r.next == day("2026-11-18"))
        #expect(r.mutations.map(\.id) == ["r", "s1", "s4"])
        #expect(r.mutations[0].task.startDate == "2026-11-18")
        #expect(r.mutations[0].task.exdates == [])
    }

    @Test func anAdvanceKeepsTheExdatesAfterTheNextDateNotInTheMask() throws {
        let t = repeating("r", "FREQ=DAILY", allDayS("2026-11-16"), exdates: ["2026-11-20"])
        let r = try #require(skip(workspace(t), t))
        #expect(r.next == day("2026-11-17"))
        #expect(r.mutations[0].paths == scheduleMask)
        let after = t.applying(r.mutations[0])
        #expect(after.startDate == "2026-11-17")
        #expect(after.exdates == ["2026-11-20"])
    }

    @Test func aVirtualOccurrenceAnExdate() throws {
        let t = repeating("r", "FREQ=DAILY", allDayS("2026-11-16"))
        let r = try #require(skip(workspace(t), t, "2026-11-18"))
        #expect(r.mutations.count == 1)
        #expect(r.mutations[0].paths == ["exdates"])
        #expect(r.mutations[0].task.exdates == ["2026-11-18"])
        #expect(r.next == day("2026-11-19"))
    }

    @Test func completionModeSkippingACurrentOccurrenceAheadOfTodayStepsFromItNotFromToday() throws {
        let t = repeating("r", "FREQ=DAILY;INTERVAL=2;COUNT=5", allDayS("2026-11-19"), mode: .completion)
        let r = try #require(skip(workspace(t), t))
        #expect(iso(r.next) == "2026-11-21")
        #expect(r.mutations[0].task.startDate == "2026-11-21")
        #expect(r.mutations[0].task.rrule == "FREQ=DAILY;INTERVAL=2;COUNT=4")
        let late = repeating("r", "FREQ=DAILY;INTERVAL=2", allDayS("2026-11-10"), mode: .completion)
        #expect(iso(try #require(skip(workspace(late), late)).next) == "2026-11-18")
    }

    @Test func nilAtTheLastOccurrenceOrForAStaleDate() {
        let t = repeating("r", "FREQ=DAILY;UNTIL=20261116", allDayS("2026-11-16"))
        #expect(skip(workspace(t), t) == nil)
        #expect(skip(workspace(t), t, "2026-11-17") == nil)
    }
}

struct DetachOccurrenceMutationsTests {
    private let moved = allDayS("2026-11-19")

    @Test func aVirtualOccurrenceATodoCopyAtTheNewScheduleAndAnExdate() throws {
        let t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDayS("2026-11-16"), title: "Gym")
        let ms = try #require(try detach(workspace(t), t, "2026-11-23", moved))
        #expect(ms.map(\.entity) == [.task, .taskTag, .taskTag, .task])
        #expect(ms.map(\.op) == [.create, .create, .create, .update])
        let c = ms[0].task
        #expect([c.id, c.title, c.startDate, c.rrule] == [copyId, "Gym", "2026-11-19", ""])
        #expect(c.status == .todo)
        #expect(ms[3].task.exdates == ["2026-11-23"])
    }

    @Test func passesTheHeaderSortKeyToTheCopyWrittenAndMaskedNoneWhenAbsent() throws {
        let t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDayS("2026-11-16"))
        let ms = try #require(try detach(workspace(t), t, "2026-11-23", moved, headerSortKey: "a5"))
        #expect(ms[0].task.headerSortKey == "a5")
        #expect(ms[0].paths.contains("header_sort_key"))
        #expect(!(try #require(try detach(workspace(t), t, "2026-11-23", moved))[0].paths.contains("header_sort_key")))
    }

    @Test func theLastOccurrenceTakesTheHeaderKeyInItsOwnUpdate() throws {
        let t = repeating("r", "FREQ=WEEKLY;BYDAY=MO;COUNT=1", allDayS("2026-11-16"))
        let ms = try #require(try detach(workspace(t), t, nil, moved, headerSortKey: "a5"))
        #expect(ms.count == 1)
        #expect(ms[0].task.headerSortKey == "a5")
        #expect(ms[0].paths.contains("header_sort_key"))
    }

    @Test func withoutAScheduleTheCopyTakesTheOccurrencesOwn() throws {
        let t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDayS("2026-11-16"))
        let c = try #require(try detach(workspace(t), t, "2026-11-30"))[0].task
        #expect(c.startDate == "2026-11-30")
        #expect(c.endDate == "2026-11-30")
    }

    @Test func theCurrentOccurrenceATodoCopyAndTheSeriesAdvance() throws {
        let t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDayS("2026-11-16"))
        let ms = try #require(try detach(workspace(t), t, nil, moved))
        #expect(
            ms.map { $0.id == copyId || $0.id == "r" || $0.id.hasPrefix("s") ? $0.id : "link" }
                == [copyId, "link", "link", "r", "s1", "s4"]
        )
        #expect(ms[0].task.status == .todo)
        #expect(ms[0].task.startDate == "2026-11-19")
        #expect(ms[3].task.startDate == "2026-11-23")
    }

    @Test func completionModeDetachingACurrentOccurrenceAheadOfTodayAdvancesFromItNotFromToday() throws {
        let t = repeating("r", "FREQ=DAILY", allDayS("2026-11-20"), mode: .completion)
        let ms = try #require(try detach(workspace(t), t, nil, moved))
        #expect(ms[3].task.startDate == "2026-11-21")
    }

    @Test func completionModeCompletingKeepsTodayAsTheBaseEvenAheadOfTheCurrentOccurrence() throws {
        let t = repeating("r", "FREQ=DAILY;INTERVAL=2", allDayS("2026-11-19"), mode: .completion)
        #expect(iso(try #require(try close(workspace(t), t)).next) == "2026-11-18")
    }

    @Test func theLastOccurrenceOneUpdateMovingTheTaskWithTheRepeatCleared() throws {
        let t = repeating("r", "FREQ=WEEKLY;BYDAY=MO;COUNT=1", allDayS("2026-11-16"))
        let ms = try #require(try detach(workspace(t), t, nil, moved))
        #expect(ms.count == 1)
        #expect(ms[0].id == "r")
        #expect(ms[0].paths == scheduleMask + repeatMask)
        let after = t.applying(ms[0])
        #expect(after.startDate == "2026-11-19")
        #expect(after.rrule == "")
        #expect(after.exdates == [])
        #expect(after.repeatMode == .due)
    }

    @Test func nilForNoDateAStaleOccurrenceOrANonSeries() throws {
        let t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDayS("2026-11-16"))
        let e = workspace(t)
        #expect(try detach(e, t, "2026-11-23", Schedule.none) == nil)
        #expect(try detach(e, t, "2026-11-24") == nil)
        #expect(try detach(e, tk("x")) == nil)
    }

    private var cover: PbTaskCover {
        var c = PbTaskCover()
        c.photoID = "series-photo"
        return c
    }

    @Test func aCopyCarriesTheSeriesCoverCompletedAndDetachedCurrentOrVirtual() throws {
        let t = with(repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDayS("2026-11-16"))) { $0.cover = cover }
        for date in [nil, "2026-11-23"] as [String?] {
            let copy = try #require(try close(workspace(t), t, date: date)).mutations[0]
            #expect(copy.id == copyId)
            #expect(copy.paths.contains("cover"))
            #expect(copy.task.cover == cover)
        }
        for date in [nil, "2026-11-30"] as [String?] {
            let copy = try #require(try detach(workspace(t), t, date))[0]
            #expect(copy.paths.contains("cover"))
            #expect(copy.task.cover == cover)
        }
        let plain = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDayS("2026-11-16"))
        let copy = try #require(try close(workspace(plain), plain)).mutations[0]
        #expect(!copy.paths.contains("cover"))
        #expect(!copy.task.hasCover)
    }

    private let d = ReminderDefaults(timed: [reminder("b30")], allDay: [reminder("d1m540")])
    private let header = allDayS("2026-11-24")

    @Test func aDetachedVirtualOccurrenceKeepsTheSeriesRemindersTheDoneCopyOfACompletionHasNone() throws {
        let t = with(repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDayS("2026-11-16"))) { $0.reminders = pbReminders("d0m540") }
        let ms = try #require(try detach(workspace(t), t, "2026-11-23", allDayS("2026-11-25"), d))
        #expect(ms[0].paths.contains("reminders"))
        #expect(remindersOf(ms[0].task.reminders) == [reminder("d0m540")])
        let tt = with(repeating("t", "FREQ=DAILY", timedS("2026-11-16", 10 * 60, 30))) { $0.reminders = pbReminders("b15") }
        let kept = try #require(try detach(workspace(tt), tt, "2026-11-18"))
        #expect(remindersOf(kept[0].task.reminders) == [reminder("b15")])
        for date in [nil, "2026-11-18"] as [String?] {
            let doneStep = try #require(try close(workspace(tt), tt, date: date))
            #expect(doneStep.mutations[0].task.status == .done)
            #expect(!doneStep.mutations[0].paths.contains("reminders"))
            #expect(doneStep.mutations[0].task.reminders.isEmpty)
        }
    }

    @Test func aTimedOccurrenceDetachedIntoTheHeaderGetsTheAllDayDefaultOrTheBasicOneTheSeriesAnExdate() throws {
        let t = with(repeating("t", "FREQ=DAILY", timedS("2026-11-16", 10 * 60, 30))) { $0.reminders = pbReminders("b15") }
        let ms = try #require(try detach(workspace(t), t, "2026-11-24", header, d))
        let c = ms[0].task
        #expect(c.id == copyId)
        #expect(c.scheduleKind == .allDay)
        #expect(c.startDate == "2026-11-24")
        #expect(remindersOf(c.reminders) == [reminder("d1m540")])
        let series = try #require(ms.last)
        #expect(series.id == "t")
        #expect(series.paths == ["exdates"])
        #expect(series.task.exdates == ["2026-11-24"])
        let basic = try #require(try detach(workspace(t), t, "2026-11-24", header))
        #expect(remindersOf(basic[0].task.reminders) == [reminder("d0m540")])
        let cur = try #require(try detach(workspace(t), t, nil, header, d))
        #expect(remindersOf(cur[0].task.reminders) == [reminder("d1m540")])
        #expect(!cur.filter { $0.id == "t" }.flatMap(\.paths).contains("reminders"))
    }

    @Test func aSeriesWithoutRemindersDetachesIntoACopyWithoutAny() throws {
        let t = repeating("t", "FREQ=DAILY", timedS("2026-11-16", 10 * 60, 30))
        let ms = try #require(try detach(workspace(t), t, "2026-11-24", header, d))
        #expect(!ms[0].paths.contains("reminders"))
    }

    @Test func theLastOccurrenceDetachedIntoTheHeaderConvertsTheTasksOwnReminders() throws {
        let t = with(repeating("t", "FREQ=DAILY;COUNT=1", timedS("2026-11-16", 10 * 60, 30))) { $0.reminders = pbReminders("b15") }
        let ms = try #require(try detach(workspace(t), t, nil, header, d))
        #expect(ms.count == 1)
        #expect(ms[0].paths == scheduleMask + repeatMask + ["reminders"])
        #expect(remindersOf(ms[0].task.reminders) == [reminder("d1m540")])
    }
}

struct EndBeforeAndSetRepeatMutationsTests {
    @Test func endBeforeEndsTheRuleTheDayBeforeAVirtualOccurrenceUntilCountDropped() throws {
        let t = repeating("r", "FREQ=WEEKLY;BYDAY=MO;COUNT=5", allDayS("2026-11-16"))
        let m = try #require(endBeforeMutation(t, "2026-11-30"))
        #expect(m.paths == ["rrule", "repeat_mode"])
        #expect(m.task.rrule == "FREQ=WEEKLY;BYDAY=MO;UNTIL=20261129")
        #expect(m.task.repeatMode == .due)
        let s = try #require(Series.of(t.applying(m)))
        #expect(s.futureOccurrences(from: todayN, to: todayN + 60).map(isoOfEpochDay) == ["2026-11-23"])
    }

    @Test func aPreM5bRowModeUnspecifiedIsWrittenAsDueAndTheRuleKeepsItsModeAcrossAMerge() throws {
        let t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDayS("2026-11-16"), mode: .unspecified)
        let m = try #require(endBeforeMutation(t, "2026-11-30"))
        #expect(m.task.repeatMode == .due)
        let a = t.applying(try #require(setRepeatMutation(t, "FREQ=DAILY", .completion, today: "2026-11-16")))
        #expect(Series.of(a.applying(m))?.mode == .due)
    }

    @Test func endBeforeIsNilAtTheCurrentOccurrenceOrADateThatIsNotOne() {
        let t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDayS("2026-11-16"))
        #expect(endBeforeMutation(t, "2026-11-16") == nil)
        #expect(endBeforeMutation(t, "2026-11-17") == nil)
    }

    private let today = "2026-11-16"

    @Test func anUndatedTaskIsDatedTodayAllDayInTheSameUpdateABacklogOneBecomesTodo() throws {
        let m = try #require(setRepeatMutation(tk("a"), "FREQ=DAILY", .due, today: today))
        #expect(m.paths == scheduleMask + repeatMask)
        let a = m.task
        #expect(a.scheduleKind == .allDay)
        #expect([a.startDate, a.endDate, a.rrule] == [today, today, "FREQ=DAILY"])
        #expect(a.repeatMode == .due)
        #expect(a.exdates == [])
        let b = try #require(setRepeatMutation(tk("b", status: .backlog), "FREQ=DAILY", .due, today: today))
        #expect(b.paths == scheduleMask + ["status"] + repeatMask)
        #expect(b.task.status == .todo)
    }

    @Test func snapsTheStartToTheFirstRuleDateOnOrAfterItKeepingTimeOfDayAndDuration() throws {
        let tue = tk("a", schedule: allDayS("2026-11-17", "2026-11-18"))
        let m = try #require(setRepeatMutation(tue, "FREQ=WEEKLY;BYDAY=MO,WE", .due, today: today))
        #expect(m.task.startDate == "2026-11-18")
        #expect(m.task.endDate == "2026-11-19")
        let tt = tk("t", schedule: timedS("2026-11-17", 9 * 60 + 15, 45))
        let after = tt.applying(try #require(setRepeatMutation(tt, "FREQ=WEEKLY;BYDAY=MO,WE", .due, today: today)))
        #expect(wall(after.startAt, berlinName) == WallAt("2026-11-18", 9 * 60 + 15))
        #expect(after.endAt.seconds - after.startAt.seconds == 45 * 60)
        let mon = tk("m", schedule: allDayS("2026-11-16"))
        #expect(setRepeatMutation(mon, "FREQ=WEEKLY;BYDAY=MO,WE", .due, today: today)?.paths == repeatMask)
    }

    @Test func aNewRuleClearsExdatesAModeChangeAloneIsAChange() {
        let t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDayS("2026-11-16"), exdates: ["2026-11-23"])
        #expect(setRepeatMutation(t, "FREQ=DAILY", .due, today: today)?.task.exdates == [])
        let d = repeating("d", "FREQ=DAILY", allDayS("2026-11-16"))
        #expect(setRepeatMutation(d, "FREQ=DAILY", .completion, today: today)?.task.repeatMode == .completion)
    }

    @Test func clearingWritesTheThreeFieldsClearedNothingToClearIsNil() throws {
        let t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDayS("2026-11-16"), exdates: ["2026-11-23"])
        let m = try #require(setRepeatMutation(t, "", .due, today: today))
        #expect(m.paths == repeatMask)
        let after = t.applying(m)
        #expect(after.rrule == "")
        #expect(after.exdates == [])
        #expect(after.repeatMode == .due)
        #expect(after.startDate == "2026-11-16")
        #expect(setRepeatMutation(tk("p"), "", .due, today: today) == nil)
    }

    @Test func nilWhenUnchangedInvalidCompletionWithByPartsOrNoRuleDateFromTheStart() {
        let t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDayS("2026-11-16"))
        #expect(setRepeatMutation(t, "FREQ=WEEKLY;BYDAY=MO", .due, today: today) == nil)
        #expect(setRepeatMutation(t, "FREQ=DAILY;INTERVAL=1", .due, today: today) == nil)
        #expect(setRepeatMutation(t, "FREQ=WEEKLY;BYDAY=MO", .completion, today: today) == nil)
        #expect(setRepeatMutation(t, "FREQ=WEEKLY;BYDAY=TU;UNTIL=20261116", .due, today: today) == nil)
    }

    private let d = ReminderDefaults(timed: [reminder("b30")], allDay: [reminder("d1m540")])

    @Test func setRepeatDatingAnUndatedTaskAppliesTheDefaultsADatedOneKeepsItsReminders() throws {
        let m = try #require(setRepeatMutation(tk("a"), "FREQ=DAILY", .due, today: today, defaults: d))
        #expect(m.paths == scheduleMask + ["reminders"] + repeatMask)
        #expect(remindersOf(m.task.reminders) == [reminder("d1m540")])
        #expect(!(try #require(setRepeatMutation(tk("a"), "FREQ=DAILY", .due, today: today))).paths.contains("reminders"))
        let tue = tk("b", schedule: allDayS("2026-11-17"))
        #expect(!(try #require(setRepeatMutation(tue, "FREQ=WEEKLY;BYDAY=MO", .due, today: today, defaults: d))).paths.contains("reminders"))
    }
}

/// ADR 0068: a subtask repeats as a top-level task does; its occurrences' copies are its siblings.
struct RepeatingSubtaskMutationsTests {
    /// The parent p with the weekly subtask r (Mondays from 16 Nov) between the subtasks a and z; another top-level
    /// task late in the list.
    private func tree(_ r: PbTask) -> MapPlannerReader {
        reader(
            tk("p", key: "a"),
            tk("late", key: "x"),
            tk("a", parent: "p", key: "a"),
            r,
            tk("z", status: .done, parent: "p", key: "c"),
            lists: [lst("l1")]
        )
    }

    private func sub() -> PbTask {
        with(repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDayS("2026-11-16"), key: "b")) { $0.parentTaskID = "p" }
    }

    @Test func theCurrentOccurrencesDoneCopyIsASiblingAtTheEndOfTheParentsSubtasksTheSeriesAdvancesUnderTheParent()
        throws {
        let t = sub()
        let r = try #require(try close(tree(t), t))
        #expect(r.mutations.count == 2)
        let (copy, adv) = (r.mutations[0], r.mutations[1])
        let c = copy.task
        #expect([copy.id, c.listID, c.parentTaskID, c.startDate, c.rrule] == [copyId, "l1", "p", "2026-11-16", ""])
        #expect(c.status == .done)
        #expect(copy.paths.contains("parent_task_id"))
        #expect(c.sortKey > "c") // after the parent's last subtask
        #expect(c.sortKey < "x") // keyed among the siblings, not at the end of the list
        #expect(adv.id == "r")
        #expect(!adv.paths.contains("parent_task_id"))
        #expect(adv.task.startDate == "2026-11-23")
    }

    @Test func completingOrDetachingAVirtualOccurrenceTheCopyUnderTheSameParentAndTheExdate() throws {
        let t = sub()
        let done = try #require(try close(tree(t), t, date: "2026-11-23"))
        let c = done.mutations[0].task
        #expect([c.parentTaskID, c.startDate] == ["p", "2026-11-23"])
        #expect(c.status == .done)
        #expect(done.mutations[1].task.exdates == ["2026-11-23"])
        let moved = try #require(try detach(tree(t), t, "2026-11-30", allDayS("2026-12-02")))
        let m = moved[0].task
        #expect([m.parentTaskID, m.startDate, m.rrule] == ["p", "2026-12-02", ""])
        #expect(m.status == .todo)
        #expect(moved[1].task.exdates == ["2026-11-30"])
    }

    @Test func aTopLevelSeriesCopyStaysTopLevel() throws {
        let t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDayS("2026-11-16"), key: "m")
        let r = try #require(try close(tree(tk("b", parent: "p", key: "b")), t))
        #expect(r.mutations[0].task.parentTaskID == "")
        #expect(!r.mutations[0].paths.contains("parent_task_id"))
        #expect(r.mutations[0].task.sortKey > "x")
    }

    @Test func setRepeatSetsARuleOnASubtaskAsOnAnyTask() throws {
        let m = try #require(setRepeatMutation(tk("s", parent: "p"), "FREQ=DAILY", .due, today: "2026-11-16"))
        #expect([m.task.rrule, m.task.startDate] == ["FREQ=DAILY", "2026-11-16"])
        #expect(m.task.repeatMode == .due)
    }
}

struct DeleteOccurrenceMutationsTests {
    private let t = repeating("r", "FREQ=WEEKLY;BYDAY=MO", allDayS("2026-11-16"))

    @Test func onlyThisAVirtualOccurrenceIsSkippedTheSeriesStays() throws {
        let s = try #require(deleteOccurrenceMutations(workspace(t), t, .this, date: "2026-11-23", today: todayN))
        #expect(s.seriesStays)
        #expect(s.mutations.map(\.paths) == [["exdates"]])
    }

    @Test func onlyThisTheCurrentOccurrenceIsTheAdvanceAndTheLastOneIsTheTrash() throws {
        let s = try #require(deleteOccurrenceMutations(workspace(t), t, .this, date: "2026-11-16", today: todayN))
        #expect(s.seriesStays)
        #expect(s.mutations[0].paths == scheduleMask)
        let last = repeating("r", "FREQ=DAILY;COUNT=1", allDayS("2026-11-16"))
        let trash = try #require(deleteOccurrenceMutations(workspace(last), last, .this, date: "2026-11-16", today: todayN))
        #expect(!trash.seriesStays)
        #expect(trash.mutations.map(\.op) == [.delete])
    }

    @Test func allFutureEndsTheRuleBeforeAVirtualOccurrenceOrTrashesAtTheCurrentOne() throws {
        let s = try #require(deleteOccurrenceMutations(workspace(t), t, .future, date: "2026-11-30", today: todayN))
        #expect(s.seriesStays)
        #expect(s.mutations.map(\.paths) == [["rrule", "repeat_mode"]])
        let cur = try #require(deleteOccurrenceMutations(workspace(t), t, .future, date: "2026-11-16", today: todayN))
        #expect(cur.mutations.map(\.op) == [.delete])
        #expect(deleteOccurrenceMutations(workspace(t), t, .future, date: "2026-11-17", today: todayN) == nil)
    }

    @Test func allUnfinishedTrashesTheTask() throws {
        let s = try #require(deleteOccurrenceMutations(workspace(t), t, .unfinished, date: "2026-11-23", today: todayN))
        #expect(!s.seriesStays)
        #expect(s.mutations.map(\.entity) == [.task])
        #expect(s.mutations.map(\.op) == [.delete])
    }
}
