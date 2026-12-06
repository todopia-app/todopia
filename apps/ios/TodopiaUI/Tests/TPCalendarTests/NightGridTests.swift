// The grid with a hidden night (spec 2026-11-30 §2, §3, §5, §6, §8; ADR 0056), the UIKit half of the web's
// NightStrip.browser.test.ts and the night cases of Calendar's browser tests: off is today's grid (no night view, the
// columns' lines), a collapsed night shortens the day and places by the axis, hides and counts what lies wholly in it,
// opens on a tap and stays anchored, holds its axis during a drag, opens under a held drag and collapses after it, keeps
// a drop out of it, writes one command per handle release, and opens for a reveal. Relations and model values only.
import QuartzCore
import Testing
import TPCore
import TPModel
import UIKit
@testable import TPCalendar

@MainActor
struct NightGridTests {
    let monday = TPCalendar.weekStartDay(CalendarDemo.today, 1)

    func h(_ hh: Int, _ mm: Int = 0) -> Int { hh * 60 + mm }

    func card(_ key: String, _ day: EpochDay, _ start: Int, _ end: Int) -> CalendarCard {
        CalendarCard(key: key, task: key, day: day, startMin: start, endMin: end, look: TaskLook(title: key, hue: .green), start: "", end: nil, label: key)
    }

    /// Monday with a card wholly in the night (02:00–03:00), one crossing its end (06:30–08:00) and one in the day.
    func snapshot(night: Night? = Night(hidden: true, start: 60, end: 420), now: Int = 600) -> CalendarSnapshot {
        let cards = [card("asleep", monday, h(2), h(3)), card("waking", monday, h(6, 30), h(8)), card("work", monday, h(10), h(11))]
        var prefs = CalendarPrefs()
        if let night { prefs.night = night }
        return CalendarSnapshot(
            from: monday - 7, to: monday + 13, days: [CalendarDay(day: monday, cards: cards)], header: .empty,
            today: monday, nowMinute: now, prefs: prefs
        )
    }

    func grid(_ s: CalendarSnapshot, scrollMinute: Int = 0, size: CGSize = CGSize(width: 393, height: 760)) -> (UIWindow, CalendarGridView) {
        let window = UIWindow(frame: CGRect(origin: .zero, size: size))
        let g = CalendarGridView(snapshot: s, viewState: CalendarViewState(span: 3, firstDay: monday, scrollMinute: scrollMinute))
        g.frame = window.bounds
        window.addSubview(g)
        window.isHidden = false
        g.layoutIfNeeded()
        return (window, g)
    }

    /// The strip's top on screen (grid view points), from the first band.
    func stripTopOnScreen(_ g: CalendarGridView) -> CGFloat {
        g.gridTop + (g.nightBands.first?.frame.minY ?? 0) - g.grid.contentOffset.y
    }

    // ---- Off (corner case 27) ----

    @Test func offIsTodaysGridNoNightViewTheColumnsLinesTheWholeDay() {
        let (w, g) = grid(snapshot(night: nil))
        defer { w.isHidden = true }
        #expect(g.shownAxis == .identity)
        #expect(g.nightBands.isEmpty && g.nightLines == nil)
        #expect(abs(g.contentHeight - 1440 * CGFloat(g.timeScale)) < 0.001)
        #expect(g.cardViews["asleep"] != nil, "every card drawn")
        #expect(g.gutter.night == nil, "no night controls built")
        // A range the rule refuses shows the whole day too.
        let (w2, g2) = grid(snapshot(night: Night(hidden: true, start: 60, end: 90)))
        defer { w2.isHidden = true }
        #expect(g2.shownAxis == .identity && g2.nightBands.isEmpty)
    }

    // ---- Collapsed ----

