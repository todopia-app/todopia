// Port of apps/android/feature/editor/src/main/kotlin/com/todopia/feature/editor/footer/EditorFooter.kt
// The editor's footer (web TaskEditor.svelte's `.foot`, TagField.svelte, spec M2c §6.4): where the task lives (its list
// chip, which opens the picker; its tags with a remove on each and an add that filters, or creates), the calendar
// button and the ⋯ menu. Pinned under the scrolling content. A draft shows the list only: tags and the menu need a
// task. No expand button: the sheet's drag does it; VoiceOver gets it as the footer's action.
import SwiftUI
import TPDesign
import TPModel
import TPProto

struct EditorFooter: View {
    @Bindable var model: EditorModel
    var focus: FocusState<EditorField?>.Binding
    let full: Bool
    let toggleSize: () -> Void
    @State private var tagInput = false
    @Environment(\.dope) private var dope

    var body: some View {
        VStack(spacing: 0) {
            DopeDivider()
            if tagInput && !model.isDraft {
                TagInput(model: model, focus: focus) { tagInput = false }
            }
            HStack(spacing: 0) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 4) {
                        ListChip(model: model)
                        if !model.isDraft {
                            ForEach(model.tags, id: \.id) { tag in
                                Chip(action: { model.removeTag(tag.id) }) {
                                    HStack(spacing: 4) {
                                        Text(verbatim: "#" + tag.name).lineLimit(1)
                                        Icon(.x, size: 14).dopeInk(\.mutedForeground)
                                    }
                                }
                                .accessibilityLabel(Text(verbatim: EditorStrings.tagRemove(tag.name)))
                            }
                            IconButton(.tag, label: EditorStrings.tagAdd) { tagInput = true }
                        }
                    }
                }
                if model.canShowInCalendar {
                    IconButton(.calendar, label: EditorStrings.showInCalendar) { model.showInCalendar() }
                }
                if !model.isDraft { MoreMenu(model: model) }
            }
            .padding(.horizontal, 8)
        }
        .background(dope.colors.popover.color)
        .accessibilityElement(children: .contain)
        .accessibilityAction(named: Text(verbatim: full ? EditorStrings.collapse : EditorStrings.expand), toggleSize)
        .sheet(isPresented: $model.listPickerOpen) {
            ListPicker(model: model)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
                .presentationBackground(dope.colors.popover.color)
        }
    }
}

private struct ListChip: View {
    let model: EditorModel
    @Environment(\.dope) private var dope

    var body: some View {
        let list = model.list
        let name = list?.name ?? ""
        GhostChip(action: { model.pickList() }) {
            HueDot(ink: dope.colors.hue(ListHue(key: hueOf(list?.color ?? "").id)).ink, size: 8)
        } label: {
            Text(verbatim: name).lineLimit(1)
        }
        .accessibilityLabel(Text(verbatim: EditorStrings.listChip(name)))
    }
}

/// Every live list in tree order (the Inbox first); a tap moves the task (or sets the draft's list).
private struct ListPicker: View {
    let model: EditorModel
    @Environment(\.dope) private var dope
    @ScaledMetric(relativeTo: .body) private var step: CGFloat = 16

    var body: some View {
        let current = model.list?.id
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Text(verbatim: EditorStrings.moveToList)
                    .dopeText(\.title)
                    .padding(.vertical, 12)
                    .accessibilityAddTraits(.isHeader)
                ForEach(flattenLists(model.context.reader), id: \.list.id) { row in
                    Button { model.moveToList(row.list.id) } label: {
                        HStack(spacing: 10) {
                            HueDot(ink: dope.colors.hue(ListHue(key: hueOf(row.list.color).id)).ink)
                            Text(verbatim: row.list.name).dopeText(\.body).lineLimit(1)
                            Spacer(minLength: 0)
                            if row.list.id == current { Icon(.check, size: DopeMetrics.inlineIconSize) }
                        }
                        .padding(.leading, step * CGFloat(row.depth))
                        .frame(minHeight: DopeMetrics.touchTarget)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.pressFeedback)
                    .accessibilityAddTraits(row.list.id == current ? .isSelected : [])
                }
            }
            .padding(.horizontal, 16)
        }
    }
}

