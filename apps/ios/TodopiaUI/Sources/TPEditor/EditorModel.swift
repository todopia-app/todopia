// Port of apps/android/feature/editor/src/main/kotlin/com/todopia/feature/editor/EditorController.kt
// What the editor does, apart from how it looks (the web's TaskEditor.svelte script): every control is one command
// through `PlannerContext.run`; the editor holds only transient state (the title and description being typed, an open
// panel, a question). It reads the task through `PlannerContext.reader` (live, synchronous) and recomputes from
// `revisions`, so a view that reads it follows every change of the store, this device's or another's.
import Foundation
import Observation
import TPCommands
import TPComponents
import TPCore
import TPModel
import TPProto

/// The actions of the ⋯ menu, in its order (the cover's before Delete, which stays last).
enum MoreAction: Hashable, CaseIterable {
    case wontDo, skip, detach, unschedule, backlog, toNote, toTask, pickCover, removeCover, useListCover, delete
}

/// The delete question of a repeating task: "Only this / All future / All unfinished recurrences" (A18).
struct DeleteQuestion: Hashable, Identifiable {
    let subject: Subject
    let title: String

    var id: Subject { subject }
}

@Observable
@MainActor
final class EditorModel {
    @ObservationIgnored let context: PlannerContext
    /// The host's current actions (the view hands in the latest on every update).
    @ObservationIgnored var actions: EditorActions
    /// This device's folded headings of descriptions (a view, never a command).
    @ObservationIgnored let folds: any HeadingFolds
    @ObservationIgnored private let draft: EditorDraft?
    @ObservationIgnored private let requestedOccurrence: String?
    @ObservationIgnored private let ids: () -> String

    /// The task the editor is on; nil for a draft that has not been given a title yet.
    private(set) var taskId: String?

    // What a draft holds until it is created.
    private(set) var draftSchedule: Schedule
    private(set) var draftPriority = 0
    private(set) var draftListId: String?

    /// The title and the description as typed (bound to their fields).
    var title: String
    var description: String

    /// The stored text each field last showed: a field differs from it exactly when the user edited it.
    @ObservationIgnored private var syncedTitle: String
    @ObservationIgnored private var syncedDescription: String
    @ObservationIgnored private let descriptionSession: String
    @ObservationIgnored private(set) var scheduleSession: String

    private(set) var descriptionTooLong = false

    /// The question "which occurrences?" a delete of a repeating task asks.
    var question: DeleteQuestion?

    /// The editor asked its host to close (a delete, Close, the task gone).
    private(set) var closed = false

    /// A repeating series' completion: the checkbox plays its moment although the series stays open.
    var celebrating = false

    var scheduleOpen = false
    var listPickerOpen = false

    /// The folded headings of the task's description on this device.
    private(set) var folded: Set<String> = []

    init(
        context: PlannerContext,
        target: EditorTarget,
        actions: EditorActions,
        folds: any HeadingFolds = MemoryHeadingFolds(),
        ids: @escaping () -> String = { Ids.uuidv7() }
    ) {
        self.context = context
        self.actions = actions
        self.folds = folds
        self.ids = ids
        let initialId: String?
        switch target {
        case let .task(id, occurrence):
            initialId = id
            taskId = id
            requestedOccurrence = occurrence
            draft = nil
            draftSchedule = .none
        case let .draft(d):
            initialId = nil
            taskId = nil
            requestedOccurrence = nil
            draft = d
            draftListId = d.listId
            let prefs = preferences(context.reader.settings, context.environment().locale)
            draftSchedule = switch d.when {
            case .none: .none
            case let .allDay(from, to): allDayOn(min(from, to), max(from, to))
            case let .at(day, minute): slotSchedule(day, minute, prefs.defaultDurationMin, context.zone)
            case let .schedule(s): s
            }
        }
        let stored = initialId.flatMap { context.reader.tasks[$0] }
        title = stored?.title ?? ""
        description = stored?.descriptionMd ?? ""
        syncedTitle = stored?.title ?? ""
        syncedDescription = stored?.descriptionMd ?? ""
        descriptionSession = ids()
        scheduleSession = ids()
        if let id = taskId { folded = Set(folds.folds(of: id)) }
        observeStore()
    }

