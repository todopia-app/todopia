// Port of apps/android/feature/account/src/main/res/values/strings_settings.xml, with the iOS wording where the platform
// differs (no exact alarms, no Quick Settings tile, the system's notification settings, widgets added from the Home
// Screen).
import Foundation

/// Every sentence of the settings screens. Keys of the app's string catalog, which comes later, with their English text
/// as the default: until then the default is shown. A key names its group; a value with a number takes it as an
/// interpolation (plural forms are the catalog's job: the defaults here are the English ones).
nonisolated enum SettingsStrings {
    // MARK: The page
    static var title: String { String(localized: "settings.title", defaultValue: "Settings") }
    static var loading: String {
        String(localized: "settings.loading", defaultValue: "Your preferences are still loading.")
    }

    // MARK: Appearance
    static var appearance: String { String(localized: "settings.appearance", defaultValue: "Appearance") }
    static var themeMode: String { String(localized: "settings.theme.mode", defaultValue: "Theme mode") }
    static var themeMatch: String { String(localized: "settings.theme.match", defaultValue: "Match system") }
    static var themeSingle: String { String(localized: "settings.theme.single", defaultValue: "Single theme") }
    static var themeMatchHint: String {
        String(
            localized: "settings.theme.matchHint",
            defaultValue: "Mark one light and one dark theme. Your system decides which one shows."
        )
    }
    static var themeLight: String { String(localized: "settings.theme.light", defaultValue: "Light") }
    static var themeDark: String { String(localized: "settings.theme.dark", defaultValue: "Dark") }
    static var appIcon: String { String(localized: "settings.appIcon", defaultValue: "App icon") }
    static var appIconHint: String {
        String(
            localized: "settings.appIcon.hint",
            defaultValue: "Your theme’s icon on the Home Screen (under Match system, the light one’s)."
        )
    }
    static var appIconPlastic: String { String(localized: "settings.appIcon.plastic", defaultValue: "Plastic") }
    static var appIconRealistic: String { String(localized: "settings.appIcon.realistic", defaultValue: "Realistic") }
    static var appIconStandard: String { String(localized: "settings.appIcon.standard", defaultValue: "Standard") }

    // MARK: Calendar
    static var calendar: String { String(localized: "settings.calendar", defaultValue: "Calendar") }
    static var weekStart: String { String(localized: "settings.weekStart", defaultValue: "Week starts on") }
    static var deviceDefault: String { String(localized: "settings.deviceDefault", defaultValue: "Device default") }
    static var timeFormat: String { String(localized: "settings.timeFormat", defaultValue: "Time format") }
    static var time24h: String { String(localized: "settings.timeFormat.24h", defaultValue: "24-hour") }
    static var time12h: String { String(localized: "settings.timeFormat.12h", defaultValue: "12-hour") }
    static var defaultDuration: String {
        String(localized: "settings.defaultDuration", defaultValue: "Default duration")
    }
    static var defaultDurationHint: String {
        String(localized: "settings.defaultDuration.hint", defaultValue: "For a new task with a time.")
    }
    static func durationMin(_ m: Int) -> String {
        String(localized: "settings.duration.min", defaultValue: "\(m) min")
    }
    static func durationHours(_ h: Int) -> String {
        String(localized: "settings.duration.h", defaultValue: "\(h) h")
    }
    static func durationHoursMin(_ h: Int, _ m: Int) -> String {
        String(localized: "settings.duration.hMin", defaultValue: "\(h) h \(m) min")
    }
    static var highlightWeekends: String {
        String(localized: "settings.highlightWeekends", defaultValue: "Highlight weekends")
    }
    static var dayProgress: String { String(localized: "settings.dayProgress", defaultValue: "Day progress") }
    static var hideNight: String { String(localized: "settings.hideNight", defaultValue: "Hide night hours") }
    static var hideNightHint: String {
        String(localized: "settings.hideNight.hint", defaultValue: "Folds the night into a thin strip on the calendar; tap it to open.")
    }
    static var nightFrom: String { String(localized: "settings.nightFrom", defaultValue: "From") }
    static var nightTo: String { String(localized: "settings.nightTo", defaultValue: "To") }
    static var nightRule: String {
        String(localized: "settings.nightRule", defaultValue: "The night is 1 to 18 hours long and ends at another time than it starts.")
    }
    static var dayProgressHint: String {
        String(localized: "settings.dayProgress.hint", defaultValue: "The ring by each date.")
    }
    static var dayProgressAll: String { String(localized: "settings.dayProgress.all", defaultValue: "Every day") }
    static var dayProgressToday: String {
        String(localized: "settings.dayProgress.today", defaultValue: "Today only")
    }

    // MARK: Tasks
    static var tasks: String { String(localized: "settings.tasks", defaultValue: "Tasks") }
    static var hideCompleted: String {
        String(localized: "settings.hideCompleted", defaultValue: "Hide completed tasks")
    }
    static var hideCompletedHint: String {
        String(localized: "settings.hideCompleted.hint", defaultValue: "No “Completed” block under each list.")
    }
    static var hideCompletedSubtasks: String {
        String(localized: "settings.hideCompletedSubtasks", defaultValue: "Hide completed subtasks")
    }
    static var hideCompletedSubtasksHint: String {
        String(
            localized: "settings.hideCompletedSubtasks.hint",
            defaultValue: "Shown, they stay under their parent, so its progress shows."
        )
    }
    static var hideNotes: String { String(localized: "settings.hideNotes", defaultValue: "Hide notes") }
    static var hideNotesHint: String {
        String(localized: "settings.hideNotes.hint", defaultValue: "Each with its subtree. Search still finds them.")
    }
    static var titleCase: String { String(localized: "settings.titleCase", defaultValue: "Title case") }
    static var titleCaseHint: String {
        String(
            localized: "settings.titleCase.hint",
            defaultValue: "Show task titles with every word capitalised. What you type is not changed."
        )
    }
    static var sidebarCovers: String {
        String(localized: "settings.sidebarCovers", defaultValue: "Photos in the task list")
    }
    static var sidebarCoversHint: String {
        String(localized: "settings.sidebarCovers.hint", defaultValue: "When a list or a task has a cover")
    }
    static var coversPhoto: String {
        String(localized: "settings.sidebarCovers.photo", defaultValue: "As the row’s background")
    }
    static var coversThumbnail: String {
        String(localized: "settings.sidebarCovers.thumbnail", defaultValue: "As a thumbnail")
    }

    // MARK: Completion
    static var completion: String { String(localized: "settings.completion", defaultValue: "Completion") }
    static var sound: String { String(localized: "settings.sound", defaultValue: "Completion sound") }
    static var soundHint: String {
        String(localized: "settings.sound.hint", defaultValue: "Played when you complete a task.")
    }
    static var soundBubble: String { String(localized: "settings.sound.bubble", defaultValue: "Bubble") }
    static var soundGlass: String { String(localized: "settings.sound.glass", defaultValue: "Glass") }
    static var soundOff: String { String(localized: "settings.sound.off", defaultValue: "Off") }
    /// The choice that plays the shown theme's own sound (it replaces Bubble and Glass while the theme is shown).
    static var soundTheme: String { String(localized: "settings.sound.theme", defaultValue: "Theme") }
    static func soundThemeHint(_ theme: String) -> String {
        String(
            localized: "settings.sound.theme.hint",
            defaultValue: "Played when you complete a task. Theme plays \(theme)'s own sound."
        )
    }
    static var celebrations: String { String(localized: "settings.celebrations", defaultValue: "Celebrations") }
    static var celebrationsHint: String {
        String(
            localized: "settings.celebrations.hint",
            defaultValue: "A fanfare when you close a day, progress rings on tasks with subtasks."
        )
    }
    static var moveDone: String {
        String(localized: "settings.moveDone", defaultValue: "Move completed tasks to today")
    }
    static var moveDoneHint: String {
        String(
            localized: "settings.moveDone.hint",
            defaultValue: "A task you complete moves to the day you complete it, keeping its time."
        )
    }

    // MARK: Reminders
    static var email: String { String(localized: "settings.email", defaultValue: "E-mail") }
    static var weeklyReport: String {
        String(localized: "settings.weeklyReport", defaultValue: "Weekly report e-mail")
    }
    static var weeklyReportHint: String {
        String(
            localized: "settings.weeklyReport.hint",
            defaultValue: "What you finished this week, once a week. The mail has an unsubscribe link."
        )
    }
    static var reminders: String { String(localized: "settings.reminders", defaultValue: "Reminders") }
    static var notifications: String { String(localized: "settings.notifications", defaultValue: "Notifications") }
    static var notificationsHint: String {
        String(localized: "settings.notifications.hint", defaultValue: "A notification for each reminder.")
    }
    static var notificationsDeniedHint: String {
        String(
            localized: "settings.notifications.deniedHint",
            defaultValue: "Turned off for todopia. Allow them in the system’s settings to get reminders."
        )
    }
    static var allowed: String { String(localized: "settings.allowed", defaultValue: "Allowed") }
    static var allow: String { String(localized: "settings.allow", defaultValue: "Allow") }
    static var on: String { String(localized: "settings.on", defaultValue: "On") }
    static var off: String { String(localized: "settings.off", defaultValue: "Off") }
    static var openSettings: String { String(localized: "settings.openSettings", defaultValue: "Open Settings") }
    static var allowNotificationsLabel: String {
        String(localized: "settings.notifications.allowLabel", defaultValue: "Allow notifications")
    }
    static var openNotificationSettingsLabel: String {
        String(localized: "settings.notifications.openLabel", defaultValue: "Open notification settings")
    }
    static var defaultReminders: String {
        String(localized: "settings.defaultReminders", defaultValue: "Default reminders")
    }
    static var remindersTimedShort: String {
        String(localized: "settings.reminders.timed.short", defaultValue: "Timed tasks")
    }
    static var remindersAllDayShort: String {
        String(localized: "settings.reminders.allDay.short", defaultValue: "All-day tasks")
    }
    static var remindersTimed: String {
        String(localized: "settings.reminders.timed", defaultValue: "Default reminders: timed tasks")
    }
    static var remindersAllDay: String {
        String(localized: "settings.reminders.allDay", defaultValue: "Default reminders: all-day tasks")
    }
    static var reminderNone: String { String(localized: "settings.reminder.none", defaultValue: "No reminder") }
    static var add: String { String(localized: "settings.add", defaultValue: "Add") }
    static func reminderAddTo(_ kind: String) -> String {
        String(localized: "settings.reminder.addTo", defaultValue: "Add reminder to \(kind)")
    }
    static func reminderRemove(_ label: String) -> String {
        String(localized: "settings.reminder.remove", defaultValue: "Remove \(label)")
    }
    static var reminderAtStart: String { String(localized: "settings.reminder.atStart", defaultValue: "At start") }
    static func reminderBefore(_ span: String) -> String {
        String(localized: "settings.reminder.before", defaultValue: "\(span) before")
    }
    static func nDays(_ n: Int) -> String {
        n == 1
            ? String(localized: "settings.nDays.one", defaultValue: "\(n) day")
            : String(localized: "settings.nDays.other", defaultValue: "\(n) days")
    }
    static func nHours(_ n: Int) -> String { String(localized: "settings.nHours", defaultValue: "\(n) h") }
    static func nMinutes(_ n: Int) -> String { String(localized: "settings.nMinutes", defaultValue: "\(n) min") }
    static var onTheDay: String { String(localized: "settings.onTheDay", defaultValue: "On the day") }
    static var theDayBefore: String { String(localized: "settings.theDayBefore", defaultValue: "The day before") }
    static func daysBefore(_ n: Int) -> String {
        n == 1
            ? String(localized: "settings.daysBefore.one", defaultValue: "\(n) day before")
            : String(localized: "settings.daysBefore.other", defaultValue: "\(n) days before")
    }
    static func weeksBefore(_ n: Int) -> String {
        n == 1
            ? String(localized: "settings.weeksBefore.one", defaultValue: "\(n) week before")
            : String(localized: "settings.weeksBefore.other", defaultValue: "\(n) weeks before")
    }
    static func reminderAtTime(_ day: String, _ time: String) -> String {
        String(localized: "settings.reminder.atTime", defaultValue: "\(day) · \(time)")
    }
    static var zone: String { String(localized: "settings.zone", defaultValue: "All-day reminders use") }
    static var zoneUnset: String { String(localized: "settings.zone.unset", defaultValue: "Not set yet") }
    static func zoneUse(_ id: String) -> String { String(localized: "settings.zone.use", defaultValue: "Use \(id)") }

    // MARK: Widgets and the lock screen
    static var widgets: String { String(localized: "settings.widgets", defaultValue: "Widgets and lock screen") }
    static var widgetsFootnote: String {
        String(
            localized: "settings.widgets.footnote",
            defaultValue: "iOS lets only you add a widget or a control. These are the steps."
        )
    }
    static var calendarWidget: String {
        String(localized: "settings.widgets.calendar", defaultValue: "Calendar widget")
    }
    static var calendarWidgetHow: String {
        String(
            localized: "settings.widgets.calendar.how",
            defaultValue: "Touch and hold the Home Screen, tap Edit, then Add Widget, and choose todopia, Calendar."
        )
    }
    static var agendaWidget: String { String(localized: "settings.widgets.agenda", defaultValue: "Agenda widget") }
    static var agendaWidgetHow: String {
        String(
            localized: "settings.widgets.agenda.how",
            defaultValue: "Touch and hold the Home Screen, tap Edit, then Add Widget, and choose todopia, Agenda."
        )
    }
    static var quickAddWidget: String {
        String(localized: "settings.widgets.quickAdd", defaultValue: "Quick add widget")
    }
    static var quickAddWidgetHow: String {
        String(
            localized: "settings.widgets.quickAdd.how",
            defaultValue: "Add it to the Home Screen like any widget. For the Lock Screen, touch and hold it, tap Customize, then Lock Screen, and add todopia, Quick add."
        )
    }
    static var controlCenter: String {
        String(localized: "settings.widgets.control", defaultValue: "New task control")
    }
    static var controlCenterHow: String {
        String(
            localized: "settings.widgets.control.how",
            defaultValue: "iOS 18 and later. Swipe down to open Control Center, touch and hold, tap Add a Control, and choose todopia, New task. In the system’s Settings, the Action button can run it too."
        )
    }
    static var siri: String { String(localized: "settings.widgets.siri", defaultValue: "Siri") }
    static var siriHow: String {
        String(localized: "settings.widgets.siri.how", defaultValue: "Say “Add a task in todopia”.")
    }

    // MARK: Account, about, journal
    static var account: String { String(localized: "settings.account", defaultValue: "Account") }
    static var about: String { String(localized: "settings.about", defaultValue: "About") }
    static var version: String { String(localized: "settings.version", defaultValue: "Version") }
    static var privacyPolicy: String { String(localized: "settings.privacyPolicy", defaultValue: "Privacy policy") }
    static var terms: String { String(localized: "settings.terms", defaultValue: "Terms of service") }
    static var errorJournal: String { String(localized: "settings.errorJournal", defaultValue: "Error journal") }
    static var journalEmpty: String {
        String(localized: "journal.empty", defaultValue: "No errors recorded on this device.")
    }
    static var journalCopyAll: String { String(localized: "journal.copyAll", defaultValue: "Copy all") }
    static var journalCopied: String { String(localized: "journal.copied", defaultValue: "Copied") }
    static var journalCopy: String { String(localized: "journal.copy", defaultValue: "Copy") }
    static var journalClear: String { String(localized: "journal.clear", defaultValue: "Clear") }
    static var journalClearTitle: String { String(localized: "journal.clear.title", defaultValue: "Clear the journal?") }
    static var journalClearBody: String {
        String(
            localized: "journal.clear.body",
            defaultValue: "Every recorded error on this device is deleted. This cannot be undone."
        )
    }
    static var journalCancel: String { String(localized: "journal.cancel", defaultValue: "Cancel") }
    static var journalCrash: String { String(localized: "journal.crash", defaultValue: "The app closed") }
    static func journalFailure(_ area: String) -> String {
        String(localized: "journal.failure", defaultValue: "Failed: \(area)")
    }
    static func journalCount(_ n: Int) -> String {
        n == 1
            ? String(localized: "journal.count.one", defaultValue: "\(n) entry")
            : String(localized: "journal.count.other", defaultValue: "\(n) entries")
    }
    static var journalEntry: String { String(localized: "journal.entry", defaultValue: "Entry") }
}
