// Port of the state half of apps/android/feature/account/src/main/kotlin/com/todopia/feature/account/Settings*.kt
// (SettingsScreen, SettingsAppearance, SettingsPreferences, SettingsReminders): what each row shows and what it runs.
// Every synced preference is read from the settings row through the store's revision and changed only by running its
// settings command (root invariants 2-4); a preference is no undo step (ADR 0011), which the commands already say.
import Foundation
import Observation
import TPCommands
import TPComponents
import TPCore
import TPDesign
import TPModel

/// A choice of a menu or a segmented control: the value it runs and the title it shows.
struct ChoiceOption<Value: Hashable>: Hashable, Identifiable {
    let value: Value
    let title: String
    var id: Value { value }
}

/// One theme's tile in the grid.
struct ThemeTile: Identifiable, Equatable {
    let theme: ThemeID
    let isMarked: Bool
    var id: ThemeID { theme }
    var title: String { theme.title }
}

/// One style of the App icon row: the icon it puts on the Home Screen for the chosen theme (`appIconName`).
struct AppIconTile: Identifiable, Equatable {
    let style: AppIconChoice
    /// The icon's name (`plastic-paper`, `standard`, ...); its picture is `appIconPreviewName(icon)`.
    let icon: String
    let title: String
    let isMarked: Bool
    var id: AppIconChoice { style }
}

/// The two ways the theme is chosen (`user_settings.theme` empty is Match system).
enum ThemeMode: Hashable {
    case matchSystem
    case single
}

/// The notification row's state: what it shows and what its button does.
enum NotificationRow: Equatable {
    /// "Allowed".
    case allowed
    /// "Allow": the system prompt, once.
    case allow
    /// Refused: the button opens the system's notification settings.
    case openSettings(URL)
    /// Refused, and the system gave no settings address: only the state is shown.
    case off
}

/// The settings screen's state over one signed-in session's planner. Main actor, like the store it reads.
///
/// Reads (`preferences`, `isLoaded`, the theme and reminder values) go through `revisions.settings`, so a view that reads
/// them recomputes when the settings row changes (a local change or a delta from another device), and only then.
/// While the row has not arrived (`isLoaded` is false) the values are their documented defaults and every control is
/// disabled (the commands are unavailable too).
@MainActor
@Observable
final class SettingsModel {
    @ObservationIgnored private let context: PlannerContext
    @ObservationIgnored private let notifications: any SettingsNotifications
    @ObservationIgnored private let systemIsDark: @MainActor () -> Bool
    @ObservationIgnored private let previewSound: @MainActor (Voice) -> Void

    /// - Parameters:
    ///   - systemIsDark: whether the system is in dark appearance now (the shell reads it from the window's trait
    ///     collection): it picks what a Single theme that is unknown to this build, or the switch to Single theme,
    ///     resolves to.
    ///   - previewSound: plays the voice a choice just made (the shown theme's own for Theme); Off plays nothing.
    init(
        context: PlannerContext,
        notifications: any SettingsNotifications,
        systemIsDark: @escaping @MainActor () -> Bool,
        previewSound: @escaping @MainActor (Voice) -> Void = { _ in }
    ) {
        self.context = context
        self.notifications = notifications
        self.systemIsDark = systemIsDark
        self.previewSound = previewSound
    }

    // MARK: Reading

    /// Whether the settings row has arrived (the first bootstrap delivers it).
    var isLoaded: Bool {
        _ = context.revisions.settings
        return context.reader.settings != nil
    }

    /// The user's preferences: the row's values, the device's locale defaults where it is silent.
    var preferences: Preferences {
        _ = context.revisions.settings
        return TPModel.preferences(context.reader.settings, locale)
    }

    private var locale: Locale { context.environment().locale }

    // MARK: Appearance

    /// The synced theme values, raw.
    var themeChoice: TPDesign.ThemeChoice {
        let t = preferences.theme
        return TPDesign.ThemeChoice(theme: t.theme, light: t.light, dark: t.dark)
    }

    var themeMode: ThemeMode { preferences.theme.theme.isEmpty ? .matchSystem : .single }