    // MARK: - Following the store

    /// Re-arms itself on every change of the tasks: a remote edit shows (unless the user is typing it), a task deleted
    /// or purged elsewhere closes the editor.
    private func observeStore() {
        withObservationTracking {
            _ = context.revisions.tasks
        } onChange: { [weak self] in
            Task { @MainActor [weak self] in
                guard let self, !self.closed else { return }
                self.storeChanged()
                self.observeStore()
            }
        }
    }

    /// What a change of the store means for the editor (also called by the view's own refresh).
    func storeChanged() {
        guard !closed, let id = taskId else { return }
        guard let t = context.reader.tasks[id], !t.hasDeletedAt else {
            finish()
            return
        }
        followTitle(t.title)
        followDescription(t.descriptionMd)
    }

    // MARK: - Reads

    var isDraft: Bool { taskId == nil }

    /// The live task's row (read through the revisions, so a view that reads it follows the store).
    var task: PbTask? {
        _ = context.revisions.tasks
        guard let id = taskId, let t = context.reader.tasks[id], !t.hasDeletedAt else { return nil }
        return t
    }

    var prefs: Preferences {
        _ = context.revisions.settings
        return preferences(context.reader.settings, context.environment().locale)
    }

    var locale: Locale { context.environment().locale }

    var zone: TimeZone { context.zone }

    var today: EpochDay { context.today }

    var scheduleCtx: ScheduleCtx {
        let p = prefs
        return ScheduleCtx(
            zone: context.zone, now: context.clock.now(), defaultDurationMin: p.defaultDurationMin, weekStart: p.weekStart
        )
    }

    var schedule: Schedule { task.map(scheduleOf) ?? draftSchedule }

    var priority: Int { task.map { Int($0.priority) } ?? draftPriority }

    var isNote: Bool { task?.isNote == true }

    var isClosed: Bool { task?.isClosed == true }

    var isWontDo: Bool { task?.isWontDo == true }

    var series: Series? { task.flatMap { Series.of($0) } }

    /// The upcoming occurrence the editor stands at (a stale or the current one is the series).
    var occurrence: String? {
        guard let t = task, let o = requestedOccurrence else { return nil }
        return o != currentOccurrence(t) && isOccurrence(t, o) ? o : nil
    }

    /// The list the task lives in (the Inbox for a draft without one; a subtask draft: its parent's).
    var list: PbList? {
        _ = context.revisions.lists
        let r = context.reader
        let id = task?.listID ?? draftListId ?? draft?.parentId.flatMap { r.tasks[$0]?.listID }
        if let id, let l = liveList(r, id) { return l }
        return r.lists.values.first { $0.kind == .inbox && !$0.hasDeletedAt }
    }

    /// The live ancestors, root first (cycle-safe).
    var ancestors: [PbTask] {
        _ = context.revisions.tasks
        let r = context.reader
        var out: [PbTask] = []
        let own = taskId
        var p = task?.parentTaskID ?? draft?.parentId ?? ""
        while !p.isEmpty && p != own && !out.contains(where: { $0.id == p }) {
            guard let t = r.tasks[p], !t.hasDeletedAt else { break }
            out.insert(t, at: 0)
            p = t.parentTaskID
        }
        return out
    }

    /// The task's live tags, by name.
    var tags: [PbTag] {
        _ = context.revisions.tags
        _ = context.revisions.taskTags
        return taskId.map { liveTagsOf(context.reader, $0) } ?? []
    }

    /// True for a status that shows the won't-do cross.
    var showsCross: Bool { isWontDo && occurrence == nil }

    var isDone: Bool { isClosed && occurrence == nil }

    // MARK: - Title and description

