// Port of apps/android/model/src/main/kotlin/com/todopia/model/sidebar/SidebarRows.kt
// web/src/lib/model/sidebar.ts (SidebarRowsOptions, listTreeOrder, assembleRows, sidebarRows).
//
// The sidebar's flat row list (M2b spec §4.1). Drop maths, windowed rendering and keyboard navigation all work on this
// one list. It is built from per-section functions (`listSection`, `priorityBuckets`, `tagBuckets`) that read one list's
// tasks, plus an assembly that walks the tree and applies the view state (collapsed, done open, draft). The reads
// include trashed rows, so every read filters `deleted_at`. M2c §5.2 adds the subtask tree (List mode) and Tag mode;
// M5a §4.1 the backlog mode: the same sections over other facts, assembled with only the groups that hold rows.
public import Foundation
import TPProto

/// What the rows are built from. `collapsed`: list ids and task ids (List mode), priority groups `p0`-`p3` (Priority
/// mode), tag groups `t:<tagId>` / `t:none` (Tag mode); keys of other modes are ignored. `doneOpen`: the lists whose
/// "Completed" is open (List mode). `lingering`: tasks closed moments ago, which keep their place among the open ones.
/// `hideScheduled`: hide the open tasks that are on the calendar (any schedule; Lists mode only: the backlog has no
/// dates, and the "Completed" rows are history); a scheduled task stays when an open, unscheduled descendant (or a
/// lingering one) needs its place in the tree, and counts follow what is listed. `hideCompleted` (the synced
/// `hide_completed`): hide every list's "Completed" block; a lingering task keeps its place. `hideNotes` (the synced
/// `hide_notes`): hide every note with its subtree, in every mode. `hideCompletedSubtasks` (the synced
/// `hide_completed_subtasks`, owner 2026-11-24): hide the closed subtasks under an open parent (List mode; a lingering
/// one keeps its place). The synced preference shows them by default (a parent's progress reads in its subtree); the
/// screens always pass it, so the plain options here hide them, the rows every older test was written for. `draft`: an
/// inline input. `locale`: the collation that orders the tag groups.
public struct SidebarOptions: Hashable, Sendable {
    public var groupBy: GroupBy
    public var mode: SidebarMode
    public var collapsed: Set<String>
    public var doneOpen: Set<String>
    public var lingering: Set<String>
    public var hideScheduled: Bool
    public var hideCompleted: Bool
    public var hideNotes: Bool
    public var hideCompletedSubtasks: Bool
    public var draft: Draft?
    public var locale: Locale

    public init(
        groupBy: GroupBy = .list,
        mode: SidebarMode = .lists,
        collapsed: Set<String> = [],
        doneOpen: Set<String> = [],
        lingering: Set<String> = [],
        hideScheduled: Bool = false,
        hideCompleted: Bool = false,
        hideNotes: Bool = false,
        hideCompletedSubtasks: Bool = true,
        draft: Draft? = nil,
        locale: Locale = Locale(identifier: "")
    ) {
        self.groupBy = groupBy
        self.mode = mode
        self.collapsed = collapsed
        self.doneOpen = doneOpen
        self.lingering = lingering
        self.hideScheduled = hideScheduled
        self.hideCompleted = hideCompleted
        self.hideNotes = hideNotes
        self.hideCompletedSubtasks = hideCompletedSubtasks
        self.draft = draft
        self.locale = locale
    }
}

/// Where `assembleRows` gets the sections from.
protocol SectionSource {
    /// The section of the list; nil when it does not exist.
    func list(_ id: String) -> ListSection?

    func buckets(_ id: String) -> PriorityBuckets

    func tags(_ id: String) -> TagBuckets
}

/// The live lists in tree order (Inbox first, then depth-first), as the flat modes walk them. A `seen` set stops a
/// transient cycle in the optimistic view; lists reachable only through a cycle are not listed.
public func listTreeOrder(_ r: any PlannerReader) -> [String] {
    var seen = Set<String>()
    var order: [String] = []
    func visit(_ id: String) {
        seen.insert(id)
        order.append(id)
        for child in liveLists(r, id) where !seen.contains(child.id) { visit(child.id) }
    }
    if let inbox = inboxId(r) { visit(inbox) }
    for l in liveLists(r, nil) where !seen.contains(l.id) { visit(l.id) }
    return order
}

private let priorities = [3, 2, 1, 0]

