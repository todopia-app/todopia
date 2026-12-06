// Port of apps/android/app/src/main/kotlin/com/todopia/app/shell/ShellLayout.kt and PanelEdge.kt's width rules (the
// Android landscape spec, docs/specs/2026-11-23-android-landscape-design.md §2): a window at least 600 points wide shows
// the calendar and the Tasks panel side by side, the panel on the right and no tab bar; a narrower one the two tabs.
import SwiftUI
import TPDesign
import TPModel

/// How the signed-in shell lays out its two screens in a window of a given width.
enum ShellLayout: Equatable {
    /// A narrow window: Calendar and Tasks as the tab bar's two tabs.
    case tabs
    /// A wide window: the calendar on the left and, unless the panel is hidden (`panelWidth` nil), the Tasks panel
    /// `panelWidth` points wide on the right. No tab bar.
    case split(panelWidth: CGFloat?)

    /// A window at least this wide is wide (Android's `WIDE_MIN_DP`, its "medium" width class; the calendar's own
    /// three-day limit uses the same width). What matters is the room, not the rotation: an iPhone in landscape and an
    /// iPad are wide, an iPad's narrow split-screen slot is not.
    static let wideMinWidth: CGFloat = 600

    /// The layout of a window `width` points wide (its full width, safe areas included) with the Tasks panel's stored
    /// view (`SidebarView.width`, `hidden`).
    static func of(width: CGFloat, panel: SidebarView) -> ShellLayout {
        guard width >= wideMinWidth else { return .tabs }
        return .split(panelWidth: panel.hidden ? nil : panelWidth(stored: panel.width, window: width))
    }

    /// The panel's widest width in a window `window` wide: the web's rule (at most `sidebarMaxWidth`, and the calendar
    /// keeps `calendarMinWidth`), never below the panel's minimum.
    static func panelMaxWidth(window: CGFloat) -> CGFloat {
        max(CGFloat(sidebarMinWidth), min(CGFloat(sidebarMaxWidth), window - CGFloat(calendarMinWidth)))
    }

    /// The panel's width: the stored one kept between its bounds.
    static func panelWidth(stored: Int, window: CGFloat) -> CGFloat {
        min(max(CGFloat(stored), CGFloat(sidebarMinWidth)), panelMaxWidth(window: window))
    }

    /// Dragged this far narrower than its minimum, the panel hides on the release (Android's `PANEL_HIDE_DP`).
    static let panelHideDistance: CGFloat = 96

    /// Where a drag of the panel's edge by `dx` (positive to the right) ends, from a panel `from` wide in a window
    /// `window` wide (Android's `panelDrop`). Pure: the live preview and the release both ask it.
    static func panelDrop(from: CGFloat, dx: CGFloat, window: CGFloat) -> PanelDrop {
        let proposed = from - dx
        if proposed < CGFloat(sidebarMinWidth) - panelHideDistance { return .hidden }
        let width = min(max(proposed.rounded(), CGFloat(sidebarMinWidth)), panelMaxWidth(window: window))
        return .shown(width: Int(width))
    }
}

/// What a drag of the panel's edge ends in.
enum PanelDrop: Equatable {
    /// The panel shows `width` points wide (within its bounds).
    case shown(width: Int)
    /// The panel hides (its stored width is kept for the next time it shows).
    case hidden
}

/// The bottom tab bar's inks (owner 2026-11-28: the selected tab is marked by the bar's own highlight behind it, not
/// by a colour of its own). The window's tint is the theme's `brand` (`ThemeState.apply`), which a tab bar would paint
/// its selected item with; the bar takes `selected` instead and each tab's content gets `content` back.
struct ShellTabInk: Equatable {
    /// The selected tab's icon and title: the text's ink, as the unselected tabs' (which the system mutes).
    let selected: RGBA
    /// The tint inside the tabs (toolbar buttons, links): the theme's highlight, as everywhere else.
    let content: RGBA

