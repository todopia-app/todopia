// Port of the UIKit half of apps/android/feature/calendar/src/main/kotlin/com/todopia/feature/calendar/gesture/
// GestureLayer.kt (the web's M3b touch model, spec §8.2): one set of recognizers on the grid view instead of Kotlin's
// one delegated pointer handler. A touch that moves before the long-press timeout is a scroll (the scroll views take
// it); a tap opens a card or a bar, toggles a checkbox, or drafts an all-day task on an empty cell; a hold lifts a card
// or a bar (haptic) and the same touch drags it, or makes a draft on an empty slot that the same drag extends; a lifted
// item's body or handles drag at once, without a hold. Two fingers zoom the time axis around their middle (or, during
// a drag, make it a 5-minute step). The ghost changes per step only; the snapshot is not touched and no callback runs
// until the drop, which makes one call (root invariant 12). The arithmetic is DragSession's and touchTarget's (pure).
import TPComponents
import TPCore
import TPModel
import UIKit
import UIKit.UIGestureRecognizerSubclass

/// Counts the fingers down on the view without ever recognizing (a second finger makes the drag's step 5 minutes) and
/// tells which touches lift (the drag ends with its own finger, as Kotlin's drag ends with its pointer id).
final class FingerCounter: UIGestureRecognizer {
    private(set) var count = 0
    /// Touches that lifted (`ended`) or were cancelled, and the fingers still down after them.
    var onLift: ((Set<UITouch>, _ cancelled: Bool, _ remaining: Int) -> Void)?

    override init(target: Any?, action: Selector?) {
        super.init(target: target, action: action)
        cancelsTouchesInView = false
        delaysTouchesBegan = false
        delaysTouchesEnded = false
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) { count += touches.count }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { lift(touches, cancelled: false) }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { lift(touches, cancelled: true) }

    private func lift(_ touches: Set<UITouch>, cancelled: Bool) {
        count = max(0, count - touches.count)
        onLift?(touches, cancelled, count)
        if count == 0 { state = .failed }
    }

    override func reset() {
        super.reset()
        count = 0
    }
}

/// The calendar's haptics: a lift, a step of the proposal, a drop, a refusal.
@MainActor
final class CalendarHaptics {
    private let impact = UIImpactFeedbackGenerator(style: .medium)
    private let light = UIImpactFeedbackGenerator(style: .light)
    private let selection = UISelectionFeedbackGenerator()
    private let notice = UINotificationFeedbackGenerator()

    func prepare() {
        impact.prepare()
        selection.prepare()
    }

    func lift() { impact.impactOccurred() }
    func tick() { selection.selectionChanged() }
    func confirm() { light.impactOccurred() }
    func refused() { notice.notificationOccurred(.error) }
}

@MainActor
final class GestureDriver: NSObject, UIGestureRecognizerDelegate {
    private weak var view: CalendarGridView?
    let tap = UITapGestureRecognizer()
    let hold = UILongPressGestureRecognizer()
    let liftPan = UIPanGestureRecognizer()
    let borderPan = UIPanGestureRecognizer()
    let lanePan = UIPanGestureRecognizer()
    let pinch = UIPinchGestureRecognizer()
    /// A night handle's drag in the gutter (spec 2026-11-30 §5, Handles).
    let nightPan = UIPanGestureRecognizer()
    let fingers = FingerCounter(target: nil, action: nil)
    private let haptics = CalendarHaptics()
    var rules = EdgeRules()
    private var link: CADisplayLink?
    private var lastTick: CFTimeInterval = 0
    private var hover = PageHover()
    private var borderStartLanes = 0.0
    private var laneStart: CGFloat = 0
    private var pinchStart: (scale: CGFloat, minute: Double)?
    /// The touch a hold or a lifted item's drag follows: the first finger down. A recognizer's own location is the
    /// centroid of all its touches, so a second finger (the 5-minute step) would jump the ghost to the midpoint.
    private(set) var dragTouch: UITouch?
    /// The touch the tap tracks went down on a moving ribbon or grid: it only stops the scroll (as UIKit's cells do).
    private(set) var tapStopsScroll = false
    /// The drag's task handed over to another surface while the finger is beyond the calendar's edge (the Tasks panel:
    /// the calendar-to-sidebar spec), and the finger's last place in window coordinates.
    private(set) var cross: CrossDrag?
    private var crossPoint: CGPoint = .zero
    /// The hold to open's timer while the drag's finger rests on a collapsed strip (`nightHoldSeconds`).
    private var nightTimer: DispatchWorkItem?
    /// This drag's hold opened the night (it collapses again when the drag ends), and the minute to anchor that at.
    private(set) var autoNight = false
    private var nightAnchor: Double?
    /// The handle a night pan drags and the range it started from.
    /// `grab`: the finger's minute less the handle's line minute when it was grabbed, so the handle does not jump to the
    /// finger (a hung handle's centre is off its line).
    private var handleDrag: (handle: NightHandle, grab: Double)?

