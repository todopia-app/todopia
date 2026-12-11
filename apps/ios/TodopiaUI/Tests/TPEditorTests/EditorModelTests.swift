// Port of apps/android/feature/editor/src/test/kotlin/com/todopia/feature/editor/EditorControllerTest.kt, plus what the
// iOS editor adds: title edits as one undo step, the store observation (a remote edit, a task deleted elsewhere), the
// draft's day / time context, subtask indent / outdent, the cover and calendar entries' seams.
import Foundation
import Testing
import TPCommands
@testable import TPEditor
import TPModel
import TPProto

@MainActor
struct EditorModelTests {
    private func creates(_ m: [PbMutation]) -> [PbMutation] { m.filter { $0.op == .create && $0.entity == .task } }

    // MARK: - The draft

    @Test func closingADraftWithoutATitleCreatesNothing() {
        let env = Env()
        let m = env.model(.draft(EditorDraft(when: .schedule(timed("2026-11-23", 600, 660)))))
        #expect(m.isDraft)
        m.flushAll()
        m.title = "   "
        m.flushAll()
        #expect(env.sent.isEmpty)
        #expect(env.tasks.isEmpty)
    }

    @Test func theFirstNonEmptyTitleCommitCreatesExactlyOneTaskWithTheDraftsSchedule() {
        let env = Env()
        let schedule = timed("2026-11-23", 600, 660)
        let m = env.model(.draft(EditorDraft(when: .schedule(schedule), listId: WORK)))
        m.title = "  Buy milk "
        m.commitTitle()
        let made = creates(env.sent)
        #expect(made.count == 1)
        let t = made[0].task
        #expect(t.title == "Buy milk")
        #expect(t.listID == WORK)
        #expect(t.scheduleKind == .timed)
        #expect(scheduleOf(env.t(t.id)) == schedule)
        #expect(m.taskId == t.id)
        #expect(!m.isDraft)
        #expect(m.title == "Buy milk")
        // Committing again (blur, then close) renames nothing and creates nothing.
        m.commitTitle()
        m.flushAll()
        #expect(creates(env.sent).count == 1)
        #expect(env.calls.count == 1)
    }

    @Test func editsMadeBeforeTheTitleGoIntoTheOneCreate() {
        let env = Env()
        let m = env.model(.draft(EditorDraft()))
        m.setPriority(3)
        m.applySchedule(preset(.tomorrow, .none, m.scheduleCtx))
        m.description = "Notes"
        m.flushDescription()
        #expect(env.sent.isEmpty)
        m.title = "Pay rent"
        m.commitTitle()
        #expect(env.tasks.count == 1)
        let t = env.tasks.values.first
        #expect(t?.priority == 3)
        #expect(t?.descriptionMd == "Notes")
        #expect(t.map(scheduleOf) == .days("2026-11-24", "2026-11-24"))
        #expect(t?.listID == INBOX)
        #expect(env.calls.count == 1)
    }

    @Test func aDraftWithATooLongDescriptionCreatesWithoutItAndSaysSo() {
        let env = Env()
        let m = env.model(.draft(EditorDraft()))
        m.description = String(repeating: "x", count: maxDescriptionBytes + 1)
        m.title = "Long notes"
        m.commitTitle()
        #expect(env.tasks.values.first?.descriptionMd == "")
        #expect(m.descriptionTooLong)
        // Closing flushes again: still not sent, still flagged, nothing is lost silently.
        m.flushAll()
        #expect(m.descriptionTooLong)
        #expect(env.tasks.values.first?.descriptionMd == "")
    }

    @Test func aSubtaskDraftCreatesUnderItsParent() {
        let env = Env(tasks: [task("p") { $0.listID = WORK }])
        let m = env.model(.draft(EditorDraft(parentId: "p")))
        #expect(m.list?.id == WORK)
        m.title = "Sub"
        m.commitTitle()
        let t = env.tasks.values.first { $0.title == "Sub" }
        #expect(t?.parentTaskID == "p")
        #expect(t?.listID == WORK)
    }

