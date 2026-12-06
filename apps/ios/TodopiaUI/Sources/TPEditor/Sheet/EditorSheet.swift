// Port of apps/android/feature/editor/src/main/kotlin/com/todopia/feature/editor/EditorContent.kt
// The editor's content (web TaskEditor.svelte's template): the cover strip, the bar (checkbox | when | flag) over a
// hairline, the parents' breadcrumbs, the title, the occurrence line, the description, the subtasks and the pinned
// footer (the description's formatting bar in its place while the description is edited). The same content at both
// detents; the large one adds a close button.
import SwiftUI
import TPCore
import TPDesign
import TPModel
import TPPlatform
import TPProto

/// Which field has the keyboard.
enum EditorField: Hashable {
    case title, subtask, tag
}

struct EditorSheet: View {
    @Bindable var model: EditorModel
    @Binding var detent: PresentationDetent
    @Environment(\.dope) private var dope
    @Environment(\.scenePhase) private var scenePhase
    @FocusState private var focus: EditorField?
    /// The description's text view has the keyboard (its own first responder, not a SwiftUI focus).
    @State private var describing = false
    @State private var description = DescriptionController()

    private var full: Bool { detent == .large }

    var body: some View {
        VStack(spacing: 0) {
            CoverStrip(model: model, full: full)
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    EditorBar(model: model, full: full)
                    Breadcrumbs(model: model)
                    TitleField(model: model, focus: $focus)
                    OccurrenceLine(model: model)
                    DescriptionSection(model: model, controller: description, editing: $describing)
                    if !model.isDraft { SubtaskSection(model: model, focus: $focus) }
                }
                .padding(.horizontal, full ? 20 : 16)
                .padding(.top, 8)
                .padding(.bottom, 16)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if describing {
                FormatBar(controller: description)
            } else {
                EditorFooter(model: model, focus: $focus, full: full, toggleSize: toggleSize)
            }
        }
        .background(dope.colors.popover.color)
        .presentationBackground(dope.colors.popover.color)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(verbatim: EditorStrings.editorLabel))
        .accessibilityAction(named: Text(verbatim: full ? EditorStrings.collapse : EditorStrings.expand), toggleSize)
        .sheet(isPresented: $model.scheduleOpen) {
            SchedulePanel(model: model)
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
                .presentationBackground(dope.colors.popover.color)
        }
        .confirmationDialog(
            Text(verbatim: model.question.map { EditorStrings.deleteTitle($0.title) } ?? ""),
            isPresented: Binding(get: { model.question != nil }, set: { if !$0 { model.answer(nil) } }),
            titleVisibility: .visible
        ) {
            Button(role: .destructive) { model.answer(.this) } label: { Text(verbatim: EditorStrings.deleteThis) }
            Button(role: .destructive) { model.answer(.future) } label: { Text(verbatim: EditorStrings.deleteFuture) }
            Button(role: .destructive) { model.answer(.unfinished) } label: {
                Text(verbatim: EditorStrings.deleteUnfinished)
            }
            Button(role: .cancel) { model.answer(nil) } label: { Text(verbatim: EditorStrings.cancel) }
        } message: {
            Text(verbatim: EditorStrings.deleteBody)
        }
        .background { KeyboardShortcuts(model: model) }
        .onDisappear {
            model.flushAll()
            model.actions.editingChanged(false)
        }
        .onChange(of: scenePhase) { _, phase in
            if phase != .active { model.flushAll() }
        }
        .onChange(of: focus) { old, new in
            if old == .title && new != .title { model.commitTitle() }
        }
        .onChange(of: focus != nil || describing) { _, editing in model.actions.editingChanged(editing) }
        .task(id: model.celebrating) {
            guard model.celebrating else { return }
            do {
                try await Task.sleep(for: .milliseconds(Checkbox.completeMilliseconds + 60))
            } catch {
                return
            }
            model.celebrating = false
        }
    }

    private func toggleSize() { detent = full ? .medium : .large }
}