    /// The other tabs and ＋: the muted text ink.
    let unselected: RGBA
    /// The pill behind the selected tab: the theme's quiet fill (`secondary`, as a selected row).
    let selectedFill: RGBA

    init(_ colors: DopeColors) {
        selected = colors.foreground
        content = colors.brand
        unselected = colors.mutedForeground
        selectedFill = colors.secondary
    }
}

/// The shell's two screens laid out for `layout`: the tab bar's two tabs, or the calendar and the Tasks panel side by
/// side with a hairline between them (`ShellLayout.split`). `inset` reads the bottom safe-area inset of the content
/// (the tab bar and the home indicator, or the home indicator alone) for the snackbar.
struct ShellPanes<Calendar: View, Tasks: View>: View {
    let layout: ShellLayout
    @Binding var tab: ShellTab
    @Binding var inset: CGFloat
    /// The tab bar's ＋: a new task in the shown tab's context.
    let newTask: () -> Void
    /// A drag of the panel's edge ended (the wide layout): the new width, or hidden.
    var panelDropped: (PanelDrop) -> Void = { _ in }
    @ViewBuilder let calendar: () -> Calendar
    @ViewBuilder let tasks: () -> Tasks
    @Environment(\.dope) private var dope
    /// The panel edge's drag offset while a drag is under way (right positive).
    @State private var edgeDrag: CGFloat?
    @State private var window: CGFloat = 0

    var body: some View {
        switch layout {
        case .tabs:
            let ink = ShellTabInk(dope.colors)
            // Both screens stay alive (as a tab view keeps them): switching shows one and hides the other.
            ZStack {
                pane(calendar(), shown: tab == .calendar, ink: ink)
                pane(tasks(), shown: tab == .tasks, ink: ink)
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                ShellTabBar(tab: $tab, newTask: newTask)
            }
        case .split(let panelWidth):
            HStack(spacing: 0) {
                calendar()
                    .frame(maxWidth: .infinity)
                if let panelWidth {
                    dope.colors.border.color
                        .frame(width: 1)
                        .ignoresSafeArea()
                    tasks()
                        .frame(width: panelWidth)
                }
            }
            .background { InsetReader(inset: $inset) }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { window = $0 }
            .overlay(alignment: .topLeading) {
                if let panelWidth { edge(panelWidth: panelWidth) }
            }
        }
    }

