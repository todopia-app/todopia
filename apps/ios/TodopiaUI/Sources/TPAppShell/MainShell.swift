// The signed-in shell (spec §7.2; the iOS idiom of Android's MainShell.kt, ShellLayout.kt, CalendarHost.kt,
// TasksHost.kt, EditorHost.kt and Overlays.kt): on a narrow window a tab bar with Calendar (home) and Tasks, on a wide one
// (≥ 600 points: an iPhone in landscape, an iPad) the calendar and the Tasks panel side by side (`ShellLayout`, the
// calendar's top bar then also has the panel's show / hide and the panel no search nor ＋); each tab's top bar has search
// (⌘F) and ＋; the Calendar's also the month of the visible days, the Day / 3 days / Week switch and Today; Settings is
// pushed on the Tasks tab; search is a sheet over both tabs; the task editor is a sheet above everything (over the search
// sheet while it is up); the undo surface (the snackbar above the tab bar, ⌘Z / ⇧⌘Z, shake) over both tabs.
import SwiftUI
import TPAccount
import TPCalendar
import TPComponents
import TPCore
import TPDesign
import TPEditor
import TPSearchUI
import TPTasks

struct MainShell: View {
    let shell: AppShell
    @Environment(\.dope) private var dope

    var body: some View {
        if let session = shell.session, let screens = session.screens {
            SignedInShell(shell: shell, session: session, screens: screens)
                .id(ObjectIdentifier(session)) // another account's session is a fresh shell (tabs, sheets, state)
        } else {
            // Signed in, but the session could not open yet (its database locked before the first unlock).
            dope.colors.background.color.ignoresSafeArea()
        }
    }
}

private struct SignedInShell: View {
    let shell: AppShell
    let session: PlannerSession
    let screens: SessionScreens
    @Bindable private var router: ShellRouter
    /// The panes' bottom inset (the tab bar and the home indicator, or the indicator alone): the snackbar sits above.
    @State private var tabInset: CGFloat = 0

    init(shell: AppShell, session: PlannerSession, screens: SessionScreens) {
        self.shell = shell
        self.session = session
        self.screens = screens
        router = shell.router
    }

    var body: some View {
        GeometryReader { proxy in
            // The window's full width (safe areas included): Android's window width in dp.
            let width = proxy.size.width + proxy.safeAreaInsets.leading + proxy.safeAreaInsets.trailing
            panes(ShellLayout.of(width: width, panel: router.sidebarView))
        }
        .undoSurface(session.commands, bottomInset: tabInset)
        .modifier(EditorPresenter(shell: shell, session: session, active: !router.searching))
        .sheet(isPresented: $router.searching) {
            SearchScreen(model: screens.search)
                .modifier(EditorPresenter(shell: shell, session: session, active: router.searching))
                .presentationDetents([.large])
        }
        .environment(\.coverImages, shell.covers)
        // Reminders matter: the notification prompt once, when this screen first shows with the store hydrated (never
        // again once answered or asked; TPReminders' `askAtStart`).
        .task(id: session.isHydrated) {
            guard session.isHydrated, let reminders = session.reminders else { return }
            await reminders.askAtStart(defaults: shell.env.defaults)
        }
        // The voice of the theme on screen is ready before its first completion (rendered, or its clips decoded).
        .task(id: VoiceKey(theme: shell.theme.resolved, hydrated: session.isHydrated)) {
            if session.isHydrated { shell.prepareCompletionVoice(session) }
        }
        // A task link (a widget, a notification's tap) opens the editor once the task can be in the store.
        .onChange(of: LinkKey(link: router.pendingLink, hydrated: session.isHydrated), initial: true) { _, key in
            guard key.hydrated, case .task(let id, let occurrence)? = key.link else { return }
            router.consume()
            router.openEditor(.task(id: id, occurrence: occurrence))
        }
    }

