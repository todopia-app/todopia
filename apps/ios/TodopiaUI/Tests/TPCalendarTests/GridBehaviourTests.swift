// The grid's behaviour around its host and UIKit: a tap that stops a scroll, reports held back during a host update,
// the ribbon's animation state, the header corner's work per frame, Dynamic Type, VoiceOver's actions and lists.
import Testing
import TPCore
import TPDesign
import UIKit
@testable import TPCalendar

@MainActor
struct GridBehaviourTests {
    let monday = weekStartDay(CalendarDemo.today, 1)

    func grid(span: Int = 3, size: CGSize = CGSize(width: 393, height: 760), traits: UIContentSizeCategory? = nil) -> (UIWindow, CalendarGridView) {
        let window = UIWindow(frame: CGRect(origin: .zero, size: size))
        if let traits { window.traitOverrides.preferredContentSizeCategory = traits }
        let g = CalendarGridView(snapshot: CalendarDemo.snapshot(), viewState: CalendarViewState(span: span, firstDay: monday, scrollMinute: 8 * 60))
        g.frame = window.bounds
        window.addSubview(g)
        window.isHidden = false
        g.layoutIfNeeded()
        return (window, g)
    }

    /// Yields until `done` holds (the next main-actor turns), at most `turns` times.
    func settle(turns: Int = 20, until done: () -> Bool) async {
        for _ in 0..<turns where !done() { await Task.yield() }
    }

    // ---- A tap that stops a scroll ----

    @Test func aTapThatStopsAMovingRibbonOpensNothingAndLowersTheLiftedItem() {
        let (w, g) = grid()
        defer { w.isHidden = true }
        let d = g.gestures
        // At rest a tap begins.
        _ = d.gestureRecognizer(d.tap, shouldReceive: UITouch())
        #expect(!d.tapStopsScroll)
        #expect(d.gestureRecognizerShouldBegin(d.tap))
        // While the ribbon moves (an animated jump), the touch only stops it.
        g.lifted = "report"
        g.show(day: monday + 2, animated: true)
        #expect(g.scrollMoving)
        g.lifted = "report"
        _ = d.gestureRecognizer(d.tap, shouldReceive: UITouch())
        #expect(d.tapStopsScroll)
        #expect(!d.gestureRecognizerShouldBegin(d.tap))
        #expect(g.lifted == nil)
    }

    // ---- The drag's own touch ----

    @Test func theDragFollowsItsFirstTouchAndDropsWhenThatFingerLifts() {
        let (w, g) = grid()
        defer { w.isHidden = true }
        var drafts = 0
        g.actions.draft = { _, _, _ in drafts += 1 }
        let d = g.gestures
        let first = UITouch()
        let second = UITouch()
        _ = d.gestureRecognizer(d.hold, shouldReceive: first)
        #expect(d.dragTouch === first)
        let f = g.touchFrame()
        let y = f.gridTop + 100
        d.begin(DragSession(press: .slot(GridPoint(day: monday, minute: f.minuteAt(y))), item: nil, x: 100, y: y, prefs: g.snapshot.prefs), in: g)
        // Another finger lifting changes nothing; the drag's own finger lifting with that one still down drops.
        d.touchesLifted([second], cancelled: false, remaining: 1)
        #expect(g.session != nil && drafts == 0)
        d.touchesLifted([first], cancelled: false, remaining: 1)
        #expect(g.session == nil && drafts == 1)
        #expect(d.dragTouch == nil)
    }

    // ---- Reports during a host update ----

    @Test func reportsRaisedDuringAHostUpdateArriveOnTheNextTurn() async {
        let (w, g) = grid()
        defer { w.isHidden = true }
        var states: [CalendarViewState] = []
        var days: [ClosedRange<EpochDay>] = []
        g.actions.viewStateChanged = { states.append($0) }
        g.actions.visibleDaysChanged = { days.append($0) }
        g.applyHostUpdate {
            g.setViewState(CalendarViewState(span: 3, firstDay: monday + 30, scrollMinute: 8 * 60))
        }
        #expect(states.isEmpty && days.isEmpty) // nothing while the host updates
        await settle { !states.isEmpty && !days.isEmpty }
        #expect(days.last?.lowerBound == monday + 30)
        #expect(states.last?.firstDay == monday + 30)
        // Outside an update a report is immediate.
        let before = states.count
        g.setTimeScale(g.timeScale * 2)
        #expect(states.count == before + 1)
    }

