// Port of apps/android/feature/editor/src/test/kotlin/com/todopia/feature/editor/schedule/RepeatRulesTest.kt (the cases
// of web/src/lib/widgets/schedule/repeat-rules.test.ts), plus the labels of RepeatLabels.kt.
import Foundation
import Testing
@testable import TPEditor
import TPModel

private func rule(_ s: String) -> Rule {
    guard let r = parseRule(s) else { preconditionFailure("not a rule: \(s)") }
    return r
}

private func rrules(_ start: String) -> [(PresetKey, String)] {
    panelPresets(day(start)).map { ($0.key, formatRule($0.rule)) }
}

private func has(_ list: [(PresetKey, String)], _ key: PresetKey, _ s: String) -> Bool {
    list.contains { $0.0 == key && $0.1 == s }
}

struct RepeatRulesTests {
    @Test func aMondayThe16thOffersDayAndNthWeekdayButNoLast() {
        let got = rrules("2026-11-16")
        #expect(got.map(\.0) == [.daily, .weekly, .weekdays, .monthlyDay, .monthlyNth, .yearly])
        #expect(got.map(\.1) == [
            "FREQ=DAILY", "FREQ=WEEKLY;BYDAY=MO", "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "FREQ=MONTHLY;BYMONTHDAY=16",
            "FREQ=MONTHLY;BYDAY=3MO", "FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11",
        ])
    }

    @Test func aFridayThe30thAlsoOffersTheLastFridayAndTheLastDay() {
        let got = Array(rrules("2026-10-30").dropFirst(3))
        #expect(got.map(\.0) == [.monthlyDay, .monthlyLast, .monthlyLastDay, .yearly])
        #expect(got.map(\.1) == [
            "FREQ=MONTHLY;BYMONTHDAY=30", "FREQ=MONTHLY;BYDAY=-1FR", "FREQ=MONTHLY;BYMONTHDAY=-1",
            "FREQ=YEARLY;BYMONTHDAY=30;BYMONTH=10",
        ])
    }

    @Test func the25thOfA31DayMonthIsBothTheFourthAndTheLastWeekday() {
        #expect(rrules("2026-12-25").map(\.0) == [
            .daily, .weekly, .weekdays, .monthlyDay, .monthlyNth, .monthlyLast, .yearly,
        ])
    }

    @Test func the31stAnd29FebruaryKeepTheirDay() {
        #expect(rrules("2026-12-31").contains { $0.0 == .monthlyLastDay })
        #expect(has(rrules("2026-12-31"), .monthlyDay, "FREQ=MONTHLY;BYMONTHDAY=31"))
        let leap = rrules("2028-02-29")
        #expect(has(leap, .yearly, "FREQ=YEARLY;BYMONTHDAY=29;BYMONTH=2"))
        #expect(leap.contains { $0.0 == .monthlyLastDay })
    }

    @Test func everyPresetIsCanonical() {
        for start in ["2026-11-16", "2026-10-30", "2026-12-31", "2028-02-29"] {
            for p in panelPresets(day(start)) { #expect(parseRule(formatRule(p.rule)) == p.rule, "\(start) \(p.key)") }
        }
    }

    @Test func presetKeyOfNamesEachPresetByItsRule() {
        for start in ["2026-11-16", "2026-10-30", "2028-02-29"] {
            for p in panelPresets(day(start)) { #expect(presetKeyOf(p.rule, day(start)) == p.key) }
        }
    }

    @Test func anEndDoesNotMakeAPresetCustom() {
        #expect(presetKeyOf(rule("FREQ=WEEKLY;BYDAY=MO;COUNT=4"), day("2026-11-16")) == .weekly)
        #expect(presetKeyOf(rule("FREQ=DAILY;UNTIL=20261231"), day("2026-11-16")) == .daily)
    }

    @Test func aRuleWithoutByPartsTakesThemFromTheStart() {
        #expect(presetKeyOf(rule("FREQ=WEEKLY"), day("2026-11-16")) == .weekly)
        #expect(presetKeyOf(rule("FREQ=WEEKLY"), day("2026-11-17")) == .weekly)
        #expect(presetKeyOf(rule("FREQ=MONTHLY"), day("2026-11-16")) == .monthlyDay)
        #expect(presetKeyOf(rule("FREQ=YEARLY"), day("2026-11-16")) == .yearly)
    }

    @Test func anythingElseIsCustom() {
        for s in ["FREQ=DAILY;INTERVAL=2", "FREQ=WEEKLY;BYDAY=TU", "FREQ=WEEKLY;BYDAY=MO,TH", "FREQ=MONTHLY;BYDAY=2MO"] {
            #expect(presetKeyOf(rule(s), day("2026-11-16")) == .custom, "\(s)")
        }
    }

    @Test func explicitWritesTheByPartsTheStartGivesAndKeepsTheOnesTheRuleHas() {
        func e(_ s: String, _ start: String) -> String { formatRule(explicit(rule(s), day(start))) }
        #expect(e("FREQ=DAILY", "2026-11-16") == "FREQ=DAILY")
        #expect(e("FREQ=WEEKLY", "2026-11-16") == "FREQ=WEEKLY;BYDAY=MO")
        #expect(e("FREQ=WEEKLY;INTERVAL=2", "2026-11-17") == "FREQ=WEEKLY;INTERVAL=2;BYDAY=TU")
        #expect(e("FREQ=MONTHLY;COUNT=3", "2026-11-16") == "FREQ=MONTHLY;BYMONTHDAY=16;COUNT=3")
        #expect(e("FREQ=YEARLY", "2026-11-16") == "FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11")
        #expect(e("FREQ=WEEKLY;BYDAY=TH", "2026-11-16") == "FREQ=WEEKLY;BYDAY=TH")
        #expect(e("FREQ=MONTHLY;BYDAY=2MO", "2026-11-16") == "FREQ=MONTHLY;BYDAY=2MO")
    }

    private func view(_ s: String, _ start: String) -> [String] {
        monthlyChoices(rule(s), day(start)).map { c in
            let kind = switch c.kind {
            case .day: "DAY"
            case .nth: "NTH"
            case .lastWeekday: "LAST_WEEKDAY"
            case .last: "LAST"
            }
            let detail = c.day.map(String.init) ?? c.nth.map { "\($0.n)\($0.weekday.code)" } ?? ""
            return (c.checked ? "*" : "") + kind + ":" + detail
        }
    }

    @Test func monthlyChoicesLabelTheChosenOneFromTheRuleAndTheRestFromTheStart() {
        #expect(view("FREQ=MONTHLY;BYMONTHDAY=16", "2026-11-16") == ["*DAY:16", "NTH:3MO", "LAST:"])
        #expect(view("FREQ=MONTHLY;BYMONTHDAY=5", "2026-11-16")[0] == "*DAY:5")
        #expect(view("FREQ=MONTHLY;BYDAY=2TU", "2026-11-16").contains("*NTH:2TU"))
    }

    @Test func aStartThatIsBothTheFourthAndTheLastWeekdayOffersBoth() {
        // 25 Dec 2026 is a Friday: the fourth and the last.
        let kinds = monthlyChoices(rule("FREQ=MONTHLY;BYMONTHDAY=25"), day("2026-12-25")).map(\.kind)
        #expect(kinds == [.day, .nth, .lastWeekday, .last])
        #expect(formatRule(withMonthly(rule("FREQ=MONTHLY"), .nth, day("2026-12-25"))) == "FREQ=MONTHLY;BYDAY=4FR")
        #expect(
            formatRule(withMonthly(rule("FREQ=MONTHLY"), .lastWeekday, day("2026-12-25"))) == "FREQ=MONTHLY;BYDAY=-1FR"
        )
        #expect(view("FREQ=MONTHLY;BYDAY=-1FR", "2026-12-25").contains("*LAST_WEEKDAY:-1FR"))
    }

    @Test func aFifthWeekdayHasOnlyTheLastOne() {
        #expect(monthlyChoices(rule("FREQ=MONTHLY;BYMONTHDAY=30"), day("2026-10-30")).map(\.kind) == [
            .day, .lastWeekday, .last,
        ])
    }

    @Test func simplifyDropsTheByPartsAndTheWeekStartAndKeepsTheIntervalAndTheEnd() {
        #expect(
            formatRule(simplify(rule("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;WKST=SU;COUNT=3")))
                == "FREQ=WEEKLY;INTERVAL=2;COUNT=3"
        )
        #expect(formatRule(simplify(rule("FREQ=MONTHLY;BYDAY=3MO;UNTIL=20270101"))) == "FREQ=MONTHLY;UNTIL=20270101")
        #expect(formatRule(simplify(rule("FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11"))) == "FREQ=YEARLY")
    }

    @Test func withEndSetsOneEndAndClearsTheOther() {
        let r = rule("FREQ=DAILY;COUNT=4")
        #expect(formatRule(withEnd(r, .on(day("2026-12-01")))) == "FREQ=DAILY;UNTIL=20261201")
        #expect(formatRule(withEnd(rule("FREQ=DAILY;UNTIL=20261201"), .after(5))) == "FREQ=DAILY;COUNT=5")
        #expect(formatRule(withEnd(r, .never)) == "FREQ=DAILY")
        #expect(withEnd(rule("FREQ=DAILY"), .after(0)).count == 1)
        #expect(withEnd(rule("FREQ=DAILY"), .after(5000)).count == 999)
    }

    @Test func withIntervalClampsAndChangesTheUnitDroppingThePartsOfTheOldOne() {
        #expect(withInterval(rule("FREQ=DAILY"), 0).interval == 1)
        #expect(withInterval(rule("FREQ=DAILY"), 120).interval == 99)
        #expect(formatRule(withInterval(rule("FREQ=DAILY"), 2)) == "FREQ=DAILY;INTERVAL=2")
        #expect(
            formatRule(withInterval(rule("FREQ=WEEKLY;BYDAY=MO,TH;COUNT=3"), 2, freq: .monthly))
                == "FREQ=MONTHLY;INTERVAL=2;COUNT=3"
        )
        #expect(
            formatRule(withInterval(rule("FREQ=WEEKLY;BYDAY=MO,TH"), 2, freq: .weekly))
                == "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH"
        )
    }

    @Test func withWeekdaysWritesWkstOnlyWhereItMatters() {
        func w(_ s: String, _ days: [Int], _ ws: Int) -> String {
            formatRule(withWeekdays(rule(s), days.compactMap { Weekday(rawValue: $0) }, weekStart: ws))
        }
        #expect(w("FREQ=WEEKLY", [1, 4], 7) == "FREQ=WEEKLY;BYDAY=MO,TH")
        #expect(w("FREQ=WEEKLY;INTERVAL=2", [4, 1], 7) == "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;WKST=SU")
        #expect(w("FREQ=WEEKLY;INTERVAL=2", [1, 4], 1) == "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH")
        #expect(w("FREQ=WEEKLY;INTERVAL=2", [4], 7) == "FREQ=WEEKLY;INTERVAL=2;BYDAY=TH")
        #expect(w("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;WKST=SU", [1, 4], 1) == "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH")
        #expect(w("FREQ=WEEKLY;INTERVAL=2", [1, 4], 6) == "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;WKST=SA")
    }

    @Test func withWeekdaysSortsAndDedupesAndRefusesNone() {
        #expect(withWeekdays(rule("FREQ=WEEKLY"), [.friday, .monday, .friday], weekStart: 1).byDay == [.monday, .friday])
        let r = rule("FREQ=WEEKLY;BYDAY=MO")
        #expect(withWeekdays(r, [], weekStart: 1) == r)
    }

    @Test func withMonthlyPicksTheDayTheNthWeekdayOrTheLastDayFromTheStart() {
        let r = rule("FREQ=MONTHLY;INTERVAL=2")
        let start = day("2026-11-16")
        #expect(formatRule(withMonthly(r, .day, start)) == "FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=16")
        #expect(formatRule(withMonthly(r, .nth, start)) == "FREQ=MONTHLY;INTERVAL=2;BYDAY=3MO")
        #expect(formatRule(withMonthly(r, .last, start)) == "FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=-1")
        // A fifth weekday is the last one.
        #expect(formatRule(withMonthly(r, .nth, day("2026-10-30"))) == "FREQ=MONTHLY;INTERVAL=2;BYDAY=-1FR")
        // One choice replaces the other.
        #expect(formatRule(withMonthly(rule("FREQ=MONTHLY;BYDAY=3MO"), .day, start)) == "FREQ=MONTHLY;BYMONTHDAY=16")
    }

    @Test func theWrittenRuleCarriesEveryByPartInDueModeAndIsSimpleInCompletionMode() {
        let start = day("2026-11-17")
        // A unit switch writes FREQ=WEEKLY;BYDAY=TU, not a bare FREQ=WEEKLY.
        #expect(rruleToWrite(rule("FREQ=WEEKLY"), completion: false, start: start, weekStart: 1) == "FREQ=WEEKLY;BYDAY=TU")
        #expect(rruleToWrite(rule("FREQ=WEEKLY"), completion: true, start: start, weekStart: 1) == "FREQ=WEEKLY")
        // The week start where it matters.
        #expect(
            rruleToWrite(rule("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH"), completion: false, start: start, weekStart: 7)
                == "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;WKST=SU"
        )
        #expect(rruleToWrite(nil, completion: false, start: start, weekStart: 1) == "")
    }

    // MARK: - Labels (RepeatLabels.kt)

    @Test func presetLabelsNameTheStartsParts() {
        let start = day("2026-11-16")
        #expect(presetLabel(.weekly, start, completion: false, UK) == "Weekly on Monday")
        #expect(presetLabel(.weekly, start, completion: true, UK) == "Weekly")
        #expect(presetLabel(.monthlyDay, start, completion: false, UK) == "Monthly on day 16")
        #expect(presetLabel(.monthlyNth, start, completion: false, UK) == "Monthly on the third Monday")
        #expect(presetLabel(.yearly, start, completion: false, UK) == "Yearly on 16 Nov")
        #expect(presetLabel(.monthlyLast, day("2026-10-30"), completion: false, UK) == "Monthly on the last Friday")
    }

    @Test func aRuleIsDescribedWithItsEnd() {
        let start = day("2026-11-16")
        #expect(ruleDescription(rule("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;COUNT=3"), start, completion: false, UK)
            == "Every 2 weeks on Mon, Thu, 3 times")
        #expect(ruleDescription(rule("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"), start, completion: false, UK) == "Every weekday")
        #expect(ruleDescription(rule("FREQ=MONTHLY;BYDAY=-1FR"), start, completion: false, UK)
            == "Monthly on the last Friday")
        #expect(ruleDescription(rule("FREQ=DAILY;UNTIL=20261231"), start, completion: false, UK)
            == "Daily, until 31 Dec 2026")
        #expect(ruleDescription(rule("FREQ=WEEKLY;INTERVAL=2"), start, completion: true, UK) == "Every 2 weeks")
        #expect(ruleDescription(rule("FREQ=YEARLY"), start, completion: false, UK) == "Yearly on 16 Nov")
    }

    @Test func theChipSaysTheCadence() {
        #expect(repeatChipText(rule("FREQ=DAILY")) == "Daily")
        #expect(repeatChipText(rule("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR")) == "Every weekday")
        #expect(repeatChipText(rule("FREQ=MONTHLY;INTERVAL=3")) == "Every 3 months")
        #expect(repeatChipText(rule("FREQ=YEARLY;BYMONTHDAY=1;BYMONTH=1")) == "Yearly")
    }

    @Test func theMonthlyRadiosAreNamed() {
        let names = monthlyChoices(rule("FREQ=MONTHLY;BYMONTHDAY=25"), day("2026-12-25")).map { monthlyChoiceLabel($0, UK) }
        #expect(names == ["On day 25", "On the fourth Friday", "On the last Friday", "On the last day"])
    }
}