    @Test func aCollapsedNightShortensTheDayAndPlacesByTheAxis() throws {
        let (w, g) = grid(snapshot())
        defer { w.isHidden = true }
        let axis = g.shownAxis
        #expect(axis.collapsed && axis.pieces == [NightPiece(from: 60, to: 420)])
        let px = Double(g.timeScale)
        #expect(abs(Double(g.contentHeight) - axis.dayHeight(px: px)) < 0.001)
        // The day fills the grid at the floor: the strips do not scale.
        #expect(abs(Double(g.zoomFloor()) - max(CalendarViewState.minScale, (Double(g.gridViewportHeight) - stripPoints) / 1080)) < 1e-9)
        let work = try #require(g.cardViews["work"]).frame
        #expect(abs(Double(work.minY) - axis.yAt(Double(h(10)), px: px)) <= 1, "placed by the axis")
        // A card crossing the piece's end is drawn continuous into the strip.
        let waking = try #require(g.cardViews["waking"]).frame
        let band = try #require(g.nightBands.first).frame
        #expect(waking.minY < band.maxY && waking.maxY > band.maxY)
        #expect(band.height == CGFloat(stripPoints))
    }

    @Test func aCardWhollyInTheNightIsNotDrawnNorHitAndItsDayCountsIt() throws {
        let (w, g) = grid(snapshot())
        defer { w.isHidden = true }
        #expect(g.cardViews["asleep"] == nil)
        #expect(g.hiddenCount(monday) == [1])
        #expect(g.nightBands[0].chipCounts[monday] == 1)
        #expect(g.nightBands[0].chipCounts[monday + 1] == nil, "no chip at 0")
        // A touch on the strip is the strip's, not the hidden card's.
        let f = g.touchFrame()
        let y = f.gridTop + g.shownAxis.yAt(Double(h(2, 30)), px: f.scale) - f.scrollY
        if case .night(0, monday, _) = touchTarget(x: f.xOfDay(monday) + 20, y: y, frame: f, snapshot: g.snapshot, lifted: nil) {} else {
            Issue.record("not the strip")
        }
    }

    @Test func theHourLinesAndLabelsOfACollapsedStripAreLeftOut() throws {
        let (w, g) = grid(snapshot())
        defer { w.isHidden = true }
        let lines = try #require(g.nightLines)
        #expect(lines.shownHours == [7] + Array(8...23), "none inside the piece, its end the strip's bottom edge")
        guard case let .collapsed(startIndex) = g.gutter.nightState else {
            Issue.record("the gutter shows no collapsed night")
            return
        }
        #expect(startIndex == 0)
        #expect(g.gutter.night?.moons.filter { !$0.isHidden }.count == 1, "a moon on the one strip")
    }

    // ---- Open, anchoring (§2) ----

    @Test func aTapOnTheStripOpensItAnchoredAtItsTopAndTheCollapseShutsItAgain() throws {
        let (w, g) = grid(snapshot(), scrollMinute: 30)
        defer { w.isHidden = true }
        var reported: [Bool] = []
        g.actions.nightOpenChanged = { reported.append($0) }
        let before = stripTopOnScreen(g)
        g.toggleNightTapped()
        #expect(g.isNightOpen && !g.shownAxis.collapsed)
        #expect(reported == [true], "the host's state follows the grid's own flip")
        #expect(abs(stripTopOnScreen(g) - before) <= 1, "the view does not jump")
        #expect(g.cardViews["asleep"] != nil, "the night's card is drawn once open")
        #expect(g.hiddenCount(monday).isEmpty)
        guard case .open = g.gutter.nightState else {
            Issue.record("no handles on the open night")
            return
        }
        g.toggleNightTapped()
        #expect(!g.isNightOpen && g.shownAxis.collapsed)
        #expect(abs(stripTopOnScreen(g) - before) <= 1)
        #expect(reported == [true, false])
    }

    @Test func withAHostTheTapAsksTheHostWhoseOpenStateComesBack() {
        let (w, g) = grid(snapshot())
        defer { w.isHidden = true }
        var asked = 0
        g.actions.toggleNightOpen = { asked += 1 }
        g.toggleNightTapped()
        #expect(asked == 1)
        #expect(!g.isNightOpen, "the host decides")
        g.setNightOpen(true)
        #expect(g.isNightOpen && !g.shownAxis.collapsed)
    }

