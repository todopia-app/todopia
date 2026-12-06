// Port of web/src/lib/features/calendar/night/night-counts.test.ts and the pure halves of the night's UI (hide the night,
// spec 2026-11-30 §2, §5, §8): the strip's counts (corner cases 1–6), the anchoring of an axis change, a zoom about a
// strip, where a night a gesture opened collapses, the handles' steps and clamps, the gutter's hour rules.
import Testing
import TPCore
import TPModel
@testable import TPCalendar

struct NightGeometryTests {
    func h(_ hh: Int, _ mm: Int = 0) -> Int { hh * 60 + mm }

    func card(_ key: String, _ start: Int, _ end: Int) -> CalendarCard {
        CalendarCard(key: key, task: key, day: 0, startMin: start, endMin: end, look: TaskLook(title: key, hue: .blue), start: "", end: nil, label: key)
    }

    func collapsed(_ s: Int, _ e: Int) -> TimeAxis { axisOf(Night(hidden: true, start: s, end: e), open: false) }

    // ---- Counts ----

    @Test func countsTheCardsWhollyInsideEachPieceByTheirRealMinutes() {
        let axis = collapsed(h(1), h(7))
        let cards = [
            card("exact", h(1), h(7)), // corner case 5: exactly on the piece, counted
            card("inside", h(2), h(3)),
            card("zero", h(4), h(4)), // corner case 6: zero-length, counted by its minutes
            card("short", h(5), h(5, 5)),
            card("crossing", h(0, 30), h(3)), // corner case 3: drawn, not counted
            card("spanning", h(0, 30), h(8)), // corner case 4
            card("day", h(9), h(10)),
        ]
        #expect(dayHidden(cards, axis: axis) == [4])
        #expect(dayHidden([card("day", h(9), h(10))], axis: axis) == nil, "nothing hidden: no counts")
        #expect(dayHidden(cards, axis: .identity) == nil)
        #expect(dayHidden(cards, axis: axisOf(Night(hidden: true, start: h(1), end: h(7)), open: true)) == nil)
    }

    @Test func aWrappedNightCountsEachOfItsTwoPieces() {
        // Corner case 1: 23:00–07:00 is two strips with a count each.
        let axis = collapsed(h(23), h(7))
        let cards = [card("a", h(1), h(2)), card("b", h(23), h(23, 30)), card("c", h(23, 30), 1440), card("d", h(12), h(13))]
        #expect(dayHidden(cards, axis: axis) == [1, 2])
    }

    // ---- The axis shown ----

    @Test func firstChangeIsTheEarliestPieceThatDiffers() {
        let shut = collapsed(h(1), h(7))
        #expect(firstChange(shut, shut.with(collapsed: false)) == h(1))
        #expect(firstChange(.identity, shut.with(collapsed: false)) == nil, "an open night lays out as the identity")
        #expect(firstChange(collapsed(h(23), h(7)), collapsed(h(23), h(8))) == 0)
        #expect(firstChange(shut, collapsed(h(1), h(8))) == h(1))
    }

    @Test func openingKeepsTheStripsTopInPlaceWhenItIsOnScreen() throws {
        let shut = collapsed(h(1), h(7))
        // Scrolled to y 30 (00:30) at 1 pt a minute: the strip's top (01:00, y 60) stays 30 pt below the viewport's top.
        let kept = try #require(axisAnchor(from: shut, to: shut.with(collapsed: false), top: 30, px: 1))
        #expect(kept.minute == Double(h(1)))
        #expect(kept.offset == 30)
        // Collapsing again from the open day keeps 01:00 there too.
        let back = try #require(axisAnchor(from: shut.with(collapsed: false), to: shut, top: 30, px: 1))
        #expect(back.minute == Double(h(1)) && back.offset == 30)
    }

    @Test func aStripAboveTheViewportAnchorsTheFirstVisibleMinuteAfterIt() throws {
        let shut = collapsed(h(1), h(7))
        // Scrolled past the strip to 09:00 (y 84 + 120): 09:00 stays at the top.
        let kept = try #require(axisAnchor(from: shut, to: shut.with(collapsed: false), top: 204, px: 1))
        #expect(kept.minute == Double(h(9)))
        #expect(kept.offset == 0)
        // The viewport's top on the strip itself: the piece's end, the first minute visible in both, stays.
        let onStrip = try #require(axisAnchor(from: shut, to: shut.with(collapsed: false), top: 70, px: 1))
        #expect(onStrip.minute == Double(h(7)))
        // Collapsing with the top inside the open night: its end.
        let inNight = try #require(axisAnchor(from: shut.with(collapsed: false), to: shut, top: Double(h(3)), px: 1))
        #expect(inNight.minute == Double(h(7)))
        // An explicit anchor wins.
        let given = try #require(axisAnchor(from: shut, to: shut.with(collapsed: false), top: 204, px: 1, anchor: Double(h(1))))
        #expect(given.minute == Double(h(1)))
        #expect(axisAnchor(from: .identity, to: shut.with(collapsed: false), top: 0, px: 1) == nil)
    }