/// The add-tag field: typing filters the live tags the task does not carry; Return or a tap adds one, a free name
/// creates it.
private struct TagInput: View {
    let model: EditorModel
    var focus: FocusState<EditorField?>.Binding
    let onClose: () -> Void
    @State private var text = ""

    var body: some View {
        let query = model.taskId.map { tagQuery(model.context.reader, taskId: $0, text: text) }
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 4) {
                TextField(text: $text) { Text(verbatim: EditorStrings.tagPlaceholder) }
                    .focused(focus, equals: .tag)
                    .dopeText(\.input)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.done)
                    .accessibilityLabel(Text(verbatim: EditorStrings.tagPlaceholder))
                    .onSubmit {
                        pickFirst(query)
                        focus.wrappedValue = .tag
                    }
                IconButton(.x, label: EditorStrings.tagDone, action: onClose)
            }
            if let error = query?.error {
                Text(verbatim: error).dopeText(\.body).dopeInk(\.destructive)
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(query?.matches ?? [], id: \.id) { tag in
                        option("#" + tag.name) { add { model.addTag(tag.id) } }
                    }
                    if let create = query?.create {
                        option(EditorStrings.tagCreate(create)) { add { model.createTag(create) } }
                    }
                }
            }
            .frame(maxHeight: 176)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 4)
        .task { focus.wrappedValue = .tag }
    }

    private func option(_ label: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(verbatim: label)
                .dopeText(\.body)
                .lineLimit(1)
                .frame(maxWidth: .infinity, minHeight: DopeMetrics.touchTarget, alignment: .leading)
                .padding(.horizontal, 12)
                .contentShape(Rectangle())
        }
        .buttonStyle(.pressFeedback)
    }

    private func add(_ run: () -> Void) {
        run()
        text = ""
    }

    private func pickFirst(_ q: TagQuery?) {
        guard let q else { return }
        if let first = q.matches.first {
            add { model.addTag(first.id) }
        } else if let create = q.create {
            add { model.createTag(create) }
        }
    }
}

private struct MoreMenu: View {
    let model: EditorModel

    var body: some View {
        Menu {
            ForEach(model.moreEntries(), id: \.self) { action in
                Button(role: action == .delete ? .destructive : nil) {
                    model.run(action)
                } label: {
                    if action == .delete {
                        Label { Text(verbatim: label(action)) } icon: { Icon(.trash2) }
                    } else {
                        Text(verbatim: label(action))
                    }
                }
            }
        } label: {
            Icon(.moreHorizontal, size: DopeMetrics.iconSize)
                .dopeInk(\.mutedForeground)
                .frame(width: DopeMetrics.touchTarget, height: DopeMetrics.touchTarget)
                .contentShape(Rectangle())
        }
        .accessibilityLabel(Text(verbatim: EditorStrings.more))
    }

    private func label(_ action: MoreAction) -> String {
        switch action {
        case .wontDo: model.showsCross ? EditorStrings.reopenAction : EditorStrings.wontDo
        case .skip: EditorStrings.skip
        case .detach: EditorStrings.detach
        case .unschedule: EditorStrings.unschedule
        case .backlog: model.task?.status == .backlog ? EditorStrings.backlogOut : EditorStrings.backlogIn
        case .toNote: EditorStrings.toNote
        case .toTask: EditorStrings.toTask
        case .pickCover: model.cover == nil ? EditorStrings.setCover : EditorStrings.changeCover
        case .removeCover: EditorStrings.removeCover
        case .useListCover: EditorStrings.useListCover
        case .delete: EditorStrings.delete
        }
    }
}
