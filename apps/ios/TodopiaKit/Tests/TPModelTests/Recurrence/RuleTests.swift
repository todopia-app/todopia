// Port of apps/android/model/src/test/kotlin/com/todopia/model/recurrence/RuleTest.kt
// web/src/lib/model/recurrence.test.ts (the parse / format / isSimple / nextDate cases and the oracle property),
// recurrence.corpus.test.ts and server/internal/planner/recurrence/recurrence_test.go.
import Foundation
import Testing
import TPCore
@testable import TPModel

struct RuleTests {
    private func rule(_ s: String) -> Rule {
        guard let r = parseRule(s) else { preconditionFailure("not a rule: \(s)") }
        return r
    }

    // ---- parse.json ----

    @Test func parseCorpusValidRulesRoundTripAndInvalidOnesAreRefused() throws {
        let c = try JSONObject(try corpus("recurrence/parse.json"))
        let valid = try c.strings("valid")
        let invalid = try c.objects("invalid")
        #expect(valid.count >= 30 && invalid.count >= 40, "corpus too small")
        for s in valid {
            let r = try #require(parseRule(s), "valid: \(s)")
            #expect(formatRule(r) == s, "valid: \(s)")
        }
        for e in invalid {
            let s = try e.str("rule")
            let why = try e.str("why")
            let got = parseRuleResult(s)
            guard case .refused = got else {
                Issue.record("invalid (\(why)): \(s) accepted as \(got)")
                continue
            }
        }
    }

    // ---- web recurrence.test.ts ----

