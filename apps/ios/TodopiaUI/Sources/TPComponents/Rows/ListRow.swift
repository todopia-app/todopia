// Port of apps/android/components/src/main/kotlin/com/todopia/components/ListRow.kt (web/src/lib/widgets/ListRow.svelte,
// a list header of the sidebar tree).
public import SwiftUI
public import TPDesign

/// Everything a list row shows, as one value (SwiftUI skips a row whose model did not change). `count` is its open
/// to-dos (0 shows none); `depth` 1 = top level.
public nonisolated struct ListRowModel: Hashable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var count: Int
    public var hue: ListHue
    public var depth: Int
    public var collapsed: Bool
    public var cover: CoverPhoto?
    public var coverLook: RowCoverLook

    public init(
        id: String, name: String, count: Int, hue: ListHue, depth: Int, collapsed: Bool, cover: CoverPhoto? = nil,
        coverLook: RowCoverLook = .photo
    ) {
        self.id = id
        self.name = name
        self.count = count
        self.hue = hue
        self.depth = depth
        self.collapsed = collapsed
        self.cover = cover
        self.coverLook = coverLook
    }

    /// The name VoiceOver reads: the list's, or "Untitled list".
    public var shownName: String { name.isEmpty ? RowStrings.untitledList : name }
}

/// One list header of the tree: chevron, colour dot, name, open count. A press on the chevron / dot / name / count area
/// calls `toggle` (collapse or expand); `addTask` ("+": a task at the top of the list) is its own 44 pt button, absent
/// when nil; `menu` is the "⋯" button's menu (none when it is empty: `EmptyView`). One VoiceOver element whose activation
/// toggles it, with "Add task" as an action (the "⋯" menu reaches VoiceOver as the context menu the list attaches).
public struct ListRow<MenuItems: View>: View, Equatable {
    public let model: ListRowModel
    public let toggle: () -> Void
    public let addTask: (() -> Void)?
    private let menu: MenuItems
    private let hasMenu: Bool
    private let hasAddTask: Bool

    public init(
        _ model: ListRowModel, toggle: @escaping () -> Void, addTask: (() -> Void)? = nil,
        @ViewBuilder menu: () -> MenuItems
    ) {
        self.model = model
        self.toggle = toggle
        self.addTask = addTask
        hasAddTask = addTask != nil
        self.menu = menu()
        hasMenu = MenuItems.self != EmptyView.self
    }

    public nonisolated static func == (a: ListRow, b: ListRow) -> Bool {
        a.model == b.model && a.hasAddTask == b.hasAddTask
    }

    @Environment(\.dope) private var dope

    public var body: some View {
        let m = model
        let photo = m.coverLook == .photo ? m.cover : nil
        let thumb = m.coverLook == .thumbnail ? m.cover : nil
        HStack(spacing: 0) {
            Button(action: toggle) {
                HStack(spacing: 0) {
                    Icon(m.collapsed ? .chevronRight : .chevronDown, size: DopeMetrics.inlineIconSize)
                        .dopeInk(\.mutedForeground)
                        .frame(width: TreeIndent.chevronWidth)
                    ListDot(m.hue).padding(.leading, 8).padding(.trailing, 10)
                    Text(verbatim: m.shownName)
                        .dopeText(\.bodyMedium)
                        .lineLimit(1)
                        .shadow(color: photo != nil ? dope.colors.background.color : .clear, radius: photo != nil ? 3 : 0)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if let thumb { RowCoverThumb(thumb).padding(.leading, 8) }
                    if m.count > 0 {
                        Text(verbatim: String(m.count))
                            .dopeText(\.figures)
                            .dopeInk(\.mutedForeground)
                            .lineLimit(1)
                            .padding(.horizontal, 8)
                    }
                }
                .frame(maxHeight: .infinity)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if let addTask {
                IconButton(.plus, label: RowStrings.addTask, action: addTask)
            }
            if hasMenu {
                Menu { menu } label: {
                    Icon(.moreHorizontal, size: DopeMetrics.iconSize)
                        .dopeInk(\.mutedForeground)
                        .frame(width: DopeMetrics.touchTarget, height: DopeMetrics.touchTarget)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel(Text(verbatim: RowStrings.more))
            }
        }
        .padding(.leading, TreeIndent.list(m.depth))
        .padding(.trailing, 4)
        .frame(minHeight: DopeMetrics.touchTarget)
        .background {
            if let photo { RowCoverPhoto(photo, alpha: RowCover.photoAlpha) }
        }
        .foregroundStyle(dope.colors.foreground.color)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: m.shownName))
        .accessibilityValue(Text(verbatim: accessibilityValue))
        .accessibilityAction(.default, toggle)
        .accessibilityActions {
            if let addTask { Button(RowStrings.addTask, action: addTask) }
        }
    }

    private var accessibilityValue: String {
        var parts: [String] = []
        if model.count > 0 { parts.append(RowStrings.openCount(model.count)) }
        parts.append(model.collapsed ? RowStrings.collapsed : RowStrings.expanded)
        return parts.joined(separator: ", ")
    }
}

extension ListRow where MenuItems == EmptyView {
    /// A list row without a "⋯" menu (the backlog's).
    public init(_ model: ListRowModel, toggle: @escaping () -> Void, addTask: (() -> Void)? = nil) {
        self.init(model, toggle: toggle, addTask: addTask) { EmptyView() }
    }
}
