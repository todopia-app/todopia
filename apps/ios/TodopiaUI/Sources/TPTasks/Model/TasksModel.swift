// Port of apps/android/feature/tasks/src/main/kotlin/com/todopia/feature/tasks/TasksHost.kt with the logic of
// TasksScreen.kt, RowItems.kt, Menus.kt, BacklogScreen.kt and TrashScreen.kt, and the app's command mapping
// (apps/android/app/.../shell/TasksHost.kt): the Tasks screen's state and every user action as one command. The views
// (Views/) only draw what this holds and call it.
public import Foundation
public import Observation
public import TPCommands
public import TPComponents
import TPCore
import TPDesign
public import TPModel
import TPPlatform
import TPProto

/// A question on screen, answered by the internal half of the command that asked it.
public enum TasksQuestion: Hashable, Sendable, Identifiable {
    /// "Delete this list?" when it holds anything (`list.delete` → `list.trash`).
    case deleteList(id: String, name: String, lists: Int, tasks: Int)
    /// "Delete repeating task": only this, all future, all unfinished (`task.delete` → `task.deleteRepeat`).
    case deleteScope(subject: Subject, title: String)
    /// "Delete forever?" (`trash.purge` → `trash.purgeNow`).
    case purge(root: TrashRoot, title: String, nested: Bool)
    /// "Empty trash?" (`trash.empty` → `trash.emptyNow`).
    case empty(entries: Int)

    public var id: String {
        switch self {
        case let .deleteList(id, _, _, _): "l:\(id)"
        case let .deleteScope(s, _): "s:\(s.id)"
        case let .purge(root, _, _): "p:\(root.batch)"
        case .empty: "empty"
        }
    }
}

/// The row being renamed (an alert's field).
public enum TasksRename: Hashable, Sendable {
    case task(id: String)
    case list(id: String)
}

/// The Tasks screen: the persisted device view (grouping, collapsed keys, hide scheduled), the session's open
/// "Completed" blocks, the rows that linger or celebrate after a completion, the inline draft, the rename, the open
/// question and the panel in view (lists, backlog, trash). Rows are rebuilt from TPModel's `sidebarRows` only when the
/// store's revisions or the options change. Every action is one command through `context.run`; nothing here writes the
/// store.
@MainActor
@Observable
public final class TasksModel {
    @ObservationIgnored public let context: PlannerContext
    @ObservationIgnored let seams: TasksSeams

    /// The device view state (the web's `SidebarView`): grouping, collapsed keys, hide scheduled.
    public private(set) var view: SidebarView
    /// The panel in view.
    public private(set) var panel: Panel = .lists

    private(set) var doneOpen: Set<String> = []
    private(set) var lingering: Set<String> = []
    private(set) var celebrating: Set<String> = []
    /// The backlog panel's collapsed keys (session only, as Android's).
    private(set) var backlogCollapsed: Set<String> = []
    /// The inline input, and its text.
    public private(set) var draft: Draft?
    public var draftText = ""
    /// The rename on screen, and its text.
    public private(set) var renaming: TasksRename?
    public var renameText = ""
    /// The question on screen.
    public var question: TasksQuestion?

    /// False while Reduce Motion is on: a completion then moves its row at once.
    @ObservationIgnored public var motionOn = true
    /// How long a completed row keeps its place: the checkbox's moment plus a few frames (the web's `LINGER_MS`).
    @ObservationIgnored let lingerMs: Int

    @ObservationIgnored private var rowsMemo: (key: RowsKey, rows: [SidebarRow])?
    @ObservationIgnored private var backlogMemo: (key: RowsKey, rows: [SidebarRow])?
    @ObservationIgnored private var prefsMemo: (revision: Int, prefs: Preferences)?
    @ObservationIgnored private var offersMemo: OffersMemo?
    @ObservationIgnored private var timers: [String: Task<Void, Never>] = [:]
    /// The lists panel as the drop zone of a card or bar dragged off the calendar (the wide layout; `PanelDrop.swift`):
    /// the shell registers it with its `TaskDropZones`.
    @ObservationIgnored public let dropZone = PanelDropZone()

