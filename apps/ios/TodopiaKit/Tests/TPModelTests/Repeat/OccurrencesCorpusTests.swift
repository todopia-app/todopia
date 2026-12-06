// Port of apps/android/model/src/test/kotlin/com/todopia/model/repeat/OccurrencesCorpusTest.kt
// web/src/lib/model/repeat.occurrences.test.ts and series_test.go TestOccurrencesCorpus: the instants of a timed
// series' occurrences across DST gaps and overlaps (Berlin, New York, Lord Howe, Kolkata), through the series.
import Testing
import TPCore
@testable import TPModel

struct OccurrencesCorpusTests {
    @Test func everyCaseGivesTheCorpusDatesAndInstants() throws {
        let cases = try JSONObject(try corpus("recurrence/occurrences.json")).objects("cases")
        #expect(cases.count >= 16, "corpus too small: \(cases.count)")
        let zones = Set(try cases.map { try $0.str("tz") })
        #expect(zones == ["Europe/Berlin", "America/New_York", "Australia/Lord_Howe", "Asia/Kolkata"])
        for c in cases {
            let name = try c.str("name")
            let task = timed(
                try c.str("rule"),
                try c.str("start"),
                try c.str("end"),
                try c.str("tz"),
                exdates: try c.strings("exdates"),
                mode: try c.str("mode") == "completion" ? .completion : .due
            )
            let s = try #require(Series.of(task), "\(name): a series")
            // The current occurrence first, then up to 6 more (a two-year window is plenty for the corpus).
            let days = [s.anchor] + s.futureOccurrences(from: s.anchor + 1, to: s.anchor + 2 * 366).prefix(6)
            let occurrences = try c.objects("occurrences")
            let want = try occurrences.map { try $0.str("date") }
            #expect(days.map(isoOfEpochDay) == want, "\(name): dates")
            for o in occurrences {
                let date = try o.str("date")
                let sch = try #require(s.occurrenceSchedule(day(date)).asTimed, "\(name) \(date): timed")
                let start = instant(try o.str("start"))
                let end = instant(try o.str("end"))
                #expect(sch.startAt == start, "\(name) \(date): start")
                #expect(sch.endAt == end, "\(name) \(date): end")
            }
            // The walk of the server's series: the same dates through after().
            var walked: [String] = []
            var d: EpochDay? = s.anchor
            while let n = d, walked.count < occurrences.count {
                walked.append(isoOfEpochDay(n))
                d = s.after(n)
            }
            #expect(walked == want, "\(name): walk")
        }
    }
}