    @Test func turningTheNightOffClosesItSoHidingItAgainShowsItCollapsed() {
        let (w, g) = grid(snapshot())
        defer { w.isHidden = true }
        g.setNightOpen(true)
        g.setSnapshot(snapshot(night: Night(hidden: false, start: 60, end: 420)))
        #expect(!g.isNightOpen && g.shownAxis == .identity && g.nightBands.isEmpty)
        g.setSnapshot(snapshot())
        #expect(g.shownAxis.collapsed)
    }

    // ---- A gesture holds its axis; the hold to open (§5) ----

    @Test func aRangeChangedDuringADragWaitsForItsRelease() {
        let (w, g) = grid(snapshot(), scrollMinute: 480)
        defer { w.isHidden = true }
        let f = g.touchFrame()
        let y = f.gridTop + 200
        g.gestures.begin(DragSession(press: .slot(GridPoint(day: monday, minute: f.minuteAt(y))), item: nil, x: 100, y: y, prefs: g.snapshot.prefs), in: g)
        g.setSnapshot(snapshot(night: Night(hidden: true, start: 0, end: 480)))
        #expect(g.shownAxis.pieces == [NightPiece(from: 60, to: 420)], "held")
        g.gestures.end(drop: false, in: g)
        #expect(g.shownAxis.pieces == [NightPiece(from: 0, to: 480)], "applied at the release")
    }

    @Test func aDragRestingOnTheStripOpensTheNightAndItsEndCollapsesItAgain() throws {
        let (w, g) = grid(snapshot(), scrollMinute: 30)
        defer { w.isHidden = true }
        let work = try #require(g.snapshot.card("work"))
        var reported: [Bool] = []
        var moves: [CalendarMove] = []
        g.actions.nightOpenChanged = { reported.append($0) }
        g.actions.move = { _, m in moves.append(m) }
        let f = g.touchFrame()
        let x = f.xOfDay(monday) + 20
        let startY = f.gridTop + g.shownAxis.yAt(Double(h(10)), px: f.scale) - f.scrollY
        g.lifted = work.key
        g.gestures.begin(
            DragSession(press: .card(id: work.key, part: .body, at: GridPoint(day: monday, minute: Double(h(10)))), item: .card(work), x: x, y: startY, prefs: g.snapshot.prefs),
            in: g
        )
        // Over the strip: the hold counts and the strip's fill shows; passing on would stop it.
        let stripY = stripTopOnScreen(g) + 12
        g.gestures.move(to: CGPoint(x: x, y: stripY), in: g)
        #expect(g.gestures.nightHoldCounting)
        #expect(g.nightHold == 0 && g.nightBands[0].holding)
        #expect(g.shownAxis.collapsed, "not before the hold")
        let before = stripTopOnScreen(g)
        g.gestures.holdOpen(in: g)
        #expect(!g.shownAxis.collapsed && g.isNightOpen)
        #expect(abs(stripTopOnScreen(g) - before) <= 1, "anchored at the strip's top")
        #expect(g.gestures.autoNight)
        #expect(reported == [true])
        // Now 03:00 is a real place: the drop lands there and the night collapses again (the card counted on the strip).
        let at3 = g.gridTop + CGFloat(Double(h(3)) * Double(g.timeScale)) - g.grid.contentOffset.y
        g.gestures.move(to: CGPoint(x: x, y: at3), in: g)
        g.gestures.end(drop: true, in: g)
        let m = try #require(moves.first)
        guard case let .timed(_, start, _, end) = m.span else {
            Issue.record("not timed")
            return
        }
        #expect(start == h(3) && end == h(4))
        #expect(g.shownAxis.collapsed && !g.isNightOpen)
        #expect(reported == [true, false])
    }

