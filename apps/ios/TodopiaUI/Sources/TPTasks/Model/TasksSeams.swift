// What the Tasks screen asks of the shell besides commands (Android's TasksActions navigation half, TasksHost.kt of the
// app): opening the editor, the calendar placement, the other screens, and the device state the commands read.
public import TPCommands
public import TPModel

/// The shell's half of the Tasks screen. Every call comes on the main actor and returns at once; data changes never go
/// through here (they are commands the screen runs on `PlannerContext.run`).
public struct TasksSeams {
    /// A tap on a task: the editor (`occurrence` nil on this screen: a series row is the series).
    public var openTask: (_ id: String, _ occurrence: String?) -> Void
    /// "Schedule" (a row's left swipe and menu): the editor, for its date panel (Android's `scheduleTask`). The left
    /// swipe's "Today" is a command on the screen (Android's `placeOnCalendar` needs a calendar placing mode).
    public var schedule: (_ id: String) -> Void
    public var openSettings: () -> Void
    public var openSearch: () -> Void
    /// The device view state changed (grouping, collapsed keys, hide scheduled): store it on this device, and hand
    /// `hideScheduled` to the commands' environment (`CommandEnvironment.hideScheduled`).
    public var viewChanged: (SidebarView) -> Void
    /// The panel in view changed (lists, backlog, trash): the session's `panel`, which commands read (a task reopened in
    /// the backlog stays there; "hide completed" acts only while the lists are in view).
    public var panelChanged: (Panel) -> Void

    public init(
        openTask: @escaping (_ id: String, _ occurrence: String?) -> Void,
        schedule: @escaping (_ id: String) -> Void,
        openSettings: @escaping () -> Void,
        openSearch: @escaping () -> Void,
        viewChanged: @escaping (SidebarView) -> Void,
        panelChanged: @escaping (Panel) -> Void
    ) {
        self.openTask = openTask
        self.schedule = schedule
        self.openSettings = openSettings
        self.openSearch = openSearch
        self.viewChanged = viewChanged
        self.panelChanged = panelChanged
    }

    /// Does nothing: previews and tests that look at the screen without driving it.
    public static let none = TasksSeams(
        openTask: { _, _ in }, schedule: { _ in }, openSettings: {}, openSearch: {}, viewChanged: { _ in },
        panelChanged: { _ in }
    )
}