    // ---- The ribbon's animation ----

    @Test func anAnimatedJumpHoldsTheWindowAndARelayoutLandsItOnItsDay() {
        let (w, g) = grid(span: 1)
        defer { w.isHidden = true }
        var reported: [CalendarViewState] = []
        g.actions.viewStateChanged = { reported.append($0) }
        g.show(day: monday + 5, animated: true)
        #expect(g.isAnimatingRibbon)
        // A rotation mid-animation sets the offset without animation: the flag drops and the ribbon rests on the day.
        g.frame = CGRect(x: 0, y: 0, width: 760, height: 393)
        g.layoutIfNeeded()
        #expect(!g.isAnimatingRibbon)
        #expect(g.visibleDays.lowerBound == monday + 5)
        #expect(reported.last?.firstDay == monday + 5)
    }

    @Test func aDragThatBeginsMidAnimationEndsTheAnimation() {
        let (w, g) = grid()
        defer { w.isHidden = true }
        g.show(day: monday + 2, animated: true)
        #expect(g.isAnimatingRibbon)
        let f = g.touchFrame()
        let y = f.gridTop + 100
        g.gestures.begin(DragSession(press: .slot(GridPoint(day: monday, minute: f.minuteAt(y))), item: nil, x: 100, y: y, prefs: g.snapshot.prefs), in: g)
        #expect(!g.isAnimatingRibbon)
        g.gestures.end(drop: false, in: g)
    }

    @Test func aFarJumpReportsItsNewFirstDay() {
        let (w, g) = grid(span: 1)
        defer { w.isHidden = true }
        var reported: [CalendarViewState] = []
        g.actions.viewStateChanged = { reported.append($0) }
        let far = monday + 1000
        g.show(day: far, animated: true)
        g.layoutIfNeeded()
        #expect(g.visibleDays.lowerBound == far)
        #expect(reported.last?.firstDay == far)
    }

    @Test func theHostsWayBackToTheFirstDayJumpsAfterTheRibbonMovedAway() throws {
        let (w, g) = grid(span: 1)
        defer { w.isHidden = true }
        var reported: [CalendarViewState] = []
        g.actions.viewStateChanged = { reported.append($0) }
        // The user moves ten days on; the host keeps the reported state (the router) and hands it back.
        g.show(day: monday + 10, animated: false)
        g.layoutIfNeeded()
        let moved = try #require(reported.last)
        #expect(moved.firstDay == monday + 10)
        g.setViewState(moved)
        // Today (the router's `show(day:)`): the reported state with the home day again.
        var home = moved
        home.firstDay = monday
        g.setViewState(home)
        #expect(g.visibleDays.lowerBound == monday)
    }

    // ---- Work per frame ----

    @Test func theHeaderCornerIsConfiguredOnlyWhenItsStateChanges() {
        let (w, g) = grid(span: 7, size: CGSize(width: 852, height: 393))
        defer { w.isHidden = true }
        // A border drag lays the header out every frame; its first frame may change what the corner shows (more
        // lanes than shown), the next ones do not.
        g.headerDragLanes = 1
        g.headerHeightChanged()
        let before = g.stats.cornerConfigures
        for i in 1..<30 {
            g.headerDragLanes = 1 + Double(i) / 30
            g.headerHeightChanged()
        }
        g.laneScroll = 4
        g.layOutHeaderFrames()
        #expect(g.stats.cornerConfigures == before)
        g.toggleHeader()
        #expect(g.stats.cornerConfigures == before + 1)
    }

    // ---- Dynamic Type ----