    @Test func aZoomKeepsTheMinuteUnderTheFocusAndAStripUnderItWhenOnOne() {
        let shut = collapsed(h(1), h(7))
        // 09:00 under the focus 100 pt below the top: still there at 2 pt a minute.
        let y = shut.yAt(Double(h(9)), px: 1) - 100
        let next = anchoredScroll(y, focalY: 100, from: 1, to: 2, axis: shut)
        #expect(abs(shut.yAt(Double(h(9)), px: 2) - next - 100) < 1e-9)
        // On the strip (12 pt into it): the strip's top moves with the zoom, the 12 pt into it do not scale.
        let s0 = shut.yAt(Double(h(1)), px: 1) + 12 - 50
        let s1 = anchoredScroll(s0, focalY: 50, from: 1, to: 2, axis: shut)
        #expect(abs(shut.yAt(Double(h(1)), px: 2) + 12 - s1 - 50) < 1e-9)
        #expect(anchoredScroll(400, focalY: 100, from: 1, to: 2, axis: .identity) == 900)
    }

    @Test func aNightAGestureOpenedCollapsesAtWhatItDropped() {
        let pieces = collapsed(h(1), h(7)).pieces
        func at(_ s: Int, _ e: Int, draft: Bool = false) -> (Int, Bool) {
            let r = collapseAnchor(pieces: pieces, startMin: s, endMin: e, draft: draft)
            return (r.anchor, r.keepOpen)
        }
        // A card left visible: its start.
        #expect(at(h(9), h(10)).0 == h(9))
        // Dropped into the night (counted on the strip): its start.
        #expect(at(h(3), h(4)).0 == h(3))
        #expect(!at(h(3), h(4)).1)
        // Running out of the night: the night's end inside it.
        #expect(at(h(6), h(8)).0 == h(7))
        // A draft wholly inside keeps it open.
        #expect(at(h(3), h(4), draft: true).1)
        #expect(!at(h(6), h(8), draft: true).1)
    }

    @Test func theOpeningPositionPlacesNowOnTheAxis() {
        // Corner case 10: now inside the night sits on its strip at a third of the viewport; 10:00 is 4 h + a strip below 01:00.
        let shut = collapsed(h(1), h(7))
        #expect(scrollForNow(h(10), scale: 1, viewportH: 600, axis: shut) == 60 + 24 + 180 - 200)
        #expect(scrollForNow(h(4), scale: 1, viewportH: 600, axis: shut) == 60 + 12 - 200)
        #expect(scrollForNow(h(10), scale: 1, viewportH: 600) == Double(h(10)) - 200)
    }

    // ---- Handles (corner case 25) ----

    @Test func aHandleMovesInQuarterHoursAndNeverBreaksTheRangeRule() {
        let range = Night(hidden: true, start: h(1), end: h(7))
        #expect(nightDrag(range, handle: .start, minute: Double(h(0, 55))) == Night(hidden: true, start: h(1), end: h(7)))
        #expect(nightDrag(range, handle: .start, minute: Double(h(0, 38))) == Night(hidden: true, start: h(0, 45), end: h(7)))
        #expect(nightDrag(range, handle: .end, minute: Double(h(9, 8))) == Night(hidden: true, start: h(1), end: h(9, 15)))
        // Shorter than 1 h, start = end, longer than 18 h: refused (the handle stays).
        #expect(nightDrag(range, handle: .end, minute: Double(h(1, 30))) == nil)
        #expect(nightDrag(range, handle: .end, minute: Double(h(1))) == nil)
        #expect(nightDrag(range, handle: .start, minute: Double(h(12))) == nil)
        // The day's bottom line is midnight: 0.
        #expect(nightDrag(Night(hidden: true, start: h(22), end: h(23)), handle: .end, minute: 1440) == Night(hidden: true, start: h(22), end: 0))
        #expect(nightStepped(range, handle: .end, delta: 1) == Night(hidden: true, start: h(1), end: h(7, 15)))
        #expect(nightStepped(Night(hidden: true, start: 0, end: h(8)), handle: .start, delta: -1) == Night(hidden: true, start: h(23, 45), end: h(8)))
        #expect(nightStepped(Night(hidden: true, start: h(1), end: h(2)), handle: .end, delta: -1) == nil)
    }

    @Test func aHandleIsNeverClipped() {
        // Corner case 25a: a night from 00:00, its start handle wholly inside; one ending at 00:00, its wake handle on the
        // day's bottom line, wholly inside.
        let from0 = Night(hidden: true, start: 0, end: h(8))
        #expect(handleCenterY(lineY: handleLineY(from0, handle: .start, px: 1), height: 20, contentH: 1440) == 10)
        let to0 = Night(hidden: true, start: h(22), end: 0)
        #expect(handleLineY(to0, handle: .end, px: 1) == 1440)
        #expect(handleCenterY(lineY: 1440, height: 20, contentH: 1440) == 1430)
        #expect(handleCenterY(lineY: 420, height: 20, contentH: 1440) == 420)
    }

    // ---- The gutter ----

    @Test func theHoursOnACollapsedStripAreHiddenAndAnOpenNightsAreDimmed() {
        let shut = collapsed(h(1), h(7))
        #expect((0..<24).filter { hourOnStrip($0, axis: shut) } == [1, 2, 3, 4, 5, 6, 7])
        #expect(!hourOnStrip(3, axis: shut.with(collapsed: false)))
        let range = Night(hidden: true, start: h(1), end: h(7))
        #expect((0..<24).filter { hourDimmed($0, axis: shut.with(collapsed: false), range: range) } == [1, 2, 3, 4, 5, 6])
        #expect(!hourDimmed(3, axis: shut, range: range))
        #expect(!hourDimmed(3, axis: .identity, range: range))
    }
}