    /// The themes marked in the grid: the one on screen in Single theme, the light and the dark pick in Match system.
    var markedThemes: Set<ThemeID> {
        let choice = themeChoice
        if themeMode == .single { return [resolveTheme(choice, systemDark: systemIsDark())] }
        return [resolveTheme(choice, systemDark: false), resolveTheme(choice, systemDark: true)]
    }

    /// The catalogue's themes of one scheme, in the web's order, each with whether it is marked.
    func themeTiles(_ scheme: TPDesign.ThemeScheme) -> [ThemeTile] {
        let marked = markedThemes
        return ThemeID.allCases.filter { $0.scheme == scheme }.map { ThemeTile(theme: $0, isMarked: marked.contains($0)) }
    }

    /// Single theme keeps what is on screen; Match system keeps its picks.
    func setThemeMode(_ mode: ThemeMode) {
        guard mode != themeMode else { return }
        switch mode {
        case .single: context.run(SettingsCommands.theme, resolveTheme(themeChoice, systemDark: systemIsDark()).id)
        case .matchSystem: context.run(SettingsCommands.themeMatchSystem, ())
        }
    }

    /// A tile: the Single theme, or Match system's pick for the tile's scheme.
    func chooseTheme(_ theme: ThemeID) {
        if themeMode == .single {
            context.run(SettingsCommands.theme, theme.id)
        } else if theme.scheme == .light {
            context.run(SettingsCommands.themeLight, theme.id)
        } else {
            context.run(SettingsCommands.themeDark, theme.id)
        }
    }

    // MARK: App icon

    /// Plastic, Realistic and Standard, each with the icon it gives the chosen theme (the Single theme, or Match system's
    /// light pick), the stored style marked.
    var appIconTiles: [AppIconTile] {
        let p = preferences
        let titles: [(AppIconChoice, String)] = [
            (.plastic, SettingsStrings.appIconPlastic),
            (.realistic, SettingsStrings.appIconRealistic),
            (.standard, SettingsStrings.appIconStandard),
        ]
        return titles.map { style, title in
            AppIconTile(
                style: style,
                icon: appIconName(style: style, theme: p.theme.theme, themeLight: p.theme.light),
                title: title,
                isMarked: p.appIcon == style
            )
        }
    }

    /// The shell changes the Home Screen icon once the row has it (iOS shows its own alert).
    func setAppIcon(_ style: AppIconChoice) { context.run(SettingsCommands.appIcon, style) }

    // MARK: Calendar

    /// 0 follows the device (the row's raw value), 1 Monday ... 7 Sunday.
    var weekStart: Int {
        _ = context.revisions.settings
        return Int(context.reader.settings?.weekStart ?? 0)
    }

    var weekStartOptions: [ChoiceOption<Int>] {
        let names = weekdayNames(locale)
        return (0...7).map { day in
            ChoiceOption(value: day, title: day == 0 ? SettingsStrings.deviceDefault : names[day % 7])
        }
    }

    func setWeekStart(_ day: Int) { context.run(SettingsCommands.weekStart, day) }

    var timeFormatOptions: [ChoiceOption<TimeFormatChoice>] {
        [
            ChoiceOption(value: .locale, title: SettingsStrings.deviceDefault),
            ChoiceOption(value: .h24, title: SettingsStrings.time24h),
            ChoiceOption(value: .h12, title: SettingsStrings.time12h),
        ]
    }

    func setTimeFormat(_ choice: TimeFormatChoice) { context.run(SettingsCommands.timeFormat, choice) }

    /// The menu's durations; a stored one outside the list shows too (the command accepts any valid one).
    var durationOptions: [ChoiceOption<Int>] {
        let stored = preferences.defaultDurationMin
        return Set([15, 30, 45, 60, 90, 120, stored]).sorted().map { ChoiceOption(value: $0, title: Self.durationText($0)) }
    }

    func setDefaultDuration(_ minutes: Int) { context.run(SettingsCommands.defaultDuration, minutes) }

    /// `15 min`, `1 h`, `1 h 30 min` (the web's `durationLabel`).
    static func durationText(_ minutes: Int) -> String {
        let h = minutes / 60
        let m = minutes % 60
        if h == 0 { return SettingsStrings.durationMin(m) }
        return m == 0 ? SettingsStrings.durationHours(h) : SettingsStrings.durationHoursMin(h, m)
    }

