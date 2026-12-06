// Port of apps/android/feature/editor/src/main/kotlin/com/todopia/feature/editor/subtasks/SubtaskSection.kt
// The editor's subtask section (web SubtaskList.svelte, spec M2c §6.3): the direct children, open first (by sort key)
// then closed, the heading counting done of all ("1/3"; won't do in neither number). A tap on a subtask re-targets the
// editor (deeper levels, to 10, are edited there); "Add subtask" runs `task.create` under the task and keeps the
// keyboard for the next one. An open subtask is reordered by dragging its handle (the trailing grip): the row follows
// the finger by an offset only, a line shows where it would land, and the drop is one `task.move` under the same parent.
// A long press on the row opens its menu (and VoiceOver gets the same entries as actions): open it, move it up or down,
// make it a subtask of the one above, or move it out. The drag lives on the handle alone so that it never competes with
// the menu's long press or the sheet's scrolling. A completed subtask keeps its place while its checkbox's moment plays.
import SwiftUI
import TPDesign
import TPPlatform
import TPProto

/// The checkbox's moment plus a few frames: a completed subtask holds its place this long.
private let lingerMilliseconds = Checkbox.completeMilliseconds + 50

struct SubtaskSection: View {
    let model: EditorModel
    var focus: FocusState<EditorField?>.Binding
    @ScaledMetric(relativeTo: .body) private var rowHeight: CGFloat = DopeMetrics.touchTarget
    @State private var lingering: Set<String> = []
    @State private var dragId: String?
    @State private var dragY: CGFloat = 0
    @Environment(\.dope) private var dope
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let open = model.openSubtasks
        let closed = model.closedSubtasks
        let progress = subtaskProgress(open, closed)
        let openIds = open.map(\.id)
        let stay = lingering.intersection(closed.map(\.id))
        let rows = shownRows(open, closed, stay)
        let drop = dragId.flatMap { id -> SubtaskDrop? in
            guard let from = openIds.firstIndex(of: id) else { return nil }
            return resolveSubtaskDrop(openIds, id, y: (Double(from) + 0.5) * rowHeight + dragY, rowHeight: rowHeight)
        }
        VStack(alignment: .leading, spacing: 0) {
            if !rows.isEmpty {
                HStack(spacing: 8) {
                    Text(verbatim: EditorStrings.subtasks).dopeText(\.bodyMedium)
                    if progress.total > 0 {
                        Text(verbatim: EditorStrings.subtaskProgress(progress.done, progress.total)).dopeText(\.figures)
                    }
                }
                .dopeInk(\.mutedForeground)
                .padding(.vertical, 4)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isHeader)
                VStack(spacing: 0) {
                    ForEach(rows, id: \.id) { t in
                        row(t, openIds: openIds)
                    }
                }
                .overlay(alignment: .topLeading) {
                    if let drop {
                        Rectangle()
                            .fill(dope.colors.brand.color)
                            .frame(height: 2)
                            .offset(y: CGFloat(drop.slot) * rowHeight - 1)
                            .accessibilityHidden(true)
                    }
                }
                .animation(reduceMotion ? nil : .easeOut(duration: DopeMotion.baseSeconds), value: rows.map(\.id))
            }
            AddSubtask(model: model, focus: focus, rowHeight: rowHeight)
        }
        .onChange(of: openIds) { _, ids in
            // The dragged subtask left the open rows (completed, trashed or moved elsewhere): nothing to drop.
            if let d = dragId, !ids.contains(d) { endDrag() }
        }
    }

    private func row(_ t: PbTask, openIds: [String]) -> some View {
        let index = openIds.firstIndex(of: t.id)
        let dragging = dragId == t.id
        return HStack(spacing: 0) {
            SubtaskRow(
                task: t, rowHeight: rowHeight,
                toggle: { toggle(t) },
                open: { model.openTask(t.id) }
            )
            .contextMenu { menu(t, index: index, count: openIds.count) }
            .accessibilityActions { menu(t, index: index, count: openIds.count) }
            if index != nil {
                DragHandle(rowHeight: rowHeight).gesture(reorder(t.id))
            }
        }
        .background {
            if dragging {
                dope.shapes.control.fill(dope.colors.popover.color).shadow(radius: 8, y: 2)
            }
        }
        .opacity(dragging ? 0.9 : 1)
        .offset(y: dragging ? dragY : 0)
        .zIndex(dragging ? 1 : 0)
    }

    @ViewBuilder private func menu(_ t: PbTask, index: Int?, count: Int) -> some View {
        Button { model.openTask(t.id) } label: { Text(verbatim: EditorStrings.openTask) }
        if let index {
            if index > 0 {
                Button { model.moveSubtask(t.id, to: index - 1) } label: { Text(verbatim: EditorStrings.subtaskMoveUp) }
            }
            if index < count - 1 {
                Button { model.moveSubtask(t.id, to: index + 1) } label: { Text(verbatim: EditorStrings.subtaskMoveDown) }
            }
        }
        if model.canIndentSubtask(t.id) {
            Button { model.indentSubtask(t.id) } label: { Text(verbatim: EditorStrings.subtaskIndent) }
        }
        if model.canOutdentSubtask(t.id) {
            Button { model.outdentSubtask(t.id) } label: { Text(verbatim: EditorStrings.subtaskOutdent) }
        }
    }

    /// The handle's drag: the row lifts at the touch (a handle has nothing else to do) and follows the finger. The
    /// translation is read in the window's space: the row itself moves under the finger.
    private func reorder(_ id: String) -> some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .global)
            .onChanged { value in
                if dragId != id {
                    dragId = id
                    Haptics.shared.lifted()
                }
                dragY = value.translation.height
            }
            .onEnded { _ in
                let openIds = model.openSubtasks.map(\.id)
                if let from = openIds.firstIndex(of: id),
                   let d = resolveSubtaskDrop(openIds, id, y: (Double(from) + 0.5) * rowHeight + dragY, rowHeight: rowHeight) {
                    Haptics.shared.stepped()
                    model.moveSubtask(id, to: d.index)
                }
                endDrag()
            }
    }

    /// Open rows then closed ones; a subtask completed a moment ago stays among the open ones (in their sibling order)
    /// until its moment has played.
    private func shownRows(_ open: [PbTask], _ closed: [PbTask], _ stay: Set<String>) -> [PbTask] {
        guard !stay.isEmpty, let parent = model.taskId else { return open + closed }
        let keep = Set(open.map(\.id)).union(stay)
        return model.context.reader.childrenOf(parent).filter { keep.contains($0.id) } + closed.filter { !stay.contains($0.id) }
    }

    private func endDrag() {
        dragId = nil
        dragY = 0
    }

    private func toggle(_ t: PbTask) {
        let closing = !t.isClosed
        if closing && !reduceMotion {
            lingering.insert(t.id)
            Task { @MainActor in
                do {
                    try await Task.sleep(for: .milliseconds(lingerMilliseconds))
                } catch {
                    return
                }
                lingering.remove(t.id)
            }
        }
        if model.toggleSubtask(t.id) { Haptics.shared.completed() }
    }
}


