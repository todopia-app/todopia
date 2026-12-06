// No Kotlin counterpart: the Timestamp / Date seam of TPModel (`Support/Instants.swift`), which Wire's exact `Instant`
// never needed.
import Foundation
import Testing
import TPCore
import TPProto
@testable import TPModel

struct InstantsTests {
    private func stamp(_ seconds: Int64, _ nanos: Int32) -> Google_Protobuf_Timestamp {
        var t = Google_Protobuf_Timestamp()
        t.seconds = seconds
        t.nanos = nanos
        return t
    }

    @Test func aTimestampOfWholeMicrosecondsSurvivesARoundTrip() {
        for (s, n) in [(1_800_000_000, 0), (1_800_000_000, 123_000_000), (1_800_000_000, 999_999_000), (-1, 1000), (0, 1000)]
            as [(Int64, Int32)] {
            let t = stamp(s, n)
            #expect(Instants.timestamp(of: Instants.date(t)) == t, "\(s).\(n)")
        }
    }

    @Test func instantsOfTheSameMicrosecondAreEqualWhicheverWayTheyWereMade() {
        let fromStamp = Instants.date(stamp(1_800_000_000, 123_456_000))
        let fromMicros = Instants.date(micros: 1_800_000_000_123_456)
        let added = Instants.adding(0.000_456, to: Instants.date(stamp(1_800_000_000, 123_000_000)))
        #expect(fromStamp == fromMicros)
        #expect(added == fromMicros)
        #expect(Instants.between(Instants.date(micros: 0), fromMicros) == 1_800_000_000.123_456)
    }

    @Test func millisFloorAsTheJvmDoes() {
        #expect(Instants.millis(stamp(1, 999_999_999)) == 1999)
        #expect(Instants.millis(Instants.date(micros: -1)) == -1)
        #expect(Instants.millis(Instants.date(micros: 1_500)) == 1)
    }

    @Test func justBeforeAMidnightIsTheDayBefore() {
        let berlin = zone("Europe/Berlin")
        let midnight = atWallTime(day("2026-11-17"), 0, berlin)
        #expect(localDay(Instants.milliBefore(midnight), berlin) == day("2026-11-16"))
        #expect(localDay(Instants.justBefore(midnight), berlin) == day("2026-11-16"))
        let after = midnight.addingTimeInterval(0.002)
        #expect(localDay(Instants.milliBefore(after), berlin) == day("2026-11-17"))
        #expect(localDay(Instants.justBefore(after), berlin) == day("2026-11-17"))
    }

    @Test func theOptionalReadsOfARow() {
        var t = PbTask()
        #expect(t.startInstant == nil && t.endInstant == nil && t.coverOrNil == nil && !t.isTrashed)
        t.startAt = stamp(60, 0)
        t.deletedAt = stamp(1, 0)
        #expect(t.startInstant == Date(timeIntervalSince1970: 60))
        #expect(t.isTrashed)
    }
}