    @Test func theDateRowAndTheBarsGrowWithTheirFonts() {
        let paint = CalendarPaint(style: .standard, traits: UITraitCollection(preferredContentSizeCategory: .accessibilityExtraExtraExtraLarge))
        let base = CalendarStyle.standard
        #expect(paint.dateRowHeight >= paint.weekdayLine + paint.numberBox)
        #expect(paint.dateRowHeight >= base.dateRowHeight)
        #expect(paint.metrics.barHeight >= Double(paint.titleLine))
        #expect(paint.metrics.lane >= paint.metrics.barHeight + 2 * paint.metrics.barInset)
        // The grid lays out and hit-tests with the same fitted sizes.
        let (w, g) = grid(traits: .accessibilityExtraExtraExtraLarge)
        defer { w.isHidden = true }
        #expect(g.paint.titleFont.pointSize > CalendarStyle.standard.cardTitle.base.pointSize) // the window's traits
        #expect(g.dateRowH == g.paint.dateRowHeight)
        #expect(g.touchFrame().metrics == g.paint.metrics)
        #expect(g.touchFrame().dateRowH == Double(g.dateRowH))
        #expect(g.dateRowH >= g.paint.weekdayFont.lineHeight + g.paint.dayNumberFont.lineHeight)
        for v in g.barViews.values { #expect(v.frame.height >= g.paint.titleLine) }
    }

    // ---- VoiceOver ----

    // ---- A theme change ----

    @Test func aNewStyleRestylesTheMountedCardsAtOnce() throws {
        let (w, g) = grid()
        defer { w.isHidden = true }
        let view = try #require(g.cardViews["report"])
        func families() -> [String] { view.subviews.compactMap { ($0 as? UILabel)?.font.familyName } }
        #expect(!families().isEmpty)
        // A theme picked in Settings: the cards on screen take its font (and its colours) without a scroll or a reload.
        g.setStyle(CalendarStyle(theme: .paper))
        let family = ThemeID.paper.font.googleName
        #expect(families().allSatisfy { $0.hasPrefix(family) }, "\(families())")
    }

    @Test func aCardsAccessibleMovesCallTheDropsMoveAndAnHourDraftsATask() throws {
        let (w, g) = grid()
        defer { w.isHidden = true }
        var moves: [CalendarMove] = []
        var drafts: [(EpochDay, Int, Int)] = []
        g.actions.move = { _, m in moves.append(m) }
        g.actions.draft = { drafts.append(($0, $1, $2)) }
        let view = try #require(g.cardViews["report"])
        let c = try #require(view.card)
        let later = try #require(view.accessibilityCustomActions?.first { $0.name == g.strings.moveLater })
        #expect(later.actionHandler?(later) == true)
        #expect(moves == [CalendarMove(
            span: .timed(startDay: c.day, startMin: c.startMin + gridMinutes, endDay: c.day, endMin: c.endMin + gridMinutes), edge: .both
        )])
        let column = try #require(g.columnViews[c.day])
        let nine = try #require((column.accessibilityElements ?? []).compactMap { $0 as? HourSlotElement }.first { $0.hour == 9 })
        #expect(nine.accessibilityActivate())
        #expect(drafts.count == 1)
        #expect(drafts.first?.0 == c.day && drafts.first?.1 == 9 * 60)
        #expect(drafts.first.map { $0.2 - $0.1 } == g.snapshot.prefs.defaultDurationMin)
    }

    @Test func accessibilityListsAreMadeOnlyWhenAsked() {
        let (w, g) = grid()
        defer { w.isHidden = true }
        let before = g.stats.accessibilityLists
        // Scrolls, a zoom and a snapshot do no accessibility work.
        g.show(day: monday + 1, animated: false)
        g.setTimeScale(g.timeScale * 1.5)
        g.grid.contentOffset.y += 200
        var next = g.snapshot
        next.nowMinute += 1
        g.setSnapshot(next)
        #expect(g.stats.accessibilityLists == before)
        // Asked, the lists are there.
        let groups = g.gridContent.accessibilityElements ?? []
        #expect(groups.count == g.mounted?.count)
        #expect(!(g.dateStrip.accessibilityElements ?? []).isEmpty)
        #expect(g.stats.accessibilityLists > before)
    }
}
