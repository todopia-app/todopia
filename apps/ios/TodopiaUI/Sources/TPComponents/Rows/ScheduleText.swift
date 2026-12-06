// Port of apps/android/components/src/main/kotlin/com/todopia/components/ScheduleText.kt
// The text of web/src/lib/model/schedule.ts `scheduleLabel` over the model's structured ScheduleLabel.
public import Foundation
import TPCore
public import TPModel

/// The words of a schedule label that are not dates: "No date" and the three named days.
public nonisolated struct ScheduleWords: Hashable, Sendable {
    public let noDate: String
    public let yesterday: String
    public let today: String
    public let tomorrow: String

    public init(noDate: String, yesterday: String, today: String, tomorrow: String) {
        self.noDate = noDate
        self.yesterday = yesterday
        self.today = today
        self.tomorrow = tomorrow
    }

    /// The words in the app's language (keys of the app's catalog, English by default).
    public static var localized: ScheduleWords {
        ScheduleWords(
            noDate: String(localized: "schedule.noDate", defaultValue: "No date"),
            yesterday: String(localized: "schedule.yesterday", defaultValue: "Yesterday"),
            today: String(localized: "schedule.today", defaultValue: "Today"),
            tomorrow: String(localized: "schedule.tomorrow", defaultValue: "Tomorrow")
        )
    }
}

/// The schedule chip's text: `No date`, `Mon 16 Nov` (`Today` / `Tomorrow` / `Yesterday` for a single day near today), a
/// range `16–18 Nov` (both months when it crosses one) and, for a timed schedule, its times after the day on one day
/// (`Mon 16 Nov · 10:00–11:00`) or after each day across days (`Mon 16 Nov 10:00 – Wed 18 Nov 11:00`).
public nonisolated func formatSchedule(
    _ label: ScheduleLabel?, _ words: ScheduleWords, hour12: Bool, locale: Locale
) -> String {
    guard let label else { return words.noDate }
    func name(_ day: LabelDay) -> String {
        switch day.name {
        case .yesterday: words.yesterday
        case .today: words.today
        case .tomorrow: words.tomorrow
        case .date: formatDay(day.date, .chip, locale)
        }
    }
    let from = civilOfEpochDay(label.from.date)
    let to = civilOfEpochDay(label.to.date)
    let days: String = if !label.isRange {
        name(label.from)
    } else if from.year == to.year && from.month == to.month {
        "\(from.day)–\(formatDay(label.to.date, .date, locale))"
    } else {
        "\(formatDay(label.from.date, .date, locale))–\(formatDay(label.to.date, .date, locale))"
    }
    guard let times = label.times else { return days }
    let start = formatTime(times.startMinute, hour12: hour12)
    let end = formatTime(times.endMinute, hour12: hour12)
    if label.isRange { return "\(name(label.from)) \(start) – \(name(label.to)) \(end)" }
    return "\(days) · \(start)–\(end)"
}