    @Test func passingOverTheStripWithoutHoldingKeepsTheDropOutOfTheNight() throws {
        let (w, g) = grid(snapshot(), scrollMinute: 30)
        defer { w.isHidden = true }
        let work = try #require(g.snapshot.card("work"))
        var moves: [CalendarMove] = []
        g.actions.move = { _, m in moves.append(m) }
        let f = g.touchFrame()
        let x = f.xOfDay(monday) + 20
        let startY = f.gridTop + g.shownAxis.yAt(Double(h(10)), px: f.scale) - f.scrollY
        g.gestures.begin(
            DragSession(press: .card(id: work.key, part: .body, at: GridPoint(day: monday, minute: Double(h(10)))), item: .card(work), x: x, y: startY, prefs: g.snapshot.prefs),
            in: g
        )
        g.gestures.move(to: CGPoint(x: x, y: stripTopOnScreen(g) + 12), in: g)
        g.gestures.end(drop: true, in: g)
        #expect(!g.gestures.nightHoldCounting && g.nightHold == nil, "the hold stops with the drag")
        let m = try #require(moves.first)
        guard case let .timed(_, start, _, end) = m.span else {
            Issue.record("not timed")
            return
        }
        // From below (10:00) onto the strip: just below it, never a guessed minute inside it.
        #expect(start == h(7) && end == h(8))
        #expect(g.shownAxis.collapsed)
    }

    // ---- Handles (§5) ----

    @Test func aHandleDragPreviewsLiveAndWritesOneCommandOnRelease() {
        let (w, g) = grid(snapshot(), scrollMinute: 0)
        defer { w.isHidden = true }
        var written: [(Int, Int)] = []
        g.actions.nightHours = {
            written.append(($0, $1))
            return true
        }
        g.setNightOpen(true)
        let d = g.gestures
        d.beginNightDrag(.end, atY: lineY(g, h(7)), in: g)
        let to = g.gridTop + CGFloat(h(8, 4)) * CGFloat(g.timeScale) - g.grid.contentOffset.y
        d.moveNightDrag(toY: to, in: g)
        #expect(g.nightRange == Night(hidden: true, start: h(1), end: h(8)), "previewed in quarter hours")
        #expect(written.isEmpty, "nothing written while it drags")
        d.endNightDrag(commit: true, in: g)
        #expect(written.count == 1 && written[0] == (h(1), h(8)))
        #expect(g.nightRange.end == h(8), "kept until the snapshot carries it")
        // The snapshot carrying it drops the preview; a cancel writes nothing and drops its preview.
        g.setSnapshot(snapshot(night: Night(hidden: true, start: h(1), end: h(8))))
        #expect(g.nightPreview == nil)
        d.beginNightDrag(.start, atY: lineY(g, h(1)), in: g)
        d.moveNightDrag(toY: g.gridTop + CGFloat(h(0, 30)) * CGFloat(g.timeScale) - g.grid.contentOffset.y, in: g)
        d.endNightDrag(commit: false, in: g)
        #expect(written.count == 1)
        #expect(g.nightRange == g.snapshot.prefs.night)
    }

    @Test func theCollapseAndTheHandlesAreTheGuttersAndTheStripsMoonOpensIt() throws {
        let (w, g) = grid(snapshot(), scrollMinute: 0)
        defer { w.isHidden = true }
        let moon = try #require(g.gutter.night?.moons.first)
        let moonCentre = g.gutter.convert(CGPoint(x: moon.frame.midX, y: moon.frame.midY), to: g)
        #expect(g.nightTarget(at: moonCentre) == .open)
        g.setNightOpen(true)
        let controls = try #require(g.gutter.night)
        let collapse = g.gutter.convert(CGPoint(x: controls.collapse.frame.midX, y: controls.collapse.frame.midY), to: g)
        #expect(g.nightTarget(at: collapse) == .collapse)
        let wake = g.gutter.convert(CGPoint(x: controls.endHandle.frame.midX, y: controls.endHandle.frame.midY), to: g)
        #expect(g.nightTarget(at: wake) == .handle(.end))
        // The handles start at the gutter's left edge at their natural width and the ⌃ sits right of the wake handle:
        // they overflow over the strip and the wash (the gutter's clip reaches them), never widening the gutter.
        #expect(controls.endHandle.frame.minX == controls.startHandle.frame.minX)
        #expect(controls.endHandle.frame.minX < 4)
        #expect(controls.collapse.frame.minX >= controls.endHandle.frame.maxX)
        #expect(controls.collapse.frame.maxX <= g.gutterClip.frame.width)
        // Over the grid the overflowing parts are the night's (the hold and a lifted drag do not begin there).
        #expect(g.nightTarget(at: collapse) == .collapse && collapse.x > CGFloat(g.columns.gutterW))
        // The open night's hours are fainter (its labels and lines).
        let lines = try #require(g.nightLines)
        #expect(lines.shownHours.count == 23)
    }