    /// The calendar and the Tasks screen as tabs (narrow) or side by side (wide: the panel's own toolbar has no search
    /// nor ＋, the calendar's has them and the panel's show / hide, as on Android).
    private func panes(_ layout: ShellLayout) -> some View {
        let wide = layout != .tabs
        let shell = shell
        let router = router
        return ShellPanes(layout: layout, tab: $router.tab, inset: $tabInset, newTask: {
            shell.requestNewTask(
                router.tab == .calendar
                    ? .calendar(day: router.calendarView.firstDay ?? localToday()) : .tasks(listID: nil)
            )
        }, panelDropped: { drop in
            var view = router.sidebarView
            switch drop {
            case .shown(let width):
                view.width = width
                view.hidden = false
            case .hidden:
                view.hidden = true
            }
            router.setSidebarView(view)
        }) {
            NavigationStack {
                CalendarTab(shell: shell, session: session, screens: screens, panel: wide ? panelToggle : nil)
            }
        } tasks: {
            NavigationStack(path: $router.tasksPath) {
                TasksScreen(model: screens.tasks)
                    .toolbar {
                        if !wide { ShellToolbar(shell: shell, newTask: false) { .tasks(listID: nil) } }
                    }
                    .navigationDestination(for: ShellPage.self) { page in
                        switch page {
                        case .settings: SettingsPage(shell: shell, session: session, screens: screens)
                        }
                    }
            }
        }
    }

    /// The wide layout's panel button: shows or hides the Tasks panel (stored per device in `SidebarView.hidden`).
    private var panelToggle: PanelToggle {
        let router = router
        return PanelToggle(hidden: router.sidebarView.hidden) {
            var view = router.sidebarView
            view.hidden.toggle()
            router.setSidebarView(view)
        }
    }
}

/// The calendar's top-bar button that shows or hides the Tasks panel in the wide layout.
struct PanelToggle {
    let hidden: Bool
    let toggle: () -> Void
}

private struct VoiceKey: Equatable {
    let theme: ThemeID
    let hydrated: Bool
}

private struct LinkKey: Equatable {
    let link: DeepLink?
    let hydrated: Bool
}

/// The task editor as a sheet over `content` while `active` (the root while no search sheet is up, the search sheet
/// while it is), re-targeted in place when the router's target changes (Android's EditorHost.kt).
private struct EditorPresenter: ViewModifier {
    let shell: AppShell
    let session: PlannerSession
    let active: Bool
    /// The target shown while the sheet goes away (the router's is nil by then).
    @State private var shown: EditorTarget?

    func body(content: Content) -> some View {
        let router = shell.router
        content
            .sheet(isPresented: Binding(
                get: { active && router.editor != nil },
                set: { up in if !up, active { router.closeEditor() } }
            )) {
                if let target = router.editor ?? shown {
                    TaskEditor(context: session.planner, target: target, actions: actions)
                        .environment(\.coverImages, shell.covers) // a sheet does not inherit the presenter's environment
                        // The step's notice with Undo shows over the sheet too (the root's is under it).
                        .overlay(alignment: .bottom) {
                            SnackbarHost(state: session.commands.snackbar)
                                .padding(.bottom, DopeMetrics.touchTarget + 16)
                        }
                }
            }
            .onChange(of: router.editor, initial: true) { _, target in
                if let target { shown = target }
            }
    }

    private var actions: EditorActions {
        let router = shell.router
        let shell = shell
        return EditorActions(
            close: { router.closeEditor() },
            openTask: { id, occurrence in router.openEditor(.task(id: id, occurrence: occurrence)) },
            // The session's CommandHost already says every step with Undo (its step listener sees the editor's
            // commands too): reporting it here again would show the notice twice.
            reported: { _ in },
            requestReminderPermission: { [weak session] in
                guard let reminders = session?.reminders else { return }
                Task { _ = await reminders.requestPermission() }
            },
            showInCalendar: { id, occurrence in shell.showInCalendar(taskId: id, occurrence: occurrence) },
            // While a field of the editor has the keyboard, ⌘Z / ⇧⌘Z are its typing undo, not the last command's.
            editingChanged: { [weak session] editing in session?.commands.suspendsUndoKeys = editing }
        )
    }
}

/// The top bar's actions of every tab: search, and ＋ where there is no tab bar (the wide layout).
private struct ShellToolbar: ToolbarContent {
    let shell: AppShell
    let newTask: Bool
    let context: () -> NewTaskContext

