// Port of apps/android/feature/tasks/src/main/kotlin/com/todopia/feature/tasks/TasksScreen.kt as an iOS screen (spec
// §7.2, Android spec §8.3): the model's flat rows (Inbox, nested coloured lists with their tasks inline, "Completed
// (N)", "+ Add task") as one `List` (UICollectionView-backed, lazy, stable keys), the grouping and filters in the ⋯
// menu, the backlog and the trash as modes of the same screen, swipes and a long-press menu per row, and the native
// reorder for moves between rows and lists.
public import SwiftUI
import TPCommands
import TPComponents
import TPDesign
import TPModel

/// The Tasks screen over `model`. Put it in a `NavigationStack`: it sets its title and its toolbar items (the shell
/// adds its own, search and ＋).
public struct TasksScreen: View {
    @Bindable private var model: TasksModel

    public init(model: TasksModel) {
        self.model = model
    }

    @Environment(\.dope) private var dope
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    public var body: some View {
        Group {
            switch model.panel {
            case .lists: ListsPanel(model: model)
            case .backlog: BacklogPanel(model: model)
            case .trash: TrashPanel(model: model)
            }
        }
        .background(dope.colors.background.color.ignoresSafeArea())
        .navigationTitle(Text(verbatim: title))
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(model.panel != .lists)
        .toolbar { TasksToolbar(model: model) }
        .onAppear { model.motionOn = !reduceMotion }
        .onChange(of: reduceMotion) { _, now in model.motionOn = !now }
        .alert(TasksStrings.rename, isPresented: renaming) {
            TextField(text: $model.renameText) { Text(verbatim: TasksStrings.rename) }
            Button(TasksStrings.rename) { model.commitRename() }
            Button(TasksStrings.cancel, role: .cancel) { model.cancelRename() }
        }
        .confirmationDialog(
            questionTitle, isPresented: questioned, titleVisibility: .visible, presenting: model.question
        ) { q in
            QuestionButtons(model: model, question: q)
        } message: { q in
            if let body = questionBody(q) { Text(verbatim: body) }
        }
    }

    private var title: String {
        switch model.panel {
        case .lists: TasksStrings.title
        case .backlog: TasksStrings.backlog
        case .trash: TasksStrings.trash
        }
    }

    private var renaming: Binding<Bool> {
        Binding(get: { model.renaming != nil }, set: { if !$0 { model.cancelRename() } })
    }

    private var questioned: Binding<Bool> {
        Binding(get: { model.question != nil }, set: { if !$0 { model.dismissQuestion() } })
    }

    private var questionTitle: String {
        switch model.question {
        case let .deleteList(_, name, _, _)?: TasksStrings.deleteListTitle(name.isEmpty ? TasksStrings.untitledList : name)
        case .deleteScope?: TasksStrings.deleteRepeatTitle
        case .purge?: TasksStrings.purgeTitle
        case .empty?: TasksStrings.emptyTitle
        case nil: ""
        }
    }

    private func questionBody(_ q: TasksQuestion) -> String? {
        switch q {
        case let .deleteList(_, _, lists, tasks): TasksStrings.deleteListBody(lists: lists, tasks: tasks)
        case let .deleteScope(_, title): title.isEmpty ? nil : title
        case let .purge(_, title, nested): TasksStrings.purgeBody(title) + (nested ? " " + TasksStrings.purgeNested : "")
        case let .empty(n): TasksStrings.emptyBody(n)
        }
    }
}

private struct QuestionButtons: View {
    let model: TasksModel
    let question: TasksQuestion

    var body: some View {
        switch question {
        case .deleteScope:
            Button(TasksStrings.onlyThis, role: .destructive) { model.confirm(scope: .this) }
            Button(TasksStrings.allFuture, role: .destructive) { model.confirm(scope: .future) }
            Button(TasksStrings.allUnfinished, role: .destructive) { model.confirm(scope: .unfinished) }
        case .deleteList:
            Button(TasksStrings.delete, role: .destructive) { model.confirm() }
        case .purge:
            Button(TasksStrings.deleteForever, role: .destructive) { model.confirm() }
        case .empty:
            Button(TasksStrings.emptyTrash, role: .destructive) { model.confirm() }
        }
        Button(TasksStrings.cancel, role: .cancel) { model.dismissQuestion() }
    }
}

/// The top bar: "Lists" back from the backlog and the trash; on the lists, collapse / expand all and the ⋯ menu; in
/// the trash, Empty trash.
private struct TasksToolbar: ToolbarContent {
    let model: TasksModel

    var body: some ToolbarContent {
        if model.panel != .lists {
            ToolbarItem(placement: .topBarLeading) {
                Button { model.showLists() } label: {
                    Label { Text(verbatim: TasksStrings.back) } icon: { Icon(.chevronLeft, size: DopeMetrics.iconSize) }
                        .labelStyle(.titleAndIcon)
                }
                .accessibilityIdentifier("tasks.back")
            }
        }
        if model.panel == .trash {
            ToolbarItem(placement: .topBarTrailing) {
                Button(TasksStrings.emptyTrash) { model.emptyTrash() }
                    .disabled(!model.canEmptyTrash)
                    .accessibilityIdentifier("tasks.trash.empty")
            }
        }
        if model.panel == .lists {
            ToolbarItemGroup(placement: .topBarLeading) {
                let all = model.allCollapsed
                Button { model.toggleAllGroups() } label: {
                    Icon(all ? .chevronsUpDown : .chevronsDownUp, size: DopeMetrics.iconSize)
                }
                .accessibilityLabel(Text(verbatim: all ? TasksStrings.expandAll : TasksStrings.collapseAll))
                .accessibilityIdentifier("tasks.collapseAll")
                Menu { PanelMenu(model: model) } label: { Icon(.moreHorizontal, size: DopeMetrics.iconSize) }
                    .accessibilityLabel(Text(verbatim: TasksStrings.more))
                    .accessibilityIdentifier("tasks.more")
            }
        }
    }
}
