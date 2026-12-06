// Port of apps/android/core/src/test/kotlin/com/todopia/core/DatesTest.kt and WallTest.kt
import Foundation
import Testing
@testable import TPCore

struct DatesTests {
    @Test func epochDayRoundTripsOverCenturies() {
        for n in stride(from: -800_000, through: 800_000, by: 997) {
            let c = civilOfEpochDay(n)
            #expect(epochDayOfCivil(c.year, c.month, c.day) == n)
        }
        #expect(epochDayOfCivil(1970, 1, 1) == 0)
        #expect(epochDayOfCivil(2000, 3, 1) == 11_017)
        #expect(civilOfEpochDay(-1) == Civil(year: 1969, month: 12, day: 31))
    }

    @Test func epochDayAgreesWithFoundation() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        for n in stride(from: -20_000, through: 40_000, by: 37) {
            let date = Date(timeIntervalSince1970: TimeInterval(n) * 86_400)
            let parts = calendar.dateComponents([.year, .month, .day, .weekday], from: date)
            #expect(civilOfEpochDay(n) == Civil(year: parts.year!, month: parts.month!, day: parts.day!))
            #expect(weekdayOfEpochDay(n) == (parts.weekday! + 5) % 7 + 1)
        }
    }

    @Test func weekdayOfTheEpochIsThursday() { #expect(weekdayOfEpochDay(0) == 4) }

    @Test func daysInMonthKnowsLeapYears() {
        #expect(daysInMonth(2024, 2) == 29)
        #expect(daysInMonth(1900, 2) == 28)
        #expect(daysInMonth(2000, 2) == 29)
        #expect(daysInMonth(2026, 11) == 30)
    }

    @Test func isoRoundTrip() {
        #expect(isoOfEpochDay(epochDayOfCivil(2026, 11, 7)) == "2026-11-07")
        #expect(epochDayOfIso("2026-11-07") == epochDayOfCivil(2026, 11, 7))
        #expect(isoOfEpochDay(epochDayOfCivil(5, 1, 2)) == "0005-01-02")
        #expect(isoOfEpochDay(epochDayOfCivil(10_000, 1, 1)) == "10000-01-01") // not a valid stored date, never a wrong one
    }

    @Test func epochDayOfIsoRefusesWhatIsNotADate() {
        for s in ["2026-02-31", "2026-13-01", "2026-00-10", "2026-1-01", "26-01-01", "2026/01/01", "abcd-ef-gh", ""] {
            #expect(epochDayOfIso(s) == nil, "\(s)")
        }
        #expect(throws: DateError.invalidIsoDate("x")) { try requireEpochDayOfIso("x") }
    }
}

struct WallTests {
    let berlin = Zones.zone(named: "Europe/Berlin")!
    let lordHowe = Zones.zone(named: "Australia/Lord_Howe")!

    private func utc(_ y: Int, _ m: Int, _ d: Int, _ h: Int, _ min: Int) -> Date {
        Date(timeIntervalSince1970: TimeInterval(epochDayOfCivil(y, m, d) * 86_400 + h * 3600 + min * 60))
    }

    @Test func zonesFollowTheServersGrammar() {
        #expect(Zones.isZoneName("Europe/Berlin"))
        #expect(Zones.isZoneName("America/Argentina/Buenos_Aires"))
        #expect(Zones.isZoneName("Asia/Kolkata")) // Foundation lists it as Asia/Calcutta
        #expect(Zones.isZoneName("UTC"))
        for name in ["CET", "EET", "WET", "MET", "EST5EDT", "PST8PDT", "EST", "HST", "Zulu", "UCT", "Japan",
                     "Universal", "Etc/GMT+5"] {
            #expect(Zones.isZoneName(name), "\(name)")
        }
        for bad in ["", "Local", "+01:00", "Z", "UTC+1", "Europe/", "/Berlin", "Europe//Berlin", "Mars/Olympus", "GMT+1", "PST", "europe/berlin",
                    "./Europe/Berlin", "Europe/../Berlin", "Europe/Berlin\n", "CEST"] {
            #expect(!Zones.isZoneName(bad), "\(bad)")
        }
    }

