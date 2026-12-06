// The shell's layout by the window's width (Android's ShellLayout.kt / PanelEdge.kt rules): the tabs on a narrow window,
// the calendar and the Tasks panel side by side on a wide one; the tab bar's inks from the theme's tokens.
import SwiftUI
import Testing
import TPDesign
import TPModel
import UIKit
@testable import TPAppShell

@MainActor
struct ShellLayoutTests {
    // An iPhone in portrait, in landscape and an iPad's widths.
    private let portrait: CGFloat = 440
    private let landscape: CGFloat = 956
    private let tablet: CGFloat = 1366

    @Test func aNarrowWindowShowsTheTabsAndAWideOneTheTwoPanes() {
        #expect(ShellLayout.of(width: portrait, panel: SidebarView()) == .tabs)
        #expect(ShellLayout.of(width: ShellLayout.wideMinWidth - 1, panel: SidebarView()) == .tabs)
        let atThreshold = ShellLayout.of(width: ShellLayout.wideMinWidth, panel: SidebarView())
        #expect(atThreshold != .tabs, "the threshold itself is wide")
        #expect(ShellLayout.of(width: landscape, panel: SidebarView()) == .split(panelWidth: CGFloat(sidebarDefaultWidth)))
        #expect(ShellLayout.of(width: tablet, panel: SidebarView()) == .split(panelWidth: CGFloat(sidebarDefaultWidth)))
    }

    @Test func aHiddenPanelLeavesTheCalendarAloneWithoutTabs() {
        #expect(ShellLayout.of(width: landscape, panel: SidebarView(hidden: true)) == .split(panelWidth: nil))
        #expect(ShellLayout.of(width: portrait, panel: SidebarView(hidden: true)) == .tabs, "a narrow window has no panel")
    }