/// ⌘↩ saves and closes, ⌘⌫ deletes (a repeating task asks which occurrences first), for a hardware keyboard.
private struct KeyboardShortcuts: View {
    let model: EditorModel

    var body: some View {
        Group {
            Button { model.requestClose() } label: { EmptyView() }
                .keyboardShortcut(.return, modifiers: .command)
            Button { model.delete() } label: { EmptyView() }
                .keyboardShortcut(.delete, modifiers: .command)
                .disabled(model.isDraft)
        }
        .frame(width: 0, height: 0)
        .opacity(0)
        .accessibilityHidden(true)
    }
}

// MARK: - The bar

private let priorityOrder = [3, 2, 1, 0]

func priorityName(_ p: Int) -> String {
    switch p {
    case 3: EditorStrings.priorityHigh
    case 2: EditorStrings.priorityMedium
    case 1: EditorStrings.priorityLow
    default: EditorStrings.priorityNone
    }
}

func uiPriority(_ p: Int) -> TPDesign.Priority { TPDesign.Priority(rawValue: p) ?? .none }

/// The name a row or a control says for a task (an untitled one is "Untitled task").
func taskName(_ t: PbTask?) -> String {
    let title = t?.title ?? ""
    return U16(title).isBlank ? EditorStrings.untitled : title
}

struct EditorBar: View {
    let model: EditorModel
    let full: Bool
    @Environment(\.dope) private var dope

    var body: some View {
        VStack(spacing: 4) {
            HStack(spacing: 4) {
                if model.isNote {
                    NoteMark()
                        .frame(width: DopeMetrics.touchTarget, height: DopeMetrics.touchTarget)
                    Spacer(minLength: 0)
                } else {
                    Checkbox(
                        checked: model.isDone,
                        label: checkboxLabel,
                        priority: uiPriority(model.priority),
                        mark: model.showsCross ? .cross : .check,
                        celebrate: model.celebrating
                    ) { _ in
                        if model.toggleDone() { Haptics.shared.completed() }
                    }
                    .disabled(model.isDraft)
                    Rectangle()
                        .fill(dope.colors.border.color)
                        .frame(width: 1, height: 16)
                        .accessibilityHidden(true)
                    ScheduleChip(model: model)
                    Spacer(minLength: 0)
                    PriorityButton(model: model)
                }
                if full {
                    IconButton(.x, label: EditorStrings.close) { model.requestClose() }
                }
            }
            DopeDivider()
        }
    }

    private var checkboxLabel: String {
        let name = taskName(model.task)
        if let occ = model.occurrence { return EditorStrings.completeOn(name, occurrenceText(model, occ)) }
        if model.isWontDo { return EditorStrings.reopen(name) }
        if model.isDone { return EditorStrings.uncomplete(name) }
        return EditorStrings.complete(name)
    }
}

/// "Mon 25 Nov": an occurrence's day as its series shows it on this device.
func occurrenceText(_ model: EditorModel, _ occurrence: String) -> String {
    guard let day = epochDayOfIso(occurrence) else { return occurrence }
    let shown = model.series?.occurrenceDayIn(day, model.zone) ?? day
    return formatDay(shown, .chip, model.locale)
}

private struct ScheduleChip: View {
    let model: EditorModel

    var body: some View {
        let prefs = model.prefs
        let text = scheduleText(
            model.schedule, model.zone, today: model.today, hour12: prefs.hour12, model.locale, DayNames.current
        )
        let repeatText = model.series.map { repeatChipText($0.rule) }
        let reminders = model.task.map { remindersOf($0.reminders).count } ?? 0
        GhostChip(isSelected: model.scheduleOpen, action: { model.openSchedule() }) {
            Icon(.calendar, size: DopeMetrics.inlineIconSize)
        } label: {
            HStack(spacing: 4) {
                Text(verbatim: text).lineLimit(1)
                if let repeatText {
                    Icon(.repeat, size: DopeMetrics.inlineIconSize)
                    Text(verbatim: repeatText).lineLimit(1)
                }
                if reminders > 0 { Icon(.bell, size: DopeMetrics.inlineIconSize) }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: label(text, repeatText, reminders)))
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { model.openSchedule() }
    }

