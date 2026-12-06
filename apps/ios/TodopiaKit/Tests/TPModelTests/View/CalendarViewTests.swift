// Port of apps/android/model/src/test/kotlin/com/todopia/model/view/CalendarViewTest.kt
// web/src/lib/model/calendar-view.test.ts.
import Foundation
import Testing
@testable import TPModel

private let defaults = CalendarViewState(.week)

private func parse(_ raw: String?, narrow: Bool = false) -> CalendarViewState { parseCalendarView(jsonObject(raw), narrow: narrow) }

private func dayView(_ s: CalendarViewState) -> CalendarViewState { with(s) { $0.view = .day } }

struct CalendarViewTests {
    @Test func usesTheDefaultsForNoValueDayWhenNarrow() {
        #expect(parse(nil) == defaults)
        #expect(parse(nil, narrow: true) == dayView(defaults))
    }

    @Test func fallsBackToTheDefaultsForBrokenOrWronglyShapedJSON() {
        for raw in ["{garbage", "", "null", "42", "[]", "\"week\""] {
            #expect(parse(raw) == defaults, "\(raw)")
            #expect(parse(raw, narrow: true) == dayView(defaults), "\(raw)")
        }
    }

    @Test func readsAValidValueWhateverTheWidth() {
        let v = CalendarViewState(.days, days: 5, pxPerMin: 2.5, headerExpanded: true, headerLanes: 4, dayProgress: false)
        let raw = #"{"view":"days","days":5,"pxPerMin":2.5,"headerExpanded":true,"headerLanes":4,"dayProgress":false}"#
        #expect(parse(raw) == v)
        #expect(parse(raw, narrow: true) == v)
        #expect(parse(#"{"view":"day"}"#).view == .day)
    }

    @Test func fallsBackPerField() {
        #expect(parse(#"{"view":"month","days":5}"#) == with(defaults) { $0.days = 5 })
        #expect(parse(#"{"view":"month"}"#, narrow: true).view == .day)
        #expect(parse(#"{"headerExpanded":"yes"}"#).headerExpanded == false)
        // A number is no boolean, a boolean no number (JSONSerialization would blur both).
        #expect(parse(#"{"headerExpanded":1}"#).headerExpanded == false)
        #expect(parse(#"{"days":true}"#).days == 3)
    }

    @Test func rejectsAnOutOfRangeOrNonIntegerDays() {
        for days in ["1", "0", "-3", "15", "100", "2.5", "\"3\"", "null"] {
            #expect(parse(#"{"days":\#(days)}"#).days == 3, "\(days)")
        }
        #expect(parse(#"{"days":\#(minDays)}"#).days == minDays)
        #expect(parse(#"{"days":\#(maxDays)}"#).days == maxDays)
        #expect(parse(#"{"days":4.0}"#).days == 4)
    }

    @Test func rejectsAnOutOfRangeOrNonFinitePxPerMin() {
        for px in ["0", "0.1", "-1", "4.01", "100", "\"2\"", "null"] {
            #expect(parse(#"{"pxPerMin":\#(px)}"#).pxPerMin == 1.0, "\(px)")
        }
        #expect(parse(#"{"pxPerMin":\#(minPxPerMin)}"#).pxPerMin == minPxPerMin)
        #expect(parse(#"{"pxPerMin":\#(maxPxPerMin)}"#).pxPerMin == maxPxPerMin)
    }

    @Test func headerLanesDefaultsTo2WhenMissingBrokenOrOutOfRangeAndAnOldStoredValueParses() {
        #expect(defaultHeaderLanes == 2)
        #expect(minHeaderLanes == 1 && maxHeaderLanes == 8)
        let old = parse(#"{"view":"days","days":5,"pxPerMin":2,"headerExpanded":true}"#)
        #expect(old == CalendarViewState(.days, days: 5, pxPerMin: 2.0, headerExpanded: true, headerLanes: 2, dayProgress: true))
        for lanes in ["0", "9", "100", "-1", "2.5", "\"4\"", "null"] {
            #expect(parse(#"{"headerLanes":\#(lanes)}"#).headerLanes == 2, "\(lanes)")
        }
        #expect(parse(#"{"headerLanes":4}"#).headerLanes == 4)
        #expect(parse(#"{"headerLanes":1}"#).headerLanes == 1)
        #expect(parse(#"{"headerLanes":8}"#).headerLanes == 8)
    }

    @Test func clampHeaderLanesRoundsAndLimitsTo1Through8ClampPxPerMinToTheZoomRange() {
        #expect([0.0, 99.0, 3.4, 5.0].map(clampHeaderLanes) == [1, 8, 3, 5])
        #expect(clampHeaderLanes(.nan) == 1)
        #expect([0.0, 9.0, 2.0].map(clampPxPerMin) == [0.25, 4.0, 2.0])
    }

    @Test func roundTripsThroughItsPersistedForm() throws {
        let v = CalendarViewState(.days, days: 9, pxPerMin: 0.5, headerExpanded: true, headerLanes: 6, dayProgress: false)
        #expect(parseCalendarView(v.toMap(), narrow: false) == v)
        // and through the JSON the owner writes
        let json = try JSONEncoder().encode(v.toMap())
        #expect(parseCalendarView(StoredValue.object(json: json), narrow: false) == v)
        #expect(v.span == 9)
        #expect(dayView(defaults).span == 1)
        #expect(defaults.span == 7)
    }

    @Test func dayProgressIsOnUnlessStoredOffAStoredValueThatIsNotABooleanIsIgnored() {
        #expect(parse(#"{"view":"week"}"#).dayProgress == true)
        #expect(parse(#"{"dayProgress":false}"#).dayProgress == false)
        #expect(parse(#"{"dayProgress":"no"}"#).dayProgress == true)
    }
}