    @Test func thePanelKeepsItsStoredWidthWithinItsBounds() {
        #expect(ShellLayout.panelWidth(stored: 400, window: landscape) == 400)
        #expect(ShellLayout.panelWidth(stored: 100, window: landscape) == CGFloat(sidebarMinWidth), "never narrower than its minimum")
        #expect(
            ShellLayout.panelWidth(stored: sidebarMaxWidth, window: 700) == 700 - CGFloat(calendarMinWidth),
            "the calendar keeps its room"
        )
        #expect(ShellLayout.panelMaxWidth(window: 2000) == CGFloat(sidebarMaxWidth), "never wider than its maximum")
        #expect(ShellLayout.panelMaxWidth(window: 600) == CGFloat(sidebarMinWidth), "a small window still has the minimum")
    }

    @Test func theSelectedTabKeepsTheTextsInkInEveryTheme() {
        for theme in ThemeID.allCases {
            let colors = theme.tokens.colors
            let ink = ShellTabInk(colors)
            #expect(ink.selected == colors.foreground, "\(theme): the highlight behind the tab marks it, not a colour")
            #expect(ink.content == colors.brand, "\(theme): the tabs' content keeps the theme's tint")
        }
    }

    @Test func aWideWindowShowsBothPanesSideBySideWithoutATabBar() throws {
        let frames = Frames()
        let host = Host(width: landscape, frames: frames, layout: ShellLayout.of(width: landscape, panel: SidebarView()))
        let calendar = try #require(frames.calendar)
        let tasks = try #require(frames.tasks)
        #expect(host.tabBars.isEmpty)
        #expect(tasks.minX >= calendar.maxX, "the Tasks panel is on the right of the calendar")
        #expect(abs(tasks.maxX - landscape) < 1, "the panel reaches the window's right edge")
        #expect(abs(tasks.width - CGFloat(sidebarDefaultWidth)) < 1)
    }

    @Test func aHiddenPanelGivesTheCalendarTheWholeWindow() throws {
        let frames = Frames()
        let host = Host(width: landscape, frames: frames, layout: .split(panelWidth: nil))
        let calendar = try #require(frames.calendar)
        #expect(frames.tasks == nil)
        #expect(host.tabBars.isEmpty)
        #expect(abs(calendar.width - landscape) < 1)
    }

    @Test func aNarrowWindowShowsOneTabAtATimeOverTheShellsBar() throws {
        let frames = Frames()
        let host = Host(width: portrait, frames: frames, layout: ShellLayout.of(width: portrait, panel: SidebarView()))
        let calendar = try #require(frames.calendar)
        #expect(abs(calendar.width - portrait) < 1, "the selected tab fills the window's width")
        #expect(host.tabBars.isEmpty, "the shell's own bar, not a system tab bar")
        #expect(calendar.maxY < Host.height - 40, "the bar keeps the bottom: the screen ends above it")
    }

    @Test func draggingThePanelsEdgeResizesItWithinItsBoundsAndFarRightHidesIt() {
        let window: CGFloat = 900 // the panel's widest: min(560, 900 - 360) = 540
        let min = CGFloat(sidebarMinWidth)
        #expect(ShellLayout.panelDrop(from: 320, dx: -100, window: window) == .shown(width: 420))
        #expect(ShellLayout.panelDrop(from: 320, dx: 60, window: window) == .shown(width: 260))
        #expect(ShellLayout.panelDrop(from: 320, dx: -400, window: window) == .shown(width: 540), "the calendar keeps its room")
        // Narrower than the minimum: held there, until far enough to hide.
        #expect(ShellLayout.panelDrop(from: 320, dx: 320 - min + 50, window: window) == .shown(width: Int(min)))
        #expect(ShellLayout.panelDrop(from: 320, dx: 320 - min + ShellLayout.panelHideDistance + 1, window: window) == .hidden)
    }

    @Test func newTaskOnTheBarKeepsTheShownTabAndAsksForATask() {
        #expect(ShellBarItem.pick(.newTask, shown: .calendar) == (.calendar, true))
        #expect(ShellBarItem.pick(.newTask, shown: .tasks) == (.tasks, true))
        #expect(ShellBarItem.pick(.tasks, shown: .calendar) == (.tasks, false))
        #expect(ShellBarItem.pick(.calendar, shown: .tasks) == (.calendar, false))
        #expect(ShellBarItem(.tasks) == .tasks)
    }
}

/// Where the two placeholder screens were laid out (window coordinates).
@MainActor
private final class Frames {
    var calendar: CGRect?
    var tasks: CGRect?
}

/// `ShellPanes` over two placeholders in a window `width` wide.
@MainActor
private final class Host {
    static let height: CGFloat = 430
    let window: UIWindow

    init(width: CGFloat, frames: Frames, layout: ShellLayout) {
        let panes = ShellPanes(layout: layout, tab: .constant(.calendar), inset: .constant(0), newTask: {}) {
            Placeholder { frames.calendar = $0 }
        } tasks: {
            Placeholder { frames.tasks = $0 }
        }
        let controller = UIHostingController(rootView: panes.dopeTheme(.light))
        window = UIWindow(frame: CGRect(x: 0, y: 0, width: width, height: Self.height))
        window.rootViewController = controller
        window.makeKeyAndVisible()
        controller.view.layoutIfNeeded()
        RunLoop.current.run(until: Date().addingTimeInterval(0.1))
        controller.view.layoutIfNeeded()
    }

    var tabBars: [UITabBar] { Self.collect(in: window) }


    private static func collect(in view: UIView) -> [UITabBar] {
        let own = (view as? UITabBar).map { [$0] } ?? []
        // A bar the system hides (no tabs shown) does not count.
        return (view.isHidden ? [] : own) + view.subviews.flatMap { collect(in: $0) }
    }
}

/// A screen that reports its frame while it is on screen.
private struct Placeholder: View {
    let report: (CGRect) -> Void

    var body: some View {
        Color.clear
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { report($0) }
    }
}
