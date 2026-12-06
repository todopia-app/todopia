// The UIKit grid laid out from a snapshot: frames as relations (inside the day's column, ordered by time, scaled by the
// zoom: never a pixel literal of a design value), the reuse of views across snapshots and zooms, the window of mounted
// days, the callbacks (root "Tests that survive design changes").
import Testing
import TPCore
import UIKit
@testable import TPCalendar

@MainActor
struct GridLayoutTests {
    let monday = weekStartDay(CalendarDemo.today, 1)

    /// A grid in a window of `size`, showing `span` days from Monday, scrolled to 8:00.
    func grid(span: Int = 3, size: CGSize = CGSize(width: 393, height: 760), snapshot: CalendarSnapshot? = nil) -> (UIWindow, CalendarGridView) {
        let window = UIWindow(frame: CGRect(origin: .zero, size: size))
        let g = CalendarGridView(
            snapshot: snapshot ?? CalendarDemo.snapshot(),
            viewState: CalendarViewState(span: span, firstDay: monday, scrollMinute: 8 * 60)
        )
        g.frame = window.bounds
        window.addSubview(g)
        window.isHidden = false
        g.layoutIfNeeded()
        return (window, g)
    }

    func frameIn(_ g: CalendarGridView, _ v: UIView) -> CGRect { v.convert(v.bounds, to: g) }

    @Test func everyCardSitsInsideItsDaysColumnAndFollowsItsMinutes() throws {
        let (w, g) = grid()
        defer { w.isHidden = true }
        #expect(!g.cardViews.isEmpty)
        let ppm = CGFloat(g.timeScale)
        for (key, view) in g.cardViews {
            let card = try #require(view.card)
            #expect(card.key == key)
            let column = try #require(g.columnViews[card.day])
            let c = column.frame
            let f = view.frame
            #expect(f.minX >= c.minX && f.maxX <= c.maxX + 0.5, "\(key) inside its column")
            #expect(abs(f.minY - CGFloat(card.startMin) * ppm) <= 1, "\(key) starts at its minute")
            let minutes = CGFloat(max(card.endMin - card.startMin, minPackMinutes))
            #expect(f.height <= minutes * ppm && f.height >= minutes * ppm - 2, "\(key) is as tall as its duration")
        }
    }

    @Test func cascadedCardsShareTheColumnLaterColumnsFurtherRight() throws {
        let (w, g) = grid()
        defer { w.isHidden = true }
        let review = try #require(g.cardViews["design-review"]).frame
        let oneOnOne = try #require(g.cardViews["one-on-one"]).frame
        #expect(oneOnOne.minX > review.minX)
        #expect(abs(oneOnOne.maxX - review.maxX) <= 0.5) // both run to the right inset
        #expect(oneOnOne.minY > review.minY) // 10:30 after 10:00
    }

    @Test func barsSpanTheirDaysInTheirLanes() throws {
        let (w, g) = grid(span: 7, size: CGSize(width: 852, height: 393))
        defer { w.isHidden = true }
        let offsite = try #require(g.barViews["offsite"]) // Wednesday - Thursday, lane 0
        let parcel = try #require(g.barViews["parcel"]) // Wednesday, lane 1
        let wed = try #require(g.columnViews[monday + 2]).frame
        let thu = try #require(g.columnViews[monday + 3]).frame
        #expect(offsite.frame.minX >= wed.minX && offsite.frame.maxX <= thu.maxX)
        #expect(offsite.frame.maxX > thu.minX)
        #expect(parcel.frame.minY > offsite.frame.minY)
        #expect(parcel.frame.maxX <= wed.maxX)
    }

    @Test func aZoomScalesTheFramesAndKeepsEveryView() throws {
        let (w, g) = grid()
        defer { w.isHidden = true }
        let view = try #require(g.cardViews["report"])
        let before = view.frame
        let created = g.stats.cardsCreated
        let configured = g.stats.cardConfigures
        g.setTimeScale(g.timeScale * 2)
        #expect(g.cardViews["report"] === view)
        #expect(abs(view.frame.height - (before.height + 1) * 2 + 1) <= 1) // the 1 point gap is not scaled
        #expect(abs(view.frame.minY - before.minY * 2) <= 1)
        #expect(g.stats.cardsCreated == created)
        #expect(g.stats.cardConfigures == configured) // a zoom redraws nothing
    }