private struct SubtaskRow: View {
    let task: PbTask
    let rowHeight: CGFloat
    let toggle: () -> Void
    let open: () -> Void
    @Environment(\.dope) private var dope

    var body: some View {
        let closed = task.isClosed
        let name = taskName(task)
        HStack(spacing: 0) {
            if task.isNote {
                NoteMark().frame(width: DopeMetrics.touchTarget, height: rowHeight)
            } else {
                Checkbox(
                    checked: closed,
                    label: task.isWontDo
                        ? EditorStrings.reopen(name) : closed ? EditorStrings.uncomplete(name) : EditorStrings.complete(name),
                    priority: uiPriority(Int(task.priority)),
                    mark: task.isWontDo ? .cross : .check
                ) { _ in toggle() }
            }
            Button(action: open) {
                Text(verbatim: name)
                    .dopeText(\.body)
                    .foregroundStyle((closed ? dope.colors.mutedForeground : dope.colors.foreground).color)
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, minHeight: rowHeight, alignment: .leading)
                    .padding(.horizontal, 8)
                    .contentShape(Rectangle())
            }
            .buttonStyle(PressFeedbackStyle(minTouch: false))
        }
        .frame(height: rowHeight)
    }
}

/// An open subtask's grip: the only place a drag starts (VoiceOver moves by the row's actions instead).
private struct DragHandle: View {
    let rowHeight: CGFloat

    var body: some View {
        Icon(.menu, size: DopeMetrics.inlineIconSize)
            .dopeInk(\.mutedForeground)
            .frame(width: DopeMetrics.touchTarget, height: rowHeight)
            .contentShape(Rectangle())
            .accessibilityHidden(true)
    }
}

private struct AddSubtask: View {
    let model: EditorModel
    var focus: FocusState<EditorField?>.Binding
    let rowHeight: CGFloat
    @State private var text = ""

    var body: some View {
        HStack(spacing: 0) {
            Icon(.plus, size: DopeMetrics.inlineIconSize)
                .dopeInk(\.mutedForeground)
                .frame(width: DopeMetrics.touchTarget, height: rowHeight)
            TextField(text: $text) { Text(verbatim: EditorStrings.subtaskAdd) }
                .focused(focus, equals: .subtask)
                .dopeText(\.body)
                .submitLabel(.done)
                .textInputAutocapitalization(.sentences)
                .accessibilityLabel(Text(verbatim: EditorStrings.subtaskAdd))
                // Return adds it and keeps the keyboard here for the next one.
                .onSubmit {
                    if model.addSubtask(text) { text = "" }
                    focus.wrappedValue = .subtask
                }
                .padding(.horizontal, 8)
        }
        .frame(minHeight: rowHeight)
    }
}