    /// The server's TestAtWall table (wall_test.go), as apps/android's WallTest.kt carries it: the cross-implementation
    /// corpus of "compatible" wall times.
    @Test func atWallTimeMatchesTheServersTable() {
        let cases: [(String, String, Int, String)] = [
            ("Europe/Berlin", "2026-03-29", 150, "2026-03-29T01:30:00Z"),
            ("Europe/Berlin", "2026-10-25", 150, "2026-10-25T00:30:00Z"),
            ("America/New_York", "2026-03-08", 150, "2026-03-08T07:30:00Z"),
            ("America/New_York", "2026-11-01", 90, "2026-11-01T05:30:00Z"),
            ("Australia/Lord_Howe", "2026-10-04", 135, "2026-10-03T15:45:00Z"),
            ("Australia/Lord_Howe", "2026-04-05", 105, "2026-04-04T14:45:00Z"),
            ("Asia/Kolkata", "2026-03-29", 150, "2026-03-28T21:00:00Z"),
            ("Europe/Berlin", "2026-03-29", 120, "2026-03-29T01:00:00Z"),
            ("Europe/Berlin", "2026-03-29", 180, "2026-03-29T01:00:00Z"),
            ("Europe/Berlin", "2026-10-25", 120, "2026-10-25T00:00:00Z"),
            ("Europe/Berlin", "2026-10-25", 180, "2026-10-25T02:00:00Z"),
            ("Europe/Berlin", "2026-11-23", 600, "2026-11-23T09:00:00Z"),
            ("Europe/Berlin", "2026-11-23", 1440, "2026-11-23T23:00:00Z"),
            ("UTC", "2026-11-23", 0, "2026-11-23T00:00:00Z"),
            ("Pacific/Chatham", "2026-09-27", 165, "2026-09-26T14:00:00Z"),
            ("Pacific/Chatham", "2026-09-27", 180, "2026-09-26T14:15:00Z"),
            ("Pacific/Chatham", "2026-04-05", 165, "2026-04-04T13:00:00Z"),
            ("Pacific/Chatham", "2026-04-05", 225, "2026-04-04T15:00:00Z"),
        ]
        let iso = ISO8601DateFormatter()
        for (zone, date, minute, want) in cases {
            let got = atWallTime(epochDayOfIso(date)!, minute, Zones.zone(named: zone)!)
            #expect(got == iso.date(from: want)!, "\(zone) \(date) +\(minute) min")
        }
    }

    @Test func atWallTimeOnAPlainDay() {
        let day = epochDayOfCivil(2026, 6, 15)
        #expect(atWallTime(day, 9 * 60, berlin) == utc(2026, 6, 15, 7, 0))
        #expect(atWallTime(day, 1440, berlin) == utc(2026, 6, 15, 22, 0)) // the end of the day
    }

    @Test func aTimeInTheSpringGapMovesForwardByTheGap() {
        // Berlin 2026-03-29: 02:00 → 03:00.
        let day = epochDayOfCivil(2026, 3, 29)
        #expect(atWallTime(day, 2 * 60 + 30, berlin) == utc(2026, 3, 29, 1, 30)) // shows 03:30 CEST
        #expect(wallClock(atWallTime(day, 150, berlin), berlin) == WallClock(day: day, minute: 210))
    }

    @Test func aRepeatedTimeTakesTheEarlierInstant() {
        // Berlin 2026-10-25: 03:00 → 02:00; 02:30 happens twice.
        let day = epochDayOfCivil(2026, 10, 25)
        #expect(atWallTime(day, 150, berlin) == utc(2026, 10, 25, 0, 30)) // 02:30 CEST, not CET
    }

    @Test func halfHourShiftsOfLordHowe() {
        // Lord Howe 2026-10-04: 02:00 → 02:30 (+10:30 → +11:00).
        let day = epochDayOfCivil(2026, 10, 4)
        let t = atWallTime(day, 2 * 60 + 15, lordHowe)
        #expect(wallClock(t, lordHowe) == WallClock(day: day, minute: 2 * 60 + 45))
    }

    @Test func wallClockOfAnInstant() {
        let t = utc(2026, 1, 1, 23, 30)
        #expect(wallClock(t, berlin) == WallClock(day: epochDayOfCivil(2026, 1, 2), minute: 30))
        #expect(localDay(t, berlin) == epochDayOfCivil(2026, 1, 2))
        #expect(minuteOfDay(t, berlin) == 30)
        let before1970 = utc(1969, 12, 31, 23, 59)
        #expect(wallClock(before1970, TimeZone(identifier: "UTC")!) == WallClock(day: -1, minute: 1439))
    }

    @Test func atWallTimeAgreesWithFoundationOutsideTransitions() {
        let zones = ["America/New_York", "Asia/Kolkata", "Europe/Berlin", "Australia/Lord_Howe", "Pacific/Chatham"]
        for name in zones {
            let zone = Zones.zone(named: name)!
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = zone
            for day in stride(from: epochDayOfCivil(2026, 1, 1), through: epochDayOfCivil(2026, 12, 31), by: 11) {
                let c = civilOfEpochDay(day)
                let expected = calendar.date(from: DateComponents(year: c.year, month: c.month, day: c.day, hour: 12))!
                #expect(atWallTime(day, 12 * 60, zone) == expected, "\(name) \(isoOfEpochDay(day))")
            }
        }
    }
}