    /// The grip on the hairline: dragged, it resizes the panel (a hidden one under its minimum by `panelHideDistance`).
    /// Only the preview line moves during the drag; the calendar is laid out once, on the release.
    private func edge(panelWidth: CGFloat) -> some View {
        let restX = window - panelWidth
        let previewX: CGFloat? = edgeDrag.map { dx in
            switch ShellLayout.panelDrop(from: panelWidth, dx: dx, window: window) {
            case .shown(let width): window - CGFloat(width)
            case .hidden: window
            }
        }
        return ZStack(alignment: .topLeading) {
            if let previewX {
                dope.colors.brand.color
                    .frame(width: 2)
                    .frame(maxHeight: .infinity)
                    .offset(x: previewX - 1)
                    // Vertically only: ignoring the horizontal safe area too moved the line's origin to the screen's
                    // edge, a landscape inset (the camera's side) left of the grip under the finger.
                    .ignoresSafeArea(edges: .vertical)
                    .allowsHitTesting(false)
            }
            Capsule()
                .fill(dope.colors.mutedForeground.color.opacity(edgeDrag == nil ? 0.45 : 0.8))
                .frame(width: 4, height: 36)
                .frame(width: 24, height: 72)
                .contentShape(Rectangle())
                .frame(maxHeight: .infinity)
                .offset(x: (previewX ?? restX) - 12)
                .gesture(
                    DragGesture(minimumDistance: 2, coordinateSpace: .global)
                        .onChanged { edgeDrag = $0.translation.width }
                        .onEnded { value in
                            edgeDrag = nil
                            panelDropped(ShellLayout.panelDrop(from: panelWidth, dx: value.translation.width, window: window))
                        }
                )
                .accessibilityElement()
                .accessibilityLabel(Text("Tasks panel width"))
                .accessibilityIdentifier("shell.panelEdge")
                .accessibilityAdjustableAction { direction in
                    let step: CGFloat = direction == .increment ? -40 : 40
                    panelDropped(ShellLayout.panelDrop(from: panelWidth, dx: step, window: window))
                }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func pane(_ content: some View, shown: Bool, ink: ShellTabInk) -> some View {
        content
            .tint(ink.content.color)
            .background { if shown { InsetReader(inset: $inset) } }
            .opacity(shown ? 1 : 0)
            .allowsHitTesting(shown)
            .accessibilityHidden(!shown)
    }
}

/// The shell's tab bar: one capsule centred at the bottom with Calendar, Tasks and ＋ (the thumb's reach). Its own, not
/// a system tab bar: ＋ is a button, never a tab — a system tab view shows a picked item's empty screen for a frame
/// before a selection binding can refuse it (a white flash, the owner's report), and its search role splits ＋ off to the
/// edge on iOS 26. The selected tab keeps the text's ink; only the pill behind it marks the selection.
struct ShellTabBar: View {
    @Binding var tab: ShellTab
    let newTask: () -> Void
    @Environment(\.dope) private var dope

    var body: some View {
        let ink = ShellTabInk(dope.colors)
        HStack(spacing: 0) {
            item(.calendar, title: Text("Calendar"), icon: .calendar, id: "tab.calendar", ink: ink)
            item(.tasks, title: Text("Tasks"), icon: .checkSquare, id: "tab.tasks", ink: ink)
            button(title: Text("New task"), icon: .plus, ink: ink, action: newTask)
                .accessibilityIdentifier("shell.newTask")
        }
        .padding(4)
        .modifier(BarSurface())
        .padding(.bottom, 4)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("shell.tabBar")
    }

    private func item(_ value: ShellTab, title: Text, icon: DopeIcon, id: String, ink: ShellTabInk) -> some View {
        let selected = tab == value
        return button(title: title, icon: icon, ink: ink, selected: selected) {
            let step = ShellBarItem.pick(ShellBarItem(value), shown: tab)
            tab = step.tab
        }
        .accessibilityIdentifier(id)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func button(
        title: Text, icon: DopeIcon, ink: ShellTabInk, selected: Bool = false, action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            VStack(spacing: 2) {
                Image(uiImage: icon.image())
                    .renderingMode(.template)
                title
                    .font(.system(size: 11, weight: .medium))
                    .lineLimit(1)
            }
            .foregroundStyle(selected ? ink.selected.color : ink.unselected.color)
            .frame(width: 78, height: 50)
            .background {
                if selected { Capsule().fill(ink.selectedFill.color) }
            }
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
    }
}

/// The bar's surface: the system's glass on iOS 26, a material below.
private struct BarSurface: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.glassEffect(.regular.interactive(), in: Capsule())
        } else {
            content
                .background(.regularMaterial, in: Capsule())
                .shadow(color: .black.opacity(0.12), radius: 12, y: 4)
        }
    }
}

/// An item of the tab bar: the two tabs and ＋.
enum ShellBarItem: Hashable {
    case calendar, tasks, newTask

    init(_ tab: ShellTab) {
        self = tab == .calendar ? .calendar : .tasks
    }

    /// A pick on the bar: a tab shows itself; ＋ keeps the shown tab and asks for a new task.
    static func pick(_ item: ShellBarItem, shown: ShellTab) -> (tab: ShellTab, newTask: Bool) {
        switch item {
        case .calendar: (.calendar, false)
        case .tasks: (.tasks, false)
        case .newTask: (shown, true)
        }
    }
}

/// Reads a pane's bottom safe-area inset for the root's snackbar.
private struct InsetReader: View {
    @Binding var inset: CGFloat

    var body: some View {
        Color.clear
            .onGeometryChange(for: CGFloat.self) { $0.safeAreaInsets.bottom } action: { inset = $0 }
    }
}