    public init(
        context: PlannerContext,
        view: SidebarView = SidebarView(),
        seams: TasksSeams = .none,
        lingerMs: Int = Checkbox.completeMilliseconds + 50
    ) {
        self.context = context
        self.view = view
        self.seams = seams
        self.lingerMs = lingerMs
        dropZone.model = self
    }

    // MARK: Reads

    private struct RowsKey: Equatable {
        let lists, tasks, tags, taskTags, settings: Int
        let options: SidebarOptions
        let day: EpochDay
    }

    private var reader: any PlannerReader { context.reader }

    /// The synced preferences, as the rows read them (the locale's defaults where the row is silent).
    public var prefs: Preferences {
        let revision = context.revisions.settings
        if let memo = prefsMemo, memo.revision == revision { return memo.prefs }
        let p = preferences(reader.settings, context.environment().locale)
        prefsMemo = (revision, p)
        return p
    }

    private func key(_ options: SidebarOptions) -> RowsKey {
        let r = context.revisions
        return RowsKey(
            lists: r.lists, tasks: r.tasks, tags: r.tags, taskTags: r.taskTags, settings: r.settings, options: options,
            day: context.today
        )
    }

    /// The lists panel's rows: Inbox and the lists with their tasks (or the priority / tag groups), "Completed (N)",
    /// "+ Add task", the draft and "New list".
    public var rows: [SidebarRow] {
        let p = prefs
        var options = view.options(
            hideCompleted: p.hideCompleted, hideNotes: p.hideNotes, hideCompletedSubtasks: p.hideCompletedSubtasks,
            mode: .lists, doneOpen: doneOpen, lingering: lingering, draft: draft
        )
        options.locale = context.environment().locale
        let k = key(options)
        if let memo = rowsMemo, memo.key == k { return memo.rows }
        let built = sidebarRows(reader, options, now: context.clock.now())
        rowsMemo = (k, built)
        return built
    }

    /// The backlog panel's rows: the same tree over the backlog tasks.
    public var backlogRows: [SidebarRow] {
        let p = prefs
        let options = SidebarOptions(
            mode: .backlog, collapsed: backlogCollapsed, lingering: lingering, hideNotes: p.hideNotes,
            hideCompletedSubtasks: p.hideCompletedSubtasks, locale: context.environment().locale
        )
        let k = key(options)
        if let memo = backlogMemo, memo.key == k { return memo.rows }
        let built = sidebarRows(reader, options, now: context.clock.now())
        backlogMemo = (k, built)
        return built
    }

    /// The trash's entries, newest first.
    var trash: [TrashEntry] {
        let r = context.revisions
        _ = (r.lists, r.tasks, r.tags)
        return trashEntries(reader, Instants.millis(context.clock.now()))
    }

    /// Whether everything that folds is folded (the top bar then offers "Expand all").
    public var allCollapsed: Bool { allGroupsCollapsed(view.collapsed, groupKeys(reader, view.groupBy)) }

    // MARK: Row models

    /// The store revisions a row of `row`'s kind draws from, summed: reading it makes the calling view's body depend on
    /// them. A `SidebarRow` carries the tree's shape only (key, depth, flags); the title, priority, schedule, cover,
    /// list name or tag name a row shows is read from the store's reader, which Observation does not see. Without this a
    /// rename (or any change that keeps the shape) leaves the row's old text on screen: SwiftUI skips a row whose inputs
    /// are equal. The row views stay `.equatable()` over their row models, so an unchanged row is still not redrawn.
    func contentRevision(of row: SidebarRow) -> Int {
        let r = context.revisions
        switch row {
        case .task: return r.tasks &+ r.settings
        case .list: return r.lists &+ r.settings
        case .group: return r.tags
        case .addTask: return r.lists
        case .taskDraft, .subtaskDraft, .listDraft: return r.lists &+ r.tasks &+ r.tags
        case .doneToggle, .newList: return 0
        }
    }