    @Test func aDraftOnADayAndATimeTakesTheDefaultDuration() {
        let env = Env(settings: baseSettings { $0.defaultDurationMin = 30 })
        let at = env.model(.draft(EditorDraft(when: .at(day: day("2026-11-24"), minute: 600))))
        #expect(at.schedule == timed("2026-11-24", 600, 630))
        let allDay = env.model(.draft(EditorDraft(when: .allDay(from: day("2026-11-25"), to: day("2026-11-24")))))
        #expect(allDay.schedule == .days("2026-11-24", "2026-11-25"))
        #expect(env.model(.draft(EditorDraft())).schedule == .none)
    }

    // MARK: - Title, description, priority

    @Test func anEditedTitleRenamesOnCommitAndAnUnchangedOneRunsNothing() {
        let env = Env(tasks: [task("t") { $0.title = "Old" }])
        let m = env.model(.task(id: "t"))
        m.commitTitle()
        #expect(env.sent.isEmpty)
        m.title = " New "
        m.commitTitle()
        #expect(env.t("t").title == "New")
        #expect(env.calls.count == 1)
        #expect(env.runner.undo())
        #expect(env.t("t").title == "Old")
    }

    @Test func aTitleEditIsOneRenameAndOneUndoStepHoweverManyKeystrokes() {
        let env = Env(tasks: [task("t") { $0.title = "A" }])
        let m = env.model(.task(id: "t"))
        for typed in ["A ", "A b", "A bo", "A box"] { m.title = typed }
        m.commitTitle()
        m.flushAll()
        #expect(env.calls.count == 1)
        #expect(env.t("t").title == "A box")
        #expect(env.runner.undo())
        #expect(env.t("t").title == "A")
        #expect(!env.runner.canUndo)
    }

    @Test func aTitleWithALineBreakIsOneLine() {
        let env = Env(tasks: [task("t") { $0.title = "A" }])
        let m = env.model(.task(id: "t"))
        m.title = "two\nlines"
        m.commitTitle()
        #expect(env.t("t").title == "two lines")
        #expect(m.title == "two lines")
    }

    @Test func anEmptiedTitleIsDroppedAndTheStoredOneShowsAgain() {
        let env = Env(tasks: [task("t") { $0.title = "Keep" }])
        let m = env.model(.task(id: "t"))
        m.title = ""
        m.commitTitle()
        #expect(m.title == "Keep")
        #expect(env.sent.isEmpty)
    }

    @Test func aRemoteRenameShowsUnlessTheUserIsEditing() {
        let env = Env(tasks: [task("t") { $0.title = "A" }])
        let m = env.model(.task(id: "t"))
        m.followTitle("B")
        #expect(m.title == "B")
        m.title = "typing"
        m.followTitle("C")
        #expect(m.title == "typing")
    }

    @Test func aChangeFromAnotherDeviceShowsThroughTheStore() async {
        let env = Env(tasks: [task("t") { $0.title = "A" }])
        let m = env.model(.task(id: "t"))
        env.store.remote([renameTask(env.t("t"), "Remote")])
        await settle()
        #expect(m.title == "Remote")
        // While the user types, it does not overwrite the field.
        m.title = "mine"
        env.store.remote([renameTask(env.t("t"), "Again")])
        await settle()
        #expect(m.title == "mine")
    }

    @Test func aTaskDeletedElsewhereClosesTheEditor() async {
        let env = Env(tasks: [task("t")])
        let m = env.model(.task(id: "t"))
        #expect(!m.closed)
        env.store.remote([trashTask(env.t("t"))])
        await settle()
        #expect(m.closed)
        #expect(env.recorder.closed == 1)
    }