    @Test func acceptsTheCanonicalFormsAndGivesThemBack() {
        let accepted = [
            "FREQ=DAILY", "FREQ=DAILY;INTERVAL=99", "FREQ=DAILY;COUNT=1", "FREQ=DAILY;COUNT=999", "FREQ=WEEKLY",
            "FREQ=WEEKLY;INTERVAL=2", "FREQ=WEEKLY;BYDAY=MO", "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU",
            "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,SU;WKST=SU",
            "FREQ=WEEKLY;INTERVAL=3;BYDAY=TU,TH;WKST=WE", "FREQ=WEEKLY;BYDAY=MO;UNTIL=20261231", "FREQ=MONTHLY",
            "FREQ=MONTHLY;INTERVAL=2", "FREQ=MONTHLY;BYMONTHDAY=16", "FREQ=MONTHLY;BYMONTHDAY=31",
            "FREQ=MONTHLY;BYMONTHDAY=-1", "FREQ=MONTHLY;BYDAY=3MO", "FREQ=MONTHLY;BYDAY=4SU", "FREQ=MONTHLY;BYDAY=-1FR",
            "FREQ=MONTHLY;INTERVAL=3;BYDAY=1TU;COUNT=4", "FREQ=YEARLY", "FREQ=YEARLY;INTERVAL=2;UNTIL=20300101",
            "FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11", "FREQ=YEARLY;INTERVAL=4;BYMONTHDAY=29;BYMONTH=2",
        ]
        for s in accepted { #expect(formatRule(rule(s)) == s, "\(s)") }
    }

    @Test func readsEachPartIntoTheRule() {
        #expect(parseRule("FREQ=DAILY") == Rule(.daily))
        #expect(
            parseRule("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,SU;WKST=SU;COUNT=10")
                == Rule(.weekly, interval: 2, byDay: [.monday, .sunday], wkst: .sunday, count: 10)
        )
        #expect(
            parseRule("FREQ=MONTHLY;BYDAY=-1FR;UNTIL=20261231")
                == Rule(.monthly, nth: Nth(-1, .friday), until: epochDayOfCivil(2026, 12, 31))
        )
        #expect(parseRule("FREQ=MONTHLY;BYMONTHDAY=-1") == Rule(.monthly, monthDay: -1))
        #expect(parseRule("FREQ=YEARLY;BYMONTHDAY=29;BYMONTH=2") == Rule(.yearly, monthDay: 29, month: 2))
    }

    @Test func refusesWhatIsNotCanonical() {
        let refused = [
            "", "FREQ=DAILY;", "RRULE:FREQ=DAILY", "freq=daily", "FREQ=Daily", "FREQ=DAILY; INTERVAL=2", "FREQ=HOURLY",
            "INTERVAL=2", "INTERVAL=2;FREQ=DAILY", "FREQ=DAILY;INTERVAL=1", "FREQ=DAILY;INTERVAL=0",
            "FREQ=DAILY;INTERVAL=100", "FREQ=DAILY;INTERVAL=02", "FREQ=DAILY;INTERVAL=2.0", "FREQ=DAILY;INTERVAL=+2",
            "FREQ=DAILY;INTERVAL=2;INTERVAL=2", "FREQ=DAILY;FOO=1", "FREQ=DAILY;BYDAY=MO", "FREQ=DAILY;BYMONTHDAY=1",
            "FREQ=WEEKLY;BYDAY=TU,MO", "FREQ=WEEKLY;BYDAY=MO,MO", "FREQ=WEEKLY;BYDAY=", "FREQ=WEEKLY;BYDAY=1MO",
            "FREQ=WEEKLY;BYDAY=XX", "FREQ=WEEKLY;BYMONTHDAY=1", "FREQ=WEEKLY;BYDAY=MO;WKST=SU",
            "FREQ=WEEKLY;BYDAY=MO,TU;WKST=SU", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU;WKST=MO",
            "FREQ=WEEKLY;INTERVAL=2;WKST=SU", "FREQ=MONTHLY;BYMONTHDAY=0", "FREQ=MONTHLY;BYMONTHDAY=32",
            "FREQ=MONTHLY;BYMONTHDAY=-2", "FREQ=MONTHLY;BYDAY=5MO", "FREQ=MONTHLY;BYDAY=0MO", "FREQ=MONTHLY;BYDAY=+1MO",
            "FREQ=MONTHLY;BYDAY=-2MO", "FREQ=MONTHLY;BYDAY=MO", "FREQ=MONTHLY;BYDAY=1MO,2TU",
            "FREQ=MONTHLY;BYDAY=1MO;BYMONTHDAY=1", "FREQ=MONTHLY;BYMONTHDAY=1;BYMONTH=1",
            "FREQ=MONTHLY;BYMONTHDAY=1;WKST=SU", "FREQ=YEARLY;BYMONTH=11", "FREQ=YEARLY;BYMONTHDAY=16",
            "FREQ=YEARLY;BYMONTH=11;BYMONTHDAY=16", "FREQ=YEARLY;BYMONTHDAY=1;BYMONTH=13",
            "FREQ=YEARLY;BYMONTHDAY=-1;BYMONTH=2", "FREQ=YEARLY;BYMONTHDAY=30;BYMONTH=2",
            "FREQ=YEARLY;BYMONTHDAY=31;BYMONTH=4", "FREQ=YEARLY;BYDAY=MO", "FREQ=DAILY;COUNT=0", "FREQ=DAILY;COUNT=1000",
            "FREQ=DAILY;COUNT=-1", "FREQ=DAILY;COUNT=5;UNTIL=20261231", "FREQ=DAILY;UNTIL=20260231",
            "FREQ=DAILY;UNTIL=2026-12-31", "FREQ=DAILY;UNTIL=20261231T000000Z",
        ]
        for s in refused { #expect(parseRule(s) == nil, "\"\(s)\" must be refused") }
    }

    @Test func aRefusalSaysWhy() {
        func reason(_ s: String) -> String {
            if case let .refused(r) = parseRuleResult(s) { return r }
            return ""
        }
        #expect(reason("FREQ=DAILY;INTERVAL=1").contains("canonical"))
        #expect(reason("FREQ=DAILY;BYDAY=MO").contains("BY"))
        #expect(reason("FREQ=DAILY;COUNT=5;UNTIL=20261231").contains("COUNT"))
    }

    @Test func formatWritesTheCanonicalFormOfWhatItIsGiven() {
        #expect(formatRule(Rule(.weekly, byDay: [.friday, .monday, .wednesday, .monday])) == "FREQ=WEEKLY;BYDAY=MO,WE,FR")
        // WKST only where it changes the dates; Monday is never written.
        #expect(formatRule(Rule(.weekly, byDay: [.monday, .tuesday], wkst: .sunday)) == "FREQ=WEEKLY;BYDAY=MO,TU")
        #expect(formatRule(Rule(.weekly, interval: 2, byDay: [.monday], wkst: .sunday)) == "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO")
        #expect(
            formatRule(Rule(.weekly, interval: 2, byDay: [.monday, .tuesday], wkst: .monday))
                == "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU"
        )
        #expect(formatRule(Rule(.weekly, interval: 2, byDay: [.monday, .tuesday])) == "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU")
        // Duplicates do not count as days: one day, so no WKST (the string parses back).
        #expect(
            formatRule(Rule(.weekly, interval: 2, byDay: [.monday, .monday], wkst: .sunday)) == "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO"
        )
        #expect(
            formatRule(Rule(.yearly, monthDay: 1, month: 3, until: epochDayOfCivil(2030, 1, 1)))
                == "FREQ=YEARLY;BYMONTHDAY=1;BYMONTH=3;UNTIL=20300101"
        )
    }

    @Test func isSimpleMeansNoByParts() {
        #expect(rule("FREQ=DAILY;INTERVAL=3;COUNT=4").isSimple)
        #expect(rule("FREQ=WEEKLY;INTERVAL=2;UNTIL=20261231").isSimple)
        #expect(rule("FREQ=MONTHLY").isSimple)
        for s in ["FREQ=WEEKLY;BYDAY=MO", "FREQ=MONTHLY;BYDAY=3MO", "FREQ=MONTHLY;BYMONTHDAY=16",
                  "FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11"] {
            #expect(!rule(s).isSimple, "\(s)")
        }
    }

    // ---- Go recurrence_test.go: limits ----

    @Test func theLimitsOfEveryPart() {
        let cases: [(String, Bool)] = [
            ("FREQ=DAILY;INTERVAL=0", false), ("FREQ=DAILY;INTERVAL=2", true), ("FREQ=DAILY;INTERVAL=99", true),
            ("FREQ=DAILY;INTERVAL=100", false), ("FREQ=DAILY;COUNT=0", false), ("FREQ=DAILY;COUNT=1", true),
            ("FREQ=DAILY;COUNT=999", true), ("FREQ=DAILY;COUNT=1000", false), ("FREQ=DAILY;UNTIL=20260228", true),
            ("FREQ=DAILY;UNTIL=20260229", false), ("FREQ=DAILY;UNTIL=20280229", true),
            ("FREQ=DAILY;UNTIL=20260231", false),
            ("FREQ=MONTHLY;BYMONTHDAY=31", true), ("FREQ=MONTHLY;BYMONTHDAY=32", false),
            ("FREQ=MONTHLY;BYMONTHDAY=-1", true),
            ("FREQ=MONTHLY;BYDAY=4MO", true), ("FREQ=MONTHLY;BYDAY=5MO", false), ("FREQ=MONTHLY;BYDAY=-1MO", true),
            ("FREQ=YEARLY;BYMONTHDAY=29;BYMONTH=2", true), ("FREQ=YEARLY;BYMONTHDAY=30;BYMONTH=2", false),
            ("FREQ=YEARLY;BYMONTHDAY=30;BYMONTH=4", true), ("FREQ=YEARLY;BYMONTHDAY=31;BYMONTH=4", false),
            ("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU;WKST=SU", true), ("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;WKST=SU", false),
            ("FREQ=WEEKLY;BYDAY=MO,TU;WKST=SU", false), ("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU;WKST=MO", false),
        ]
        for (s, ok) in cases { #expect((parseRule(s) != nil) == ok, "\(s)") }
        #expect(parseRule(String(repeating: "FREQ=DAILY;", count: 1000) + "COUNT=1") == nil, "a long repeated rule must fail")
    }

    // ---- nextDate ----

    @Test func nextDateGivesUpAfter1000PeriodsOn29FebWithoutLeapYears() {
        // 2025 + 4k is never a leap year.
        #expect(nextDate(rule("FREQ=YEARLY;INTERVAL=4;BYMONTHDAY=29;BYMONTH=2"), anchor: day("2025-03-01"), after: day("2025-03-01")) == nil)
    }

    @Test func untilIsInclusive() {
        let r = rule("FREQ=DAILY;UNTIL=20261120")
        let a = day("2026-11-16")
        #expect(iso(nextDate(r, anchor: a, after: day("2026-11-19"))) == "2026-11-20")
        #expect(nextDate(r, anchor: a, after: day("2026-11-20")) == nil)
    }

    // ---- the day-by-day oracle (Foundation's Gregorian calendar, independent of the civil helpers under test) ----

    private static let utc: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(secondsFromGMT: 0) ?? c.timeZone
        return c
    }()

    private struct OracleDay {
        let year: Int
        let month: Int
        let day: Int
        /// ISO 1 Monday ... 7 Sunday.
        let weekday: Int
        let monthLength: Int

        init(_ n: Int) {
            let date = Date(timeIntervalSince1970: TimeInterval(n) * 86_400)
            let p = RuleTests.utc.dateComponents([.year, .month, .day, .weekday], from: date)
            year = p.year ?? 0
            month = p.month ?? 0
            day = p.day ?? 0
            weekday = ((p.weekday ?? 1) + 5) % 7 + 1
            monthLength = RuleTests.utc.range(of: .day, in: .month, for: date)?.count ?? 0
        }
    }

    private func oracleMatches(_ r: Rule, _ anchor: Int, _ n: Int) -> Bool {
        let a = OracleDay(anchor)
        let d = OracleDay(n)
        func mod(_ x: Int, _ m: Int) -> Int { ((x % m) + m) % m }
        switch r.freq {
        case .daily:
            return mod(n - anchor, r.interval) == 0
        case .weekly:
            let days = r.byDay?.map(\.rawValue) ?? [a.weekday]
            if !days.contains(d.weekday) { return false }
            let wkst = r.wkst?.rawValue ?? 1
            func startOf(_ m: Int) -> Int { m - mod(OracleDay(m).weekday - wkst, 7) }
            return mod((startOf(n) - startOf(anchor)) / 7, r.interval) == 0
        case .monthly:
            if mod((d.year * 12 + d.month) - (a.year * 12 + a.month), r.interval) != 0 { return false }
            if let nth = r.nth {
                if d.weekday != nth.weekday.rawValue { return false }
                return nth.n == -1 ? d.day + 7 > d.monthLength : (d.day + 6) / 7 == nth.n
            }
            let md = r.monthDay ?? a.day
            return md == -1 ? d.day == d.monthLength : d.day == md
        case .yearly:
            return mod(d.year - a.year, r.interval) == 0 && d.month == (r.month ?? a.month)
                && d.day == (r.monthDay ?? a.day)
        }
    }

    private let horizon = 3 * 366
    private let beyond = Int.min

    /// The first matching day after `after` within the horizon, nil past UNTIL, `beyond` when none within it.
    private func oracleNext(_ r: Rule, _ anchor: Int, _ after: Int) -> Int? {
        let until = r.until ?? Int.max
        for n in (after + 1)...(after + horizon) {
            if n > until { return nil }
            if oracleMatches(r, anchor, n) { return n }
        }
        return beyond
    }

    private static func randomRule(_ rand: inout SeededRandom, _ anchor: Int) -> Rule {
        let freq = Freq.allCases[rand.int(4)]
        let interval = rand.double() < 0.3 ? 1 : rand.int(2, 6)
        var byDay: [Weekday]?
        var nth: Nth?
        var monthDay: Int?
        var month: Int?
        var wkst: Weekday?
        if freq == .weekly && rand.double() < 0.8 {
            let days = Weekday.allCases.filter { _ in rand.double() < 0.4 }
            let chosen = days.isEmpty ? [Weekday(rawValue: rand.int(1, 8)) ?? .monday] : days
            byDay = chosen
            if interval > 1 && chosen.count >= 2 && rand.double() < 0.5 { wkst = Weekday(rawValue: rand.int(2, 8)) }
        } else if freq == .monthly {
            let k = rand.double()
            if k < 0.4 {
                monthDay = rand.double() < 0.2 ? -1 : rand.int(1, 32)
            } else if k < 0.8 {
                nth = Nth([1, 2, 3, 4, -1][rand.int(5)], Weekday(rawValue: rand.int(1, 8)) ?? .monday)
            }
        } else if freq == .yearly && rand.double() < 0.8 {
            let m = rand.int(1, 13)
            month = m
            monthDay = m == 2 && rand.double() < 0.5 ? 29 : rand.int(1, [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1] + 1)
        }
        let end = rand.double()
        var count: Int?
        var until: Int?
        if end < 0.2 {
            until = anchor + rand.int(0, 801)
        } else if end < 0.3 {
            count = rand.int(1, 1000)
        }
        return Rule(
            freq,
            interval: interval,
            byDay: byDay,
            nth: nth,
            monthDay: monthDay,
            month: month,
            wkst: wkst,
            count: count,
            until: until
        )
    }

    private static let trials: [(Rule, Int)] = {
        var rand = SeededRandom(seed: 20_261_117)
        let first = epochDayOfCivil(2023, 1, 1)
        let span = epochDayOfCivil(2030, 12, 31) - first
        return (0..<600).map { _ in
            let anchor = first + rand.int(span)
            return (randomRule(&rand, anchor), anchor)
        }
    }()

    @Test func theRandomRulesAreCanonical() {
        for (r, _) in Self.trials { #expect(parseRule(formatRule(r)) == r, "\(formatRule(r))") }
    }

    @Test func nextDateEqualsTheOracleOverAThreeYearHorizon() {
        for (r, anchor) in Self.trials {
            let label = "\(formatRule(r)) anchor \(isoOfEpochDay(anchor))"
            for after in [anchor - 40, anchor - 1, anchor, anchor + 1, anchor + 29, anchor + 200] {
                let want = oracleNext(r, anchor, after)
                let got = nextDate(r, anchor: anchor, after: after)
                if want == beyond {
                    if let got { #expect(got - after > horizon, "\(label) after \(isoOfEpochDay(after))") }
                } else {
                    #expect(iso(got) == iso(want), "\(label) after \(isoOfEpochDay(after))")
                }
            }
            // A chain of up to 12 steps from the anchor, within the horizon.
            var after = anchor
            for i in 0..<12 {
                if after > anchor + horizon { break }
                let want = oracleNext(r, anchor, after)
                let got = nextDate(r, anchor: anchor, after: after)
                if want == beyond {
                    if let got { #expect(got - after > horizon, "\(label)") }
                    break
                }
                #expect(iso(got) == iso(want), "\(label) step \(i)")
                guard let w = want else { break }
                after = w
            }
        }
    }

    @Test func matchesAgreesWithTheOracle() {
        for (r, anchor) in Self.trials {
            for n in (anchor - 60)...(anchor + 400) where matches(r, anchor: anchor, day: n) != oracleMatches(r, anchor, n) {
                Issue.record("\(formatRule(r)) anchor \(isoOfEpochDay(anchor)) day \(isoOfEpochDay(n))")
            }
        }
    }

    @Test func addIntervalClampsMonthAndYearEnds() {
        #expect(iso(addInterval(rule("FREQ=MONTHLY"), day("2027-01-31"))) == "2027-02-28")
        #expect(iso(addInterval(rule("FREQ=YEARLY"), day("2024-02-29"))) == "2025-02-28")
        #expect(iso(addInterval(rule("FREQ=YEARLY;INTERVAL=4"), day("2024-02-29"))) == "2028-02-29")
        #expect(iso(addInterval(rule("FREQ=WEEKLY"), day("2026-11-23"))) == "2026-11-30")
        #expect(iso(addInterval(rule("FREQ=DAILY;INTERVAL=3"), day("2026-11-16"))) == "2026-11-19")
    }
}