    /// What a task row of these rows shows; nil when the store no longer holds its task.
    public func taskModel(_ row: SidebarTaskRow) -> TaskRowModel? {
        guard let task = reader.tasks[row.id] else { return nil }
        let p = prefs
        let zone = context.zone
        let label = scheduleLabel(scheduleOf(task), zone, today: context.today)
        return TaskRowModel(
            id: task.id,
            title: displayTitle(task.title, titleCase: p.titleCase),
            depth: row.depth + 1,
            done: row.done && !row.wontDo,
            wontDo: row.wontDo,
            note: row.note,
            priority: Int(task.priority),
            celebrate: celebrating.contains(task.id),
            expanded: row.hasChildren ? !row.collapsed : nil,
            repeats: repeats(task),
            attachments: hasAttachments(task.descriptionMd),
            subtasks: p.celebrations ? subtaskProgress(reader, task.id) : nil,
            schedule: label.map { formatSchedule($0, .localized, hour12: p.hour12, locale: context.environment().locale) },
            // Only the task's own cover: an inherited list cover is not repeated on its rows (list covers spec §1).
            cover: coverPhoto(ownCover(task), .card),
            coverLook: RowCoverLook(p.sidebarCovers)
        )
    }

    /// What a list row shows.
    public func listModel(_ row: SidebarListRow) -> ListRowModel {
        let list = reader.lists[row.id]
        return ListRowModel(
            id: row.id, name: list?.name ?? "", count: row.openCount, hue: row.hue.listHue, depth: row.depth,
            collapsed: row.collapsed, cover: list.flatMap { $0.hasCover ? coverPhoto($0.cover, .card) : nil },
            coverLook: RowCoverLook(prefs.sidebarCovers)
        )
    }

    /// A group row's title: the priority's name, `#tag`, or "No tags".
    public func groupTitle(_ row: GroupRow) -> String {
        switch row.group {
        case let .byPriority(p): TasksStrings.priority(p)
        case let .byTag(id?):
            reader.tags[id].map { $0.name.isEmpty ? TasksStrings.untitledTag : "#\($0.name)" } ?? TasksStrings.untitledTag
        case .byTag(nil): TasksStrings.noTags
        }
    }

    /// What the inline field of a group says it adds.
    public func draftHint(_ target: AddTarget) -> String {
        switch target {
        case let .byList(id):
            let name = reader.lists[id].flatMap { $0.hasDeletedAt || $0.name.isEmpty ? nil : $0.name }
            return TasksStrings.hintInList(name ?? TasksStrings.untitledList)
        case let .byPriority(p): return TasksStrings.hintPriority(p)
        case let .byTag(id):
            return id.flatMap { reader.tags[$0]?.name }.map(TasksStrings.hintTagged) ?? TasksStrings.hintNoTags
        }
    }

    /// Whether an empty add row is the Inbox's ("Inbox zero").
    func isInboxZero(_ row: AddTaskRow) -> Bool {
        if case let .byList(id) = row.group { return row.empty && id == inboxId(reader) }
        return false
    }

    func task(_ id: String) -> PbTask? { reader.tasks[id].flatMap { $0.hasDeletedAt ? nil : $0 } }

    func listName(_ id: String) -> String { reader.lists[id]?.name ?? "" }

    // MARK: The view state

    private func changeView(_ next: SidebarView) {
        guard next != view else { return }
        view = next
        seams.viewChanged(next)
    }

    /// The shell's stored view changed (another scene): adopted as it is.
    public func adopt(_ stored: SidebarView) { view = stored }

    public func setGroupBy(_ by: GroupBy) {
        var v = view
        v.groupBy = by
        changeView(v)
    }

    public func toggleHideScheduled() {
        var v = view
        v.hideScheduled.toggle()
        changeView(v)
    }

    /// A list, a task with subtasks or a group folds or opens (`key`: an id, `p<n>`, `t:<tagId>`, `t:none`).
    public func toggleCollapsed(_ key: String) {
        var v = view
        if let i = v.collapsed.firstIndex(of: key) { v.collapsed.remove(at: i) } else { v.collapsed.append(key) }
        changeView(v)
    }