    func setHighlightWeekends(_ on: Bool) {
        if on != preferences.highlightWeekends { context.run(SettingsCommands.toggleWeekends, ()) }
    }

    var dayProgressOptions: [ChoiceOption<Bool>] {
        [
            ChoiceOption(value: false, title: SettingsStrings.dayProgressAll),
            ChoiceOption(value: true, title: SettingsStrings.dayProgressToday),
        ]
    }

    func setDayProgressTodayOnly(_ todayOnly: Bool) { context.run(SettingsCommands.dayProgressDays, todayOnly) }

    // MARK: Hide the night (spec 2026-11-30 §7)

    /// A From / To that broke the range rule (1-18 hours, start ≠ end): refused with the rule's text, nothing saved;
    /// cleared by the next valid choice.
    var nightRefused = false

    func setNightHidden(_ on: Bool) {
        if on != preferences.night.hidden { context.run(SettingsCommands.toggleNight, ()) }
    }

    /// The menus' times: every quarter hour of the day, on the device's clock.
    var nightTimeOptions: [ChoiceOption<Int>] {
        let hour12 = preferences.hour12
        return stride(from: 0, to: 1440, by: nightStep).map { ChoiceOption(value: $0, title: formatTime($0, hour12: hour12)) }
    }

    func setNightStart(_ minute: Int) { setNightHours(start: minute, end: preferences.night.end) }

    func setNightEnd(_ minute: Int) { setNightHours(start: preferences.night.start, end: minute) }

    private func setNightHours(start: Int, end: Int) {
        guard validNight(start: start, end: end) else {
            nightRefused = true
            return
        }
        nightRefused = false
        context.run(SettingsCommands.nightHours, NightHours(start: start, end: end))
    }

    // MARK: Tasks

    func setHideCompleted(_ on: Bool) {
        if on != preferences.hideCompleted { context.run(SettingsCommands.toggleCompleted, ()) }
    }

    func setHideCompletedSubtasks(_ on: Bool) {
        if on != preferences.hideCompletedSubtasks { context.run(SettingsCommands.toggleCompletedSubtasks, ()) }
    }

    func setHideNotes(_ on: Bool) {
        if on != preferences.hideNotes { context.run(SettingsCommands.toggleNotes, ()) }
    }

    func setTitleCase(_ on: Bool) { context.run(SettingsCommands.titleCase, on) }

    var sidebarCoversOptions: [ChoiceOption<SidebarCoversChoice>] {
        [
            ChoiceOption(value: .photo, title: SettingsStrings.coversPhoto),
            ChoiceOption(value: .thumbnail, title: SettingsStrings.coversThumbnail),
        ]
    }

    func setSidebarCovers(_ choice: SidebarCoversChoice) { context.run(SettingsCommands.sidebarCovers, choice) }

    // MARK: Completion

    /// The theme on screen (its voice and moment are a completion's).
    var shownTheme: ThemeID { resolveTheme(themeChoice, systemDark: systemIsDark()) }

    /// Bubble, Glass and Off; while the shown theme has its own voice (every theme but the Defaults), Theme and Off: the
    /// theme's voice replaces Bubble and Glass (the web's rule, `cueSound`), so offering them would be a choice that
    /// changes nothing. Theme keeps the stored Bubble or Glass (Bubble after Off); no proto value is added.
    var soundOptions: [ChoiceOption<CompletionSoundChoice>] {
        guard shownTheme.voice != nil else {
            return [
                ChoiceOption(value: .bubble, title: SettingsStrings.soundBubble),
                ChoiceOption(value: .glass, title: SettingsStrings.soundGlass),
                ChoiceOption(value: .off, title: SettingsStrings.soundOff),
            ]
        }
        let stored = preferences.completionSound
        return [
            ChoiceOption(value: stored == .off ? .bubble : stored, title: SettingsStrings.soundTheme),
            ChoiceOption(value: .off, title: SettingsStrings.soundOff),
        ]
    }