    /// The title is the user's edit when it differs from what the store shows (a remote rename never overwrites it).
    private var titleEdited: Bool { title != syncedTitle }

    /// Shows the stored title unless the user is editing it.
    func followTitle(_ stored: String) {
        if !titleEdited && title != stored { title = stored }
        syncedTitle = stored
    }

    func followDescription(_ stored: String) {
        if description == syncedDescription && description != stored { description = stored }
        syncedDescription = stored
    }

    /// Commits the title: a draft with a non-empty title becomes a task (`task.create`); an edited title of a task is a
    /// `task.rename` (one undo step for the whole edit, however many keystrokes it took); an emptied one is dropped and
    /// the stored title shows again.
    func commitTitle() {
        // Return ends the edit: a pasted line break is a space (the field is multi-line only to wrap).
        let typed = title.replacingOccurrences(of: "\r\n", with: " ")
            .replacingOccurrences(of: "\n", with: " ").replacingOccurrences(of: "\r", with: " ")
        if typed != title { title = typed }
        let text = cleanTitle(typed)
        guard let id = taskId else {
            if !text.isEmpty { create(text) }
            return
        }
        guard titleEdited else { return }
        if text.isEmpty {
            title = syncedTitle
            return
        }
        context.run(TaskEditCommands.rename, TaskRename(id, text))
        if title != text { title = text }
    }

    private func create(_ text: String) {
        let id = ids()
        let md = description
        let stored = fitsDescription(md) ? md : ""
        let out = context.run(
            TaskEditCommands.create,
            TaskCreate(
                title: text,
                id: id,
                listId: draftListId,
                parentId: draft?.parentId,
                schedule: draftSchedule == .none ? nil : draftSchedule,
                description: stored,
                priority: draftPriority
            )
        )
        guard case .ran = out else { return }
        taskId = id
        syncedTitle = text
        if title != text { title = text }
        // What was stored, not what is typed: a too-long text is not saved, and says so like a later edit would.
        syncedDescription = stored
        descriptionTooLong = stored != md
        folded = Set(folds.folds(of: id))
    }

    /// Saves the description when the user edited it (as `task.setDescription` of this editor's session, so a typing
    /// session is one undo step); above the limit it shows the error instead. A draft keeps it until it is created.
    func flushDescription() {
        guard let id = taskId else { return }
        let md = description
        if md == syncedDescription { return }
        descriptionTooLong = !fitsDescription(md)
        if descriptionTooLong { return }
        context.run(TaskEditCommands.setDescription, TaskDescription(id, md: md, session: descriptionSession))
        syncedDescription = md
    }

    /// Replaces the description by `md` at once (a toggled task item in the rendered view) and saves it.
    func replaceDescription(_ md: String) {
        description = md
        flushDescription()
    }

    /// A task item's box in the rendered view: toggles its `[ ]` and saves at once.
    func toggleTaskItem(line: Int) {
        if let next = toggleTask(description, line: line) { replaceDescription(next) }
    }

    /// Everything the user typed is saved: the title, then the description. Never call it inside a running command.
    func flushAll() {
        commitTitle()
        flushDescription()
    }

    /// Saves what was typed, then asks the host to close.
    func requestClose() {
        flushAll()
        finish()
    }

    /// Closes without saving (the task is gone, or was just deleted).
    func finish() {
        guard !closed else { return }
        closed = true
        actions.close()
    }

    // MARK: - Folds

    /// Folds or unfolds the heading `key` of the description (this device only).
    func toggleFold(_ key: String) {
        guard let id = taskId else { return }
        if folded.contains(key) { folded.remove(key) } else { folded.insert(key) }
        // Stored in the document's order; folds of headings no longer there are dropped.
        let keys = foldKeysOf(parseMarkdown(description)).compactMap { $0 }.filter { folded.contains($0) }
        folds.setFolds(keys, of: id)
    }