    @Test func theDescriptionSessionIsOneUndoStep() {
        let env = Env(tasks: [task("t")])
        let m = env.model(.task(id: "t"))
        for typed in ["a", "ab", "abc"] {
            m.description = typed
            m.flushDescription()
        }
        #expect(env.t("t").descriptionMd == "abc")
        #expect(env.runner.undo())
        #expect(env.t("t").descriptionMd == "")
        #expect(!env.runner.canUndo)
    }

    @Test func aDescriptionOverTheLimitIsNotSavedAndSaysSo() {
        let env = Env(tasks: [task("t")])
        let m = env.model(.task(id: "t"))
        m.description = String(repeating: "x", count: 100 * 1024 + 1)
        m.flushDescription()
        #expect(m.descriptionTooLong)
        #expect(env.sent.isEmpty)
    }

    @Test func aReplacedDescriptionSavesAtOnceAndATaskItemToggles() {
        let env = Env(tasks: [task("t") { $0.descriptionMd = "- [ ] a" }])
        let m = env.model(.task(id: "t"))
        m.replaceDescription("- [x] a")
        #expect(env.t("t").descriptionMd == "- [x] a")
        m.toggleTaskItem(line: 0)
        #expect(env.t("t").descriptionMd == "- [ ] a")
    }

    @Test func priorityRunsItsCommand() {
        let env = Env(tasks: [task("t")])
        let m = env.model(.task(id: "t"))
        m.setPriority(2)
        #expect(env.t("t").priority == 2)
        #expect(m.priority == 2)
    }

    // MARK: - The checkbox

    @Test func theCheckboxCompletesAndTellsTheHost() {
        let env = Env(tasks: [task("t")])
        let m = env.model(.task(id: "t"))
        #expect(m.toggleDone())
        #expect(env.t("t").status == .done)
        #expect(env.recorder.celebrated == [["t"]])
        #expect(env.recorder.reports.count == 1)
        if case .closed = env.recorder.reports.first {} else { Issue.record("not a Closed report") }
        #expect(m.isDone)
    }

    @Test func completingASeriesFlashesTheBoxAndAdvancesTheSeries() {
        let env = Env(tasks: [allDaySeries("s", "FREQ=DAILY", "2026-11-23")])
        let m = env.model(.task(id: "s"))
        m.toggleDone()
        #expect(m.celebrating)
        #expect(env.t("s").startDate == "2026-11-24")
        #expect(!m.isDone)
    }

    @Test func anUpcomingOccurrenceIsTheEditorsOccurrenceAndCompletesThere() {
        let env = Env(tasks: [allDaySeries("s", "FREQ=DAILY", "2026-11-23")])
        let m = env.model(.task(id: "s", occurrence: "2026-11-25"))
        #expect(m.occurrence == "2026-11-25")
        m.toggleDone()
        // The occurrence closed as a copy; the series stays where it was.
        #expect(env.t("s").startDate == "2026-11-23")
        #expect(env.tasks.values.count { $0.status == .done } == 1)
        // The current occurrence (or a stale date) is the series itself.
        #expect(env.model(.task(id: "s", occurrence: "2026-11-23")).occurrence == nil)
    }

    // MARK: - The schedule

    @Test func aPanelSessionsScheduleChangesAreOneUndoStep() {
        let env = Env(tasks: [task("t")])
        let m = env.model(.task(id: "t"))
        m.openSchedule()
        #expect(m.applySchedule(.days("2026-11-24", "2026-11-24")))
        #expect(m.applySchedule(.days("2026-11-25", "2026-11-26")))
        #expect(env.t("t").endDate == "2026-11-26")
        #expect(env.runner.undo())
        #expect(scheduleOf(env.t("t")) == .none)
        #expect(!env.runner.canUndo)
    }

    @Test func anInvalidScheduleIsRefused() {
        let env = Env(tasks: [task("t")])
        let m = env.model(.task(id: "t"))
        #expect(!m.applySchedule(.days("2026-11-24", "2026-11-23")))
        #expect(env.sent.isEmpty)
    }

