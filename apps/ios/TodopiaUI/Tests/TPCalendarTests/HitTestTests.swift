// Port of apps/android/feature/calendar/src/test/kotlin/com/todopia/feature/calendar/gesture/HitTestTest.kt. Every
// expected size comes from `CalendarMetrics` (insets, the checkbox zone, the handle, the gap), so a design change of
// those values changes no test (root "Tests that survive design changes").
import Testing
@testable import TPCalendar

struct HitTestTests {
    let m = CalendarMetrics()
    let colW = 208.0
    let look = TaskLook(title: "T", hue: .blue)

    /// The width a column leaves for cards between its insets.
    var avail: Double { colW - m.insetL - m.insetR }

    func card(_ key: String, _ start: Int, _ end: Int, column: Int = 0, columns: Int = 1) -> CalendarCard {
        CalendarCard(
            key: key, task: key, day: 0, startMin: start, endMin: end, column: column, columns: columns,
            look: look, start: "", end: nil, label: key
        )
    }

    func bar(_ key: String, lane: Int, startCol: Int, span: Int, clippedStart: Bool = false) -> CalendarBar {
        CalendarBar(
            key: key, task: key, from: startCol, to: startCol + span - 1, lane: lane, startCol: startCol, span: span,
            clippedStart: clippedStart, look: look, label: key
        )
    }

    @Test func cascadedCardsRunToTheRightInsetAndTheLaterColumnIsOnTop() {
        let a = card("a", 600, 690, column: 0, columns: 2)
        let b = card("b", 630, 660, column: 1, columns: 2)
        #expect(m.cardLeft(a, colW: colW) == m.insetL)
        #expect(m.cardWidth(a, colW: colW) == avail)
        #expect(m.cardLeft(b, colW: colW) == m.insetL + avail / 2)
        #expect(m.cardWidth(b, colW: colW) == avail / 2)
        // Both end at the right inset.
        #expect(m.cardLeft(a, colW: colW) + m.cardWidth(a, colW: colW) == colW - m.insetR)
        #expect(m.cardLeft(b, colW: colW) + m.cardWidth(b, colW: colW) == colW - m.insetR)
        let cards = [a, b]
        let rightHalf = m.cardLeft(b, colW: colW) + m.cardWidth(b, colW: colW) / 2
        let leftHalf = m.insetL + avail / 4
        // Above b's start, a's whole width is a; over b, b wins.
        #expect(m.cardAt(cards, colW: colW, scale: 1, x: rightHalf, y: 610) == 0)
        #expect(m.cardAt(cards, colW: colW, scale: 1, x: rightHalf, y: 640) == 1)
        #expect(m.cardAt(cards, colW: colW, scale: 1, x: leftHalf, y: 640) == 0)
        // The right inset is an empty slot.
        #expect(m.cardAt(cards, colW: colW, scale: 1, x: colW - m.insetR / 2, y: 640) == nil)
        #expect(m.cardAt(cards, colW: colW, scale: 1, x: leftHalf, y: 700) == nil)
    }

    @Test func aShortTaskIsAsTallAsTheShortestPackGapShort() {
        let c = card("c", 600, 605)
        for scale in [1.0, 2.0] {
            #expect(m.cardHeight(c, scale: scale) == Double(minPackMinutes) * scale - m.gap)
        }
        // A longer task follows its minutes.
        #expect(m.cardHeight(card("d", 600, 660), scale: 1) == 60 - m.gap)
    }

    @Test func theCheckboxCornerIsTheCheckboxsUnlessTheCardIsTooShort() {
        let tall = card("t", 600, 660)
        let inZone = m.insetL + m.checkZone / 2
        #expect(m.spotOf(tall, colW: colW, scale: 1, x: inZone, y: 600 + m.checkZone / 2) == .check)
        #expect(m.spotOf(tall, colW: colW, scale: 1, x: m.insetL + m.checkZone + 1, y: 600 + m.checkZone / 2) == .body)
        #expect(m.spotOf(tall, colW: colW, scale: 1, x: inZone, y: 600 + m.checkZone + 1) == .body)
        // A card no taller than `checkMinHeight` has no checkbox.
        let minutes = Int(m.checkMinHeight + m.gap)
        let short = card("s", 600, 600 + minutes)
        #expect(m.cardHeight(short, scale: 1) <= m.checkMinHeight)
        #expect(m.spotOf(short, colW: colW, scale: 1, x: inZone, y: 601) == .body)
    }

