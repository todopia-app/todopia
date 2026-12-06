// Port of apps/android/feature/calendar/src/test/kotlin/com/todopia/feature/calendar/gesture/HeaderDropTest.kt (the
// `afterAt` cases; `headerKeys` is TPModel's `headerDropKeys` and is tested there), plus the place a drop makes.
import Testing
@testable import TPCalendar

struct HeaderDropTests {
    let rows = [GroupRow(task: "a", key: nil, lane: 0), GroupRow(task: "b", key: nil, lane: 1), GroupRow(task: "c", key: nil, lane: 2)]

    @Test func theDropStandsBelowTheBarsWhoseMiddleIsAboveThePointer() {
        #expect(afterAt(rows, moved: "x", laneY: 0.3) == nil)
        #expect(afterAt(rows, moved: "x", laneY: 0.7) == "a")
        #expect(afterAt(rows, moved: "x", laneY: 1.9) == "b")
        #expect(afterAt(rows, moved: "x", laneY: 5) == "c")
        // The moved bar itself is not a place.
        #expect(afterAt(rows, moved: "a", laneY: 0.7) == nil)
        #expect(afterAt(rows, moved: "c", laneY: 5) == "b")
    }

    func bar(_ id: String, from: Int, to: Int, lane: Int) -> CalendarBar {
        CalendarBar(
            key: id, task: id, from: from, to: to, headerKey: "k-\(id)", lane: lane, startCol: from - 100,
            span: to - from + 1, look: TaskLook(title: id, hue: .green), label: id
        )
    }

    @Test func aBarKeepsItsOffsetFromTheGrabbedDayAndTheGroupIsItsNewStartDays() {
        let header = CalendarHeader(
            from: 100, to: 106,
            bars: [bar("long", from: 100, to: 102, lane: 0), bar("x", from: 103, to: 103, lane: 0), bar("y", from: 103, to: 104, lane: 1)],
            laneCount: 2
        )
        // "long" grabbed on its second day (101) and dropped on 104: it starts on 103, among x and y.
        let place = headerPlace(header: header, press: .bar(id: "long", part: .body, day: 101), task: "long", day: 104, laneY: 1.8, span: nil)
        #expect(place.startDay == 103)
        #expect(place.group.map(\.task) == ["x", "y"])
        #expect(place.group.map(\.key) == ["k-x", "k-y"])
        #expect(place.after == "y")
        // A card dropped on a day starts its own group there.
        let card = headerPlace(header: header, press: .slot(GridPoint(day: 0, minute: 0)), task: "z", day: 100, laneY: 0.2, span: .allDay(from: 100, to: 100))
        #expect(card.startDay == 100)
        #expect(card.after == nil)
    }
}