    /// "Collapse all" / "Expand all" (owner 2026-11-25): everything that folds folds, or opens when all are folded.
    public func toggleAllGroups() {
        let groups = groupKeys(reader, view.groupBy)
        var v = view
        v.collapsed = foldGroups(v.collapsed, groups, fold: !allGroupsCollapsed(v.collapsed, groups))
        changeView(v)
    }

    private func expand(_ key: String) {
        guard view.collapsed.contains(key) else { return }
        var v = view
        v.collapsed.removeAll { $0 == key }
        changeView(v)
    }

    public func toggleDoneOpen(_ listId: String) {
        if doneOpen.contains(listId) { doneOpen.remove(listId) } else { doneOpen.insert(listId) }
    }

    func toggleBacklogCollapsed(_ key: String) {
        if backlogCollapsed.contains(key) { backlogCollapsed.remove(key) } else { backlogCollapsed.insert(key) }
    }

    // MARK: Panels

    private func setPanel(_ next: Panel) {
        guard next != panel else { return }
        cancelTransient()
        panel = next
        seams.panelChanged(next)
    }

    public func openBacklog() { setPanel(.backlog) }
    public func openTrash() { setPanel(.trash) }
    public func showLists() { setPanel(.lists) }
    public func openSettings() { seams.openSettings() }
    public func openSearch() { seams.openSearch() }

    // MARK: Task actions

    /// The checkbox, a right swipe and "Complete" / "Reopen": `task.toggleDone`; on a won't-do row `task.toggleWontDo`.
    /// The task keeps its row while the moment plays; a series' box celebrates instead.
    public func toggle(_ id: String) {
        guard let t = task(id) else { return }
        if t.isWontDo { return toggleWontDo(id) }
        if repeats(t) {
            hold(id, in: \.celebrating, key: "c:\(id)")
        } else if t.status == .todo || (panel == .backlog && t.isBacklog) {
            if motionOn { hold(id, in: \.lingering, key: id) }
        }
        let wasOpen = !t.isClosed
        if case .ran = context.run(TaskCloseCommands.toggleDone, Subject(id)), wasOpen { Haptics.shared.completed() }
    }

    /// "Won't do" / "Reopen": the row stays in place showing the cross for the same while, with no moment.
    public func toggleWontDo(_ id: String) {
        guard let t = task(id) else { return }
        if t.status == .todo && motionOn { hold(id, in: \.lingering, key: id) }
        context.run(TaskCloseCommands.toggleWontDo, Subject(id))
    }

