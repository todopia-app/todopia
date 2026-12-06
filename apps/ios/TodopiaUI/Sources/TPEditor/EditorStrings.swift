// Port of apps/android/feature/editor/src/main/res/values/strings.xml (the editor's English strings).
import Foundation

/// Every sentence of the editor. Keys of the app's string catalog, which comes later, with their English text as the
/// default. A number before a noun is a plural (English: one / other). A task title, list or tag name is interpolated.
nonisolated enum EditorStrings {
    // MARK: The editor
    static var editorLabel: String { String(localized: "editor.label", defaultValue: "Task editor") }
    static var titleLabel: String { String(localized: "editor.title", defaultValue: "Task title") }
    static var titlePlaceholder: String { String(localized: "editor.title.placeholder", defaultValue: "Task name") }
    static var close: String { String(localized: "editor.close", defaultValue: "Close") }
    static var expand: String { String(localized: "editor.expand", defaultValue: "Expand") }
    static var collapse: String { String(localized: "editor.collapse", defaultValue: "Collapse") }
    static var more: String { String(localized: "editor.more", defaultValue: "More actions") }
    static var showInCalendar: String {
        String(localized: "editor.showInCalendar", defaultValue: "Show in the calendar")
    }
    static func occurrenceOn(_ day: String) -> String {
        String(localized: "editor.occurrenceOn", defaultValue: "Occurrence on \(day)")
    }
    static var cancel: String { String(localized: "editor.cancel", defaultValue: "Cancel") }
    static var done: String { String(localized: "editor.done", defaultValue: "Done") }
    static var clear: String { String(localized: "editor.clear", defaultValue: "Clear") }
    static func complete(_ name: String) -> String {
        String(localized: "editor.complete", defaultValue: "Complete \(name)")
    }
    static func completeOn(_ name: String, _ day: String) -> String {
        String(localized: "editor.completeOn", defaultValue: "Complete \(name) on \(day)")
    }
    static func reopen(_ name: String) -> String { String(localized: "editor.reopen", defaultValue: "Reopen \(name)") }
    static func uncomplete(_ name: String) -> String {
        String(localized: "editor.uncomplete", defaultValue: "Mark \(name) as not done")
    }
    static func priorityChip(_ name: String) -> String {
        String(localized: "editor.priority.chip", defaultValue: "Priority: \(name)")
    }
    static var priorityHigh: String { String(localized: "editor.priority.high", defaultValue: "High") }
    static var priorityMedium: String { String(localized: "editor.priority.medium", defaultValue: "Medium") }
    static var priorityLow: String { String(localized: "editor.priority.low", defaultValue: "Low") }
    static var priorityNone: String { String(localized: "editor.priority.none", defaultValue: "None") }
    static func scheduleChip(_ text: String) -> String {
        String(localized: "editor.schedule.chip", defaultValue: "Schedule: \(text)")
    }
    static func scheduleChipRepeats(_ text: String) -> String {
        String(localized: "editor.schedule.chip.repeats", defaultValue: ", repeats \(text)")
    }
    static func scheduleChipReminders(_ n: Int) -> String {
        n == 1
            ? String(localized: "editor.schedule.chip.reminders.one", defaultValue: "\(n) reminder")
            : String(localized: "editor.schedule.chip.reminders.other", defaultValue: "\(n) reminders")
    }
    static var yesterday: String { String(localized: "editor.schedule.yesterday", defaultValue: "Yesterday") }
    static var today: String { String(localized: "editor.schedule.today", defaultValue: "Today") }
    static var tomorrow: String { String(localized: "editor.schedule.tomorrow", defaultValue: "Tomorrow") }
    static var noDate: String { String(localized: "editor.schedule.noDate", defaultValue: "No date") }

    // MARK: Description and subtasks
    static var descriptionLabel: String { String(localized: "editor.description", defaultValue: "Description") }
    static var descriptionPlaceholder: String {
        String(localized: "editor.description.placeholder", defaultValue: "Add notes…")
    }
    static var descriptionTooLong: String {
        String(localized: "editor.description.tooLong", defaultValue: "Description is too long")
    }
    static var taskItem: String { String(localized: "editor.description.taskItem", defaultValue: "Checklist item") }
    static var collapseSection: String {
        String(localized: "editor.description.collapse", defaultValue: "Collapse section")
    }
    static var expandSection: String { String(localized: "editor.description.expand", defaultValue: "Expand section") }
    static var linkURL: String { String(localized: "editor.description.link.url", defaultValue: "URL") }
    static var linkText: String { String(localized: "editor.description.link.text", defaultValue: "Text") }
    static var linkSave: String { String(localized: "editor.description.link.save", defaultValue: "Save") }
    static var linkRemove: String { String(localized: "editor.description.link.remove", defaultValue: "Remove link") }
    static func checkItem(_ text: String) -> String {
        String(localized: "editor.description.checkItem", defaultValue: "Check \(text)")
    }
    static func uncheckItem(_ text: String) -> String {
        String(localized: "editor.description.uncheckItem", defaultValue: "Uncheck \(text)")
    }
    static var editDescription: String {
        String(localized: "editor.description.edit", defaultValue: "Edit description")
    }
    static func attachment(_ name: String) -> String {
        String(localized: "editor.description.attachment", defaultValue: "Attachment: \(name)")
    }
    static var formatHeading: String { String(localized: "editor.format.heading", defaultValue: "Heading") }
    static func formatHeadingLevel(_ n: Int) -> String {
        String(localized: "editor.format.headingLevel", defaultValue: "Heading \(n)")
    }
    static var formatBold: String { String(localized: "editor.format.bold", defaultValue: "Bold") }
    static var formatItalic: String { String(localized: "editor.format.italic", defaultValue: "Italic") }
    static var formatStrike: String { String(localized: "editor.format.strike", defaultValue: "Strikethrough") }
    static var formatChecklist: String { String(localized: "editor.format.checklist", defaultValue: "Checklist") }
    static var formatBullets: String { String(localized: "editor.format.bullets", defaultValue: "Bulleted list") }
    static var formatNumbers: String { String(localized: "editor.format.numbers", defaultValue: "Numbered list") }
    static var formatOutdent: String { String(localized: "editor.format.outdent", defaultValue: "Outdent") }
    static var formatIndent: String { String(localized: "editor.format.indent", defaultValue: "Indent") }
    static var formatQuote: String { String(localized: "editor.format.quote", defaultValue: "Quote") }
    static var formatCode: String { String(localized: "editor.format.code", defaultValue: "Code") }
    static var formatLink: String { String(localized: "editor.format.link", defaultValue: "Link") }
    /// The web's `/table` item (a 3 × 3 table with a header row).
    static var formatTable: String { String(localized: "editor.format.table", defaultValue: "Table") }
    static var subtasks: String { String(localized: "editor.subtasks", defaultValue: "Subtasks") }
    static var subtaskAdd: String { String(localized: "editor.subtasks.add", defaultValue: "Add subtask") }
    static func subtaskProgress(_ done: Int, _ total: Int) -> String {
        String(localized: "editor.subtasks.progress", defaultValue: "\(done)/\(total)")
    }
    static var untitled: String { String(localized: "editor.untitled", defaultValue: "Untitled task") }
    static var subtaskIndent: String { String(localized: "editor.subtasks.indent", defaultValue: "Make subtask") }
    static var subtaskOutdent: String { String(localized: "editor.subtasks.outdent", defaultValue: "Move out") }
    static var subtaskMoveUp: String { String(localized: "editor.subtasks.moveUp", defaultValue: "Move up") }
    static var subtaskMoveDown: String { String(localized: "editor.subtasks.moveDown", defaultValue: "Move down") }
    static var openTask: String { String(localized: "editor.subtasks.open", defaultValue: "Open") }

    // MARK: Footer
    static func listChip(_ name: String) -> String { String(localized: "editor.list.chip", defaultValue: "List: \(name)") }
    static var moveToList: String { String(localized: "editor.list.move", defaultValue: "Move to list") }
    static var tagAdd: String { String(localized: "editor.tag.add", defaultValue: "Add tag") }
    static var tagDone: String { String(localized: "editor.tag.done", defaultValue: "Close tags") }
    static var tagPlaceholder: String { String(localized: "editor.tag.placeholder", defaultValue: "Tag name") }
    static func tagRemove(_ name: String) -> String {
        String(localized: "editor.tag.remove", defaultValue: "Remove tag: \(name)")
    }
    static func tagCreate(_ name: String) -> String {
        String(localized: "editor.tag.create", defaultValue: "Create tag “\(name)”")
    }
    static var tagSpaces: String { String(localized: "editor.tag.spaces", defaultValue: "Tags cannot contain spaces") }
    static var tagTooLong: String { String(localized: "editor.tag.tooLong", defaultValue: "That tag name is too long") }

    // MARK: The ⋯ menu and the delete question
    static var wontDo: String { String(localized: "editor.action.wontDo", defaultValue: "Won't do") }
    static var reopenAction: String { String(localized: "editor.action.reopen", defaultValue: "Reopen") }
    static var skip: String { String(localized: "editor.action.skip", defaultValue: "Skip this occurrence") }
    static var detach: String {
        String(localized: "editor.action.detach", defaultValue: "Edit this occurrence separately")
    }
    static var unschedule: String { String(localized: "editor.action.unschedule", defaultValue: "Remove from calendar") }
    static var backlogIn: String { String(localized: "editor.action.backlogIn", defaultValue: "Move to backlog") }
    static var backlogOut: String { String(localized: "editor.action.backlogOut", defaultValue: "Move out of backlog") }
    static var toNote: String { String(localized: "editor.action.toNote", defaultValue: "Convert to note") }
    static var toTask: String { String(localized: "editor.action.toTask", defaultValue: "Convert to task") }
    static var delete: String { String(localized: "editor.action.delete", defaultValue: "Delete task") }
    static var removeCover: String { String(localized: "editor.action.removeCover", defaultValue: "Remove cover") }
    static var useListCover: String { String(localized: "editor.action.useListCover", defaultValue: "Use list cover") }
    static func deleteTitle(_ name: String) -> String {
        String(localized: "editor.delete.title", defaultValue: "Delete “\(name)”?")
    }
    static var deleteBody: String { String(localized: "editor.delete.body", defaultValue: "This task repeats.") }
    static var deleteThis: String { String(localized: "editor.delete.this", defaultValue: "Only this recurrence") }
    static var deleteFuture: String { String(localized: "editor.delete.future", defaultValue: "All future recurrences") }
    static var deleteUnfinished: String {
        String(localized: "editor.delete.unfinished", defaultValue: "All unfinished recurrences")
    }
    static var setCover: String { String(localized: "editor.action.setCover", defaultValue: "Set cover…") }
    static var changeCover: String { String(localized: "editor.action.changeCover", defaultValue: "Change cover…") }
    static var coverChange: String { String(localized: "editor.cover.change", defaultValue: "Change") }
    static var coverPhoto: String { String(localized: "editor.cover.photo", defaultValue: "Cover photo") }
    static func coverPhotoBy(_ name: String) -> String {
        String(localized: "editor.cover.photoBy", defaultValue: "Cover photo by \(name)")
    }
    static func coverCredit(_ name: String) -> String {
        String(localized: "editor.cover.credit", defaultValue: "Photo by \(name) on Unsplash")
    }

    // MARK: The date panel
    static var scheduleTitle: String { String(localized: "editor.panel.title", defaultValue: "Schedule") }
    static var scheduleRefused: String {
        String(localized: "editor.panel.refused", defaultValue: "Move the parent task out of the backlog first")
    }
    static var scheduleRepeatNote: String {
        String(localized: "editor.panel.repeatNote", defaultValue: "Removing the date stops the repeat.")
    }
    static var quickToday: String { String(localized: "editor.panel.today", defaultValue: "Today") }
    static var quickTomorrow: String { String(localized: "editor.panel.tomorrow", defaultValue: "Tomorrow") }
    static var quickNextWeek: String { String(localized: "editor.panel.nextWeek", defaultValue: "Next week") }
    static var rangeSelect: String { String(localized: "editor.panel.range", defaultValue: "Select a range") }
    static var allDay: String { String(localized: "editor.panel.allDay", defaultValue: "All day") }
    static var starts: String { String(localized: "editor.panel.starts", defaultValue: "Starts") }
    static var ends: String { String(localized: "editor.panel.ends", defaultValue: "Ends") }
    static var endError: String {
        String(localized: "editor.panel.endError", defaultValue: "The end must be after the start")
    }
    static var monthPrevious: String { String(localized: "editor.panel.monthPrevious", defaultValue: "Previous month") }
    static var monthNext: String { String(localized: "editor.panel.monthNext", defaultValue: "Next month") }
    static func durationMin(_ m: Int) -> String { String(localized: "editor.duration.min", defaultValue: "\(m) min") }
    static func durationH(_ h: Int) -> String { String(localized: "editor.duration.h", defaultValue: "\(h) h") }
    static func durationHMin(_ h: Int, _ m: Int) -> String {
        String(localized: "editor.duration.hMin", defaultValue: "\(h) h \(m) min")
    }

    // MARK: Repeat
    static var repeatCaption: String { String(localized: "editor.repeat", defaultValue: "Repeat") }
    static func repeatValue(_ v: String) -> String {
        String(localized: "editor.repeat.value", defaultValue: "Repeat: \(v)")
    }
    static var repeatNone: String { String(localized: "editor.repeat.none", defaultValue: "None") }
    static var repeatCustom: String { String(localized: "editor.repeat.custom", defaultValue: "Custom…") }
    static var repeatUnreadable: String { String(localized: "editor.repeat.unreadable", defaultValue: "Repeats") }
    static var daily: String { String(localized: "editor.repeat.daily", defaultValue: "Daily") }
    static var weekly: String { String(localized: "editor.repeat.weekly", defaultValue: "Weekly") }
    static var monthly: String { String(localized: "editor.repeat.monthly", defaultValue: "Monthly") }
    static var yearly: String { String(localized: "editor.repeat.yearly", defaultValue: "Yearly") }
    static var weekdays: String {
        String(localized: "editor.repeat.weekdays", defaultValue: "Every weekday (Mon–Fri)")
    }
    static var weekdaysShort: String { String(localized: "editor.repeat.weekdaysShort", defaultValue: "Every weekday") }
    static func weeklyOn(_ d: String) -> String {
        String(localized: "editor.repeat.weeklyOn", defaultValue: "Weekly on \(d)")
    }
    static func monthlyDay(_ n: Int) -> String {
        String(localized: "editor.repeat.monthlyDay", defaultValue: "Monthly on day \(n)")
    }
    static func monthlyNth(_ ord: String, _ d: String) -> String {
        String(localized: "editor.repeat.monthlyNth", defaultValue: "Monthly on the \(ord) \(d)")
    }
    static func monthlyLast(_ d: String) -> String {
        String(localized: "editor.repeat.monthlyLast", defaultValue: "Monthly on the last \(d)")
    }
    static var monthlyLastDay: String {
        String(localized: "editor.repeat.monthlyLastDay", defaultValue: "Monthly on the last day")
    }
    static func yearlyOn(_ d: String) -> String {
        String(localized: "editor.repeat.yearlyOn", defaultValue: "Yearly on \(d)")
    }
    static func ordinal(_ n: Int) -> String {
        switch n {
        case 1: String(localized: "editor.ordinal.first", defaultValue: "first")
        case 2: String(localized: "editor.ordinal.second", defaultValue: "second")
        case 3: String(localized: "editor.ordinal.third", defaultValue: "third")
        case 4: String(localized: "editor.ordinal.fourth", defaultValue: "fourth")
        default: String(localized: "editor.ordinal.last", defaultValue: "last")
        }
    }
    static func every(_ amount: String) -> String {
        String(localized: "editor.repeat.every", defaultValue: "Every \(amount)")
    }
    static func onWeekdays(_ names: String) -> String {
        String(localized: "editor.repeat.onWeekdays", defaultValue: "on \(names)")
    }
    static func onNthLower(_ ord: String, _ d: String) -> String {
        String(localized: "editor.repeat.onNthLower", defaultValue: "on the \(ord) \(d)")
    }
    static var onLastDayLower: String {
        String(localized: "editor.repeat.onLastDayLower", defaultValue: "on the last day")
    }
    static func onDayLower(_ n: Int) -> String {
        String(localized: "editor.repeat.onDayLower", defaultValue: "on day \(n)")
    }
    static func onDate(_ d: String) -> String { String(localized: "editor.repeat.onDate", defaultValue: "on \(d)") }
    static func until(_ d: String) -> String { String(localized: "editor.repeat.until", defaultValue: "until \(d)") }
    static func times(_ n: Int) -> String {
        n == 1
            ? String(localized: "editor.repeat.times.one", defaultValue: "\(n) time")
            : String(localized: "editor.repeat.times.other", defaultValue: "\(n) times")
    }
    static func days(_ n: Int) -> String {
        n == 1
            ? String(localized: "editor.unit.days.one", defaultValue: "\(n) day")
            : String(localized: "editor.unit.days.other", defaultValue: "\(n) days")
    }
    static func weeks(_ n: Int) -> String {
        n == 1
            ? String(localized: "editor.unit.weeks.one", defaultValue: "\(n) week")
            : String(localized: "editor.unit.weeks.other", defaultValue: "\(n) weeks")
    }
    static func months(_ n: Int) -> String {
        n == 1
            ? String(localized: "editor.unit.months.one", defaultValue: "\(n) month")
            : String(localized: "editor.unit.months.other", defaultValue: "\(n) months")
    }
    static func years(_ n: Int) -> String {
        n == 1
            ? String(localized: "editor.unit.years.one", defaultValue: "\(n) year")
            : String(localized: "editor.unit.years.other", defaultValue: "\(n) years")
    }
    static var everyCaption: String { String(localized: "editor.repeat.everyCaption", defaultValue: "Every") }
    static var everyLabel: String { String(localized: "editor.repeat.everyLabel", defaultValue: "Repeat every") }
    static var unit: String { String(localized: "editor.repeat.unit", defaultValue: "Unit") }
    static var unitDay: String { String(localized: "editor.unit.day", defaultValue: "Day") }
    static var unitWeek: String { String(localized: "editor.unit.week", defaultValue: "Week") }
    static var unitMonth: String { String(localized: "editor.unit.month", defaultValue: "Month") }
    static var unitYear: String { String(localized: "editor.unit.year", defaultValue: "Year") }
    static var weekdaysGroup: String { String(localized: "editor.repeat.weekdaysGroup", defaultValue: "Weekdays") }
    static var monthlyOn: String { String(localized: "editor.repeat.monthlyOn", defaultValue: "Monthly on") }
    static func onDay(_ n: Int) -> String { String(localized: "editor.repeat.onDay", defaultValue: "On day \(n)") }
    static func onNth(_ ord: String, _ d: String) -> String {
        String(localized: "editor.repeat.onNth", defaultValue: "On the \(ord) \(d)")
    }
    static func onLast(_ d: String) -> String {
        String(localized: "editor.repeat.onLast", defaultValue: "On the last \(d)")
    }
    static var onLastDay: String { String(localized: "editor.repeat.onLastDay", defaultValue: "On the last day") }
    static var repeatEnds: String { String(localized: "editor.repeat.ends", defaultValue: "Ends") }
    static var endNever: String { String(localized: "editor.repeat.endNever", defaultValue: "Never") }
    static var endOn: String { String(localized: "editor.repeat.endOn", defaultValue: "On date") }
    static var endAfter: String { String(localized: "editor.repeat.endAfter", defaultValue: "After") }
    static var occurrences: String { String(localized: "editor.repeat.occurrences", defaultValue: "Occurrences") }
    static func countingFrom(_ d: String) -> String {
        String(localized: "editor.repeat.countingFrom", defaultValue: "counting from \(d)")
    }
    static var repeatFrom: String { String(localized: "editor.repeat.from", defaultValue: "Repeat from") }
    static var fromDue: String { String(localized: "editor.repeat.fromDue", defaultValue: "Due date") }
    static var fromCompletion: String { String(localized: "editor.repeat.fromCompletion", defaultValue: "Completion") }
    static var completionHint: String {
        String(
            localized: "editor.repeat.completionHint",
            defaultValue: "The next one counts from the day you complete it, so weekdays and month days are not kept."
        )
    }
    static func previewNext(_ list: String) -> String {
        String(localized: "editor.repeat.previewNext", defaultValue: "Next: \(list)")
    }
    static var previewNone: String { String(localized: "editor.repeat.previewNone", defaultValue: "No more occurrences") }
    static func previewCompletion(_ amount: String) -> String {
        String(localized: "editor.repeat.previewCompletion", defaultValue: "\(amount) after you complete it")
    }

    // MARK: Reminders
    static var remindersCaption: String { String(localized: "editor.reminders", defaultValue: "Reminders") }
    static var remindersDone: String {
        String(localized: "editor.reminders.done", defaultValue: "Completed tasks don't remind you.")
    }
    static var remindersSeriesEvery: String {
        String(localized: "editor.reminders.seriesEvery", defaultValue: "Reminds you of every occurrence.")
    }
    static var remindersSeriesCurrent: String {
        String(localized: "editor.reminders.seriesCurrent", defaultValue: "Reminds you of the current occurrence.")
    }
    static var reminderAdd: String { String(localized: "editor.reminder.add", defaultValue: "Add reminder") }
    static func reminderRemove(_ name: String) -> String {
        String(localized: "editor.reminder.remove", defaultValue: "Remove reminder: \(name)")
    }
    static var reminderCustom: String { String(localized: "editor.reminder.custom", defaultValue: "Custom…") }
    static func reminderMax(_ n: Int) -> String {
        n == 1
            ? String(localized: "editor.reminder.max.one", defaultValue: "At most \(n) reminder")
            : String(localized: "editor.reminder.max.other", defaultValue: "At most \(n) reminders")
    }
    static var atStart: String { String(localized: "editor.reminder.atStart", defaultValue: "At start") }
    static func before(_ parts: String) -> String {
        String(localized: "editor.reminder.before", defaultValue: "\(parts) before")
    }
    static func hours(_ n: Int) -> String { String(localized: "editor.reminder.hours", defaultValue: "\(n) h") }
    static func minutes(_ n: Int) -> String { String(localized: "editor.reminder.minutes", defaultValue: "\(n) min") }
    static var onTheDay: String { String(localized: "editor.reminder.onDay", defaultValue: "On the day") }
    static var dayBefore: String { String(localized: "editor.reminder.dayBefore", defaultValue: "The day before") }
    static func weeksBefore(_ n: Int) -> String {
        n == 1
            ? String(localized: "editor.reminder.weeksBefore.one", defaultValue: "\(n) week before")
            : String(localized: "editor.reminder.weeksBefore.other", defaultValue: "\(n) weeks before")
    }
    static func daysBefore(_ n: Int) -> String {
        n == 1
            ? String(localized: "editor.reminder.daysBefore.one", defaultValue: "\(n) day before")
            : String(localized: "editor.reminder.daysBefore.other", defaultValue: "\(n) days before")
    }
    static func reminderAllDay(_ day: String, _ time: String) -> String {
        String(localized: "editor.reminder.allDay", defaultValue: "\(day) · \(time)")
    }
    static var amount: String { String(localized: "editor.reminder.amount", defaultValue: "Amount") }
    static var daysLabel: String { String(localized: "editor.reminder.daysLabel", defaultValue: "Days before") }
    static var beforeWord: String { String(localized: "editor.reminder.beforeWord", defaultValue: "before") }
    static var daysBeforeAt: String { String(localized: "editor.reminder.daysBeforeAt", defaultValue: "days before, at") }
    static var unitMinutes: String { String(localized: "editor.reminder.unitMinutes", defaultValue: "Minutes") }
    static var unitHours: String { String(localized: "editor.reminder.unitHours", defaultValue: "Hours") }
    static var unitDays: String { String(localized: "editor.reminder.unitDays", defaultValue: "Days") }
    static var time: String { String(localized: "editor.reminder.time", defaultValue: "Time") }
    static var addConfirm: String { String(localized: "editor.reminder.addConfirm", defaultValue: "Add") }
    static var whole: String { String(localized: "editor.reminder.whole", defaultValue: "Whole numbers only") }
    static func atMostDays(_ n: Int) -> String {
        n == 1
            ? String(localized: "editor.reminder.atMostDays.one", defaultValue: "At most \(n) day")
            : String(localized: "editor.reminder.atMostDays.other", defaultValue: "At most \(n) days")
    }
    static var already: String { String(localized: "editor.reminder.already", defaultValue: "Already added") }
}