    /// The grid view's y of the open day's minute `m`.
    func lineY(_ g: CalendarGridView, _ m: Int) -> CGFloat {
        g.gridTop + CGFloat(m) * CGFloat(g.timeScale) - g.grid.contentOffset.y
    }

    @Test func theNightNeverWidensTheGutterNorReflowsTheColumns() {
        let (w0, off) = grid(snapshot(night: nil))
        defer { w0.isHidden = true }
        let (w1, on) = grid(snapshot())
        defer { w1.isHidden = true }
        #expect(on.columns == off.columns)
        on.setNightOpen(true)
        #expect(on.columns == off.columns)
        // Turning the night on in place keeps the columns too.
        off.setSnapshot(snapshot())
        off.layoutIfNeeded()
        #expect(off.columns == on.columns)
    }

    @Test func aGrabbedHandleDoesNotJumpToTheFinger() throws {
        // 22:00–00:00 at the zoom floor: the wake handle hangs above the day's bottom line.
        let late = Night(hidden: true, start: h(22), end: 0)
        let (w, g) = grid(snapshot(night: late), scrollMinute: 1440)
        defer { w.isHidden = true }
        var written = 0
        g.actions.nightHours = { _, _ in
            written += 1
            return true
        }
        g.setNightOpen(true)
        g.setTimeScale(0)
        let end = try #require(g.gutter.night?.endHandle)
        let y = g.gutter.convert(CGPoint(x: end.frame.midX, y: end.frame.midY), to: g).y
        g.gestures.beginNightDrag(.end, atY: y, in: g)
        g.gestures.moveNightDrag(toY: y - 1, in: g)
        g.gestures.endNightDrag(commit: true, in: g)
        #expect(g.nightRange == late && written == 0)
        // A night from 00:00: its start handle hangs below the day's top line.
        let early = Night(hidden: true, start: 0, end: h(8))
        g.setSnapshot(snapshot(night: early))
        g.setViewState(CalendarViewState(span: 3, firstDay: monday, scrollMinute: 0))
        let start = try #require(g.gutter.night?.startHandle)
        let sy = g.gutter.convert(CGPoint(x: start.frame.midX, y: start.frame.midY), to: g).y
        g.gestures.beginNightDrag(.start, atY: sy, in: g)
        g.gestures.moveNightDrag(toY: sy + 1, in: g)
        g.gestures.endNightDrag(commit: true, in: g)
        #expect(g.nightRange == early && written == 0)
    }

    @Test func aCommandThatWritesNothingDropsThePreviewAtOnce() {
        let (w, g) = grid(snapshot(), scrollMinute: 0)
        defer { w.isHidden = true }
        g.actions.nightHours = { _, _ in false }
        g.setNightOpen(true)
        g.gestures.beginNightDrag(.end, atY: lineY(g, h(7)), in: g)
        g.gestures.moveNightDrag(toY: lineY(g, h(9)), in: g)
        #expect(g.nightRange.end == h(9))
        g.gestures.endNightDrag(commit: true, in: g)
        #expect(g.nightPreview == nil && g.nightRange == g.snapshot.prefs.night)
    }

