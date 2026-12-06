// Port of apps/android/feature/reminders/src/test/kotlin/com/todopia/feature/reminders/ReminderTextTest.kt (the cases of
// web/src/sw/notification.test.ts), in the device's zone.
import Foundation
import Testing
import TPCore
import TPModel
@testable import TPReminders

struct ReminderTextTests {
    private let words = ReminderWords.english
    private let us = Locale(identifier: "en_US")

    private func timed(_ iso: String) -> OccurrenceStart {
        let start = at(iso)
        return .timed(day: epochDayOf(start, berlin), at: start, end: start.addingTimeInterval(3600))
    }

    private func label(
        _ start: OccurrenceStart,
        hour12: Bool = true,
        zone: TimeZone = berlin,
        locale: Locale? = nil
    ) -> String {
        ReminderText.whenLabel(start, now: NOW, zone: zone, hour12: hour12, locale: locale ?? us, words: words)
    }

    @Test func aTimedStartTodayIsJustTheTimeInTheDevicesZone() {
        #expect(label(timed("2026-11-23T11:00:00Z")) == "12:00 PM")
        #expect(label(timed("2026-11-23T11:00:00Z"), hour12: false) == "12:00")
        #expect(label(timed("2026-11-23T19:30:00Z")) == "8:30 PM")
    }

    @Test func aTimedStartTomorrowIsPrecededByTomorrow() {
        #expect(label(timed("2026-11-24T08:00:00Z")) == "Tomorrow 9:00 AM")
    }

    @Test func aTimedStartLaterIsPrecededByTheWeekdayAndDate() {
        #expect(label(timed("2026-11-27T08:00:00Z")) == "Fri 27 Nov 9:00 AM")
        #expect(label(timed("2026-11-27T08:00:00Z"), hour12: false) == "Fri 27 Nov 09:00")
    }

    @Test func theDayIsTheDevicesNotTheSeriesZone() {
        // Tue 00:30 in Berlin is Mon 18:30 in New York: the label follows the zone given.
        let start = timed("2026-11-23T23:30:00Z")
        #expect(label(start) == "Tomorrow 12:30 AM")
        #expect(label(start, zone: newYork) == "6:30 PM")
    }

    @Test func anAllDayStartIsTodayTomorrowOrTheDate() {
        #expect(label(.allDay(day: epochDay("2026-11-23"))) == "Today")
        #expect(label(.allDay(day: epochDay("2026-11-24"))) == "Tomorrow")
        #expect(label(.allDay(day: epochDay("2026-11-27"))) == "Fri 27 Nov")
    }

    @Test func theDateFollowsTheLocale() {
        #expect(label(.allDay(day: epochDay("2026-11-27")), locale: Locale(identifier: "ru")).lowercased() == "пт 27 нояб.")
    }

    @Test func theTitleIsTheTaskAndTheWhen() {
        #expect(ReminderText.title("Call mum", whenLabel: "12:00 PM", words: words) == "Call mum · 12:00 PM")
    }

    @Test func aBlankTitleReadsUntitledTask() {
        #expect(ReminderText.title("", whenLabel: "Today", words: words) == "Untitled task · Today")
        #expect(ReminderText.title("  \n", whenLabel: "Today", words: words) == "Untitled task · Today")
    }
}

private func epochDayOf(_ instant: Date, _ zone: TimeZone) -> Int { localDay(instant, zone) }