    /// Replaces the folded headings by `keys` (the field's: a folded heading renamed or gone, a section the caret
    /// entered), in the text's order.
    func setFolds(_ keys: [String]) {
        guard let id = taskId, Set(keys) != folded else { return }
        folded = Set(keys)
        folds.setFolds(keys, of: id)
    }

    // MARK: - The bar

    func setPriority(_ p: Int) {
        guard let id = taskId else {
            draftPriority = p
            return
        }
        context.run(TaskEditCommands.setPriority, TaskPriority(id, p))
    }

    /// The checkbox. True when it closed the task (the view plays the haptic).
    @discardableResult
    func toggleDone() -> Bool {
        guard let id = taskId else { return false }
        let isSeries = series != nil
        let out = context.run(TaskCloseCommands.toggleDone, Subject(id, occurrence: occurrence))
        guard case let .ran(info) = out, case let .closed(c)? = info else { return false }
        if !c.celebrate.isEmpty {
            actions.celebrate(c.celebrate)
            if isSeries { celebrating = true }
        }
        actions.reported(.closed(c))
        return true
    }

    // MARK: - The schedule panel

    func openSchedule() {
        scheduleSession = ids()
        scheduleOpen = true
    }

    func closeSchedule() { scheduleOpen = false }

    private func scheduleArgs(_ next: Schedule, _ id: String) -> TaskSchedule {
        TaskSchedule(id, next, session: scheduleSession)
    }

    /// Whether the planner takes `next` for this task now (a backlog subtask of a backlog parent refuses every date).
    func canSchedule(_ next: Schedule) -> Bool {
        guard let id = taskId else { return validSchedule(next) }
        return validSchedule(next) && context.available(TaskScheduleCommands.setSchedule, scheduleArgs(next, id))
    }

    /// Runs the change when the schedule is one the planner accepts; true when it was applied.
    @discardableResult
    func applySchedule(_ next: Schedule) -> Bool {
        guard validSchedule(next) else { return false }
        guard let id = taskId else {
            draftSchedule = next
            return true
        }
        return context.run(TaskScheduleCommands.setSchedule, scheduleArgs(next, id)).didSomething
    }

    @discardableResult
    func setRepeat(_ rrule: String, _ mode: RepeatMode) -> Bool {
        guard let id = taskId else { return false }
        return context.run(TaskRepeatCommands.setRepeat, TaskRepeat(id, rrule: rrule, mode: mode, session: scheduleSession))
            .didSomething
    }

    /// True when the list was applied; a new reminder asks the host for the notifications permission.
    @discardableResult
    func setReminders(_ next: [Reminder], added: Bool) -> Bool {
        guard let id = taskId else { return false }
        let ran = context.run(TaskScheduleCommands.setReminders, TaskReminders(id, next, session: scheduleSession))
            .didSomething
        if ran && added { actions.requestReminderPermission() }
        return ran
    }

    // MARK: - The footer

    /// "Move to list…": a draft picks at once; a task asks the command first (a note moves too).
    func pickList() {
        guard let id = taskId else {
            if draft?.parentId == nil { listPickerOpen = true }
            return
        }
        if case .effect = context.run(TaskPlaceCommands.pickList, TaskRef(id)) { listPickerOpen = true }
    }

    func moveToList(_ listId: String) {
        listPickerOpen = false
        guard let id = taskId else {
            draftListId = listId
            return
        }
        context.run(TaskPlaceCommands.move, TaskMove(id, listId: listId, parentId: nil, index: TaskMove.end))
    }

    func addTag(_ tagId: String) {
        if let id = taskId { context.run(TagCommands.addTag, .byId(id: id, tagId: tagId)) }
    }

    func createTag(_ name: String) {
        if let id = taskId { context.run(TagCommands.addTag, .byName(id: id, name: name)) }
    }

    func removeTag(_ tagId: String) {
        if let id = taskId { context.run(TagCommands.removeTag, TaskTagRef(id, tagId: tagId)) }
    }

    // MARK: - Subtasks

