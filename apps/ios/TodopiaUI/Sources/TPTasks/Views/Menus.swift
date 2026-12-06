// Port of apps/android/feature/tasks/src/main/kotlin/com/todopia/feature/tasks/Menus.kt (web widgets/TaskRow.svelte
// `taskMenuEntries`, ListRow.svelte `entries`, Sidebar.svelte's panel menu): each entry is one model call, one command.
import SwiftUI
import TPCommands
import TPComponents
import TPDesign
import TPModel

private let priorities = [3, 2, 1, 0]

/// A task row's long-press menu. Its checks are the row's memoised offers (one sibling walk per store revision).
struct TaskMenu: View {
    let model: TasksModel
    let id: String
    let rowDone: Bool

    var body: some View {
        if let task = model.task(id) {
            let offers = model.offers(id)
            let note = task.isNote
            let wontDo = task.isWontDo
            Button(TasksStrings.rename) { model.startRename(.task(id: id)) }
            if !wontDo && !note {
                Button(task.isDone ? TasksStrings.reopen : TasksStrings.complete) { model.toggle(id) }
            }
            if !note {
                Button(wontDo ? TasksStrings.reopen : TasksStrings.wontDo) { model.toggleWontDo(id) }
                Button(TasksStrings.schedule) { model.schedule(id) }
            }
            if offers.addSubtask {
                Button(TasksStrings.addSubtask) { model.openSubtaskDraft(id) }
            }
            if offers.indent { Button(TasksStrings.makeSubtask) { model.indent(id) } }
            if offers.outdent { Button(TasksStrings.moveOut) { model.outdent(id) } }
            Menu(TasksStrings.moveTo) {
                ForEach(model.shownMoveTargets(id), id: \.id) { target in
                    Button {
                        model.move(id, toList: target.id)
                    } label: {
                        let here = target.id == task.listID && !task.isSubtask
                        Text(verbatim: indented(target.name.isEmpty ? TasksStrings.untitledList : target.name, target.depth))
                        if here { Image(systemName: "checkmark") }
                    }
                }
            }
            if offers.toggleBacklog {
                Button(task.isBacklog ? TasksStrings.moveToList : TasksStrings.toBacklog) { model.toggleBacklog(id) }
            }
            if note {
                Button(TasksStrings.toTask) { model.toTask(id) }
            } else {
                Button(TasksStrings.toNote) { model.toNote(id) }
                Menu(TasksStrings.priorityHeader) {
                    ForEach(priorities, id: \.self) { p in
                        Button { model.setPriority(id, p) } label: {
                            Text(verbatim: TasksStrings.priority(p))
                            if Int(task.priority) == p { Image(systemName: "checkmark") }
                        }
                    }
                }
            }
            Divider()
            Button(TasksStrings.delete, role: .destructive) { model.delete(id) }
        }
    }
}

/// A list row's ⋯ and long-press menu: a custom list's sublist, rename, move, cover and delete, then every list's colour.
struct ListMenu: View {
    let model: TasksModel
    let id: String

    var body: some View {
        if model.isCustomList(id) {
            Button(TasksStrings.newSublist) { model.openListDraft(id) }
            Button(TasksStrings.rename) { model.startRename(.list(id: id)) }
            Menu(TasksStrings.moveTo) {
                ForEach(model.listMoveTargets(id), id: \.id) { target in
                    Button { model.moveList(id, parentId: target.id) } label: {
                        Text(verbatim: indented(target.name.isEmpty ? TasksStrings.untitledList : target.name, target.depth))
                    }
                }
            }
        }
        // Covers are shown, not picked, in v1 (spec §2): a list's cover can be removed here.
        if model.hasCover(id) { Button(TasksStrings.removeCover) { model.removeListCover(id) } }
        Menu(TasksStrings.colour) {
            ForEach(Hue.allCases, id: \.self) { hue in
                Button { model.setListColor(id, hue) } label: { Text(verbatim: TasksStrings.hue(hue.id)) }
            }
        }
        if model.isCustomList(id) {
            Divider()
            Button(TasksStrings.delete, role: .destructive) { model.deleteList(id) }
        }
    }
}

/// The screen's ⋯: grouping, the filters, a new list and the other screens.
struct PanelMenu: View {
    let model: TasksModel

    var body: some View {
        let view = model.view
        let prefs = model.prefs
        Picker(selection: Binding(get: { view.groupBy }, set: { model.setGroupBy($0) })) {
            Text(verbatim: TasksStrings.groupList).tag(GroupBy.list)
            Text(verbatim: TasksStrings.groupPriority).tag(GroupBy.priority)
            Text(verbatim: TasksStrings.groupTag).tag(GroupBy.tag)
        } label: {
            Text(verbatim: TasksStrings.groupBy)
        }
        .pickerStyle(.menu)
        Divider()
        Button(view.hideScheduled ? TasksStrings.showScheduled : TasksStrings.hideScheduled) { model.toggleHideScheduled() }
        Button(prefs.hideCompleted ? TasksStrings.showCompleted : TasksStrings.hideCompleted) { model.toggleHideCompleted() }
        Button(prefs.hideCompletedSubtasks ? TasksStrings.showCompletedSubtasks : TasksStrings.hideCompletedSubtasks) {
            model.toggleHideCompletedSubtasks()
        }
        Button(prefs.hideNotes ? TasksStrings.showNotes : TasksStrings.hideNotes) { model.toggleHideNotes() }
        Divider()
        Button(TasksStrings.newList) { model.openListDraft(nil) }
        Button(TasksStrings.backlog) { model.openBacklog() }
        Button(TasksStrings.trash) { model.openTrash() }
        Button(TasksStrings.settings) { model.openSettings() }
    }
}

/// A menu entry's name indented by its tree depth (a menu has no leading padding of its own).
private func indented(_ name: String, _ depth: Int) -> String {
    String(repeating: "    ", count: max(depth - 1, 0)) + name
}