    @Test func aSnapshotWithOneChangedCardConfiguresExactlyThatView() throws {
        let (w, g) = grid()
        defer { w.isHidden = true }
        var next = g.snapshot
        let views = g.cardViews
        let created = g.stats.cardsCreated
        let configured = g.stats.cardConfigures
        var day = try #require(next.days[monday])
        let i = try #require(day.cards.firstIndex { $0.key == "budget" })
        day.cards[i].look.title = "Budget sync (moved room)"
        next.days[monday] = day
        g.setSnapshot(next)
        #expect(g.stats.cardConfigures == configured + 1)
        #expect(g.stats.cardsCreated == created)
        #expect(g.cardViews["budget"]?.card?.look.title == "Budget sync (moved room)")
        for (key, v) in views { #expect(g.cardViews[key] === v, "\(key) kept its view") }
    }

    @Test func aRemovedCardGoesBackToThePoolAndANewOneTakesIt() throws {
        let (w, g) = grid()
        defer { w.isHidden = true }
        var next = g.snapshot
        var day = try #require(next.days[monday])
        let gone = try #require(g.cardViews["lunch"])
        day.cards.removeAll { $0.key == "lunch" }
        next.days[monday] = day
        g.setSnapshot(next)
        #expect(g.cardViews["lunch"] == nil)
        #expect(gone.isHidden)
        let created = g.stats.cardsCreated
        var added = next.days[monday] ?? CalendarDay(day: monday, cards: [])
        var copy = try #require(day.cards.first { $0.key == "gym" })
        copy.key = "gym-2"
        copy.startMin = 13 * 60
        copy.endMin = 14 * 60
        added.cards.append(copy)
        next.days[monday] = added
        g.setSnapshot(next)
        #expect(g.cardViews["gym-2"] === gone)
        #expect(g.stats.cardsCreated == created)
    }

    @Test func aCheckboxTapShowsTheNewStateAtOnceAndCallsToggleOnce() throws {
        let (w, g) = grid()
        defer { w.isHidden = true }
        var toggled: [String] = []
        g.actions.toggle = { toggled.append($0.key) }
        let card = try #require(g.cardViews["report"]?.card)
        g.toggleItem(.card(card))
        #expect(toggled == ["report"])
        #expect(g.cardViews["report"]?.checked == true)
        // The next snapshot (the store's change) takes over from the pending state.
        g.setSnapshot(g.snapshot)
        #expect(g.cardViews["report"]?.checked == false)
    }

    @Test func theMountedDaysAreTheVisibleOnesAndTwoMoreEachSideAtRest() async throws {
        let (w, g) = grid()
        defer { w.isHidden = true }
        await Task.yield()
        #expect(g.visibleDays.lowerBound == monday)
        #expect(g.visibleDays.count == 3)
        let mounted = try #require(g.mounted)
        #expect(mounted.lowerBound <= monday - 1 && mounted.upperBound >= monday + 3)
        #expect(Set(g.columnViews.keys) == Set(mounted))
        #expect(Set(g.cellViews.keys) == Set(mounted))
    }

    @Test func aWeekOnAWideWindowStartsOnTheWeeksFirstDayAndANarrowOneShowsThree() {
        let (w, g) = grid(span: 3, size: CGSize(width: 852, height: 393))
        defer { w.isHidden = true }
        var reported: [CalendarViewState] = []
        g.actions.viewStateChanged = { reported.append($0) }
        g.show(day: monday + 2, animated: false)
        g.setSpan(7)
        #expect(g.visibleDays == monday...(monday + 6))
        #expect(reported.last?.span == 7)
        #expect(reported.last?.firstDay == monday)
        let (w2, narrow) = grid(span: 7)
        defer { w2.isHidden = true }
        #expect(narrow.visibleDays.count == 3)
    }

    @Test func theVisibleDaysAreReportedAsTheRibbonMoves() {
        let (w, g) = grid(span: 1)
        defer { w.isHidden = true }
        var seen: [ClosedRange<EpochDay>] = []
        g.actions.visibleDaysChanged = { seen.append($0) }
        g.show(day: monday + 4, animated: false)
        #expect(seen.last == (monday + 4)...(monday + 4))
    }

    @Test func farJumpsMoveTheCanvasOriginAndLandOnTheDay() {
        let (w, g) = grid(span: 1)
        defer { w.isHidden = true }
        let far = monday + 1000
        g.show(day: far, animated: false)
        g.layoutIfNeeded()
        #expect(g.visibleDays.lowerBound == far)
        #expect(g.geometry?.origin == far)
    }

    @Test func voiceOverReadsEachDayAsAGroupOfItsCardsInTimeOrder() throws {
        let (w, g) = grid()
        defer { w.isHidden = true }
        let column = try #require(g.columnViews[monday])
        #expect(column.accessibilityContainerType == .semanticGroup)
        let label = try #require(column.accessibilityLabel)
        #expect(label.contains("23"))
        let cards = (column.accessibilityElements ?? []).compactMap { $0 as? CardView }
        #expect(!cards.isEmpty)
        let starts = cards.compactMap { $0.card?.startMin }
        #expect(starts == starts.sorted())
        let first = try #require(cards.first)
        #expect(first.accessibilityLabel == first.card?.label)
        let names = (first.accessibilityCustomActions ?? []).map(\.name)
        let s = g.strings
        #expect(names.starts(with: [first.checked ? s.reopen : s.complete, s.open]))
        #expect(names.contains(s.moveLater) && names.contains(s.moveNextDay) && names.contains(s.longer))
        // The day's hours are in the group too, in time order with the cards.
        let elements = column.accessibilityElements ?? []
        let minutes = elements.compactMap { e -> Int? in
            if let c = e as? CardView { return c.card?.startMin }
            if let h = e as? HourSlotElement { return h.hour * 60 }
            return nil
        }
        #expect(elements.contains { $0 is HourSlotElement })
        #expect(minutes == minutes.sorted())
    }

    @Test func theLiftedCardShowsItsOutlineOverTheCardAndTheGhostFollowsTheSession() throws {
        let (w, g) = grid()
        defer { w.isHidden = true }
        let card = try #require(g.cardViews["report"])
        g.lifted = "report"
        g.placeOverlays()
        #expect(!g.liftedView.isHidden)
        #expect(g.liftedView.frame == card.frame)
        let c = try #require(card.card)
        var s = DragSession(
            press: .card(id: c.key, part: .body, at: GridPoint(day: c.day, minute: Double(c.startMin))), item: .card(c),
            x: 0, y: 0, prefs: g.snapshot.prefs
        )
        let f = g.touchFrame()
        s.update(x: f.xOfDay(c.day + 1) + 20, y: f.gridTop + Double(c.startMin + 60) * f.scale - f.scrollY, frame: f, header: g.snapshot.header)
        g.session = s
        g.setSource(c.key)
        g.placeOverlays()
        #expect(!g.ghostView.isHidden)
        let ghost = g.ghostView.frame
        let next = try #require(g.columnViews[c.day + 1]).frame
        #expect(ghost.minX >= next.minX && ghost.maxX <= next.maxX)
        #expect(ghost.minY > card.frame.minY)
        #expect(card.layer.opacity < 1) // the source dims in place
    }

    @Test func aDragCallsNothingUntilItsDropAndThenMovesOnceWithScrollingBack() throws {
        let (w, g) = grid()
        defer { w.isHidden = true }
        var moves: [CalendarMove] = []
        var other = 0
        g.actions.move = { _, m in moves.append(m) }
        g.actions.open = { _ in other += 1 }
        g.actions.headerMove = { _, _ in other += 1 }
        let c = try #require(g.cardViews["report"]?.card)
        let f = g.touchFrame()
        let y0 = f.gridTop + Double(c.startMin + 10) * f.scale - f.scrollY
        let x0 = f.xOfDay(c.day) + 30
        let press = Press.card(id: c.key, part: .body, at: GridPoint(day: c.day, minute: f.minuteAt(y0)))
        g.gestures.begin(DragSession(press: press, item: .card(c), x: x0, y: y0, prefs: g.snapshot.prefs), in: g)
        #expect(!g.ribbon.isScrollEnabled && !g.grid.isScrollEnabled)
        for step in 1...6 {
            g.gestures.move(to: CGPoint(x: x0, y: y0 + Double(step) * 10), in: g)
        }
        #expect(moves.isEmpty && other == 0)
        #expect(g.cardViews["report"]?.card == c) // the snapshot is untouched mid-drag
        g.gestures.end(drop: true, in: g)
        #expect(moves == [CalendarMove(span: .timed(startDay: c.day, startMin: c.startMin + 60, endDay: c.day, endMin: c.endMin + 60), edge: .both)])
        #expect(other == 0)
        #expect(g.ribbon.isScrollEnabled && g.grid.isScrollEnabled)
        #expect(g.ghostView.isHidden)
    }

    @Test func aCancelledDragCallsNothing() throws {
        let (w, g) = grid()
        defer { w.isHidden = true }
        var calls = 0
        g.actions.draft = { _, _, _ in calls += 1 }
        let f = g.touchFrame()
        let y0 = f.gridTop + 300
        g.gestures.begin(DragSession(press: .slot(GridPoint(day: monday, minute: f.minuteAt(y0))), item: nil, x: 100, y: y0, prefs: g.snapshot.prefs), in: g)
        g.gestures.move(to: CGPoint(x: 100, y: y0 + 80), in: g)
        g.gestures.end(drop: false, in: g)
        #expect(calls == 0)
        #expect(g.session == nil)
    }

    @Test func theGridIsFreedWhenItLeavesItsWindow() {
        weak var weakGrid: CalendarGridView?
        weak var weakDriver: GestureDriver?
        autoreleasepool {
            let (w, g) = grid()
            g.actions.open = { [weak g] _ in g?.lower() }
            g.lifted = "report"
            g.placeOverlays()
            weakGrid = g
            weakDriver = g.gestures
            g.removeFromSuperview()
            w.isHidden = true
        }
        #expect(weakGrid == nil)
        #expect(weakDriver == nil)
    }
}