    @Test func voiceOverKeepsTheNightsElementsAndAStepsValueIsTheNewTime() throws {
        let (w, g) = grid(snapshot(night: Night(hidden: true, start: h(23), end: h(7))), scrollMinute: 0)
        defer { w.isHidden = true }
        var written: [(Int, Int)] = []
        g.actions.nightHours = {
            written.append(($0, $1))
            return true
        }
        // Collapsed and wrapped: one control, on the strip holding the start (23:00, the bottom one), in the user's clock.
        let strip = try #require(g.gutter.accessibilityElements as? [UIAccessibilityElement])
        #expect(strip.count == 1)
        let moons = try #require(g.gutter.night?.moons)
        #expect(strip[0].accessibilityFrameInContainerSpace == moons[1].frame)
        #expect(strip[0].accessibilityLabel?.contains("23:00–07:00") == true)
        g.setNightOpen(true)
        let open = try #require(g.gutter.accessibilityElements as? [UIAccessibilityElement])
        #expect(open.count == 3)
        let end = open[1]
        end.accessibilityIncrement()
        #expect(written.count == 1 && written[0] == (h(23), h(7, 15)))
        #expect(end.accessibilityValue == "07:15", "the new value before the swipe returns")
        // The same elements on the next query (VoiceOver's focus stays), their values following the range.
        let again = try #require(g.gutter.accessibilityElements as? [UIAccessibilityElement])
        #expect(again[1] === end)
        g.setSnapshot(snapshot(night: Night(hidden: true, start: h(23), end: h(7, 15))))
        #expect(end.accessibilityValue == "07:15")
    }

    @Test func aQuickOpenThenCollapseLeavesNoMask() {
        let (w, g) = grid(snapshot(), scrollMinute: 0)
        defer { w.isHidden = true }
        g.setNightOpen(true)
        g.setNightOpen(false)
        #expect(g.nightMasks.isEmpty)
        #expect(!g.gridContent.subviews.contains { $0.backgroundColor == g.paint.background && $0.layer.animationKeys()?.contains("unfold") == true })
    }

    @Test func theHoldCountsOnlyOverTheDaysNotTheGutter() throws {
        let (w, g) = grid(snapshot(), scrollMinute: 30)
        defer { w.isHidden = true }
        let work = try #require(g.snapshot.card("work"))
        let f = g.touchFrame()
        let x = f.xOfDay(monday) + 20
        let startY = f.gridTop + g.shownAxis.yAt(Double(h(10)), px: f.scale) - f.scrollY
        g.gestures.begin(
            DragSession(press: .card(id: work.key, part: .body, at: GridPoint(day: monday, minute: Double(h(10)))), item: .card(work), x: x, y: startY, prefs: g.snapshot.prefs),
            in: g
        )
        g.gestures.move(to: CGPoint(x: 10, y: stripTopOnScreen(g) + 12), in: g)
        #expect(!g.gestures.nightHoldCounting && g.nightHold == nil)
        g.gestures.move(to: CGPoint(x: x, y: stripTopOnScreen(g) + 12), in: g)
        #expect(g.gestures.nightHoldCounting)
        g.gestures.end(drop: false, in: g)
    }