    private func label(_ text: String, _ repeatText: String?, _ reminders: Int) -> String {
        var s = EditorStrings.scheduleChip(text)
        if let repeatText { s += EditorStrings.scheduleChipRepeats(repeatText) }
        if reminders > 0 { s += ", " + EditorStrings.scheduleChipReminders(reminders) }
        return s
    }
}

private struct PriorityButton: View {
    let model: EditorModel
    @Environment(\.dope) private var dope

    var body: some View {
        let p = model.priority
        Menu {
            Picker(selection: Binding(get: { model.priority }, set: { model.setPriority($0) })) {
                ForEach(priorityOrder, id: \.self) { option in
                    Text(verbatim: priorityName(option)).tag(option)
                }
            } label: {
                EmptyView()
            }
            .pickerStyle(.inline)
        } label: {
            Icon(.flag, size: DopeMetrics.iconSize)
                .foregroundStyle(dope.colors.priorityTone(uiPriority(p)).color)
                .frame(width: DopeMetrics.touchTarget, height: DopeMetrics.touchTarget)
                .contentShape(Rectangle())
        }
        .accessibilityLabel(Text(verbatim: EditorStrings.priorityChip(priorityName(p))))
    }
}

// MARK: - Breadcrumbs, title, occurrence

/// The parents, root first, as chips that open them (both detents).
private struct Breadcrumbs: View {
    let model: EditorModel

    var body: some View {
        let ancestors = model.ancestors
        if !ancestors.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 2) {
                    ForEach(Array(ancestors.enumerated()), id: \.element.id) { i, a in
                        if i > 0 {
                            Icon(.chevronRight, size: DopeMetrics.inlineIconSize).dopeInk(\.mutedForeground)
                        }
                        Chip(action: { model.openTask(a.id) }) {
                            Text(verbatim: taskName(a)).lineLimit(1).dopeText(\.small)
                        }
                    }
                }
            }
        }
    }
}

/// The title, multi-line only to wrap: Return ends the edit (the title is committed and gives up the keyboard). A
/// draft, and a task without a title, open with it focused.
private struct TitleField: View {
    @Bindable var model: EditorModel
    var focus: FocusState<EditorField?>.Binding

    var body: some View {
        TextField(text: $model.title, axis: .vertical) {
            Text(verbatim: EditorStrings.titlePlaceholder)
        }
        .focused(focus, equals: .title)
        .dopeText(\.title)
        .textInputAutocapitalization(.sentences)
        .submitLabel(.done)
        .accessibilityLabel(Text(verbatim: EditorStrings.titleLabel))
        .onChange(of: model.title) { _, typed in
            guard typed.contains(where: \.isNewline) else { return }
            model.commitTitle()
            focus.wrappedValue = nil
        }
        .onSubmit {
            model.commitTitle()
            focus.wrappedValue = nil
        }
        .task {
            guard model.isDraft || U16(model.task?.title ?? "").isBlank else { return }
            // The sheet is still sliding in: focus once it is laid out.
            do {
                try await Task.sleep(for: .milliseconds(350))
            } catch {
                return
            }
            focus.wrappedValue = .title
        }
    }
}

private struct OccurrenceLine: View {
    let model: EditorModel

    var body: some View {
        if let occ = model.occurrence {
            Text(verbatim: EditorStrings.occurrenceOn(occurrenceText(model, occ)))
                .dopeText(\.body)
                .dopeInk(\.mutedForeground)
        }
    }
}
