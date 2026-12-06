// Port of apps/android/core/src/test/kotlin/com/todopia/core/TimeFormatTest.kt
import Foundation
import Testing
@testable import TPCore

struct TimeFormatTests {
    let us = Locale(identifier: "en_US")

    @Test func parseTimeAcceptsTheWebsForms() {
        let cases: [(String, Int?)] = [
            ("9", 540), ("930", 570), ("9:30", 570), ("21:30", 1290), ("9:30pm", 1290), ("9:30 PM", 1290),
            ("12am", 0), ("12pm", 720), (" 7 ", 420), ("0", 0), ("23:59", 1439),
            ("24:00", nil), ("abc", nil), ("9:60", nil), ("13pm", nil), ("0am", nil), ("9:3", nil), ("", nil),
            ("12345", nil), ("9::30", nil), ("9\npm", 1260),
        ]
        for (input, want) in cases { #expect(parseTime(input) == want, "\(input)") }
    }

    @Test func formatTimeOnBothClocks() {
        #expect(formatTime(570, hour12: false) == "09:30")
        #expect(formatTime(570, hour12: true) == "9:30 AM")
        #expect(formatTime(0, hour12: true) == "12:00 AM")
        #expect(formatTime(720, hour12: true) == "12:00 PM")
        #expect(formatTime(1440, hour12: false) == "24:00")
        #expect(formatTime(1440, hour12: true) == "12:00 AM")
    }

    @Test func formatTimeRangeDropsARepeatedMeridiem() {
        #expect(formatTimeRange(120, 615, hour12: true) == TimeRange(start: "2:00", end: "10:15 AM"))
        #expect(formatTimeRange(660, 780, hour12: true) == TimeRange(start: "11:00 AM", end: "1:00 PM"))
        #expect(formatTimeRange(120, 615, hour12: false) == TimeRange(start: "02:00", end: "10:15"))
    }

    @Test func formatHourLabels() {
        #expect(formatHour(13, hour12: false) == "13:00")
        #expect(formatHour(13, hour12: true) == "1 PM")
        #expect(formatHour(0, hour12: true) == "12 AM")
        #expect(formatHour(12, hour12: true) == "12 PM")
    }

    @Test func gutterHourKeepsThePeriodForNoonAndMidnightOnly() {
        #expect(gutterHour(1, hour12: true) == GutterHour(figure: "1", period: nil))
        #expect(gutterHour(11, hour12: true) == GutterHour(figure: "11", period: nil))
        #expect(gutterHour(12, hour12: true) == GutterHour(figure: "12", period: "PM"))
        #expect(gutterHour(0, hour12: true) == GutterHour(figure: "12", period: "AM"))
        #expect(gutterHour(23, hour12: true) == GutterHour(figure: "11", period: nil))
        #expect(gutterHour(13, hour12: false) == GutterHour(figure: "13:00", period: nil))
    }

    @Test func daysAndMonthsInEnglish() {
        let day = epochDayOfCivil(2026, 11, 16) // a Monday
        #expect(formatDay(day, .short, us) == "16")
        #expect(formatDay(day, .date, us) == "16 Nov")
        #expect(formatDay(day, .chip, us) == "Mon 16 Nov")
        #expect(formatDay(day, .header, us) == "Mon 16")
        #expect(formatWeekday(7, us) == "Sun")
        #expect(formatMonth(2026, 11, us) == "November 2026")
    }

    @Test func monthSpans() {
        let nov30 = epochDayOfCivil(2026, 11, 30)
        #expect(formatMonthSpan(epochDayOfCivil(2026, 11, 2), nov30, us) == "November 2026")
        #expect(formatMonthSpan(nov30, epochDayOfCivil(2026, 12, 2), us) == "November – December 2026")
        #expect(formatMonthSpan(epochDayOfCivil(2026, 12, 30), epochDayOfCivil(2027, 1, 2), us)
            == "December 2026 – January 2027")
    }

    @Test func localeConventions() {
        #expect(localeHour12(us))
        #expect(!localeHour12(Locale(identifier: "de_DE")))
        #expect(localeWeekStart(us) == 7)
        #expect(localeWeekStart(Locale(identifier: "de_DE")) == 1)
        #expect(!localeHour12(Locale(identifier: "en_US@hours=h23"))) // the user's 24-Hour Time
        #expect(localeWeekStart(Locale(identifier: "en_US@fw=mon")) == 1) // the user's first weekday
        #expect(HourCycle.h24.is12(us) == false)
        #expect(HourCycle.locale.is12(us))
    }
}
