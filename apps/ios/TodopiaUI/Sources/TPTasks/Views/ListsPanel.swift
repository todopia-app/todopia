// The lists mode of the Tasks screen: one row view per row kind of the model's flat row list (Android's RowItems.kt).
import SwiftUI
import TPCommands
import TPComponents
import TPDesign
import TPModel

struct ListsPanel: View {
    let model: TasksModel

    @Environment(\.dope) private var dope

    var body: some View {
        let rows = model.rows
        List {
            ForEach(rows) { row in
                let lifts = model.canLift(row)
                RowContent(model: model, row: row)
                    // Where the row is on screen: the zone of a card dragged off the calendar finds its rows by them
                    // (on the content itself: the reorder reads the modifiers below from the row).
                    .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { zone.frames[row.id] = $0 }
                    .onDisappear { zone.frames[row.id] = nil }
                    .moveDisabled(!lifts)
                    // The reorder's drag item: a task row carries its id, which the calendar beside the panel (the
                    // wide layout) reads to take the task (TPComponents' `TaskDrag`).
                    .itemProvider(lifts ? dragItem(row) : nil)
                    .listRowInsets(EdgeInsets())
                    .listRowSeparator(.hidden)
                    .listRowBackground(dope.colors.background.color)
            }
            .onMove { model.move(fromOffsets: $0, toOffset: $1) }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .environment(\.defaultMinListRowHeight, DopeMetrics.touchTarget)
        .contentMargins(.bottom, 96, for: .scrollContent)
        .accessibilityIdentifier("tasks.list")
        // A card dragged off the calendar: where the list is, and the place it would land drawn over it.
        .overlay { DropMarkView(zone: zone) }
        .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { zone.listFrame = $0 }
        .onAppear { zone.onScreen = true }
        .onDisappear {
            zone.onScreen = false
            zone.leave()
        }
    }

    private var zone: PanelDropZone { model.dropZone }

    private func dragItem(_ row: SidebarRow) -> (() -> NSItemProvider?)? {
        guard let id = row.asTask?.id else { return nil }
        return { TaskDrag.provider(for: id) }
    }
}

/// Where a card dragged off the calendar would land: the insertion line, or the row it goes into tinted (the panel's
/// zone's `mark`, in window coordinates, drawn in the list's own space). Takes no touch.
struct DropMarkView: View {
    let zone: PanelDropZone

    @Environment(\.dope) private var dope