/// The row list from sections: Inbox first, then the live lists depth-first with their task trees (List mode); or the
/// four priority groups (Priority mode), or one group per live tag, alphabetical, then "No tags" (Tag mode), each over
/// all live lists in that tree order. In backlog mode a group is emitted only when it has task rows or holds the task
/// draft (a list also when a descendant list does: the ancestors keep the tree, without add rows of their own), and
/// there is no "Completed", list draft or "New list"; empty, it is `[]`.
func assembleRows(_ r: any PlannerReader, _ o: SidebarOptions, _ src: some SectionSource) -> [SidebarRow] {
    let backlog = o.mode == .backlog
    var rows: [SidebarRow] = []
    var topDraft: AddTarget?
    var taskDraft: AddTarget?
    var listDraft: String?? // .some(parent) when a list draft is open
    var subtaskDraft: String?
    switch o.draft {
    case let .newTask(target, top)?: if top { topDraft = target } else { taskDraft = target }
    case let .newList(parentId)?: listDraft = .some(parentId)
    case let .newSubtask(parentId)?: subtaskDraft = parentId
    case nil: break
    }

    /// The add row of a group, or its task draft when that is the one open.
    func addRow(_ group: AddTarget, _ depth: Int, _ empty: Bool) -> SidebarRow {
        let key = group.key
        if let taskDraft, taskDraft == group { return .taskDraft(TaskDraftRow(key: "n:\(key)", group: group, depth: depth)) }
        return .addTask(AddTaskRow(key: "a:\(key)", group: group, depth: depth, empty: empty))
    }

    if o.groupBy == .priority {
        let all = listTreeOrder(r).map(src.buckets)
        for priority in priorities {
            let key = priorityKey(priority)
            let collapsed = o.collapsed.contains(key)
            var openCount = 0
            var count = 0
            for b in all {
                openCount += b.open[priority]
                count += b.rows[priority].count
            }
            if backlog && count == 0 && taskDraft != .byPriority(priority) { continue }
            rows.append(.group(GroupRow(key: "g:\(key)", group: .byPriority(priority), collapsed: collapsed, openCount: openCount)))
            if collapsed { continue }
            for b in all { rows += b.rows[priority].map(SidebarRow.task) }
            rows.append(addRow(.byPriority(priority), 1, openCount == 0))
        }
        return rows
    }

    if o.groupBy == .tag {
        let groups: [String?] = liveTags(r, locale: o.locale).map(\.id) + [nil]
        var at: [String?: Int] = [:]
        for (i, g) in groups.enumerated() { at[g] = i }
        var groupRows = [[SidebarRow]](repeating: [], count: groups.count)
        var groupOpen = [Int](repeating: 0, count: groups.count)
        for id in listTreeOrder(r) {
            let b = src.tags(id)
            for k in b.rows.indices {
                guard let g = at[b.tags[k]] else { continue } // a tag that is no longer live (defensive)
                let row = b.rows[k]
                groupRows[g].append(.task(row))
                if !row.done && !row.note { groupOpen[g] += 1 } // to-dos only
            }
        }
        for (g, tagId) in groups.enumerated() {
            let key = tagGroupKey(tagId)
            let collapsed = o.collapsed.contains(key)
            if backlog && groupRows[g].isEmpty && taskDraft != .byTag(tagId) { continue }
            rows.append(.group(GroupRow(key: "g:\(key)", group: .byTag(tagId), collapsed: collapsed, openCount: groupOpen[g])))
            if collapsed { continue }
            rows += groupRows[g]
            rows.append(addRow(.byTag(tagId), 1, groupOpen[g] == 0))
        }
        return rows
    }

    let inbox = inboxId(r)
    var seen = Set<String>()
    let draftList: String? = if case let .byList(id)? = taskDraft ?? topDraft { id } else { nil }
    // Backlog mode reads a section twice (`shows`, then `visit`): a cold source would build it twice.
    var sections: [String: ListSection?] = [:]
    func section(_ id: String) -> ListSection? {
        if !backlog { return src.list(id) }
        if let hit = sections[id] { return hit }
        let s = src.list(id)
        sections[id] = .some(s)
        return s
    }
    // Backlog mode: whether a list is emitted (it, a descendant list or the draft's list has backlog rows; an ancestor
    // of one is emitted to keep the tree). Memoized per assembly; the `false` set first stops a list cycle.
    var shown: [String: Bool] = [:]
    func shows(_ id: String) -> Bool {
        if let v = shown[id] { return v }
        shown[id] = false
        let s = section(id)
        var v = s.map { !$0.tasks.isEmpty || draftList == id } ?? false
        if !v, let s, !s.inbox {
            for child in liveLists(r, id) where shows(child.id) { v = true }
        }
        shown[id] = v
        return v
    }

    func visit(_ id: String) {
        seen.insert(id)
        if backlog && !shows(id) { return }
        guard let s = section(id) else { return }
        let collapsed = o.collapsed.contains(id)
        rows.append(.list(ListRow(
            key: "l:\(id)", id: id, depth: s.depth, inbox: s.inbox, collapsed: collapsed, openCount: s.openCount,
            topCount: s.topCount, hue: s.hue
        )))
        if collapsed { return } // a collapsed list hides its tasks and its subtree (and its draft)
        if case let .byList(listId)? = topDraft, listId == id {
            rows.append(.taskDraft(TaskDraftRow(key: "o:\(id)", group: .byList(id), depth: s.depth)))
        }
        // A collapsed task hides the rows below it that are deeper (its subtree). The subtask draft goes after its
        // parent's last shown descendant: the first shown row no deeper than the parent.
        var hideBelow = Int.max
        var draftAfter: Int? // the parent's depth while its subtree is being emitted

        func placeDraft() {
            rows.append(.subtaskDraft(SubtaskDraftRow(
                key: "s:\(subtaskDraft ?? "")", parentId: subtaskDraft ?? "", depth: (draftAfter ?? 0) + 1
            )))
            draftAfter = nil
        }
        for row in s.tasks {
            if row.depth > hideBelow { continue }
            hideBelow = Int.max
            if let after = draftAfter, row.depth <= after { placeDraft() }
            if row.hasChildren && o.collapsed.contains(row.id) {
                var folded = row
                folded.collapsed = true
                rows.append(.task(folded))
                hideBelow = row.depth
            } else {
                rows.append(.task(row))
            }
            if row.id == subtaskDraft && !row.done { draftAfter = row.depth }
        }
        if draftAfter != nil { placeDraft() }
        // In the backlog, a list kept only as an ancestor has no add row of its own.
        if !backlog || !s.tasks.isEmpty || draftList == id {
            rows.append(addRow(.byList(id), s.depth, s.openCount == 0))
        }
        if !backlog && !o.hideCompleted && !s.done.isEmpty {
            let open = o.doneOpen.contains(id)
            rows.append(.doneToggle(DoneToggleRow(key: "d:\(id)", listId: id, depth: s.depth, count: s.done.count, open: open)))
            if open { rows += s.done.map(SidebarRow.task) }
        }
        if s.inbox { return } // the Inbox has no sublists
        for child in liveLists(r, id) where !seen.contains(child.id) { visit(child.id) }
        if !backlog, case let .some(parent) = listDraft, parent == id {
            rows.append(.listDraft(ListDraftRow(key: "draft", parentId: id, depth: s.depth + 1)))
        }
    }
    if let inbox { visit(inbox) }
    for l in liveLists(r, nil) where !seen.contains(l.id) { visit(l.id) }
    if backlog { return rows }
    if case .some(nil) = listDraft { rows.append(.listDraft(ListDraftRow(key: "draft", parentId: nil, depth: 1))) }
    rows.append(.newList)
    return rows
}