    @Test func aLiftedCardsHandlesAreCentredOnItsEdgesTheTopOneFromItsMinimumHeight() {
        let c = card("c", 600, 660)
        let cx = m.cardLeft(c, colW: colW) + m.cardWidth(c, colW: colW) / 2
        let top = m.cardTop(c, scale: 1)
        let bottom = top + m.cardHeight(c, scale: 1)
        let reach = m.handle / 2 - 1 // within the target's half
        #expect(m.handleAt(c, colW: colW, scale: 1, x: cx, y: top - reach) == .top)
        #expect(m.handleAt(c, colW: colW, scale: 1, x: cx, y: bottom + reach) == .bottom)
        #expect(m.handleAt(c, colW: colW, scale: 1, x: cx - m.handle / 2 - 1, y: bottom) == nil)
        #expect(m.handleAt(c, colW: colW, scale: 1, x: cx, y: (top + bottom) / 2) == nil)
        // Shorter than `topHandleMinHeight`: only the bottom handle, which wins where the two would overlap.
        let short = card("s", 600, 600 + Int(m.topHandleMinHeight) - 1)
        #expect(m.cardHeight(short, scale: 1) < m.topHandleMinHeight)
        #expect(m.handleAt(short, colW: colW, scale: 1, x: cx, y: m.cardTop(short, scale: 1)) == .bottom)
        #expect(m.handleAt(short, colW: colW, scale: 1, x: cx, y: m.cardTop(short, scale: 1) - reach) == nil)
    }

    @Test func barsAreFoundByTheirLaneAndColumns() {
        let col = 100.0
        let bars = [bar("a", lane: 0, startCol: 0, span: 3), bar("b", lane: 1, startCol: 1, span: 1)]
        func laneMiddle(_ lane: Int) -> Double { Double(lane) * m.lane + m.barInset + m.barHeight / 2 }
        #expect(m.barAt(bars, colW: col, x: 2.5 * col, y: laneMiddle(0)) == 0)
        #expect(m.barAt(bars, colW: col, x: 1.5 * col, y: laneMiddle(1)) == 1)
        #expect(m.barAt(bars, colW: col, x: 0.5 * col, y: laneMiddle(1)) == nil)
        #expect(m.barAt(bars, colW: col, x: 3.5 * col, y: laneMiddle(0)) == nil)
    }

    @Test func aLiftedBarsHandlesAreOnItsUnclippedEnds() {
        let col = 100.0
        let b = bar("a", lane: 0, startCol: 1, span: 2)
        let cy = m.barTop(b) + m.barHeight / 2
        let left = m.barLeft(b, colW: col)
        let right = left + m.barWidth(b, colW: col)
        #expect(m.barHandleAt(b, colW: col, x: left + 1, y: cy) == .start)
        #expect(m.barHandleAt(b, colW: col, x: right - 1, y: cy) == .end)
        #expect(m.barHandleAt(b, colW: col, x: (left + right) / 2, y: cy) == nil)
        #expect(m.barHandleAt(bar("c", lane: 0, startCol: 1, span: 2, clippedStart: true), colW: col, x: left + 1, y: cy) == nil)
    }

    @Test func aBarsCheckboxMovesWithItsStickyContent() {
        let col = 100.0
        let b = bar("a", lane: 0, startCol: 0, span: 3)
        let left = m.barLeft(b, colW: col)
        let shift = col / 2
        #expect(m.onBarCheck(b, colW: col, x: left + m.checkZone / 2, stickyShift: 0))
        #expect(!m.onBarCheck(b, colW: col, x: left + m.checkZone / 2, stickyShift: shift))
        #expect(m.onBarCheck(b, colW: col, x: left + shift + m.checkZone / 2, stickyShift: shift))
        #expect(m.stickyShift(b, colW: col, visibleLeft: left + shift) == shift)
        #expect(m.stickyShift(b, colW: col, visibleLeft: left - 10) == 0)
        // Never past the room the bar leaves for its content.
        #expect(m.stickyShift(b, colW: col, visibleLeft: 10 * col) == m.barWidth(b, colW: col) - 2 * m.checkZone)
    }

    @Test func aHeaderIsItsLanesAndItsPaddingAndBarsGrowWithTheirTitleLine() {
        #expect(m.headerHeight(lanes: 2) == 2 * m.lane + headerPad)
        // A title line that fits keeps the bar; a taller one grows the bar and the lane by the same amount.
        #expect(m.fitting(titleLine: m.barHeight - 2 * m.barTextPad) == m)
        let tall = m.fitting(titleLine: m.barHeight + 10)
        #expect(tall.barHeight >= m.barHeight + 10 + 2 * m.barTextPad)
        #expect(tall.lane - tall.barHeight == m.lane - m.barHeight)
    }
}