    var body: some ToolbarContent {
        ToolbarItemGroup(placement: .topBarTrailing) {
            Button {
                shell.router.searching = true
            } label: {
                Image(uiImage: DopeIcon.search.image())
            }
            .accessibilityLabel(Text("Search"))
            .accessibilityIdentifier("shell.search")
            .keyboardShortcut("f", modifiers: .command)

            if newTask {
                Button {
                    shell.requestNewTask(context())
                } label: {
                    Image(uiImage: DopeIcon.plus.image())
                }
                .accessibilityLabel(Text("New task"))
                .accessibilityIdentifier("shell.newTask")
            }
        }
    }
}

/// Calendar: the UIKit grid over the store (`CalendarFeature`'s snapshot of the visible days and a week each side),
/// its callbacks as commands and the editor (`CalendarHost`), the view state per device, the theme's style.
private struct CalendarTab: View {
    let shell: AppShell
    let session: PlannerSession
    let screens: SessionScreens
    /// The wide layout's panel button (nil in the tabs).
    let panel: PanelToggle?
    @State private var visible: ClosedRange<EpochDay>?
    /// Today, read each minute: a midnight that leaves the shown days behind brings Today in.
    @State private var today = localToday()
    /// The ribbon's rests so far: a new rest packs the header's lanes afresh.
    @State private var rest = 0
    @Environment(\.dope) private var dope

    /// Days built beyond the visible ones on each side (a swipe shows its next page from the snapshot at hand).
    private static let margin = 7

    var body: some View {
        let router = shell.router
        TimelineView(.everyMinute) { context in
            grid(now: context.date)
        }
        .ignoresSafeArea(.container, edges: .bottom)
        .background(dope.colors.background.color)
        .task {
            while !Task.isCancelled {
                today = localToday()
                do { try await Task.sleep(for: .seconds(60)) } catch { return }
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                // The month of the visible days; a tap picks the span (Day, 3 days, Week).
                Menu {
                    Picker(selection: Binding(get: { router.calendarView.span }, set: { router.setCalendarSpan($0) })) {
                        ForEach(CalendarSpan.all, id: \.days) { Text(verbatim: $0.title).tag($0.days) }
                    } label: {
                        Text("View")
                    }
                } label: {
                    HStack(spacing: 4) {
                        Text(verbatim: month)
                            .dopeText(\.title)
                            .dopeInk(\.foreground)
                            .lineLimit(1)
                            .fixedSize()
                        Icon(.chevronDown, size: DopeMetrics.inlineIconSize)
                            .dopeInk(\.mutedForeground)
                    }
                }
                .accessibilityLabel(Text(verbatim: month))
                .accessibilityValue(Text(verbatim: CalendarSpan.title(router.calendarView.span)))
                .accessibilityIdentifier("calendar.span")
            }
            // Today shows only while today is off screen (the way back); with today in view it is not there at all.
            if isTodayAway(today: today, visible: visible) {
                ToolbarItem(placement: .topBarTrailing) {
                    TodayButton { router.show(day: localToday()) }
                }
            }
            // ＋ is the tab bar's in the tabs; the wide layout has no tab bar and keeps it here.
            ShellToolbar(shell: shell, newTask: panel != nil) {
                .calendar(day: visible?.lowerBound ?? localToday())
            }
            if let panel {
                ToolbarItem(placement: .topBarTrailing) {
                    // The panel's own picture: its pane filled while it shows, empty while hidden (Android).
                    Button(action: panel.toggle) {
                        Image(uiImage: (panel.hidden ? DopeIcon.sidebar : DopeIcon.sidebarOpen).image())
                    }
                    .accessibilityLabel(panel.hidden ? Text("Show tasks panel") : Text("Hide tasks panel"))
                    .accessibilityIdentifier("shell.panel")
                }
            }
        }
    }