    /// The row's hint: under a theme with its own voice it names the theme whose sound Theme plays.
    var soundHint: String {
        let theme = shownTheme
        return theme.voice == nil ? SettingsStrings.soundHint : SettingsStrings.soundThemeHint(theme.title)
    }

    /// Saves the sound and plays what a completion will play now, even for the current choice (the command says so;
    /// Off is silent): under a theme with its own voice, that voice.
    func setCompletionSound(_ choice: CompletionSoundChoice) {
        let played: CompletionSoundChoice? =
            switch context.run(SettingsCommands.completionSound, choice) {
            case .ran(.previewSound(let sound)?): sound
            case .effect(.previewSound(let sound)): sound
            default: nil
            }
        if let played, let voice = completionVoice(played, theme: shownTheme) { previewSound(voice) }
    }

    func setCelebrations(_ on: Bool) { context.run(SettingsCommands.celebrations, on) }

    /// The weekly report e-mail; the row stores the inverse, `weekly_report_off`.
    func setWeeklyReport(_ on: Bool) { context.run(SettingsCommands.weeklyReport, on) }

    /// Completing a task moves it to today (owner 2026-12-11); the row stores the inverse, `done_keeps_date`.
    func setMoveDoneToToday(_ on: Bool) { context.run(SettingsCommands.moveDoneToToday, on) }

    // MARK: Reminders

    var notificationRow: NotificationRow {
        switch notifications.state {
        case .authorized: .allowed
        case .notDetermined: .allow
        case .denied: notifications.systemSettingsURL.map(NotificationRow.openSettings) ?? .off
        }
    }

    var notificationsDenied: Bool { notifications.state == .denied }

    func refreshNotifications() async { await notifications.refresh() }

    /// "Allow": the system prompt (shown once; a standing answer shows nothing).
    func allowNotifications() async { await notifications.request() }

    /// The user's default reminders of one kind, canonical.
    func defaultReminders(_ kind: ReminderKind) -> [Reminder] {
        _ = context.revisions.settings
        return reminderDefaults(context.reader.settings).of(kind)
    }

    /// The presets not yet in the list (nothing once the list is full), nearest first.
    func addableReminders(_ kind: ReminderKind) -> [Reminder] {
        let list = defaultReminders(kind)
        guard list.count < maxReminders else { return [] }
        return presets(kind).filter { p in !list.contains { $0.code == p.code } }
    }

    func reminderLabel(_ reminder: Reminder) -> String {
        ReminderLabels.label(reminder, hour12: preferences.hour12)
    }

    /// Adds a preset to the kind's defaults. A default added before the user was ever asked asks for notifications in
    /// the same tap (the web's R21); the list is already updated while the system prompt shows.
    func addDefaultReminder(_ kind: ReminderKind, _ reminder: Reminder) async {
        let list = defaultReminders(kind)
        guard let next = canonical(list + [reminder]), next.count > list.count else { return }
        context.run(SettingsCommands.defaultReminders, DefaultReminders(kind, next, quiet: true))
        if notifications.state == .notDetermined { await notifications.request() }
    }

    func removeDefaultReminder(_ kind: ReminderKind, _ reminder: Reminder) {
        let list = defaultReminders(kind)
        guard list.contains(reminder), let next = canonical(list.filter { $0 != reminder }) else { return }
        context.run(SettingsCommands.defaultReminders, DefaultReminders(kind, next, quiet: true))
    }

    /// The zone all-day reminders fire on, as stored; empty until set.
    var storedZone: String { preferences.timezone }

    /// The device's zone, offered as the all-day zone while it differs from the stored one.
    var deviceZone: String { context.zone.identifier }

    var canUseDeviceZone: Bool {
        _ = context.revisions.settings
        return storedZone != deviceZone && context.available(SettingsCommands.timeZone, deviceZone)
    }

    func useDeviceZone() { context.run(SettingsCommands.timeZone, deviceZone) }
}

/// A weekday's full name in the locale, standalone, Sunday first (Foundation's order).
nonisolated func weekdayNames(_ locale: Locale) -> [String] {
    let formatter = DateFormatter()
    formatter.locale = locale
    return formatter.standaloneWeekdaySymbols
}
