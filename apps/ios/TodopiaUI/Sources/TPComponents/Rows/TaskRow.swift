// Port of apps/android/components/src/main/kotlin/com/todopia/components/TaskRow.kt (web/src/lib/widgets/TaskRow.svelte,
// a task in a list) with the second line of a search result (apps/android/feature/search/.../SearchRowViews.kt `HitRow`).
// The phone's swipes and long-press menu belong to the list that holds the row (`.swipeActions`, `.contextMenu`): no
// gesture here consumes a long press or a horizontal drag.
public import SwiftUI
public import TPDesign
public import TPModel

/// A search result's second line: the "Backlog" mark, the list's dot, and either the description's snippet (with its
/// matched words) or "List · date · in Parent".
public nonisolated struct TaskRowMeta: Hashable, Sendable {
    public let hue: ListHue
    public let backlog: Bool
    public let text: String
    public let marks: [MatchRange]

    public init(hue: ListHue, backlog: Bool, text: String, marks: [MatchRange] = []) {
        self.hue = hue
        self.backlog = backlog
        self.text = text
        self.marks = marks
    }
}

/// Everything a task row shows, as one value: SwiftUI skips a row whose model did not change (`TaskRow` is
/// `Equatable` over it). `title` is the display title ("" reads "Untitled task"); `marks` its matched words (UTF-16
/// ranges); `depth` the tree depth that places its checkbox (1 = top level); `expanded` nil for a task without shown
/// subtasks; `done` a closed row (`wontDo` shows the cross and is not struck); `celebrate` plays the moment on a box
/// that stays unchecked (a repeating task).
public nonisolated struct TaskRowModel: Hashable, Sendable, Identifiable {
    public var id: String
    public var title: String
    public var marks: [MatchRange]
    public var depth: Int
    public var done: Bool
    public var wontDo: Bool
    public var note: Bool
    public var priority: Int
    public var celebrate: Bool
    public var expanded: Bool?
    public var repeats: Bool
    public var attachments: Bool
    public var subtasks: SubtaskProgress?
    public var schedule: String?
    public var meta: TaskRowMeta?
    public var cover: CoverPhoto?
    public var coverLook: RowCoverLook

    public init(
        id: String,
        title: String,
        marks: [MatchRange] = [],
        depth: Int = 1,
        done: Bool = false,
        wontDo: Bool = false,
        note: Bool = false,
        priority: Int = 0,
        celebrate: Bool = false,
        expanded: Bool? = nil,
        repeats: Bool = false,
        attachments: Bool = false,
        subtasks: SubtaskProgress? = nil,
        schedule: String? = nil,
        meta: TaskRowMeta? = nil,
        cover: CoverPhoto? = nil,
        coverLook: RowCoverLook = .photo
    ) {
        self.id = id
        self.title = title
        self.marks = marks
        self.depth = depth
        self.done = done
        self.wontDo = wontDo
        self.note = note
        self.priority = priority
        self.celebrate = celebrate
        self.expanded = expanded
        self.repeats = repeats
        self.attachments = attachments
        self.subtasks = subtasks
        self.schedule = schedule
        self.meta = meta
        self.cover = cover
        self.coverLook = coverLook
    }

    /// Closed: done or won't do (muted, in "Completed").
    public var closed: Bool { done || wontDo }

    /// The name VoiceOver and the checkbox read: the title, or "Untitled task".
    public var name: String { title.isEmpty ? RowStrings.untitledTask : title }

    /// What VoiceOver says after the name: the state, the schedule, the marks and the second line.
    public var accessibilityValue: String {
        var parts: [String] = []
        if note {
            parts.append(RowStrings.note)
        } else if wontDo {
            parts.append(RowStrings.wontDo)
        } else if done {
            parts.append(RowStrings.completed)
        }
        if let schedule { parts.append(schedule) }
        if repeats { parts.append(RowStrings.repeats) }
        if attachments { parts.append(RowStrings.hasAttachments) }
        if let subtasks { parts.append(RowStrings.subtasks(done: subtasks.done, total: subtasks.total)) }
        if let expanded { parts.append(expanded ? RowStrings.expanded : RowStrings.collapsed) }
        if let meta {
            if meta.backlog { parts.append(RowStrings.backlog) }
            if !meta.text.isEmpty { parts.append(meta.text) }
        }
        return parts.joined(separator: ", ")
    }
}

/// What a task row's own controls do. The list decides which command each is (the checkbox of a won't-do row reopens it,
/// a series celebrates); nil hides the control.
public struct TaskRowActions {
    public var open: () -> Void
    public var toggle: () -> Void
    public var toggleExpanded: (() -> Void)?

    public init(open: @escaping () -> Void, toggle: @escaping () -> Void, toggleExpanded: (() -> Void)? = nil) {
        self.open = open
        self.toggle = toggle
        self.toggleExpanded = toggleExpanded
    }
}

/// One task of a list: [the chevron when it has shown subtasks], the checkbox (a note shows its mark instead: nothing to
/// press), the title, then its schedule, repeat, attachment and subtask marks; a search result adds its second line. A
/// closed row is muted; a done one is struck through, a won't-do one shows the cross on its box. The row is one
/// VoiceOver element: its activation opens the task, "Complete" / "Reopen" and "Expand" / "Collapse" are its actions
/// (the list adds its own: move, schedule, the menu's).
public struct TaskRow: View, Equatable {
    public let model: TaskRowModel
    public let actions: TaskRowActions

