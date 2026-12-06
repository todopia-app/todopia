// Port of apps/android/feature/tasks/src/main/kotlin/com/todopia/feature/tasks/TrashScreen.kt (web Trash.svelte, M5a spec
// §7, A18-A25): one entry per batch with its root's title and the days left, Restore, Delete forever (confirm) and
// Empty trash (confirm, in the top bar); a nested entry cannot be restored. Every action is a command.
import SwiftUI
import TPComponents
import TPDesign
import TPModel

struct TrashPanel: View {
    let model: TasksModel

    @Environment(\.dope) private var dope

    var body: some View {
        let entries = model.trash
        if entries.isEmpty {
            EmptyState(title: TasksStrings.trashEmpty, hint: TasksStrings.trashEmptyHint)
                .accessibilityIdentifier("tasks.trash.emptyState")
        } else {
            List {
                ForEach(entries) { entry in
                    EntryRow(model: model, entry: entry)
                        .listRowBackground(dope.colors.background.color)
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .accessibilityIdentifier("tasks.trash")
        }
    }
}

private struct EntryRow: View {
    let model: TasksModel
    let entry: TrashEntry

    @Environment(\.dope) private var dope

    var body: some View {
        let title = entryTitle(entry)
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                KindMark(entry: entry)
                Text(verbatim: title).dopeText(\.bodyMedium).lineLimit(2)
            }
            Text(verbatim: entryMeta(entry)).dopeText(\.small).dopeInk(\.mutedForeground)
            HStack(spacing: 4) {
                Chip(action: { model.restore(entry.root) }) { Text(verbatim: TasksStrings.restore) }
                    .disabled(entry.blockedBy != nil)
                Chip(action: { model.deleteForever(entry.root, title: title) }) {
                    Text(verbatim: TasksStrings.deleteForever).foregroundStyle(dope.colors.hues.red.ink.color)
                }
            }
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
        .accessibilityActions {
            if entry.blockedBy == nil { Button(TasksStrings.restore) { model.restore(entry.root) } }
            Button(TasksStrings.deleteForever) { model.deleteForever(entry.root, title: title) }
        }
        .accessibilityIdentifier("trash.\(entry.root.batch)")
    }
}

/// The kind of the entry: a list, a tag, a note, a won't-do task or a task (the web's icons).
private struct KindMark: View {
    let entry: TrashEntry

    var body: some View {
        Group {
            if entry.note {
                NoteMark()
            } else {
                switch entry.root.kind {
                case .list: Icon(.list, size: DopeMetrics.inlineIconSize)
                case .tag: Icon(.tag, size: DopeMetrics.inlineIconSize)
                case .task: Icon(entry.wontDo ? .x : .check, size: DopeMetrics.inlineIconSize)
                }
            }
        }
        .dopeInk(\.mutedForeground)
        .accessibilityHidden(true)
    }
}