    /// The real hold timer: resting on the strip for `nightHoldSeconds` opens the night; leaving it sooner does not.
    @Test func theRealHoldTimerOpensTheNightAfterItsDelayOnly() async throws {
        let (w, g) = grid(snapshot(), scrollMinute: 30)
        defer { w.isHidden = true }
        let work = try #require(g.snapshot.card("work"))
        let f = g.touchFrame()
        let x = f.xOfDay(monday) + 20
        let startY = f.gridTop + g.shownAxis.yAt(Double(h(10)), px: f.scale) - f.scrollY
        let session = DragSession(press: .card(id: work.key, part: .body, at: GridPoint(day: monday, minute: Double(h(10)))), item: .card(work), x: x, y: startY, prefs: g.snapshot.prefs)
        // Passing over: on the strip, then off it before the delay — the night stays collapsed past it.
        g.gestures.begin(session, in: g)
        g.gestures.move(to: CGPoint(x: x, y: stripTopOnScreen(g) + 12), in: g)
        #expect(g.gestures.nightHoldCounting)
        g.gestures.move(to: CGPoint(x: x, y: startY), in: g)
        #expect(!g.gestures.nightHoldCounting)
        try await Task.sleep(for: .seconds(nightHoldSeconds + 0.3))
        #expect(g.shownAxis.collapsed)
        // Resting: it opens after the delay (measured on the clock), never before.
        g.gestures.move(to: CGPoint(x: x, y: stripTopOnScreen(g) + 12), in: g)
        let rested = CACurrentMediaTime()
        #expect(g.shownAxis.collapsed, "not at once")
        var opened: CFTimeInterval?
        g.actions.nightOpenChanged = { if $0, opened == nil { opened = CACurrentMediaTime() } }
        var waited = 0.0
        while g.shownAxis.collapsed, waited < 5 {
            try await Task.sleep(for: .seconds(0.05))
            waited += 0.05
        }
        #expect((opened ?? 0) - rested >= nightHoldSeconds - 0.01, "not before the hold")
        #expect(!g.shownAxis.collapsed && g.gestures.autoNight)
        g.gestures.end(drop: false, in: g)
        #expect(g.shownAxis.collapsed, "the drag's end collapses it again")
    }

    // ---- The reveal rule (§6) ----

    @Test func aRevealOfAHiddenCardOpensTheNightAndBringsItIntoView() throws {
        let (w, g) = grid(snapshot(), scrollMinute: 720)
        defer { w.isHidden = true }
        var reported: [Bool] = []
        g.actions.nightOpenChanged = { reported.append($0) }
        g.reveal(CalendarReveal(id: 1, day: monday, startMin: h(2), endMin: h(3)))
        #expect(g.isNightOpen && reported == [true])
        let asleep = try #require(g.cardViews["asleep"]).frame
        #expect(asleep.minY >= g.grid.contentOffset.y && asleep.maxY <= g.grid.contentOffset.y + g.gridViewportHeight, "in view")
        // A visible card's reveal changes nothing; the same request is applied once.
        g.setNightOpen(false)
        g.reveal(CalendarReveal(id: 1, day: monday, startMin: h(2), endMin: h(3)))
        #expect(!g.isNightOpen)
        g.reveal(CalendarReveal(id: 2, day: monday, startMin: h(10), endMin: h(11)))
        #expect(!g.isNightOpen)
    }

    @Test func anAccessibleMoveIntoTheNightOpensIt() throws {
        let (w, g) = grid(snapshot(), scrollMinute: 0)
        defer { w.isHidden = true }
        let waking = try #require(g.snapshot.card("waking"))
        g.moveItem(.card(waking), CalendarMove(span: .timed(startDay: monday, startMin: h(5), endDay: monday, endMin: h(6)), edge: .both))
        #expect(g.isNightOpen)
    }

    // ---- Performance: a zoom with the night on only sets frames ----

    @Test func aZoomWithTheNightOnCreatesAndConfiguresNoCard() {
        let (w, g) = grid(snapshot(), scrollMinute: 480)
        defer { w.isHidden = true }
        g.beginZoom()
        for i in 0..<20 { g.zoom(to: CGFloat(1 + Double(i % 2 == 0 ? i : 19 - i) / 19), focalY: 120) }
        g.endZoom()
        let before = g.stats
        g.beginZoom()
        for i in 0..<20 { g.zoom(to: CGFloat(1 + Double(i % 2 == 0 ? i : 19 - i) / 19), focalY: 120) }
        g.endZoom()
        #expect(g.stats.cardsCreated == before.cardsCreated)
        #expect(g.stats.cardConfigures == before.cardConfigures)
        #expect(g.stats.axisChanges == before.axisChanges, "a zoom never changes the axis")
    }
}