    public init(_ model: TaskRowModel, actions: TaskRowActions) {
        self.model = model
        self.actions = actions
    }

    /// The model is the row: the actions act on its id, so a row with an equal model is the same row.
    public nonisolated static func == (a: TaskRow, b: TaskRow) -> Bool { a.model == b.model }

    @Environment(\.dope) private var dope

    public var body: some View {
        let m = model
        let colors = dope.colors
        let photo = m.coverLook == .photo ? m.cover : nil
        let thumb = m.coverLook == .thumbnail ? m.cover : nil
        let lead = TreeIndent.taskLead(m.depth)
        HStack(spacing: 0) {
            if let expanded = m.expanded {
                Spacer().frame(width: max(lead - TreeIndent.chevronWidth, 0))
                Button { actions.toggleExpanded?() } label: {
                    Icon(expanded ? .chevronDown : .chevronRight, size: DopeMetrics.inlineIconSize)
                        .dopeInk(\.mutedForeground)
                        .offset(x: TreeIndent.chevronWidth / 2 + TreeIndent.checkboxOffset - TreeIndent.chevronToBox)
                        .frame(width: TreeIndent.chevronWidth, height: DopeMetrics.touchTarget)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            } else {
                Spacer().frame(width: lead)
            }
            if m.note {
                NoteMark().frame(width: DopeMetrics.touchTarget, height: DopeMetrics.touchTarget)
            } else {
                Checkbox(
                    checked: m.closed, label: m.name, priority: priorityTone(m.priority),
                    mark: m.wontDo ? .cross : .check, celebrate: m.celebrate
                ) { _ in actions.toggle() }
            }
            Button(action: actions.open) {
                TaskRowText(model: m, halo: photo != nil)
                    .padding(.leading, 8)
                    .frame(maxWidth: .infinity, minHeight: DopeMetrics.touchTarget, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if let thumb { RowCoverThumb(thumb).padding(.leading, 8) }
            Spacer().frame(width: 12)
        }
        .frame(minHeight: DopeMetrics.touchTarget)
        .background {
            if let photo {
                RowCoverPhoto(photo, alpha: m.closed ? RowCover.photoDoneAlpha : RowCover.photoAlpha)
            }
        }
        .foregroundStyle(colors.foreground.color)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: m.name))
        .accessibilityValue(Text(verbatim: m.accessibilityValue))
        .accessibilityAddTraits(.isButton)
        .accessibilityAction(.default, actions.open)
        .accessibilityActions {
            if !m.note {
                Button(m.closed ? RowStrings.reopen : RowStrings.complete, action: actions.toggle)
            }
            if let expanded = m.expanded, let toggle = actions.toggleExpanded {
                Button(expanded ? RowStrings.collapse : RowStrings.expand, action: toggle)
            }
        }
    }
}

/// The title line (with its trailing marks) and, for a search result, the second line.
private struct TaskRowText: View {
    let model: TaskRowModel
    let halo: Bool

    @Environment(\.dope) private var dope

    var body: some View {
        let m = model
        let colors = dope.colors
        let ink = m.closed ? colors.mutedForeground : colors.foreground
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 8) {
                title
                    .dopeText(\.body)
                    .foregroundStyle(ink.color)
                    .strikethrough(m.done && !m.wontDo)
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .shadow(color: halo ? colors.background.color : .clear, radius: halo ? 3 : 0)
                if let schedule = m.schedule {
                    Text(verbatim: schedule).dopeText(\.small).dopeInk(\.mutedForeground).lineLimit(1)
                }
                if m.repeats { Icon(.repeat, size: DopeMetrics.inlineIconSize).dopeInk(\.mutedForeground) }
                if m.attachments { Icon(.paperclip, size: DopeMetrics.inlineIconSize).dopeInk(\.mutedForeground) }
                if let s = m.subtasks {
                    ProgressRing(done: s.done, total: s.total, label: RowStrings.subtasks(done: s.done, total: s.total))
                        .background(halo ? colors.background.color : .clear, in: dope.shapes.control)
                }
            }
            if let meta = m.meta { TaskRowMetaLine(meta: meta) }
        }
        .padding(.vertical, m.meta == nil ? 0 : 6)
    }

    private var title: Text {
        if model.title.isEmpty { return Text(verbatim: model.name) }
        if model.marks.isEmpty { return Text(verbatim: model.title) }
        return Text(marked(model.title, model.marks))
    }
}

private struct TaskRowMetaLine: View {
    let meta: TaskRowMeta

    var body: some View {
        HStack(spacing: 0) {
            if meta.backlog {
                Text(verbatim: RowStrings.backlog).dopeText(\.small).fontWeight(.semibold).padding(.trailing, 6)
            }
            ListDot(meta.hue, size: 8).padding(.trailing, 8)
            Text(meta.marks.isEmpty ? AttributedString(meta.text) : marked(meta.text, meta.marks))
                .dopeText(\.small)
                .lineLimit(1)
        }
        .dopeInk(\.mutedForeground)
    }
}