    @Test func theRemindersKindFollowsTheScheduleKind() {
        let settings = baseSettings {
            $0.defaultRemindersTimed = [pbBefore(10)]
            $0.defaultRemindersAllDay = [pbDay(1, 540)]
        }
        let env = Env(tasks: [task("t")], settings: settings)
        let m = env.model(.task(id: "t"))
        // A first date writes the kind's default.
        m.applySchedule(.days("2026-11-24", "2026-11-24"))
        #expect(remindersOf(env.t("t").reminders) == [.allDay(daysBefore: 1, minute: 540)])
        // A kind change converts them to the new kind's default.
        m.applySchedule(setAllDay(m.schedule, on: false, m.scheduleCtx))
        #expect(remindersOf(env.t("t").reminders) == [.timed(beforeMin: 10)])
        // Clearing the date clears them.
        m.applySchedule(.none)
        #expect(env.t("t").reminders.isEmpty)
    }

    @Test func repeatAndRemindersRunTheirCommandsAndAReminderAddedAsksForThePermission() {
        let env = Env(tasks: [allDayTask("t", "2026-11-23")])
        let m = env.model(.task(id: "t"))
        m.openSchedule()
        #expect(m.setRepeat("FREQ=WEEKLY;BYDAY=MO", .due))
        #expect(env.t("t").rrule == "FREQ=WEEKLY;BYDAY=MO")
        #expect(m.setReminders([.allDay(daysBefore: 0, minute: 540)], added: true))
        #expect(env.t("t").reminders.count == 1)
        #expect(env.recorder.permissions == 1)
        #expect(m.setReminders([], added: false))
        #expect(env.recorder.permissions == 1)
        #expect(m.setRepeat("", .due))
        #expect(env.t("t").rrule == "")
    }

    @Test func aSubtaskRepeatsFromItsDatePanelABacklogSubtaskOfABacklogParentTakesNoRule() {
        // ADR 0068: a subtask repeats as any task does; a rule dates a task, so one that takes no date (C4) takes none:
        // the panel's `refused` (both quick days unavailable) hides its Repeat section.
        let env = Env(tasks: [
            task("p"),
            child("s", "p", "a") {
                $0.scheduleKind = .allDay
                $0.startDate = "2026-11-23"
                $0.endDate = "2026-11-23"
            },
            task("b") {
                $0.sortKey = "b"
                $0.status = .backlog
            },
            child("bs", "b", "a") { $0.status = .backlog },
        ])
        let m = env.model(.task(id: "s"))
        m.openSchedule()
        #expect(m.setRepeat("FREQ=WEEKLY;BYDAY=MO", .due))
        #expect(env.t("s").rrule == "FREQ=WEEKLY;BYDAY=MO" && env.t("s").parentTaskID == "p")
        let backlog = env.model(.task(id: "bs"))
        backlog.openSchedule()
        #expect(!backlog.canSchedule(preset(.today, backlog.schedule, backlog.scheduleCtx)))
        #expect(!backlog.setRepeat("FREQ=DAILY", .due))
        #expect(env.t("bs").rrule == "")
    }

    @Test func aPanelSessionsRepeatAndRemindersAreOneUndoStepEach() {
        let env = Env(tasks: [allDayTask("t", "2026-11-23")])
        let m = env.model(.task(id: "t"))
        m.openSchedule()
        m.setRepeat("FREQ=DAILY", .due)
        m.setRepeat("FREQ=WEEKLY;BYDAY=MO", .due)
        #expect(env.runner.undo())
        #expect(env.t("t").rrule == "")
        #expect(!env.runner.canUndo)
    }

    // MARK: - The footer

    @Test func theListPickerMovesTheTaskToTheListsTopLevel() {
        let env = Env(tasks: [task("p"), child("c", "p", "a")])
        let m = env.model(.task(id: "c"))
        m.pickList()
        #expect(m.listPickerOpen)
        m.moveToList(WORK)
        #expect(!m.listPickerOpen)
        #expect(env.t("c").listID == WORK)
        #expect(env.t("c").parentTaskID == "")
    }

