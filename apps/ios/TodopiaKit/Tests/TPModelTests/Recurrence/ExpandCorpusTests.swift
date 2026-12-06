// Port of apps/android/model/src/test/kotlin/com/todopia/model/recurrence/ExpandCorpusTest.kt
// expand.json through the rule (next, addInterval) and through the series of a fixture task (future: COUNT relative to
// the current occurrence, UNTIL, exdates, the mode); web recurrence.corpus.test.ts, server expand_test.go and
// series_test.go TestExpandCorpusFuture.
import Foundation
import Testing
import TPCore
@testable import TPModel

struct ExpandCorpusTests {
    private func cases() throws -> [JSONObject] { try JSONObject(try corpus("recurrence/expand.json")).objects("cases") }

    @Test func theCorpusIsAsBigAsThePlanAsksFor() throws {
        let n = try cases().count
        #expect(n >= 25, "corpus too small: \(n)")
    }

    @Test func everyCaseThroughTheRuleAndTheSeries() throws {
        for c in try cases() {
            let name = try c.str("name")
            let rule = try c.str("rule")
            let mode = try c.str("mode")
            let r = try #require(parseRule(rule), "\(name): parse")
            #expect(formatRule(r) == rule, "\(name): canonical")
            let anchor = day(try c.str("anchor"))
            let task = allDay(
                rule,
                try c.str("anchor"),
                exdates: try c.strings("exdates"),
                mode: mode == "completion" ? .completion : .due
            )
            let s = try #require(Series.of(task), "\(name): a series")
            #expect(s.anchor == anchor, "\(name): anchor")
            #expect(s.mode == (mode == "completion" ? .completion : .due), "\(name)")

            // The first <= 8 occurrences after the anchor; a 50-year window (every 4 years on 29 Feb needs 36).
            let future = try c.strings("future")
            let got = s.futureOccurrences(from: anchor + 1, to: anchor + 50 * 366).prefix(8).map(isoOfEpochDay)
            #expect(Array(got) == future, "\(name): future")
            // The same through `after`, the occurrence walk of the server's series.
            var walked: [String] = []
            var d = s.after(anchor)
            while let n = d, walked.count < 8 {
                walked.append(isoOfEpochDay(n))
                d = s.after(n)
            }
            #expect(walked == future, "\(name): walk through after()")
            #expect(s.isOccurrence(anchor), "\(name): the anchor is an occurrence")
            for f in future { #expect(s.isOccurrence(day(f)), "\(name): \(f) is an occurrence") }
            #expect(s.after(anchor - 1) == anchor, "\(name): after(anchor - 1)")

            for n in try c.objects("next") {
                let after = try n.str("after")
                let want = n.raw["is"] is NSNull ? nil : try n.str("is")
                #expect(iso(nextDate(r, anchor: anchor, after: day(after))) == want, "\(name): next after \(after)")
            }
            if mode == "due" {
                // The advance target is the first future occurrence (nil when the series ends at the current one).
                #expect(s.nextStart(anchor) == future.first.map(day), "\(name): nextStart")
                for a in try c.objects("addInterval") {
                    let from = try a.str("from")
                    let want = try a.str("is")
                    #expect(isoOfEpochDay(addInterval(r, day(from))) == want, "\(name): addInterval from \(from)")
                }
            } else {
                for a in try c.objects("addInterval") {
                    let from = try a.str("from")
                    let next = try #require(s.nextStart(day(from)), "\(name): nextStart from \(from)")
                    let want = try a.str("is")
                    #expect(isoOfEpochDay(next) == want, "\(name): nextStart from \(from)")
                }
            }
        }
    }
}
