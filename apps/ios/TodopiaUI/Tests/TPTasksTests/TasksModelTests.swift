// Port of apps/android/feature/tasks/src/test/kotlin/com/todopia/feature/tasks/TasksScreenTest.kt at the screen model:
// the rows of the seed, the view state, the row models, and every action as one command through the runner.
import Foundation
import Testing
import TPCommands
import TPComponents
import TPModel
import TPProto
@testable import TPTasks

@MainActor
struct TasksModelTests {
    let rig = Rig(Seed.store())

    var model: TasksModel { rig.model }

    func taskModel(_ id: String) -> TaskRowModel? {
        rig.rows.compactMap(\.asTask).first { $0.id == id }.flatMap(model.taskModel)
    }

    // MARK: Rows

    @Test func theInboxAndTheNestedListsShowTheirOpenTasks() throws {
        #expect(rig.rows.compactMap(\.asList).map(\.id) == ["inbox", "work", "roadmap", "launch", "home", "someday"])
        #expect(rig.taskIds() == [
            "t-milk", "t-dentist", "t-ideas", "t-report", "t-outline", "t-draft", "t-sent", "t-review", "t-q1", "t-beta",
            "t-kitchen", "t-bulbs",
        ])
        #expect(rig.rows.last == .newList)
        let roadmap = try #require(rig.rows.compactMap(\.asList).first { $0.id == "roadmap" })
        #expect(roadmap.depth == 2)
        #expect(model.listModel(roadmap).hue == .green)
    }

    @Test func tasksOnTheCalendarAreHiddenByDefaultAndShowWithTheirDayWhenNot() {
        #expect(!rig.taskIds().contains("t-standup"))
        model.toggleHideScheduled()
        #expect(rig.taskIds().contains("t-standup"))
        #expect(taskModel("t-standup")?.schedule == "Today")
        // The view is the device's: reported, and handed to the commands' environment.
        #expect(rig.views.last?.hideScheduled == false)
        #expect(rig.hideScheduled == false)
    }

    @Test func completedTasksCollapseIntoACountAndOpenOnATap() {
        let toggle = rig.rows.compactMap(\.asDoneToggle).first { $0.listId == "work" }
        #expect(toggle?.count == 2)
        #expect(!rig.taskIds().contains("t-invoice"))
        model.toggleDoneOpen("work")
        #expect(rig.taskIds().contains("t-invoice"))
        #expect(taskModel("t-licence")?.wontDo == true)
        #expect(taskModel("t-invoice")?.done == true)
    }

    @Test func theHideCompletedPreferenceRemovesTheCompletedBlock() {
        model.toggleHideCompleted()
        #expect(rig.store.settings?.hideCompleted == true)
        #expect(rig.rows.compactMap(\.asDoneToggle).isEmpty)
        // A preference is no undo step (ADR 0011).
        #expect(!rig.context.runner.canUndo)
    }

    @Test func aNoteShowsItsMarkAndHideNotesRemovesIt() {
        #expect(taskModel("t-ideas")?.note == true)
        model.toggleHideNotes()
        #expect(!rig.taskIds().contains("t-ideas"))
    }

    @Test func aClosedSubtaskStaysUnderItsParentByDefaultAndTheSettingHidesIt() {
        #expect(rig.index(ofTask: "t-sent") == rig.index(ofTask: "t-draft") + 1)
        model.toggleHideCompletedSubtasks()
        #expect(rig.store.settings?.hideCompletedSubtasks == true)
        #expect(!rig.taskIds().contains("t-sent"))
    }

    @Test func aRepeatingTaskTheAttachmentsAndTheSubtaskProgressAreMarked() {
        model.toggleHideScheduled()
        #expect(taskModel("t-weekly")?.repeats == true)
        #expect(taskModel("t-milk")?.repeats == false)
        #expect(taskModel("t-report")?.attachments == true)
        #expect(taskModel("t-report")?.subtasks == SubtaskProgress(done: 1, total: 3))
        #expect(taskModel("t-report")?.expanded == true)
        #expect(taskModel("t-milk")?.expanded == nil)
        #expect(taskModel("t-dentist")?.priority == 3)
    }

    @Test func aListWithNothingInItShowsAnAddRowAndAnEmptyInboxSaysSo() {
        let someday = rig.rows.compactMap(\.asAddTask).first { $0.group == .byList("someday") }
        #expect(someday?.empty == true)
        #expect(someday.map(model.isInboxZero) == false)
        let empty = Rig(ScreenStore(lists: [list("inbox", "Inbox")], tasks: [], settings: settingsRow()))
        let add = empty.rows.compactMap(\.asAddTask).first
        #expect(add.map(empty.model.isInboxZero) == true)
    }

    @Test func theTitleCasePreferenceChangesTheDisplayOnly() {
        let store = Seed.store(settings: settingsRow { $0.titleCase = true })
        let r = Rig(store)
        let row = r.rows.compactMap(\.asTask).first { $0.id == "t-milk" }
        #expect(row.flatMap(r.model.taskModel)?.title == "Buy Milk")
        #expect(store.tasks["t-milk"]?.title == "Buy milk")
    }

    // MARK: The view state

    @Test func collapsingAListHidesItsRowsAndKeepsTheKey() {
        model.toggleCollapsed("work")
        #expect(!rig.taskIds().contains("t-report"))
        #expect(!rig.taskIds().contains("t-q1")) // its sublists go with it
        #expect(rig.views.last?.collapsed == ["work"])
        model.toggleCollapsed("work")
        #expect(rig.taskIds().contains("t-report"))
    }

    @Test func aTaskWithSubtasksCollapsesThem() {
        model.toggleCollapsed("t-report")
        #expect(!rig.taskIds().contains("t-outline"))
        #expect(taskModel("t-report")?.expanded == false)
    }

    @Test func collapseAllFoldsEveryListAndEveryTaskWithSubtasksThenExpandAllOpensEverything() {
        #expect(!model.allCollapsed)
        model.toggleAllGroups()
        #expect(model.allCollapsed)
        #expect(rig.taskIds().isEmpty)
        #expect(Set(model.view.collapsed).isSuperset(of: ["inbox", "work", "roadmap", "launch", "home", "someday", "t-report"]))
        model.toggleAllGroups()
        #expect(model.view.collapsed.isEmpty)
    }

    @Test func aCollapsedKeyFromTheShellIsHonoured() {
        let r = Rig(Seed.store(), view: SidebarView(collapsed: ["home"]))
        #expect(!r.taskIds().contains("t-kitchen"))
        r.model.adopt(SidebarView())
        #expect(r.taskIds().contains("t-kitchen"))
    }

    @Test func theMenuGroupsByPriorityAndByTagAndKeepsTheChoice() throws {
        model.setGroupBy(.priority)
        #expect(rig.rows.compactMap(\.asGroup).map(\.key) == ["g:p3", "g:p2", "g:p1", "g:p0"])
        #expect(rig.views.last?.groupBy == .priority)
        #expect(model.groupTitle(try #require(rig.rows.first?.asGroup)) == "High")
        model.setGroupBy(.tag)
        let groups = rig.rows.compactMap(\.asGroup)
        #expect(groups.map(\.key) == ["g:t:g-home", "g:t:g-urgent", "g:t:none"])
        #expect(groups.map(model.groupTitle) == ["#home", "#urgent", "No tags"])
    }

    @Test func theMenuOpensTheOtherScreens() {
        model.openSettings()
        #expect(rig.settingsOpened == 1)
        model.openBacklog()
        #expect(model.panel == .backlog)
        #expect(rig.panel == .backlog)
        model.openTrash()
        model.showLists()
        #expect(rig.panels == [.backlog, .trash, .lists])
    }

    // MARK: Task actions

    @Test func aTapOpensTheTaskAndScheduleAsksTheShell() {
        model.open("t-milk")
        model.schedule("t-dentist")
        #expect(rig.opened == ["t-milk"])
        #expect(rig.scheduled == ["t-dentist"])
    }

    @Test func anOpenRowSwipesToCompleteAndToTodayOrScheduleAClosedOneReopens() throws {
        model.toggleHideScheduled()
        let swipes = { (id: String) throws -> TasksModel.Swipes in
            let item = try #require(self.taskModel(id))
            return self.model.swipes(item, offers: self.model.offers(id))
        }
        // An undated open task: complete one way, today or the date panel the other (owner 2026-11-28).
        #expect(try swipes("t-milk") == TasksModel.Swipes(leading: [.complete], trailing: [.today]))
        // Already on today: nothing to move, the date panel still.
        #expect(try swipes("t-standup") == TasksModel.Swipes(leading: [.complete], trailing: []))
        // A note has nothing to close or date; a won't-do row reopens by its box.
        #expect(try swipes("t-ideas") == TasksModel.Swipes())
        #expect(TasksModel.swipes(done: true, note: false, wontDo: true, canToday: true) == TasksModel.Swipes())
        // A done row reopens and keeps the date panel only.
        #expect(TasksModel.swipes(done: true, note: false, wontDo: false, canToday: true)
            == TasksModel.Swipes(leading: [.reopen], trailing: []))
    }

    @Test func todayPutsAnUndatedTaskOnTodayAsAllDayInOneUndoStep() throws {
        model.scheduleToday("t-milk")
        let t = try #require(rig.store.tasks["t-milk"])
        #expect(t.scheduleKind == .allDay)
        #expect(t.startDate == "2026-11-23")
        #expect(rig.context.runner.lastUndoLabel?.id == "task.schedulePreset")
        // Scheduled tasks are hidden by default: the row leaves the list.
        #expect(!rig.taskIds().contains("t-milk"))
        #expect(rig.context.runner.undo())
        #expect(rig.store.tasks["t-milk"]?.scheduleKind != .allDay)
        #expect(rig.taskIds().contains("t-milk"))
        // A task already on today has nothing to change.
        #expect(!model.canScheduleToday("t-standup"))
    }

    @Test func theCheckboxRunsToggleDoneAndAWontDoRowsReopensIt() {
        model.toggle("t-milk")
        #expect(rig.store.tasks["t-milk"]?.status == .done)
        #expect(rig.store.sent.count == 1) // one step (the completion and its move to today, owner 2026-12-11)
        #expect(rig.context.runner.lastUndoLabel?.id == "task.toggleDone")
        model.toggle("t-licence")
        #expect(rig.store.tasks["t-licence"]?.status == .todo)
        #expect(rig.context.runner.lastUndoLabel?.id == "task.toggleWontDo")
    }

    @Test func aCompletedRowLingersInPlaceWhileTheMomentPlays() {
        let r = Rig(Seed.store())
        r.model.motionOn = true
        r.model.toggle("t-milk")
        // Still in the Inbox's open rows (lingering), not only in "Completed".
        #expect(r.index(ofTask: "t-milk") < r.index(ofTask: "t-dentist"))
    }

    @Test func aRepeatingTaskCelebratesOnABoxThatStaysOpen() {
        model.toggleHideScheduled()
        model.toggle("t-weekly")
        #expect(taskModel("t-weekly")?.celebrate == true)
        #expect(rig.store.tasks["t-weekly"]?.status == .todo) // the series advanced
    }

    @Test func theTaskMenuRunsItsCommands() {
        model.setPriority("t-milk", 2)
        #expect(rig.store.tasks["t-milk"]?.priority == 2)
        model.toNote("t-milk")
        #expect(rig.store.tasks["t-milk"]?.status == .note)
        model.toTask("t-milk")
        #expect(rig.store.tasks["t-milk"]?.status == .todo)
        model.toggleBacklog("t-kitchen")
        #expect(rig.store.tasks["t-kitchen"]?.status == .backlog)
        model.toggleWontDo("t-bulbs")
        #expect(rig.store.tasks["t-bulbs"]?.status == .wontDo)
        model.delete("t-dentist")
        #expect(rig.store.tasks["t-dentist"]?.hasDeletedAt == true)
        #expect(!rig.taskIds().contains("t-dentist"))
    }

    @Test func deletingARepeatingTaskAsksWhichOccurrences() {
        model.delete("t-weekly")
        guard case let .deleteScope(subject, title)? = model.question else {
            Issue.record("the scope question")
            return
        }
        #expect(subject.id == "t-weekly")
        #expect(title == "Weekly review")
        model.confirm(scope: .unfinished)
        #expect(model.question == nil)
        #expect(rig.store.tasks["t-weekly"]?.hasDeletedAt == true)
    }

    @Test func makeSubtaskAndMoveOutNestAndUnnest() {
        #expect(model.canIndent("t-dentist"))
        model.indent("t-dentist")
        #expect(rig.store.tasks["t-dentist"]?.parentTaskID == "t-milk")
        #expect(model.canOutdent("t-dentist"))
        model.outdent("t-dentist")
        #expect(rig.seen.faults.isEmpty, "\(rig.seen.faults)")
        #expect(rig.store.tasks["t-dentist"]?.parentTaskID == "")
        #expect(!model.canOutdent("t-milk"))
    }

    @Test func aRowsOffersAreWorkedOutOncePerRevisionAndFollowTheStore() {
        let before = model.offers("t-dentist")
        #expect(before == TasksModel.TaskOffers(
            moveUp: model.canMoveUp("t-dentist"), moveDown: model.canMoveDown("t-dentist"),
            indent: model.canIndent("t-dentist"), outdent: model.canOutdent("t-dentist"),
            addSubtask: model.canAddSubtask("t-dentist"), toggleBacklog: model.canToggleBacklog("t-dentist"),
            today: model.canScheduleToday("t-dentist")
        ))
        #expect(before.moveUp && before.indent && !before.outdent && before.today)
        #expect(model.shownMoveTargets("t-milk").map(\.id) == model.moveTargets("t-milk").map(\.id))
        // A change to the store: the memo is the store's as it is now.
        model.indent("t-dentist")
        let after = model.offers("t-dentist")
        #expect(after.outdent && !after.indent && !after.moveUp)
        // So is a change of the view (hide scheduled decides which siblings are shown).
        model.outdent("t-dentist")
        model.toggleHideScheduled()
        #expect(model.offers("t-dentist") == TasksModel.TaskOffers(
            moveUp: model.canMoveUp("t-dentist"), moveDown: model.canMoveDown("t-dentist"),
            indent: model.canIndent("t-dentist"), outdent: model.canOutdent("t-dentist"),
            addSubtask: model.canAddSubtask("t-dentist"), toggleBacklog: model.canToggleBacklog("t-dentist"),
            today: model.canScheduleToday("t-dentist")
        ))
    }

    @Test func moveToPicksAListFromTheTree() {
        #expect(model.moveTargets("t-milk").map(\.id) == ["inbox", "work", "roadmap", "launch", "home", "someday"])
        model.move("t-milk", toList: "home")
        #expect(rig.store.tasks["t-milk"]?.listID == "home")
        #expect(rig.taskIds().firstIndex(of: "t-milk") == rig.taskIds().firstIndex(of: "t-bulbs").map { $0 + 1 })
    }

    @Test func renamingCommitsANewTitleAndIgnoresTheSameOrABlankOne() {
        model.startRename(.task(id: "t-milk"))
        #expect(model.renameText == "Buy milk")
        model.renameText = "Buy oat milk"
        model.commitRename()
        #expect(rig.store.tasks["t-milk"]?.title == "Buy oat milk")
        let sent = rig.store.sent.count
        model.startRename(.task(id: "t-milk"))
        model.commitRename()
        model.startRename(.task(id: "t-milk"))
        model.renameText = "   "
        model.commitRename()
        #expect(rig.store.sent.count == sent)
        model.startRename(.list(id: "home"))
        model.renameText = "House"
        model.commitRename()
        #expect(rig.store.lists["home"]?.name == "House")
    }

    // MARK: Drafts

    @Test func theListsPlusAddsTasksAtItsTopAndReturnKeepsAdding() {
        model.toggleCollapsed("home")
        model.openTaskDraft(.byList("home"), top: true)
        #expect(!model.view.collapsed.contains("home")) // it opens
        #expect(rig.rows.contains { $0.asTaskDraft?.key == "o:home" })
        model.draftText = "Water the plants"
        model.submitDraft()
        model.draftText = "Fix the door"
        model.submitDraft()
        #expect(rig.seen.faults.isEmpty, "\(rig.seen.faults)")
        #expect(model.draft != nil)
        let home = rig.store.reader.tasksIn("home").filter { !$0.isSubtask }.map(\.title)
        #expect(home.prefix(2) == ["Fix the door", "Water the plants"])
        model.endDraft()
        #expect(model.draft == nil)
    }

    @Test func theAddRowOfAGroupCreatesAtItsEndAndABlankTitleCreatesNothing() {
        model.openTaskDraft(.byList("inbox"), top: false)
        model.draftText = "  "
        model.submitDraft()
        #expect(rig.store.sent.isEmpty)
        model.draftText = "Call mum"
        model.endDraft()
        #expect(rig.store.reader.tasksIn("inbox").filter { !$0.isSubtask }.last?.title == "Call mum")
    }

    @Test func aPriorityGroupsAddRowCreatesWithThatPriority() {
        model.setGroupBy(.priority)
        model.openTaskDraft(.byPriority(3), top: false)
        model.draftText = "Urgent thing"
        model.submitDraft()
        #expect(rig.store.tasks.values.first { $0.title == "Urgent thing" }?.priority == 3)
    }

    @Test func aTasksAddSubtaskOpensADraftUnderItOrTheEditorWhereTheRowsHaveNoPlace() {
        #expect(model.canAddSubtask("t-milk"))
        #expect(!model.canAddSubtask("t-ideas")) // a note
        model.openSubtaskDraft("t-milk")
        #expect(rig.rows.contains { $0.asSubtaskDraft?.parentId == "t-milk" })
        model.draftText = "Oat"
        model.submitDraft()
        #expect(rig.store.reader.childrenOf("t-milk").map(\.title) == ["Oat"])
        model.cancelDraft()
        model.setGroupBy(.priority)
        model.openSubtaskDraft("t-kitchen")
        #expect(model.draft == nil)
        #expect(rig.opened == ["t-kitchen"])
    }

    @Test func aNewListIsCreatedFromItsDraftAndTheDraftCloses() {
        model.openListDraft(nil)
        #expect(rig.rows.contains { $0.asListDraft != nil })
        model.draftText = "Garden"
        model.submitDraft()
        #expect(model.draft == nil)
        #expect(rig.store.lists.values.contains { $0.name == "Garden" && $0.parentID.isEmpty })
        model.openListDraft("home")
        model.draftText = "Kitchen"
        model.submitDraft()
        #expect(rig.store.lists.values.contains { $0.name == "Kitchen" && $0.parentID == "home" })
    }

    // MARK: Lists

    @Test func theListMenuRecoloursAndMoves() {
        model.setListColor("home", .red)
        #expect(rig.store.lists["home"]?.color == "red")
        #expect(model.listMoveTargets("someday").map(\.id) == [nil, "work", "roadmap", "launch", "home"])
        model.moveList("someday", parentId: "home")
        #expect(rig.store.lists["someday"]?.parentID == "home")
    }

    @Test func theInboxIsNoCustomList() {
        #expect(!model.isCustomList("inbox"))
        #expect(model.isCustomList("work"))
    }

    @Test func deletingAListThatHoldsTasksAsksFirstAndAnEmptyOneGoesAtOnce() {
        model.deleteList("home")
        #expect(model.question == .deleteList(id: "home", name: "Home", lists: 0, tasks: 2))
        #expect(rig.store.lists["home"]?.hasDeletedAt == false)
        model.dismissQuestion()
        #expect(rig.store.sent.isEmpty)
        model.deleteList("home")
        model.confirm()
        #expect(rig.store.lists["home"]?.hasDeletedAt == true)
        model.deleteList("someday")
        #expect(model.question == nil)
        #expect(rig.store.lists["someday"]?.hasDeletedAt == true)
    }

    // MARK: Reorder

    @Test func draggingATaskIsOneMoveCommandToThePlaceItLands() {
        let from = rig.index(ofTask: "t-review")
        model.move(fromOffsets: IndexSet(integer: from), toOffset: rig.index(ofTask: "t-dentist"))
        #expect(rig.seen.faults.isEmpty, "\(rig.seen.faults)")
        #expect(rig.store.sent.count == 1)
        #expect(rig.context.runner.lastUndoLabel?.id == "task.move")
        let inbox = rig.store.reader.tasksIn("inbox").filter { !$0.isSubtask && !$0.hasDeletedAt }.map(\.id)
        #expect(inbox == ["t-milk", "t-review", "t-dentist", "t-ideas"])
    }

    @Test func draggingATaskUnderAParentNestsIt() {
        model.move(fromOffsets: IndexSet(integer: rig.index(ofTask: "t-milk")), toOffset: rig.index(ofTask: "t-outline"))
        #expect(rig.store.tasks["t-milk"]?.parentTaskID == "t-report")
        #expect(rig.store.reader.childrenOf("t-report").first?.id == "t-milk")
    }

    @Test func draggingWhereItIsOrOntoARefusedPlaceSendsNothing() {
        let at = rig.index(ofTask: "t-dentist")
        model.move(fromOffsets: IndexSet(integer: at), toOffset: at)
        model.move(fromOffsets: IndexSet(integer: at), toOffset: at + 1)
        // Into its own subtree: a cycle.
        model.move(fromOffsets: IndexSet(integer: rig.index(ofTask: "t-report")), toOffset: rig.index(ofTask: "t-draft"))
        #expect(rig.store.sent.isEmpty)
    }

    @Test func draggingAListBeforeAnotherIsOneListMove() {
        model.move(fromOffsets: IndexSet(integer: rig.index(ofList: "someday")), toOffset: rig.index(ofList: "home"))
        #expect(rig.store.sent.count == 1)
        #expect(rig.rows.compactMap(\.asList).map(\.id) == ["inbox", "work", "roadmap", "launch", "someday", "home"])
    }

    @Test func draggingIntoAPriorityGroupSetsThePriority() {
        model.setGroupBy(.priority)
        let milk = rig.index(ofTask: "t-milk")
        let high = rig.rows.firstIndex { $0.asGroup?.key == "g:p3" } ?? -1
        model.move(fromOffsets: IndexSet(integer: milk), toOffset: high + 1)
        #expect(rig.store.tasks["t-milk"]?.priority == 3)
    }

    @Test func whatLifts() {
        #expect(model.canLift(rig.rows[rig.index(ofTask: "t-milk")]))
        #expect(model.canLift(rig.rows[rig.index(ofTask: "t-sent")])) // a closed subtask while they show
        #expect(!model.canLift(rig.rows[rig.index(ofList: "inbox")]))
        #expect(model.canLift(rig.rows[rig.index(ofList: "home")]))
        #expect(!model.canLift(.newList))
        model.toggleDoneOpen("work")
        #expect(!model.canLift(rig.rows[rig.index(ofTask: "t-invoice")]))
        model.setGroupBy(.tag)
        #expect(!model.canLift(rig.rows[rig.index(ofTask: "t-milk")]))
    }

    // MARK: Backlog

    @Test func theBacklogShowsItsTasksUnderTheirListsAndMoveToListBringsThemBack() {
        model.toggleBacklog("t-report")
        model.openBacklog()
        let rows = model.backlogRows
        #expect(rows.compactMap(\.asList).map(\.id) == ["work"])
        #expect(rows.compactMap(\.asTask).map(\.id) == ["t-report", "t-outline", "t-draft", "t-sent"])
        #expect(!model.canToggleBacklog("t-outline")) // a subtask of a backlog task cannot leave alone
        model.toggleBacklog("t-report")
        #expect(rig.store.tasks["t-report"]?.status == .todo)
        #expect(model.backlogRows.compactMap(\.asTask).isEmpty)
    }

    // MARK: Trash

    func trashRig() -> Rig {
        Rig(ScreenStore(
            lists: [list("inbox", "Inbox"), gone(list("work", "Work"), "bw", days: 2)],
            tasks: [
                gone(task("w1", "work", "Report", "a1"), "bw", days: 2),
                gone(task("m", "inbox", "Buy milk", "a1"), "bm", days: 1),
            ],
            settings: settingsRow()
        ))
    }

    @Test func restoreRunsTheCommandAndTheEntryLeaves() {
        let r = trashRig()
        #expect(r.model.trash.map(\.root.batch) == ["bm", "bw"])
        r.model.restore(r.model.trash[0].root)
        #expect(r.store.tasks["m"]?.hasDeletedAt == false)
        #expect(r.model.trash.map(\.root.batch) == ["bw"])
        #expect(r.context.runner.canUndo)
    }

    @Test func deleteForeverAsksFirstAndPurgesWithNoUndoStep() {
        let r = trashRig()
        let root = r.model.trash[1].root
        r.model.deleteForever(root, title: "Work")
        #expect(r.model.question == .purge(root: root, title: "Work", nested: false))
        #expect(r.store.sent.isEmpty)
        r.model.confirm()
        #expect(r.store.lists["work"] == nil)
        #expect(r.store.tasks["w1"] == nil)
        #expect(!r.context.runner.canUndo)
    }

    @Test func emptyTrashAsksThenPurgesEveryEntry() {
        let r = trashRig()
        #expect(r.model.canEmptyTrash)
        r.model.emptyTrash()
        #expect(r.model.question == .empty(entries: 2))
        r.model.confirm()
        #expect(r.model.trash.isEmpty)
        #expect(!r.model.canEmptyTrash)
    }
}