    @Test func aDraftPicksItsListLocally() {
        let env = Env()
        let m = env.model(.draft(EditorDraft()))
        m.pickList()
        #expect(m.listPickerOpen)
        m.moveToList(WORK)
        #expect(m.list?.id == WORK)
        #expect(env.sent.isEmpty)
    }

    @Test func tagsAreAddedByIdAndByNameAndRemoved() {
        let env = Env(tasks: [task(uid(1))], tags: [tag(uid(2), "home")])
        let m = env.model(.task(id: uid(1)))
        m.addTag(uid(2))
        #expect(env.store.taskTags.count == 1)
        #expect(m.tags.map(\.name) == ["home"])
        m.createTag("errands")
        #expect(env.store.tags.count == 2)
        #expect(env.store.taskTags.count == 2)
        m.removeTag(uid(2))
        #expect(env.store.taskTags.count == 1)
        #expect(m.tags.map(\.name) == ["errands"])
    }

    @Test func theCalendarButtonNeedsADateAndAHostThatShowsIt() {
        let env = Env(tasks: [allDayTask("d", "2026-11-24"), task("u")])
        #expect(!env.model(.task(id: "d")).canShowInCalendar)
        let m = env.model(.task(id: "d"), calendar: true)
        #expect(m.canShowInCalendar)
        m.showInCalendar()
        #expect(env.recorder.shown.map(\.0) == ["d"])
        #expect(!env.model(.task(id: "u"), calendar: true).canShowInCalendar)
    }

    // MARK: - Subtasks

    @Test func subtasksAreAddedCompletedAndReordered() {
        let env = Env(tasks: [task("p"), child("a", "p", "a"), child("b", "p", "b"), child("c", "p", "c")])
        let m = env.model(.task(id: "p"))
        #expect(m.addSubtask("d"))
        #expect(!m.addSubtask("   "))
        #expect(env.tasks.values.count { $0.parentTaskID == "p" } == 4)
        #expect(m.toggleSubtask("b"))
        #expect(env.t("b").status == .done)
        #expect(m.closedSubtasks.map(\.id) == ["b"])
        // Move "c" to the front among the open children: a new first key.
        m.moveSubtask("c", to: 0)
        #expect(m.openSubtasks.first?.id == "c")
        #expect(m.openSubtasks.map(\.title) == ["c", "a", "d"])
    }

    @Test func aSubtaskIndentsUnderItsPreviousSiblingAndMovesOut() {
        let env = Env(tasks: [task("p"), child("a", "p", "a"), child("b", "p", "b")])
        let m = env.model(.task(id: "p"))
        #expect(!m.canIndentSubtask("a"))
        #expect(m.canIndentSubtask("b"))
        m.indentSubtask("b")
        #expect(env.t("b").parentTaskID == "a")
        #expect(m.openSubtasks.map(\.id) == ["a"])
        #expect(m.canOutdentSubtask("a"))
        m.outdentSubtask("a")
        #expect(env.t("a").parentTaskID == "")
        #expect(m.openSubtasks.isEmpty)
    }

    // MARK: - The menu