/// The sections of `sidebarRows`, built from the reader as they are asked for (a list's tags read once per build).
private final class ColdSource: SectionSource {
    private let r: any PlannerReader
    private let o: SidebarOptions
    private let since: Int64
    private var byTask: [String: [String]]?

    init(_ r: any PlannerReader, _ o: SidebarOptions, _ since: Int64) {
        self.r = r
        self.o = o
        self.since = since
    }

    private func hide(_ id: String) -> Set<String> { o.hideScheduled && o.mode == .lists ? scheduledIds(r, id) : noIds }

    private func facts(_ id: String) -> [TaskFact] {
        let all = listFacts(r, id, o.mode)
        return o.hideNotes ? withoutNotes(r, all) : all
    }

    func list(_ id: String) -> ListSection? {
        guard let l = r.lists[id] else { return nil }
        return listSection(
            l, listDepth(r, id), facts(id), o.lingering, since: since, scheduled: hide(id),
            doneSubtasks: !o.hideCompletedSubtasks
        )
    }

    func buckets(_ id: String) -> PriorityBuckets { priorityBuckets(facts(id), o.lingering, hide(id)) }

    func tags(_ id: String) -> TagBuckets {
        let tagIds = byTask ?? tagIdsByTask(r)
        byTask = tagIds
        return tagBuckets(facts(id), tagIds, o.lingering, hide(id))
    }
}

/// The row list built cold, from `r` as it is at `now` (the 90-day window of "Completed", `doneSince`). A list's
/// section is not rebuilt by the passing of time alone: memoise this on `PlannerReader.revision` and the options.
public func sidebarRows(_ r: any PlannerReader, _ o: SidebarOptions, now: Date) -> [SidebarRow] {
    assembleRows(r, o, ColdSource(r, o, doneSince(Instants.millis(now))))
}