    private func hold(_ id: String, in set: ReferenceWritableKeyPath<TasksModel, Set<String>>, key: String) {
        self[keyPath: set].insert(id)
        timers[key]?.cancel()
        let ms = lingerMs
        timers[key] = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(ms))
            guard let self, !Task.isCancelled else { return }
            self[keyPath: set].remove(id)
            self.timers[key] = nil
        }
    }

    public func open(_ id: String) { seams.openTask(id, nil) }

    public func schedule(_ id: String) { seams.schedule(id) }

    /// "Today", an open row's left swipe (owner 2026-11-28: "move the task to the calendar"): `task.schedulePreset`
    /// today, the web's "Date: Today" (an undated task becomes all-day today, a dated one keeps its time of day). One
    /// undo step; the shell's notice offers Undo.
    public func scheduleToday(_ id: String) { context.run(TaskScheduleCommands.schedulePreset, TaskPreset(id, .today)) }

    public func canScheduleToday(_ id: String) -> Bool {
        context.available(TaskScheduleCommands.schedulePreset, TaskPreset(id, .today))
    }

    /// A task row's swipe actions: the right swipe (leading) closes or reopens, the left (trailing) puts the task on
    /// today when it is open and not there yet (no "Schedule": the owner took it off the row; the row's tap and its
    /// menu open the editor). A note has nothing to close or date, a won't-do row reopens by its box only.
    struct Swipes: Equatable {
        enum Action: Equatable { case complete, reopen, today }
        var leading: [Action] = []
        var trailing: [Action] = []
    }

    static func swipes(done: Bool, note: Bool, wontDo: Bool, canToday: Bool) -> Swipes {
        if note || wontDo { return Swipes() }
        return Swipes(leading: [done ? .reopen : .complete], trailing: !done && canToday ? [.today] : [])
    }

    func swipes(_ item: TaskRowModel, offers: TaskOffers) -> Swipes {
        Self.swipes(done: item.done, note: item.note, wontDo: item.wontDo, canToday: offers.today)
    }

    public func setPriority(_ id: String, _ priority: Int) {
        context.run(TaskEditCommands.setPriority, TaskPriority(id, priority))
    }

    /// "Move to backlog" (and the backlog's "Move to list"): `task.toggleBacklog` with the subtree.
    public func toggleBacklog(_ id: String) { context.run(TaskCloseCommands.toggleBacklog, TaskRef(id)) }

    public func canToggleBacklog(_ id: String) -> Bool { context.available(TaskCloseCommands.toggleBacklog, TaskRef(id)) }

    public func toNote(_ id: String) { context.run(TaskEditCommands.toNote, TaskRef(id)) }

    public func toTask(_ id: String) { context.run(TaskEditCommands.toTask, TaskRef(id)) }

    /// "Delete": to the trash with its subtree (one undo step); a repeating task asks which occurrences first.
    public func delete(_ id: String) {
        if case let .effect(.askDeleteScope(subject, title)) = context.run(TaskCloseCommands.delete, Subject(id)) {
            question = .deleteScope(subject: subject, title: title)
        }
    }

    /// "Make subtask": under the previous sibling this screen shows.
    public func indent(_ id: String) { context.run(TaskPlaceCommands.indent, TaskIndent(id, inSidebar: true)) }

    public func canIndent(_ id: String) -> Bool {
        indentTarget(reader, id, visible: shownOpen(reader, view.hideScheduled, except: id, hideNotes: prefs.hideNotes)) != nil
    }

    /// "Move out": right after its parent.
    public func outdent(_ id: String) { context.run(TaskPlaceCommands.outdent, TaskRef(id)) }

    public func canOutdent(_ id: String) -> Bool { outdentTarget(reader, id) != nil }

    /// "Move up" / "Move down" among the shown siblings (VoiceOver's moves; a run of them is one undo step).
    public func moveUp(_ id: String) { context.run(TaskPlaceCommands.moveUp, TaskRef(id)) }
    public func moveDown(_ id: String) { context.run(TaskPlaceCommands.moveDown, TaskRef(id)) }
    public func canMoveUp(_ id: String) -> Bool { context.available(TaskPlaceCommands.moveUp, TaskRef(id)) }
    public func canMoveDown(_ id: String) -> Bool { context.available(TaskPlaceCommands.moveDown, TaskRef(id)) }

    /// What a task row's VoiceOver actions and long-press menu offer. Each check walks the task's siblings or the store,
    /// so they are worked out once per row and per store revision and view (`offers`), not on every render.
    struct TaskOffers: Equatable {
        var moveUp = false
        var moveDown = false
        var indent = false
        var outdent = false
        var addSubtask = false
        var toggleBacklog = false
        var today = false
    }

    typealias MoveTarget = (id: String, name: String, depth: Int, hue: Hue)

    /// The revisions and the device state every offer reads.
    private struct OffersKey: Equatable {
        let lists, tasks, tags, taskTags, settings: Int
        let view: SidebarView
        let panel: Panel
        let day: EpochDay
    }

    private struct OffersMemo {
        let key: OffersKey
        var offers: [String: TaskOffers] = [:]
        var moveTargets: [String: [MoveTarget]] = [:]
    }

    /// The memo for the store and the view as they are now (a fresh one after any change).
    private func offersMemoNow() -> OffersMemo {
        let r = context.revisions
        let key = OffersKey(
            lists: r.lists, tasks: r.tasks, tags: r.tags, taskTags: r.taskTags, settings: r.settings, view: view,
            panel: panel, day: context.today
        )
        if let memo = offersMemo, memo.key == key { return memo }
        let fresh = OffersMemo(key: key)
        offersMemo = fresh
        return fresh
    }

    /// What the row of task `id` offers now (memoised per revision; the caller's body depends on what it read).
    func offers(_ id: String) -> TaskOffers {
        var memo = offersMemoNow()
        if let hit = memo.offers[id] { return hit }
        let made = TaskOffers(
            moveUp: canMoveUp(id), moveDown: canMoveDown(id), indent: canIndent(id), outdent: canOutdent(id),
            addSubtask: canAddSubtask(id), toggleBacklog: canToggleBacklog(id),
            today: canScheduleToday(id)
        )
        memo.offers[id] = made
        offersMemo = memo
        return made
    }

    /// `moveTargets(id)`, memoised as `offers` is (the menu walks every list).
    func shownMoveTargets(_ id: String) -> [MoveTarget] {
        var memo = offersMemoNow()
        if let hit = memo.moveTargets[id] { return hit }
        let made = moveTargets(id)
        memo.moveTargets[id] = made
        offersMemo = memo
        return made
    }

    /// "Move to" a list: its top level, at the end.
    public func move(_ id: String, toList listId: String) {
        context.run(TaskPlaceCommands.move, TaskMove(id, listId: listId, parentId: nil, index: TaskMove.end))
    }

    /// The lists a task may move to, in tree order, with their depth (the "Move to" menu).
    public func moveTargets(_ id: String) -> [(id: String, name: String, depth: Int, hue: Hue)] {
        listTreeOrder(reader).compactMap { lid in
            guard let l = reader.lists[lid], !l.hasDeletedAt, canNest(reader, id, newParentId: nil, listId: lid) else {
                return nil
            }
            return (lid, l.name, listDepth(reader, lid), hueOf(l.color))
        }
    }

    /// Whether a task may take a subtask here (open, not a note, not at the deepest level).
    public func canAddSubtask(_ id: String) -> Bool {
        guard let t = task(id) else { return false }
        return !t.isClosed && !t.isNote && taskDepth(reader, id) < maxDepth
    }

    // MARK: Drafts

    /// A group's "+ Add task" (`top`: the list row's "+", at the list's top).
    public func openTaskDraft(_ target: AddTarget, top: Bool) {
        if top, case let .byList(id) = target { expand(id) }
        startDraft(.newTask(target, top: top))
    }

    /// A task's "Add subtask": its subtasks show and a draft opens after them; where the rows have no place for it
    /// (Priority or Tag grouping, a hidden scheduled task) the task's editor opens instead, whose subtask list adds them.
    public func openSubtaskDraft(_ parentId: String) {
        expand(parentId)
        startDraft(.newSubtask(parentId: parentId))
        if !rows.contains(where: { $0.asSubtaskDraft != nil }) {
            draft = nil
            seams.openTask(parentId, nil)
        }
    }

    /// "New list" (`parentId`: a sublist of it).
    public func openListDraft(_ parentId: String?) {
        if let parentId { expand(parentId) }
        startDraft(.newList(parentId: parentId))
    }

    private func startDraft(_ d: Draft) {
        renaming = nil
        draftText = ""
        draft = d
    }

    /// Return in the draft: a task or subtask is created and the field stays for the next one; a list is created and
    /// the field closes. A blank title creates nothing.
    public func submitDraft() {
        guard let d = draft else { return }
        if create(d) {
            draftText = ""
            if case .newList = d { draft = nil }
        }
    }

    /// The draft lost focus: what it holds is created, then it closes.
    public func endDraft() {
        guard let d = draft else { return }
        _ = create(d)
        draft = nil
        draftText = ""
    }

    public func cancelDraft() {
        draft = nil
        draftText = ""
    }

    private func create(_ d: Draft) -> Bool {
        let text = draftText
        switch d {
        case let .newTask(target, top):
            guard !cleanTitle(text).isEmpty else { return false }
            let args = switch target {
            case let .byList(id): TaskCreate(title: text, listId: id, top: top)
            case let .byPriority(p): TaskCreate(title: text, priority: p, top: top)
            case let .byTag(id): TaskCreate(title: text, tagId: id, top: top)
            }
            context.run(TaskEditCommands.create, args)
        case let .newSubtask(parentId):
            guard !cleanTitle(text).isEmpty, let parent = task(parentId) else { return false }
            context.run(TaskEditCommands.create, TaskCreate(title: text, listId: parent.listID, parentId: parentId))
        case let .newList(parentId):
            guard !cleanName(text).isEmpty else { return false }
            context.run(ListCommands.create, ListCreate(text, parentId: parentId))
        }
        return true
    }

    // MARK: Rename

    public func startRename(_ target: TasksRename) {
        draft = nil
        switch target {
        case let .task(id): renameText = reader.tasks[id]?.title ?? ""
        case let .list(id): renameText = reader.lists[id]?.name ?? ""
        }
        renaming = target
    }

    /// The rename's Done: the new title or name, unless it is blank or unchanged.
    public func commitRename() {
        guard let target = renaming else { return }
        renaming = nil
        let text = renameText
        switch target {
        case let .task(id):
            let clean = cleanTitle(text)
            if !clean.isEmpty, clean != reader.tasks[id]?.title { context.run(TaskEditCommands.rename, TaskRename(id, text)) }
        case let .list(id):
            let clean = cleanName(text)
            if !clean.isEmpty, clean != reader.lists[id]?.name { context.run(ListCommands.rename, ListRename(id, text)) }
        }
    }

    public func cancelRename() { renaming = nil }

    /// Closes the innermost transient thing without committing (a panel change, the back gesture).
    public func cancelTransient() {
        question = nil
        renaming = nil
        draft = nil
        draftText = ""
    }

    // MARK: Lists

    public func setListColor(_ id: String, _ hue: Hue) { context.run(ListCommands.setColor, ListColor(id, hue)) }

    public func moveList(_ id: String, parentId: String?) {
        context.run(ListCommands.move, ListMove(id, parentId: parentId, index: TaskMove.end))
    }

    public func removeListCover(_ id: String) { context.run(ListCommands.removeCover, ListRef(id)) }

    /// Whether a list is a custom one (the Inbox offers only its colour and cover).
    public func isCustomList(_ id: String) -> Bool { customList(reader, id) != nil }

    public func hasCover(_ listId: String) -> Bool { reader.lists[listId]?.hasCover == true }

    /// Where a list may move: the top level (nil) and every list it may nest under, in tree order.
    public func listMoveTargets(_ id: String) -> [(id: String?, name: String, depth: Int)] {
        var out: [(id: String?, name: String, depth: Int)] = []
        if canMoveList(reader, id, parentId: nil) { out.append((nil, TasksStrings.topLevel, 1)) }
        for target in listTreeOrder(reader) where target != id {
            guard let l = reader.lists[target], !l.hasDeletedAt, canMoveList(reader, id, parentId: target) else { continue }
            out.append((target, l.name, listDepth(reader, target)))
        }
        return out
    }

    /// "Delete": at once when the list holds nothing, else after "Delete this list?".
    public func deleteList(_ id: String) {
        if case let .effect(.confirmListDelete(id, lists, tasks)) = context.run(ListCommands.delete, ListRef(id)) {
            question = .deleteList(id: id, name: listName(id), lists: lists, tasks: tasks)
        }
    }

    // MARK: Preferences (synced)

    public func toggleHideCompleted() { context.run(SettingsCommands.toggleCompleted, ()) }
    public func toggleHideNotes() { context.run(SettingsCommands.toggleNotes, ()) }
    public func toggleHideCompletedSubtasks() { context.run(SettingsCommands.toggleCompletedSubtasks, ()) }

    // MARK: Trash

    public func restore(_ root: TrashRoot) { context.run(TrashCommands.restore, root) }

    /// "Delete forever": asks first.
    public func deleteForever(_ root: TrashRoot, title: String) {
        if case let .effect(.confirmPurge(root, nested)) = context.run(TrashCommands.purge, root) {
            question = .purge(root: root, title: title, nested: nested)
        }
    }

    public var canEmptyTrash: Bool { context.available(TrashCommands.empty, ()) }

    /// "Empty trash": asks first.
    public func emptyTrash() {
        if case let .effect(.confirmEmpty(entries)) = context.run(TrashCommands.empty, ()) {
            question = .empty(entries: entries)
        }
    }

    // MARK: Answers

    /// The question's yes: its command's internal half runs. `scope` answers the delete-scope question.
    public func confirm(scope: DeleteScope? = nil) {
        guard let q = question else { return }
        question = nil
        switch q {
        case let .deleteList(id, _, _, _): context.run(ListCommands.trash, ListRef(id))
        case let .deleteScope(subject, _):
            guard let scope else { return }
            context.run(TaskCloseCommands.deleteRepeat, TaskDeleteRepeat(subject.id, scope: scope, occurrence: subject.occurrence))
        case let .purge(root, _, _): context.run(TrashCommands.purgeNow, root)
        case .empty: context.run(TrashCommands.emptyNow, ())
        }
    }

    public func dismissQuestion() { question = nil }

    // MARK: Reorder

    /// The tree rules over the store, as this screen shows or hides tasks.
    var dropRules: StoreDropRules {
        let p = prefs
        return StoreDropRules(
            reader: reader, hideScheduled: view.hideScheduled, hideNotes: p.hideNotes, doneSubtasks: !p.hideCompletedSubtasks
        )
    }

    /// Whether a row may be lifted: an open task row (a closed subtask while closed subtasks show) in List or Priority
    /// grouping, a custom list in List grouping.
    public func canLift(_ row: SidebarRow) -> Bool {
        switch row {
        case let .task(t):
            if view.groupBy == .tag { return false }
            if !t.done { return true }
            return view.groupBy == .list && !prefs.hideCompletedSubtasks && reader.tasks[t.id]?.isSubtask == true
        case let .list(l):
            return !l.inbox && view.groupBy == .list
        default:
            return false
        }
    }

    /// The native reorder dropped the rows at `source` into gap `destination` (SwiftUI's `onMove`): one command, or
    /// nothing where the rules refuse it (the list then shows the store as it is).
    public func move(fromOffsets source: IndexSet, toOffset destination: Int) {
        let rows = rows
        guard source.count == 1, let i = source.first, rows.indices.contains(i) else { return }
        let item: DragItem
        switch rows[i] {
        case let .task(t): item = .task(id: t.id, key: t.key)
        case let .list(l): item = .list(id: l.id)
        default: return
        }
        drop(item, resolveGap(rows, item, destination, view.groupBy, dropRules))
    }

    /// Runs the command a drop resolved to.
    func drop(_ item: DragItem, _ result: DropResult) {
        switch (item, result.target) {
        case let (.task(id, _, _), .taskMove(listId, parent, index)):
            context.run(TaskPlaceCommands.move, TaskMove(id, listId: listId, parentId: parent, index: index))
        case let (.task(id, _, _), .taskPriority(p)):
            setPriority(id, p)
        case let (.list(id), .listMove(parent, index)):
            context.run(ListCommands.move, ListMove(id, parentId: parent, index: index))
        default:
            if result.indicator == .blocked { Haptics.shared.refused() }
        }
    }
}

/// The tree rules a drop is checked against, over the store (Android's `StoreDropRules`).
struct StoreDropRules: DropRules {
    let reader: any PlannerReader
    let hideScheduled: Bool
    let hideNotes: Bool
    let doneSubtasks: Bool

    func canMoveList(_ id: String, parentId: String?) -> Bool { TPModel.canMoveList(reader, id, parentId: parentId) }

    func canNest(_ id: String, parentTaskId: String?, listId: String) -> Bool {
        TPModel.canNest(reader, id, newParentId: parentTaskId, listId: listId)
    }

    /// Web `taskPlace`: a live open task's place (a note's too) as this screen shows or hides it.
    func source(_ id: String) -> TaskPlace? {
        guard let t = reader.tasks[id], !t.hasDeletedAt, t.isOpen else { return nil }
        return TaskPlace(
            listId: t.listID,
            parentTaskId: t.parentTaskID.isEmpty ? nil : t.parentTaskID,
            priority: t.isNote || !TPModel.Priority.isValid(Int(t.priority)) ? 0 : Int(t.priority),
            hidden: (hideScheduled && hiddenInSidebar(reader, t)) || (hideNotes && underNote(reader, t)),
            note: t.isNote
        )
    }
}
