// Port of apps/android/feature/tasks/src/main/kotlin/com/todopia/feature/tasks/BacklogScreen.kt (the backlog mode of
// web/src/lib/features/sidebar/Sidebar.svelte, M5a spec §4.1): the sidebar's tree over the backlog tasks, each with
// "Move to list" (`task.toggleBacklog`). The model sets the session's panel to `.backlog` while it shows, so a task
// reopened here stays here (C1).
import SwiftUI
import TPComponents
import TPDesign
import TPModel

struct BacklogPanel: View {
    let model: TasksModel

    @Environment(\.dope) private var dope

    var body: some View {
        let rows = model.backlogRows
        if !rows.contains(where: { $0.asTask != nil }) {
            EmptyState(title: TasksStrings.backlogEmpty, hint: TasksStrings.backlogEmptyHint)
                .accessibilityIdentifier("tasks.backlog.empty")
        } else {
            List {
                ForEach(rows) { row in
                    BacklogRow(model: model, row: row)
                        .listRowInsets(EdgeInsets())
                        .listRowSeparator(.hidden)
                        .listRowBackground(dope.colors.background.color)
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .environment(\.defaultMinListRowHeight, DopeMetrics.touchTarget)
            .accessibilityIdentifier("tasks.backlog")
        }
    }
}

struct BacklogRow: View {
    let model: TasksModel
    let row: SidebarRow

    @Environment(\.dope) private var dope

    var body: some View {
        // The row value is the tree's shape: what the row shows is read from the store (`contentRevision`).
        let _ = model.contentRevision(of: row)
        switch row {
        case let .list(l):
            TPComponents.ListRow(model.listModel(l), toggle: { model.toggleBacklogCollapsed(l.id) })
                .equatable()
        case let .task(t):
            if let m = model.taskModel(t) {
                let id = t.id
                let canMove = model.offers(id).toggleBacklog
                TPComponents.TaskRow(
                    m,
                    actions: TaskRowActions(
                        open: { model.open(id) }, toggle: { model.toggle(id) },
                        toggleExpanded: t.hasChildren ? { model.toggleBacklogCollapsed(id) } : nil
                    )
                )
                .equatable()
                .swipeActions(edge: .leading, allowsFullSwipe: true) {
                    if !m.note {
                        Button { model.toggle(id) } label: { Text(verbatim: TasksStrings.complete) }
                            .tint(SwipeTone.complete.fill(dope.colors).color)
                    }
                }
                .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                    Button { model.schedule(id) } label: { Text(verbatim: TasksStrings.schedule) }
                        .tint(SwipeTone.schedule.fill(dope.colors).color)
                }
                .contextMenu {
                    Button(TasksStrings.moveToList) { model.toggleBacklog(id) }
                        .disabled(!canMove)
                }
                .accessibilityActions {
                    if canMove { Button(TasksStrings.moveToList) { model.toggleBacklog(id) } }
                }
                .accessibilityIdentifier("task.\(id)")
            }
        default:
            EmptyView()
        }
    }
}

/// The centred two lines of an empty panel.
struct EmptyState: View {
    let title: String
    let hint: String

    var body: some View {
        VStack(spacing: 4) {
            Text(verbatim: title).dopeText(\.bodyMedium)
            Text(verbatim: hint).dopeText(\.body).dopeInk(\.mutedForeground).multilineTextAlignment(.center)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