    private func grid(now: Date) -> some View {
        let router = shell.router
        let zone = TimeZone.current
        let today = localDay(now, zone)
        let first = visible?.lowerBound ?? router.calendarView.firstDay ?? today
        let last = visible?.upperBound ?? first + max(router.calendarView.span, 1) - 1
        // Read for observation: a change of any kind builds the snapshot again (a cover that finished loading changes
        // no snapshot: `coversRevision` below tells the grid).
        _ = session.revisions.any
        let snapshot = screens.calendar.snapshot(
            session.planner.reader,
            from: first - Self.margin,
            to: last + Self.margin,
            now: now,
            zone: zone,
            locale: .current,
            rest: rest
        )
        return CalendarGrid(
            snapshot: snapshot,
            style: screens.calendarStyle(shell.theme.resolved),
            viewState: router.calendarView,
            actions: screens.calendarHost.actions(
                visibleDaysChanged: { days in
                    visible = days
                    rest += 1
                },
                viewStateChanged: { view in router.setCalendarView(view) },
                // A drag's hold to open, its end, a reveal: the grid changed the night itself.
                nightOpenChanged: { open in router.calendarNightOpen = open },
                // A task carried in from the Tasks panel is drawn with the calendar's own look.
                look: { [session] id in
                    screens.calendar.look(session.planner.reader, id, now: now, zone: zone, locale: .current)
                }
            ),
            coverImage: { screens.coverImage($0) },
            coversRevision: screens.coversLoaded,
            // Side by side with the Tasks panel, a card or bar dragged onto it is handed over (task.unscheduleTo).
            dropZones: panel != nil ? screens.dropZones : nil,
            nightOpen: router.calendarNightOpen,
            reveal: router.calendarReveal
        )
    }

    private var month: String {
        guard let visible else { return "" }
        return formatMonthSpan(visible.lowerBound, visible.upperBound, Locale.current)
    }
}

/// The calendar's Today, shown only while today is off screen (`isTodayAway`): the way back, filled with the theme's
/// highlight (`brand`, its ink `brandForeground`) as the web's `.today-slot.away`.
private struct TodayButton: View {
    let action: () -> Void
    @Environment(\.dope) private var dope

    var body: some View {
        Button(action: action) {
            Text("Today")
                .foregroundStyle(dope.colors.brandForeground.color)
        }
        .modifier(TodayLight(brand: dope.colors.brand.color))
        .accessibilityIdentifier("calendar.today")
    }
}

/// Today's look: the system's prominent button tinted with the theme's highlight.
private struct TodayLight: ViewModifier {
    let brand: Color

    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.buttonStyle(.glassProminent).tint(brand)
        } else {
            content.buttonStyle(.borderedProminent).tint(brand)
        }
    }
}

/// The calendar's three spans (a phone in portrait shows a week as 3 days: `CalendarViewState.shownSpan`).
enum CalendarSpan {
    case day, three, week

    static let all: [CalendarSpan] = [.day, .three, .week]

    var days: Int {
        switch self {
        case .day: 1
        case .three: 3
        case .week: 7
        }
    }

    var title: String {
        switch self {
        case .day: String(localized: "Day")
        case .three: String(localized: "3 days")
        case .week: String(localized: "Week")
        }
    }

    /// The switch's label for a stored span (a span the app no longer offers reads as the nearest one).
    static func title(_ span: Int) -> String {
        (all.last { $0.days <= span } ?? .day).title
    }
}

/// Settings, pushed on the Tasks tab (from the Tasks screen's ⋯ menu).
private struct SettingsPage: View {
    let shell: AppShell
    let session: PlannerSession
    let screens: SessionScreens

    var body: some View {
        let engine = session.engine
        let theme = shell.theme
        SettingsView(
            context: session.planner,
            account: shell.account,
            pendingChanges: { engine.pending },
            notifications: screens.notifications,
            journal: shell.journal.map { $0 as any SettingsJournal } ?? NoJournal(),
            about: SettingsAbout(aiAssistants: URL(string: "https://todopia.app/ai")),
            systemIsDark: { theme.systemDark },
            previewSound: { [weak shell] voice in shell?.completionSound.preview(voice) }
        )
    }
}

/// Today in the device's zone, as an epoch day.
func localToday(now: Date = Date(), calendar: Calendar = .current) -> EpochDay {
    let c = calendar.dateComponents([.year, .month, .day], from: now)
    return epochDayOfCivil(c.year ?? 1970, c.month ?? 1, c.day ?? 1)
}

/// The minute of the day now in the device's zone.
func localMinute(now: Date = Date(), calendar: Calendar = .current) -> Int {
    let c = calendar.dateComponents([.hour, .minute], from: now)
    return (c.hour ?? 0) * 60 + (c.minute ?? 0)
}