    func attach(to v: CalendarGridView) {
        view = v
        tap.addTarget(self, action: #selector(onTap(_:)))
        hold.addTarget(self, action: #selector(onHold(_:)))
        hold.minimumPressDuration = 0.4
        hold.allowableMovement = 10
        liftPan.addTarget(self, action: #selector(onLiftPan(_:)))
        liftPan.maximumNumberOfTouches = 1
        borderPan.addTarget(self, action: #selector(onBorder(_:)))
        borderPan.maximumNumberOfTouches = 1
        lanePan.addTarget(self, action: #selector(onLanes(_:)))
        lanePan.maximumNumberOfTouches = 1
        pinch.addTarget(self, action: #selector(onPinch(_:)))
        nightPan.addTarget(self, action: #selector(onNightPan(_:)))
        nightPan.maximumNumberOfTouches = 1
        for g in [tap, hold, liftPan, borderPan, lanePan, pinch, nightPan, fingers] as [UIGestureRecognizer] {
            g.delegate = self
            v.addGestureRecognizer(g)
        }
        for s in [v.ribbon, v.grid] {
            s.panGestureRecognizer.require(toFail: liftPan)
            s.panGestureRecognizer.require(toFail: borderPan)
            // The open night's handles overflow over the grid: a pan that starts on one is the handle's.
            s.panGestureRecognizer.require(toFail: nightPan)
        }
        v.ribbon.panGestureRecognizer.require(toFail: lanePan)
        fingers.onLift = { [weak self] touches, cancelled, remaining in
            self?.touchesLifted(touches, cancelled: cancelled, remaining: remaining)
        }
    }

    // ---- Recognizer rules ----

    func gestureRecognizer(_ g: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard let v = view, g.numberOfTouches == 0 else { return true }
        // A recognizer's first touch: the tap notes whether it stops a scroll; a drag follows this finger.
        if g === tap { tapStopsScroll = v.scrollMoving }
        if g === hold || g === liftPan { dragTouch = touch }
        return true
    }

    func gestureRecognizerShouldBegin(_ g: UIGestureRecognizer) -> Bool {
        guard let v = view else { return false }
        let p = g.location(in: v)
        switch g {
        case tap:
            // A touch that stopped a fling (or a page turn) opens nothing and checks nothing; it lowers a lifted item.
            if tapStopsScroll {
                v.lower()
                return false
            }
            return true
        case hold:
            // The night's controls (overflowing over the grid while open) win their touches.
            return v.nightTarget(at: p) == nil
        case liftPan:
            guard v.session == nil, let key = v.lifted else { return false }
            let start = CGPoint(x: p.x - liftPan.translation(in: v).x, y: p.y - liftPan.translation(in: v).y)
            if v.nightTarget(at: start) != nil { return false }
            switch target(start, in: v) {
            case let .card(c, _): return c.key == key
            case let .bar(b, _): return b.key == key
            default: return false
            }
        case borderPan:
            guard v.session == nil else { return false }
            let startY = p.y - borderPan.translation(in: v).y
            return abs(Double(startY - v.gridTop)) < borderBand
        case lanePan:
            let startY = p.y - lanePan.translation(in: v).y
            let velocity = lanePan.velocity(in: v)
            let laneContent = CGFloat(v.metrics.headerHeight(lanes: Double(v.snapshot.header.laneCount)))
            return v.session == nil && startY >= v.dateRowH && startY < v.gridTop - CGFloat(borderBand)
                && laneContent > v.headerH && abs(velocity.y) > abs(velocity.x)
        case pinch:
            return v.session == nil
        case nightPan:
            let start = CGPoint(x: p.x - nightPan.translation(in: v).x, y: p.y - nightPan.translation(in: v).y)
            guard v.session == nil, case .handle? = v.nightTarget(at: start) else { return false }
            return true
        default:
            return true
        }
    }

    func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        if g === fingers || other === fingers { return true }
        guard let v = view else { return false }
        let scrollPans: [UIGestureRecognizer] = [v.ribbon.panGestureRecognizer, v.grid.panGestureRecognizer]
        if g === pinch, scrollPans.contains(other) { return true }
        if other === pinch, scrollPans.contains(g) { return true }
        return false
    }

    /// Where the drag's own finger is (the recognizer's location when the touch is unknown).
    private func dragPoint(_ g: UIGestureRecognizer, in v: CalendarGridView) -> CGPoint {
        dragTouch?.location(in: v) ?? g.location(in: v)
    }

    /// The drag's finger lifted while another stays down: the drag drops there (a cancelled touch drops nothing).
    /// With no finger left the recognizer's own end does it.
    func touchesLifted(_ touches: Set<UITouch>, cancelled: Bool, remaining: Int) {
        guard let t = dragTouch, touches.contains(t) else { return }
        dragTouch = nil
        guard remaining > 0, let v = view, v.session != nil else { return }
        end(drop: !cancelled, in: v)
    }

    private func target(_ p: CGPoint, in v: CalendarGridView) -> TouchTarget {
        touchTarget(x: Double(p.x), y: Double(p.y), frame: v.touchFrame(), snapshot: v.snapshot, lifted: v.lifted)
    }

    // ---- Taps ----

    @objc private func onTap(_ g: UITapGestureRecognizer) {
        guard let v = view, g.state == .ended else { return }
        let p = g.location(in: v)
        if v.headerCorner.frame.contains(p) {
            if v.headerCorner.toggles { v.toggleHeader() }
            return
        }
        switch v.nightTarget(at: p) {
        case .open?, .collapse?:
            v.toggleNightTapped()
            return
        case .handle?:
            return
        case nil:
            break
        }
        switch target(p, in: v) {
        case let .card(c, _): v.openItem(.card(c))
        case let .bar(b, _): v.openItem(.bar(b))
        case let .check(item):
            v.lower()
            v.toggleItem(item)
        case let .cell(day):
            v.lower()
            v.actions.allDayDraft(day, day)
        case .night:
            // A press on a strip is not a draw: a tap opens the night (spec 2026-11-30 §5).
            v.toggleNightTapped()
        case .slot, .border, .ignore:
            v.lower()
        }
    }

    // ---- The hold and the lifted item's drag ----

    @objc private func onHold(_ g: UILongPressGestureRecognizer) {
        guard let v = view else { return }
        let p = dragPoint(g, in: v)
        switch g.state {
        case .began:
            let f = v.touchFrame()
            let press: Press
            let item: CalendarItem?
            switch target(p, in: v) {
            case let .card(c, part):
                press = .card(id: c.key, part: part ?? .body, at: GridPoint(day: c.day, minute: f.minuteAt(Double(p.y))))
                item = .card(c)
                v.lifted = c.key
            case let .bar(b, part):
                press = .bar(id: b.key, part: part ?? .body, day: f.dayAt(Double(p.x)))
                item = .bar(b)
                v.lifted = b.key
            case let .slot(day, minute):
                v.lower()
                press = .slot(GridPoint(day: day, minute: minute))
                item = nil
            case let .cell(day):
                v.lower()
                press = .headerCell(day: day)
                item = nil
            case let .night(piece, day, minute):
                // Held on a strip: nothing is drawn until the finger leaves it (then from the edge it left by), or
                // the hold opens the night under it.
                v.lower()
                press = .slot(GridPoint(day: day, minute: minute, nightPiece: piece))
                item = nil
            case .check, .border, .ignore:
                cancel(g)
                return
            }
            haptics.lift()
            var session = DragSession(press: press, item: item, x: Double(p.x), y: Double(p.y), prefs: v.snapshot.prefs)
            // A held handle of the lifted item: its first movement says resize or move (Kotlin's `directed`).
            session.awaitDirection()
            begin(session, in: v)
        case .changed:
            move(to: p, in: v)
        case .ended:
            end(drop: true, in: v)
        case .cancelled, .failed:
            end(drop: false, in: v)
        default:
            break
        }
    }

    @objc private func onLiftPan(_ g: UIPanGestureRecognizer) {
        guard let v = view else { return }
        let p = dragPoint(g, in: v)
        switch g.state {
        case .began:
            let t = g.translation(in: v)
            let start = CGPoint(x: p.x - t.x, y: p.y - t.y)
            let f = v.touchFrame()
            var session: DragSession
            switch target(start, in: v) {
            case let .card(c, part):
                let press = Press.card(id: c.key, part: part ?? .body, at: GridPoint(day: c.day, minute: f.minuteAt(Double(start.y))))
                session = DragSession(press: press, item: .card(c), x: Double(start.x), y: Double(start.y), prefs: v.snapshot.prefs)
            case let .bar(b, part):
                let press = Press.bar(id: b.key, part: part ?? .body, day: f.dayAt(Double(start.x)))
                session = DragSession(press: press, item: .bar(b), x: Double(start.x), y: Double(start.y), prefs: v.snapshot.prefs)
            default:
                cancel(g)
                return
            }
            session.direct(dx: Double(t.x), dy: Double(t.y))
            begin(session, in: v)
            move(to: p, in: v)
        case .changed:
            move(to: p, in: v)
        case .ended:
            end(drop: true, in: v)
        case .cancelled, .failed:
            end(drop: false, in: v)
        default:
            break
        }
    }

    private func cancel(_ g: UIGestureRecognizer) {
        g.isEnabled = false
        g.isEnabled = true
    }

    func begin(_ s: DragSession, in v: CalendarGridView) {
        haptics.prepare()
        v.stopRibbonAnimation()
        for scroll in [v.ribbon, v.grid] {
            cancel(scroll.panGestureRecognizer)
            scroll.setContentOffset(scroll.contentOffset, animated: false)
            scroll.isScrollEnabled = false
        }
        var session = s
        session.update(x: s.lastX, y: s.lastY, frame: v.touchFrame(), header: v.snapshot.header, force: true)
        autoNight = false
        nightAnchor = nil
        v.session = session
        v.setSource(session.sourceKey)
        v.placeOverlays()
        watchNight(session, in: v)
    }

    func move(to p: CGPoint, in v: CalendarGridView) {
        guard var s = v.session else { return }
        if handOver(s, at: p, in: v) {
            stopHold(v)
            return
        }
        s.fine = fingers.count > 1
        let tick = s.update(x: Double(p.x), y: Double(p.y), frame: v.touchFrame(), header: v.snapshot.header)
        let changed = s.ghost != v.session?.ghost
        v.session = s
        if changed { v.placeOverlays() }
        if tick { haptics.tick() }
        watchNight(s, in: v)
        let near = rules.nearEdge(x: Double(p.x), y: Double(p.y), frame: v.touchFrame())
        if near, link == nil { startEdgeLoop() } else if !near { stopEdgeLoop() }
    }

    /// The content moved under a still pointer (the edge loop's scroll, a page turn): the proposal follows.
    func contentMoved(_ v: CalendarGridView, force: Bool = false) {
        guard var s = v.session else { return }
        let tick = s.update(x: s.lastX, y: s.lastY, frame: v.touchFrame(), header: v.snapshot.header, force: force)
        let changed = s.ghost != v.session?.ghost
        v.session = s
        if changed { v.placeOverlays() }
        if tick { haptics.tick() }
        watchNight(s, in: v)
    }

    // ---- The hold to open (spec 2026-11-30 §5; owner 2026-11-30: only the hold opens the night) ----

    /// The drag's finger on a collapsed strip in the grid: the hold counts (the strip's fill grows) and opens the night
    /// after `nightHoldSeconds`; leaving the strip stops it at once (the next rest counts afresh).
    private func watchNight(_ s: DragSession, in v: CalendarGridView) {
        guard let piece = s.restingPiece, v.shownAxis.collapsed else {
            if nightTimer != nil || v.nightHold != nil { stopHold(v) }
            return
        }
        if nightTimer == nil {
            let work = DispatchWorkItem { [weak self, weak v] in
                guard let self, let v else { return }
                holdOpen(in: v)
            }
            nightTimer = work
            DispatchQueue.main.asyncAfter(deadline: .now() + nightHoldSeconds, execute: work)
        }
        v.setNightHold(piece)
    }

    private func stopHold(_ v: CalendarGridView) {
        nightTimer?.cancel()
        nightTimer = nil
        v.setNightHold(nil)
    }

    /// Whether the hold to open is counting (tests).
    var nightHoldCounting: Bool { nightTimer != nil }

    /// The finger rested on a strip for the hold: the night opens under it, the strip's top kept on screen, and the drag
    /// goes on on the open axis. The strip's top is also where a cancel (or a drop that changes nothing) collapses it
    /// again, so the view returns to where it was.
    func holdOpen(in v: CalendarGridView) {
        nightTimer?.cancel()
        nightTimer = nil
        v.setNightHold(nil)
        guard let s = v.session, cross == nil, let piece = v.touchFrame().nightPiece(s.lastY), v.shownAxis.collapsed else { return }
        let top = Double(v.shownAxis.pieces[piece].from)
        autoNight = true
        nightAnchor = top
        v.showAxis(v.shownAxis.with(collapsed: false), anchor: top)
        contentMoved(v, force: true)
    }

    /// A night this drag opened collapses again once it ended, anchored at what it dropped (a card's start when that
    /// stays visible, else the night's end inside it; a cancel or a drop that changes nothing: the strip's top); a draft
    /// wholly inside the night keeps it open (an unsaved task being edited there).
    private func closeNight(after drop: CalendarDrop?, in v: CalendarGridView) {
        stopHold(v)
        guard autoNight else { return }
        autoNight = false
        let axis = v.shownAxis
        guard !axis.collapsed, !axis.pieces.isEmpty else { return }
        var anchor = nightAnchor
        var span: (start: Int, end: Int, draft: Bool)?
        switch drop {
        case let .draft(_, start, end)?: span = (start, end, true)
        case let .move(_, m)?, let .carriedMove(_, m)?:
            if let c = cardOf(m.span) { span = (c.startMinute, c.endMinute, false) }
        default: break
        }
        if let span {
            let kept = collapseAnchor(pieces: axis.pieces, startMin: span.start, endMin: span.end, draft: span.draft)
            if kept.keepOpen { return }
            anchor = Double(kept.anchor)
        }
        v.showAxis(axis.with(collapsed: true), anchor: anchor)
    }

    /// A card's or bar's body beyond the calendar's edge while other surfaces take drops (`dropZones`): the task is
    /// handed over — the grid's ghost goes (the source stays dimmed), a copy of the task follows the finger over the
    /// window, the zone under it shows where it would land; nothing here changes the proposal. Back over the calendar
    /// the zone lets go and the grid's own drag goes on. Returns whether the finger is handed over.
    private func handOver(_ s: DragSession, at p: CGPoint, in v: CalendarGridView) -> Bool {
        guard let zones = v.dropZones, s.handsOver, let item = s.item else { return false }
        if v.bounds.contains(p) {
            if let c = cross {
                c.leave()
                cross = nil
                v.showHandedOver(nil)
            }
            return false
        }
        stopEdgeLoop()
        let c = cross ?? CrossDrag(task: item.task, zones: zones)
        cross = c
        crossPoint = v.convert(p, to: nil)
        let before = c.hover
        let hover = c.move(to: crossPoint)
        if hover == .target, before != .target { haptics.tick() }
        v.showHandedOver(HandedOver(look: item.look, at: crossPoint, hover: hover))
        return true
    }

    func end(drop: Bool, in v: CalendarGridView) {
        stopEdgeLoop()
        guard let s = v.session else { return }
        if let c = cross {
            // Released beyond the calendar: the zone under the finger runs its one command, or nothing changes and
            // the card stays where it is (a refused place, no zone).
            cross = nil
            let outcome: ZoneHover
            if drop { outcome = c.drop(at: crossPoint) } else {
                c.leave()
                outcome = .none
            }
            v.showHandedOver(nil)
            v.session = nil
            v.setSource(nil)
            for scroll in [v.ribbon, v.grid] { scroll.isScrollEnabled = true }
            v.lower()
            closeNight(after: nil, in: v)
            v.syncAxis()
            v.placeOverlays()
            v.settleRibbon()
            switch outcome {
            case .target: haptics.confirm()
            case .blocked: haptics.refused()
            case .none: break
            }
            return
        }
        let result = drop ? s.drop(frame: v.touchFrame(), header: v.snapshot.header) : nil
        v.session = nil
        v.setSource(nil)
        for scroll in [v.ribbon, v.grid] { scroll.isScrollEnabled = true }
        closeNight(after: result, in: v)
        // A night changed from elsewhere while the drag held the grid shows now.
        v.syncAxis()
        v.placeOverlays()
        v.settleRibbon()
        guard let result else { return }
        haptics.confirm()
        switch result {
        case let .draft(day, start, end):
            v.lower()
            v.actions.draft(day, start, end)
        case let .allDayDraft(from, to):
            v.actions.allDayDraft(from, to)
        case let .move(item, move):
            v.actions.move(item, move)
        case let .headerMove(item, move):
            v.actions.headerMove(item, move)
        case let .carriedMove(task, move):
            v.actions.moveCarried(task, move)
        case let .carriedHeaderMove(task, move):
            v.actions.headerMoveCarried(task, move)
        }
    }

    // ---- The edge loop: the grid scrolls near its top and bottom, the ribbon pages after a hover at its sides ----

    private func startEdgeLoop() {
        let l = CADisplayLink(target: self, selector: #selector(edgeTick(_:)))
        l.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        l.add(to: .main, forMode: .common)
        link = l
        lastTick = CACurrentMediaTime()
        hover = PageHover()
    }

    private func stopEdgeLoop() {
        link?.invalidate()
        link = nil
    }

    @objc private func edgeTick(_ l: CADisplayLink) {
        guard let v = view, let s = v.session else {
            stopEdgeLoop()
            return
        }
        let now = l.timestamp
        let dt = min(0.05, max(0, now - lastTick))
        lastTick = now
        let f = v.touchFrame()
        guard rules.nearEdge(x: s.lastX, y: s.lastY, frame: f) else {
            stopEdgeLoop()
            return
        }
        let dy = rules.scrollDelta(y: s.lastY, frame: f, dt: dt)
        if dy != 0 { v.setGridY(v.grid.contentOffset.y + CGFloat(dy)) }
        let side = hover.tick(side: rules.pageSide(x: s.lastX, frame: f), now: now, hover: rules.hover)
        if side != 0, !v.isAnimatingRibbon { v.page(side) }
    }

    // ---- The header's border and lanes ----

    @objc private func onBorder(_ g: UIPanGestureRecognizer) {
        guard let v = view else { return }
        switch g.state {
        case .began:
            v.lower()
            borderStartLanes = v.shownLanes
        case .changed:
            let lanes = borderStartLanes + Double(g.translation(in: v).y) / v.metrics.lane
            v.headerDragLanes = min(max(lanes, Double(CalendarViewState.minHeaderLanes)), Double(CalendarViewState.maxHeaderLanes))
            v.headerHeightChanged()
        case .ended, .cancelled, .failed:
            let lanes = g.state == .ended ? (v.headerDragLanes ?? borderStartLanes) : borderStartLanes
            v.headerDragLanes = nil
            v.viewState.headerLanes = CalendarViewState.clampLanes(lanes)
            v.viewState.headerExpanded = false
            v.headerHeightChanged()
            v.report()
        default:
            break
        }
    }

    @objc private func onLanes(_ g: UIPanGestureRecognizer) {
        guard let v = view else { return }
        switch g.state {
        case .began:
            laneStart = v.laneScroll
        case .changed:
            v.laneScroll = laneStart - g.translation(in: v).y
            v.layOutHeaderFrames()
        default:
            break
        }
    }

    // ---- Zoom ----

    @objc private func onPinch(_ g: UIPinchGestureRecognizer) {
        guard let v = view else { return }
        switch g.state {
        case .began:
            v.lower()
            v.beginZoom()
            cancel(v.grid.panGestureRecognizer)
            let focal = max(0, g.location(in: v).y - v.gridTop)
            pinchStart = (v.scale, v.minuteOfY(v.grid.contentOffset.y + focal))
        case .changed:
            guard let start = pinchStart, g.numberOfTouches >= 2 else { return }
            let focal = max(0, g.location(in: v).y - v.gridTop)
            v.zoom(to: start.scale * g.scale, focalY: focal, keepMinute: start.minute)
        case .ended, .cancelled, .failed:
            pinchStart = nil
            v.endZoom()
        default:
            break
        }
    }
}

extension GestureDriver {
    // ---- The night's handles (spec 2026-11-30 §5, Handles): 15-minute steps on the open day, the range rule held, the
    // range previewed live; one `calendar.nightHours` on release, none on a cancel ----

    @objc func onNightPan(_ g: UIPanGestureRecognizer) {
        guard let v = view else { return }
        let p = g.location(in: v)
        switch g.state {
        case .began:
            let start = CGPoint(x: p.x - g.translation(in: v).x, y: p.y - g.translation(in: v).y)
            guard case let .handle(handle)? = v.nightTarget(at: start) else {
                cancelNightPan(g)
                return
            }
            v.lower()
            beginNightDrag(handle, atY: start.y, in: v)
        case .changed:
            moveNightDrag(toY: p.y, in: v)
        case .ended:
            endNightDrag(commit: true, in: v)
        case .cancelled, .failed:
            endNightDrag(commit: false, in: v)
        default:
            break
        }
    }

    /// The open day's minute under the grid view's `y`.
    private func fingerMinute(_ y: CGFloat, in v: CalendarGridView) -> Double {
        Double(y - v.gridTop + v.grid.contentOffset.y) / Double(v.scale)
    }

    /// A handle grabbed with the finger at `y`: its grab offset from the handle's line (an end at midnight is 1440).
    func beginNightDrag(_ handle: NightHandle, atY y: CGFloat, in v: CalendarGridView) {
        let range = v.nightRange
        let line = handle == .start ? range.start : (range.end == 0 ? 1440 : range.end)
        handleDrag = (handle, fingerMinute(y, in: v) - Double(line))
    }

    /// The handle's finger at `y` (grid view points): the range with that end at the nearest quarter hour of the open
    /// day, when the rule takes it; previewed (labels, lines, wash and handles), nothing written.
    func moveNightDrag(toY y: CGFloat, in v: CalendarGridView) {
        guard let d = handleDrag else { return }
        let minute = min(max(fingerMinute(y, in: v) - d.grab, 0), 1440)
        guard let next = nightDrag(v.nightRange, handle: d.handle, minute: minute), next != v.nightRange else { return }
        v.nightPreview = next
        v.previewAwaitsSnapshot = false
        v.placeNight()
        haptics.tick()
    }

    /// The handle released: one `calendar.nightHours` when the range changed (the preview stays until the snapshot
    /// carrying it arrives); a cancel drops the preview.
    func endNightDrag(commit: Bool, in v: CalendarGridView) {
        guard handleDrag != nil else { return }
        handleDrag = nil
        let range = v.nightRange
        if commit, v.nightPreview != nil, range != v.snapshot.prefs.night {
            if v.commitNight(range) { haptics.confirm() }
        } else {
            v.nightPreview = nil
            v.previewAwaitsSnapshot = false
            v.placeNight()
        }
    }

    private func cancelNightPan(_ g: UIGestureRecognizer) {
        g.isEnabled = false
        g.isEnabled = true
    }
}

extension CalendarGridView {
    /// The night control of the gutter under `p` (this view's coordinates), if any.
    func nightTarget(at p: CGPoint) -> NightTarget? {
        // The open controls overflow right of the gutter over the strip and the wash: their real extent.
        let reach = max(CGFloat(columns.gutterW), gutter.night?.extent ?? 0)
        guard snapshot.prefs.nightShown, p.y >= gridTop, p.x < reach else { return nil }
        return gutter.nightTarget(gutter.convert(p, from: self))
    }

    /// The measures a touch is read with, as laid out now.
    func touchFrame() -> CalendarFrame {
        CalendarFrame(
            geometry: geometry ?? RibbonGeometry(origin: origin, colW: 1, viewportW: 1, days: 1),
            scrollLeft: Double(ribbon.contentOffset.x),
            gutterW: Double(columns.gutterW),
            dateRowH: Double(dateRowH),
            headerH: Double(headerH),
            laneScroll: Double(laneScroll),
            scrollY: Double(grid.contentOffset.y),
            scale: Double(scale),
            width: Double(bounds.width),
            height: Double(bounds.height),
            metrics: metrics,
            axis: shownAxis
        )
    }

    /// Dims the drag's source in place (nil: none).
    func setSource(_ key: String?) {
        if let old = sourceKey {
            cardViews[old]?.setSource(false, opacity: style.sourceOpacity)
            barViews[old]?.setSource(false, opacity: style.sourceOpacity)
        }
        sourceKey = key
        if let key {
            cardViews[key]?.setSource(true, opacity: style.sourceOpacity)
            barViews[key]?.setSource(true, opacity: style.sourceOpacity)
        }
    }

    /// One page sideways during a drag: a day in Day and N days, a week in Week, landing on a day edge.
    func page(_ side: Int) {
        guard let geo = geometry else { return }
        let week = viewState.shownKind(compact: compact) == .week
        let day = currentLeftDay() + side * (week ? 7 : 1)
        let target = geo.scrollOf(week ? weekStartDay(day, snapshot.prefs.weekStart) : day)
        if abs(CGFloat(target) - ribbon.contentOffset.x) < 0.5 { return }
        animateRibbon(to: CGFloat(target), day: geo.leftDay(target))
    }

    /// After a drag that stopped a fling between edges, the ribbon settles on the nearest day.
    func settleRibbon() {
        guard let geo = geometry, !isAnimatingRibbon else { return }
        let s = Double(ribbon.contentOffset.x)
        let target = geo.clampScrollLeft(geo.snapLeft(s))
        if abs(target - s) > 0.5 {
            animateRibbon(to: CGFloat(target), day: geo.leftDay(target))
        } else {
            ribbonRested()
        }
    }

    /// The ghost of the drag under way and the lifted item's outline, placed in their surface's content.
    func placeOverlays() {
        let m = metrics
        if let g = session?.ghost, handedOver == nil {
            let parent = g.header ? headerContent : gridContent
            if ghostView.superview !== parent || parent.subviews.last !== ghostView { parent.addSubview(ghostView) }
            if ghostView.ghost != g { ghostView.configure(g, paint: paint) }
            ghostView.isHidden = false
            let rect: CGRect
            if g.header {
                rect = CGRect(
                    x: px(x(g.day) + CGFloat(m.barSide)), y: CGFloat(Double(g.lane) * m.lane + m.barInset),
                    width: px(CGFloat(g.toDay - g.day + 1) * colW - CGFloat(2 * m.barSide)), height: CGFloat(m.barHeight)
                )
            } else {
                // On a collapsed night the ghost of a slot crossing a piece is drawn compressed on the strip part.
                let h = CGFloat(m.cardHeight(g.startMin, g.endMin, scale: Double(scale), axis: shownAxis))
                rect = CGRect(
                    x: px(x(g.day) + CGFloat(m.insetL)), y: px(yOfMinute(Double(g.startMin))),
                    width: px(colW - CGFloat(m.insetL + m.insetR)), height: px(h)
                )
            }
            ghostView.place(rect, paint: paint)
        } else {
            ghostView.isHidden = true
        }
        guard let key = lifted else {
            liftedView.isHidden = true
            return
        }
        if let v = cardViews[key], let c = v.card {
            if liftedView.superview !== gridContent { gridContent.addSubview(liftedView) }
            gridContent.insertSubview(liftedView, belowSubview: nowLine)
            if liftedView.key != key { liftedView.configure(key: key, hue: c.look.hue, paint: paint) }
            liftedView.isHidden = false
            liftedView.placeCard(v.frame, topHandle: Double(v.frame.height) >= m.topHandleMinHeight, radius: paint.cardRadius(height: v.frame.height))
            liftedView.accessibilityLabel = strings.lifted
        } else if let v = barViews[key], let b = v.bar {
            if liftedView.superview !== headerContent { headerContent.addSubview(liftedView) }
            if liftedView.key != key { liftedView.configure(key: key, hue: b.look.hue, paint: paint) }
            liftedView.isHidden = false
            liftedView.placeBar(v.frame, start: !b.clippedStart, end: !b.clippedEnd, radius: style.cardRadius)
        } else {
            liftedView.isHidden = true
        }
    }
}