    /// The direct children, open first (by sort key) then closed.
    var openSubtasks: [PbTask] {
        _ = context.revisions.tasks
        return taskId.map { openChildren(context.reader, $0) } ?? []
    }

    var closedSubtasks: [PbTask] {
        _ = context.revisions.tasks
        return taskId.map { doneChildren(context.reader, $0) } ?? []
    }

    @discardableResult
    func addSubtask(_ title: String) -> Bool {
        guard let id = taskId else { return false }
        return context.run(TaskEditCommands.create, TaskCreate(title: title, parentId: id)).didSomething
    }

    /// A subtask's checkbox. True when it closed the subtask.
    @discardableResult
    func toggleSubtask(_ id: String) -> Bool {
        guard case let .ran(info?) = context.run(TaskCloseCommands.toggleDone, Subject(id)) else { return false }
        var closedIt = false
        if case let .closed(c) = info {
            closedIt = true
            if !c.celebrate.isEmpty { actions.celebrate(c.celebrate) }
        }
        actions.reported(info)
        return closedIt
    }

    /// One `task.move` under the same parent; `index` counts the open siblings without the moved one.
    func moveSubtask(_ id: String, to index: Int) {
        guard let parent = taskId, let listId = context.reader.tasks[parent]?.listID else { return }
        context.run(TaskPlaceCommands.move, TaskMove(id, listId: listId, parentId: parent, index: max(0, index)))
    }

    /// "Make subtask": under the previous open sibling (it leaves this list for that sibling's).
    func canIndentSubtask(_ id: String) -> Bool { context.available(TaskPlaceCommands.indent, TaskIndent(id)) }

    func indentSubtask(_ id: String) { context.run(TaskPlaceCommands.indent, TaskIndent(id)) }

    /// "Move out": up to this task's level (it leaves this list).
    func canOutdentSubtask(_ id: String) -> Bool { context.available(TaskPlaceCommands.outdent, TaskRef(id)) }

    func outdentSubtask(_ id: String) { context.run(TaskPlaceCommands.outdent, TaskRef(id)) }

    /// Re-targets the editor, after saving what was typed here.
    func openTask(_ id: String, occurrence: String? = nil) {
        flushAll()
        actions.openTask(id, occurrence)
    }

    // MARK: - The cover

    /// The cover the strip shows: the task's own, else its list's (the cards' rule); nil for a draft or none.
    var cover: PbTaskCover? {
        _ = context.revisions.lists
        return task.flatMap { shownCover($0, context.reader) }
    }

    /// "Use list cover" is offered: the task's field is set (own or `NONE`) and its list has a cover.
    var canUseListCover: Bool {
        _ = context.revisions.lists
        guard let id = taskId else { return false }
        return context.available(TaskEditCommands.useListCover, TaskRef(id))
    }

    func useListCover() {
        if let id = taskId { context.run(TaskEditCommands.useListCover, TaskRef(id)) }
    }

    /// The footer's calendar button shows: a saved task with a date (a note has none), and a host that can show it.
    var canShowInCalendar: Bool { actions.showInCalendar != nil && task != nil && !isNote && schedule != .none }

    func showInCalendar() {
        guard let id = taskId, let show = actions.showInCalendar else { return }
        flushAll()
        show(id, occurrence)
    }

    // MARK: - The ⋯ menu