    var body: some View {
        GeometryReader { proxy in
            let origin = proxy.frame(in: .global).origin
            switch zone.mark {
            case let .line(y, x)?:
                Capsule()
                    .fill(dope.colors.brand.color)
                    .frame(width: max(0, proxy.size.width - (x - origin.x) - 8), height: 2)
                    .offset(x: x - origin.x, y: y - origin.y - 1)
            case let .inside(rect)?:
                RoundedRectangle(cornerRadius: dope.shapes.radiusControl, style: .continuous)
                    .fill(dope.colors.brand.color.opacity(0.14))
                    .overlay(
                        RoundedRectangle(cornerRadius: dope.shapes.radiusControl, style: .continuous)
                            .stroke(dope.colors.brand.color, lineWidth: 1.5)
                    )
                    .frame(width: max(0, rect.width - 8), height: rect.height)
                    .offset(x: rect.minX - origin.x + 4, y: rect.minY - origin.y)
            case nil:
                EmptyView()
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// One row of the flat list. Its body depends on the revisions its content comes from (`contentRevision`): the row
/// value alone does not change when a task is renamed.
struct RowContent: View {
    let model: TasksModel
    let row: SidebarRow

    var body: some View {
        let _ = model.contentRevision(of: row)
        switch row {
        case let .list(l):
            ListItem(model: model, row: l, item: model.listModel(l))
        case let .task(t):
            if let m = model.taskModel(t) { TaskItem(model: model, row: t, item: m, offers: model.offers(t.id)) }
        case let .group(g):
            GroupItem(title: model.groupTitle(g), row: g) { model.toggleCollapsed(String(g.key.dropFirst(2))) }
        case let .doneToggle(d):
            DoneToggleItem(row: d) { model.toggleDoneOpen(d.listId) }
        case let .addTask(a):
            AddTaskItem(row: a, inboxZero: model.isInboxZero(a)) { model.openTaskDraft(a.group, top: false) }
        case let .taskDraft(d):
            DraftItem(
                model: model, depth: TreeIndent.task(d.depth + 1), label: TasksStrings.newTaskField,
                hint: model.draftHint(d.group)
            )
        case let .subtaskDraft(d):
            DraftItem(
                model: model, depth: TreeIndent.task(d.depth + 1), label: TasksStrings.newSubtaskField,
                hint: TasksStrings.hintSubtask(model.task(d.parentId)?.title ?? TasksStrings.untitledTask)
            )
        case let .listDraft(d):
            DraftItem(
                model: model, depth: TreeIndent.list(d.depth) + TreeIndent.chevronWidth + 8,
                label: TasksStrings.newListField, hint: TasksStrings.listNameHint
            )
        case .newList:
            NewListItem { model.openListDraft(nil) }
        }
    }
}

/// A task row with its swipes (right completes, left puts it on today or schedules), its long-press menu and VoiceOver's
/// moves. `offers` (worked out once per store revision) decides which moves VoiceOver gets and whether "Today" shows.
struct TaskItem: View {
    let model: TasksModel
    let row: SidebarTaskRow
    let item: TaskRowModel
    let offers: TasksModel.TaskOffers

    @Environment(\.dope) private var dope

    var body: some View {
        let id = item.id
        let swipes = model.swipes(item, offers: offers)
        TPComponents.TaskRow(
            item,
            actions: TaskRowActions(
                open: { model.open(id) },
                toggle: { model.toggle(id) },
                toggleExpanded: row.hasChildren ? { model.toggleCollapsed(id) } : nil
            )
        )
        .equatable()
        .swipeActions(edge: .leading, allowsFullSwipe: true) {
            ForEach(swipes.leading, id: \.self) { SwipeButton(model: model, id: id, action: $0) }
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            ForEach(swipes.trailing, id: \.self) { SwipeButton(model: model, id: id, action: $0) }
        }
        // Lifted (the long-press menu, the reorder's drag), the row shows as a chip: its checkbox and title.
        .contentShape(
            [.dragPreview, .contextMenuPreview],
            RowChip(lead: TreeIndent.taskLead(item.depth), title: item.name, text: dope.type.body, radius: dope.shapes.radiusControl)
        )
        .contextMenu { TaskMenu(model: model, id: id, rowDone: row.done) }
        .accessibilityActions {
            if offers.moveUp { Button(TasksStrings.moveUp) { model.moveUp(id) } }
            if offers.moveDown { Button(TasksStrings.moveDown) { model.moveDown(id) } }
            if offers.indent { Button(TasksStrings.makeSubtask) { model.indent(id) } }
            if offers.outdent { Button(TasksStrings.moveOut) { model.outdent(id) } }
        }
        .accessibilityIdentifier("task.\(id)")
    }
}

/// One swipe action of a task row: its words, its command and its fill (`SwipeTone`: white title on a token that
/// contrasts with it in every theme).
struct SwipeButton: View {
    let model: TasksModel
    let id: String
    let action: TasksModel.Swipes.Action

    @Environment(\.dope) private var dope

    var body: some View {
        switch action {
        case .complete, .reopen:
            button(action == .complete ? TasksStrings.complete : TasksStrings.reopen, .check, .complete) {
                model.toggle(id)
            }
        case .today:
            button(TasksStrings.today, .sun, .today) { model.scheduleToday(id) }
        }
    }

    private func button(_ title: String, _ icon: DopeIcon, _ tone: SwipeTone, run: @escaping () -> Void) -> some View {
        Button(action: run) {
            Label { Text(verbatim: title) } icon: { Icon(icon, size: DopeMetrics.iconSize) }
        }
        .tint(tone.fill(dope.colors).color)
        .accessibilityIdentifier("task.\(id).swipe.\(String(describing: action))")
    }
}

/// A list row with its "+", its ⋯ menu and the same menu on a long press.
struct ListItem: View {
    let model: TasksModel
    let row: SidebarListRow
    let item: ListRowModel

    var body: some View {
        let id = row.id
        TPComponents.ListRow(
            item, toggle: { model.toggleCollapsed(id) },
            addTask: { model.openTaskDraft(.byList(id), top: true) }
        ) {
            ListMenu(model: model, id: id)
        }
        .equatable()
        .contextMenu { ListMenu(model: model, id: id) }
        .accessibilityIdentifier("list.\(id)")
    }
}

/// A priority or tag group of the flat groupings: chevron, name, open count; a tap folds it.
struct GroupItem: View {
    let title: String
    let row: GroupRow
    let toggle: () -> Void

    var body: some View {
        Button(action: toggle) {
            HStack(spacing: 8) {
                Icon(row.collapsed ? .chevronRight : .chevronDown, size: DopeMetrics.inlineIconSize)
                    .dopeInk(\.mutedForeground)
                    .frame(width: TreeIndent.chevronWidth)
                Text(verbatim: title).dopeText(\.bodyMedium).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                if row.openCount > 0 {
                    Text(verbatim: String(row.openCount)).dopeText(\.figures).dopeInk(\.mutedForeground)
                }
            }
            .padding(.leading, TreeIndent.list(1))
            .padding(.trailing, 12)
            .frame(maxWidth: .infinity, minHeight: DopeMetrics.touchTarget)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityValue(Text(verbatim: row.collapsed ? TasksStrings.expandAll : TasksStrings.collapseAll))
        .accessibilityIdentifier("group.\(row.key)")
    }
}

/// "Completed (N)" of a list: opens its closed tasks.
struct DoneToggleItem: View {
    let row: DoneToggleRow
    let toggle: () -> Void

    var body: some View {
        Button(action: toggle) {
            HStack(spacing: 0) {
                Icon(row.open ? .chevronDown : .chevronRight, size: DopeMetrics.inlineIconSize)
                    .frame(width: DopeMetrics.touchTarget)
                Text(verbatim: TasksStrings.completed(row.count)).dopeText(\.body).lineLimit(1)
                Spacer(minLength: 0)
            }
            .dopeInk(\.mutedForeground)
            .padding(.leading, TreeIndent.taskLead(row.depth + 1))
            .frame(maxWidth: .infinity, minHeight: DopeMetrics.touchTarget)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("done.\(row.listId)")
    }
}

/// "+ Add task" at the end of a group's open tasks; an empty Inbox says "Inbox zero".
struct AddTaskItem: View {
    let row: AddTaskRow
    let inboxZero: Bool
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 0) {
                Icon(.plus, size: DopeMetrics.inlineIconSize).frame(width: DopeMetrics.touchTarget)
                Text(verbatim: TasksStrings.addTask).dopeText(\.body).lineLimit(1)
                Spacer(minLength: 8)
                if inboxZero { Text(verbatim: TasksStrings.inboxZero).dopeText(\.body).lineLimit(1) }
            }
            .dopeInk(\.mutedForeground)
            .padding(.leading, TreeIndent.taskLead(row.depth + 1))
            .padding(.trailing, 12)
            .frame(maxWidth: .infinity, minHeight: DopeMetrics.touchTarget)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("add.\(row.key)")
    }
}

/// The inline field of a new task, subtask or list.
struct DraftItem: View {
    @Bindable var model: TasksModel
    let depth: CGFloat
    let label: String
    let hint: String

    var body: some View {
        RowField(
            text: $model.draftText, label: label, placeholder: hint, onDone: { model.submitDraft() },
            onBlur: { model.endDraft() }
        )
        .padding(.leading, depth)
        .padding(.trailing, 8)
        .accessibilityIdentifier("tasks.draft")
    }
}

/// "New list" at the end of the lists.
struct NewListItem: View {
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 8) {
                Icon(.plus, size: DopeMetrics.inlineIconSize).frame(width: TreeIndent.chevronWidth)
                Text(verbatim: TasksStrings.newList).dopeText(\.body).lineLimit(1)
                Spacer(minLength: 0)
            }
            .dopeInk(\.mutedForeground)
            .padding(.leading, TreeIndent.list(1))
            .frame(maxWidth: .infinity, minHeight: DopeMetrics.touchTarget)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("tasks.newList")
    }
}
