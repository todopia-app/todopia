// Port of apps/android/feature/reminders/src/main/kotlin/com/todopia/feature/reminders/ReminderText.kt
// web/src/sw/notification.ts (`read`, `dayLabel`, `clockOptions`): the title "<title> · <when>" and the when. Pure: the
// zone, the locale, the clock style and the words are arguments (the web writes English names; the device's locale
// writes them here).
public import Foundation
import TPCore
public import TPModel

/// The words a notification uses besides the task's own.
public nonisolated struct ReminderWords: Hashable, Sendable {
    public let today: String
    public let tomorrow: String
    public let untitled: String

    public init(today: String, tomorrow: String, untitled: String) {
        self.today = today
        self.tomorrow = tomorrow
        self.untitled = untitled
    }

    /// The words from the app's string catalog; English where it has none.
    public static var localized: ReminderWords {
        ReminderWords(
            today: String(localized: "Today"),
            tomorrow: String(localized: "Tomorrow"),
            untitled: String(localized: "Untitled task")
        )
    }

    public static let english = ReminderWords(today: "Today", tomorrow: "Tomorrow", untitled: "Untitled task")
}

public nonisolated enum ReminderText {
    /// `"<title> · <when>"`; a blank title reads `words.untitled`.
    public static func title(_ taskTitle: String, whenLabel: String, words: ReminderWords) -> String {
        let blank = taskTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return "\(blank ? words.untitled : taskTitle) · \(whenLabel)"
    }

    /// When the occurrence starts, as the web shows it, in `zone` (the device's): timed, the time, preceded by
    /// `Tomorrow ` or `Mon 23 Nov ` when the start is not today there; all-day, `Today`, `Tomorrow` or `Mon 23 Nov`.
    /// `now` is the day "today" is read on.
    public static func whenLabel(
        _ start: OccurrenceStart,
        now: Date,
        zone: TimeZone,
        hour12: Bool,
        locale: Locale,
        words: ReminderWords
    ) -> String {
        let today = localDay(now, zone)
        switch start {
        case let .allDay(day):
            return dayLabel(day, today, locale, words)
        case let .timed(_, at, _):
            let local = wallClock(at, zone)
            let time = formatTime(local.minute, hour12: hour12)
            return local.day == today ? time : "\(dayLabel(local.day, today, locale, words)) \(time)"
        }
    }

    private static func dayLabel(_ day: EpochDay, _ today: EpochDay, _ locale: Locale, _ words: ReminderWords) -> String {
        switch day - today {
        case 0: words.today
        case 1: words.tomorrow
        default: formatDay(day, .chip, locale)
        }
    }
}