    @Test func theMenuOffersWhatAppliesToThisTask() {
        let env = Env(tasks: [task("t"), allDaySeries("s", "FREQ=DAILY", "2026-11-23")])
        #expect(env.model(.task(id: "t")).moreEntries() == [.wontDo, .backlog, .toNote, .delete])
        #expect(
            env.model(.task(id: "s", occurrence: "2026-11-25")).moreEntries()
                == [.wontDo, .skip, .detach, .backlog, .toNote, .delete]
        )
        #expect(env.model(.draft(EditorDraft())).moreEntries().isEmpty)
    }

    @Test func theMenuActionsRunTheirCommands() {
        let env = Env(tasks: [task("t")])
        let m = env.model(.task(id: "t"))
        m.run(.wontDo)
        #expect(env.t("t").status == .wontDo)
        #expect(m.moreEntries().first == .wontDo)
        m.run(.wontDo)
        #expect(env.t("t").status == .todo)
        m.run(.toNote)
        #expect(env.t("t").isNote)
        #expect(m.moreEntries().contains(.toTask))
        m.run(.toTask)
        m.run(.backlog)
        #expect(env.t("t").status == .backlog)
    }

    @Test func removeFromCalendarIsOfferedForADatedTaskThatIsNoSeries() {
        let env = Env(tasks: [
            task("undated"), allDayTask("dated", "2026-11-24"), allDaySeries("s", "FREQ=DAILY", "2026-11-23"),
        ])
        func offers(_ target: EditorTarget) -> Bool { env.model(target).moreEntries().contains(.unschedule) }
        #expect(offers(.task(id: "dated")))
        #expect(!offers(.task(id: "undated")), "nothing to remove")
        #expect(!offers(.task(id: "s")), "a series would lose its rule")
        #expect(!offers(.task(id: "s", occurrence: "2026-11-25")), "nor an occurrence")
    }

    @Test func removeFromCalendarKeepsTheSubtaskUnderItsParentInOneUndoStep() {
        let env = Env(tasks: [
            task("p") { $0.listID = WORK },
            child("c", "p", "a") {
                $0.listID = WORK
                $0.scheduleKind = .allDay
                $0.startDate = "2026-11-24"
                $0.endDate = "2026-11-24"
            },
        ])
        let m = env.model(.task(id: "c"))
        m.run(.unschedule)
        let t = env.t("c")
        #expect(t.scheduleKind == .none)
        #expect(t.parentTaskID == "p" && t.listID == WORK)
        #expect(env.calls.count == 1, "one step")
        #expect(env.recorder.reports == [.dateRemoved])
        #expect(!m.moreEntries().contains(.unschedule))
        #expect(env.runner.undo())
        #expect(env.t("c").startDate == "2026-11-24")
    }

    @Test func theCoverEntriesFollowTheCoverAndThePickerSeam() {
        var cover = PbTaskCover()
        cover.source = .unsplash
        cover.ref = "https://images.unsplash.com/photo-1?ixid=a"
        cover.color = "#336699"
        let env = Env(tasks: [task("t") { $0.listID = WORK }], lists: [work { $0.cover = cover }])
        let m = env.model(.task(id: "t"))
        #expect(m.cover == cover)
        #expect(!m.moreEntries().contains(.pickCover), "covers are shown, not picked, without the host's picker")
        #expect(m.moreEntries().contains(.removeCover))
        m.run(.removeCover)
        #expect(m.cover == nil)
        #expect(m.canUseListCover)
        #expect(m.moreEntries().contains(.useListCover))
        m.useListCover()
        #expect(m.cover == cover)
        let recorder = env.recorder
        m.actions.pickCover = { recorder.opened.append(($0, "cover")) }
        #expect(m.moreEntries().contains(.pickCover))
        m.run(.pickCover)
        #expect(recorder.opened.map(\.0) == ["t"])
    }

    @Test func deletingATaskTrashesItReportsAndCloses() {
        let env = Env(tasks: [task("t")])
        let m = env.model(.task(id: "t"))
        m.run(.delete)
        #expect(env.t("t").hasDeletedAt)
        #expect(env.recorder.reports.count == 1)
        if case .deleted = env.recorder.reports.first {} else { Issue.record("not a Deleted report") }
        #expect(m.closed)
        #expect(env.recorder.closed == 1)
    }

    @Test func deletingSavesWhatWasTypedFirstSoUndoBringsItBack() {
        let env = Env(tasks: [task("t") { $0.title = "Old" }])
        let m = env.model(.task(id: "t"))
        m.title = "Typed"
        m.delete()
        #expect(env.t("t").hasDeletedAt)
        #expect(env.runner.undo())
        #expect(!env.t("t").hasDeletedAt)
        #expect(env.t("t").title == "Typed")
    }

    @Test func deletingARepeatingTaskAsksWhichOccurrencesFirst() {
        let env = Env(tasks: [allDaySeries("s", "FREQ=DAILY", "2026-11-23")])
        let m = env.model(.task(id: "s", occurrence: "2026-11-25"))
        m.run(.delete)
        let q = m.question
        #expect(q?.subject.occurrence == "2026-11-25")
        #expect(!m.closed)
        #expect(env.sent.isEmpty)
        // Cancel asks nothing more and changes nothing.
        m.answer(nil)
        #expect(m.question == nil)
        #expect(env.sent.isEmpty)
        m.run(.delete)
        m.answer(.this)
        #expect(env.t("s").exdates == ["2026-11-25"])
        #expect(env.recorder.reports.count == 1)
        if case .deleted = env.recorder.reports.first {} else { Issue.record("not a Deleted report") }
        #expect(m.closed)
    }

    @Test func allFutureEndsTheSeriesBeforeTheOccurrence() {
        let env = Env(tasks: [allDaySeries("s", "FREQ=DAILY", "2026-11-23")])
        let m = env.model(.task(id: "s", occurrence: "2026-11-26"))
        m.run(.delete)
        #expect(m.question != nil)
        m.answer(.future)
        #expect(env.t("s").rrule == "FREQ=DAILY;UNTIL=20261125")
    }

    @Test func detachingAnOccurrenceOpensTheCopy() {
        let env = Env(tasks: [allDaySeries("s", "FREQ=DAILY", "2026-11-23")])
        let m = env.model(.task(id: "s", occurrence: "2026-11-25"))
        m.run(.detach)
        let copy = env.tasks.values.first { $0.id != "s" }
        #expect(env.recorder.opened.map(\.0) == [copy?.id ?? "-"])
        #expect(env.recorder.opened.first?.1 == nil)
    }

    @Test func skippingAnOccurrenceMovesTheEditorToTheSeries() {
        let env = Env(tasks: [allDaySeries("s", "FREQ=DAILY", "2026-11-23")])
        let m = env.model(.task(id: "s", occurrence: "2026-11-25"))
        m.run(.skip)
        #expect(env.t("s").exdates == ["2026-11-25"])
        #expect(env.recorder.opened.first?.0 == "s")
        // The skipped item is gone: the editor follows the command's selection, the series' current one.
        #expect(env.recorder.opened.first?.1 != "2026-11-25")
    }

    @Test func openingATaskSavesWhatWasTypedFirst() {
        let env = Env(tasks: [task("p"), child("c", "p", "a")])
        let m = env.model(.task(id: "p"))
        m.title = "Parent!"
        m.openTask("c")
        #expect(env.t("p").title == "Parent!")
        #expect(env.recorder.opened.map(\.0) == ["c"])
    }

    @Test func theAncestorsAreRootFirst() {
        let env = Env(tasks: [task("g"), child("p", "g", "a"), child("c", "p", "a")])
        #expect(env.model(.task(id: "c")).ancestors.map(\.id) == ["g", "p"])
        #expect(env.model(.draft(EditorDraft(parentId: "c"))).ancestors.map(\.id) == ["g", "p", "c"])
    }

    @Test func foldsAreKeptPerTaskOnTheDevice() {
        let env = Env(tasks: [task("t") { $0.descriptionMd = "## Steps\n\ntext\n\n## Notes\n\nmore" }])
        let folds = MemoryHeadingFolds()
        let m = EditorModel(context: env.context, target: .task(id: "t"), actions: env.recorder.actions(), folds: folds)
        m.toggleFold("2|0|Notes")
        m.toggleFold("2|0|Steps")
        #expect(folds.folds(of: "t") == ["2|0|Steps", "2|0|Notes"])
        let again = EditorModel(context: env.context, target: .task(id: "t"), actions: env.recorder.actions(), folds: folds)
        #expect(again.folded == ["2|0|Steps", "2|0|Notes"])
        #expect(env.sent.isEmpty, "a fold is a view")
    }
}
