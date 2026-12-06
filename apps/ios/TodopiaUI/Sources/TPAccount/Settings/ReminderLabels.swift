// Port of `reminderLabel` / `timedLabel` of apps/android/feature/account/src/main/kotlin/com/todopia/feature/account/
// SettingsReminders.kt (web/src/lib/model/reminders.ts `reminderLabel`): `At start`, `1 h 30 min before`,
// `2 days 3 h before`; `On the day · 09:00`, `The day before · 09:00`, `2 weeks before · 5:00 PM`.
import TPCore
import TPModel

nonisolated enum ReminderLabels {
    static func label(_ reminder: Reminder, hour12: Bool) -> String {
        switch reminder {
        case let .timed(beforeMin): timed(beforeMin)
        case let .allDay(daysBefore, minute):
            SettingsStrings.reminderAtTime(day(daysBefore), formatTime(minute, hour12: hour12))
        }
    }

    private static func day(_ n: Int) -> String {
        switch n {
        case 0: SettingsStrings.onTheDay
        case 1: SettingsStrings.theDayBefore
        case _ where n % 7 == 0: SettingsStrings.weeksBefore(n / 7)
        default: SettingsStrings.daysBefore(n)
        }
    }

    private static func timed(_ beforeMin: Int) -> String {
        if beforeMin == 0 { return SettingsStrings.reminderAtStart }
        let days = beforeMin / 1440
        let hours = beforeMin % 1440 / 60
        let minutes = beforeMin % 60
        var parts: [String] = []
        if days > 0 { parts.append(SettingsStrings.nDays(days)) }
        if hours > 0 { parts.append(SettingsStrings.nHours(hours)) }
        if minutes > 0 { parts.append(SettingsStrings.nMinutes(minutes)) }
        return SettingsStrings.reminderBefore(parts.joined(separator: " "))
    }
}