    /// The entries the ⋯ menu offers now, in order.
    func moreEntries() -> [MoreAction] {
        guard let id = taskId, let t = task else { return [] }
        let subject = Subject(id, occurrence: occurrence)
        var out: [MoreAction] = []
        if !t.isNote && context.available(TaskCloseCommands.toggleWontDo, subject) { out.append(.wontDo) }
        if series != nil && context.available(TaskRepeatCommands.skipOccurrence, subject) { out.append(.skip) }
        if occurrence != nil && context.available(TaskRepeatCommands.detachOccurrence, subject) { out.append(.detach) }
        if canUnschedule(id, t) { out.append(.unschedule) }
        if context.available(TaskCloseCommands.toggleBacklog, TaskRef(id)) { out.append(.backlog) }
        if t.isNote {
            if context.available(TaskEditCommands.toTask, TaskRef(id)) { out.append(.toTask) }
        } else if context.available(TaskEditCommands.toNote, TaskRef(id)) {
            out.append(.toNote)
        }
        if actions.pickCover != nil { out.append(.pickCover) }
        if context.available(TaskEditCommands.removeCover, TaskRef(id)) { out.append(.removeCover) }
        if context.available(TaskEditCommands.useListCover, TaskRef(id)) { out.append(.useListCover) }
        out.append(.delete)
        return out
    }

    /// "Remove from calendar" (the web's "Remove date", `task.schedulePreset` clear): offered for a dated task that is
    /// not a series (unscheduling a series deletes its rule; the date panel still clears one) and never on an
    /// occurrence (the preset refuses it there).
    private func canUnschedule(_ id: String, _ t: PbTask) -> Bool {
        occurrence == nil && t.rrule.isEmpty
            && context.available(TaskScheduleCommands.schedulePreset, TaskPreset(id, .clear))
    }

    func run(_ action: MoreAction) {
        guard let id = taskId else { return }
        let subject = Subject(id, occurrence: occurrence)
        let onOccurrence = occurrence != nil
        switch action {
        case .wontDo:
            report(context.run(TaskCloseCommands.toggleWontDo, subject))
        case .skip:
            let out = context.run(TaskRepeatCommands.skipOccurrence, subject)
            report(out)
            if onOccurrence, case let .ran(.skipped(s)?) = out { actions.openTask(s.select.id, s.select.occurrence) }
        case .detach:
            let out = context.run(TaskRepeatCommands.detachOccurrence, subject)
            report(out)
            if case let .ran(.detached(holder)?) = out { actions.openTask(holder, nil) }
        case .unschedule:
            report(context.run(TaskScheduleCommands.schedulePreset, TaskPreset(id, .clear)))
        case .backlog:
            report(context.run(TaskCloseCommands.toggleBacklog, TaskRef(id)))
        case .toNote:
            report(context.run(TaskEditCommands.toNote, TaskRef(id)))
        case .toTask:
            report(context.run(TaskEditCommands.toTask, TaskRef(id)))
        case .pickCover:
            actions.pickCover?(id)
        case .removeCover:
            context.run(TaskEditCommands.removeCover, TaskRef(id))
        case .useListCover:
            context.run(TaskEditCommands.useListCover, TaskRef(id))
        case .delete:
            delete()
        }
    }

    /// Delete (the menu, ⌘⌫): a repeating task asks which occurrences first; anything else is deleted at once (Undo
    /// brings it back) and the editor closes.
    func delete() {
        guard let id = taskId else { return }
        // What was typed is saved first, so Undo of the delete brings the task back as it was.
        flushAll()
        switch context.run(TaskCloseCommands.delete, Subject(id, occurrence: occurrence)) {
        case let .effect(.askDeleteScope(subject, title)):
            question = DeleteQuestion(subject: subject, title: title)
        case let .ran(info):
            if let info { actions.reported(info) }
            finish()
        // A failure was reported and the shell says so; the editor stays open.
        case .effect, .unavailable, .failed:
            break
        }
    }

    /// The delete question's answer; nil (Cancel) just closes the question.
    func answer(_ scope: DeleteScope?) {
        guard let q = question else { return }
        question = nil
        guard let scope else { return }
        let out = context.run(
            TaskCloseCommands.deleteRepeat, TaskDeleteRepeat(q.subject.id, scope: scope, occurrence: q.subject.occurrence)
        )
        if case let .ran(info) = out {
            if let info { actions.reported(info) }
            finish()
        }
    }

    private func report(_ out: RunOutcome) {
        if case let .ran(info?) = out { actions.reported(info) }
    }
}
