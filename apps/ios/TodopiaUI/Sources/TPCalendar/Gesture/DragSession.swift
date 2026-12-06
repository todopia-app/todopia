// Port of the pure half of apps/android/feature/calendar/src/main/kotlin/com/todopia/feature/calendar/gesture/
// GestureLayer.kt (`target`, `update`, `stepKeyOf`, `ghostOf`, `restingGhost`, `drop`, `headerDrop`, `nearEdge`,
// `autoScroll`, the carried task's `enter` / `dropIn`) and GestureState.kt's `Ghost`. Kotlin keeps them inside the pointer coroutine; here they are values
// driven by the UIKit recognizers (`GestureDriver`), so the whole touch model is unit-tested without UIKit. Points are
// in the grid view's coordinates: the date row on top, the all-day lanes under it, the time grid below; the gutter at
// the left. With a collapsed night ("Hide the night", spec 2026-11-30 §5) every minute is read through the axis shown
// (`CalendarFrame.axis`), the session keeps the side of a strip it came from (`nightFrom`) and the strip it rests on
// (`restingPiece`, the hold to open's input), and a press on a strip draws nothing until it leaves it.
public import TPCore
public import TPModel

/// The measures a touch is read with, as the grid view was last laid out.
nonisolated public struct CalendarFrame: Sendable, Hashable {
    public var geometry: RibbonGeometry
    /// The ribbon's horizontal offset (canvas points).
    public var scrollLeft: Double
    public var gutterW: Double
    public var dateRowH: Double
    /// The all-day lanes' shown height.
    public var headerH: Double
    /// The lanes' own vertical offset (more lanes than shown).
    public var laneScroll: Double
    /// The time grid's vertical offset.
    public var scrollY: Double
    /// Points per minute.
    public var scale: Double
    /// The grid view's size.
    public var width: Double
    public var height: Double
    public var metrics: CalendarMetrics
    /// The time axis the grid shows (a collapsed night's strips are a fixed height, not minutes).
    public var axis: TimeAxis

    public init(
        geometry: RibbonGeometry,
        scrollLeft: Double,
        gutterW: Double,
        dateRowH: Double,
        headerH: Double,
        laneScroll: Double = 0,
        scrollY: Double,
        scale: Double,
        width: Double,
        height: Double,
        metrics: CalendarMetrics = CalendarMetrics(),
        axis: TimeAxis = .identity
    ) {
        self.geometry = geometry
        self.scrollLeft = scrollLeft
        self.gutterW = gutterW
        self.dateRowH = dateRowH
        self.headerH = headerH
        self.laneScroll = laneScroll
        self.scrollY = scrollY
        self.scale = scale
        self.width = width
        self.height = height
        self.metrics = metrics
        self.axis = axis
    }

    public var colW: Double { geometry.colW }
    /// The top of the all-day lanes and of the time grid.
    public var headerTop: Double { dateRowH }
    public var gridTop: Double { dateRowH + headerH }

    public func inHeader(_ y: Double) -> Bool { y < gridTop }

    /// The day under `x`, held within the days area (a pointer over the gutter or past the edge is on the edge day).
    public func dayAt(_ x: Double) -> EpochDay {
        let inside = min(max(x, gutterW), max(gutterW, width - 1)) - gutterW
        return geometry.dayAtX(scrollLeft + inside)
    }

    /// The fractional wall minute under `y` (negative above the grid's content, past 1440 below; with a collapsed night
    /// held within the day, on a strip its proportional minute).
    public func minuteAt(_ y: Double) -> Double {
        let content = y - gridTop + scrollY
        return axis.isIdentity ? content / scale : axis.minuteAt(content, px: scale).minute
    }

    /// The collapsed strip under `y` in the grid, else nil.
    public func nightPiece(_ y: Double) -> Int? {
        if axis.isIdentity || inHeader(y) { return nil }
        return axis.minuteAt(y - gridTop + scrollY, px: scale).piece
    }

    /// The fractional lane under `y` (lanes from the header's top).
    public func laneAt(_ y: Double) -> Double { (y - headerTop + laneScroll - metrics.barInset) / metrics.lane }

    /// The x of a day's left edge in view points.
    public func xOfDay(_ day: EpochDay) -> Double { gutterW + geometry.xOfDay(day) - scrollLeft }
}

/// What a touch went down on.
nonisolated public enum TouchTarget: Sendable, Hashable {
    case ignore
    /// The header's bottom border (its height drags).
    case border
    /// A card; `part` is a handle of the lifted card.
    case card(CalendarCard, part: CardPart?)
    /// A bar; `part` is a handle of the lifted bar.
    case bar(CalendarBar, part: BarPart?)
    /// A card's or a bar's checkbox.
    case check(CalendarItem)
    case slot(day: EpochDay, minute: Double)
    case cell(day: EpochDay)
    /// A collapsed night's strip (no card over it there): a tap opens the night, a hold draws nothing until it leaves it.
    case night(piece: Int, day: EpochDay, minute: Double)
}

/// The header border's touch band, each side of the line.
nonisolated let borderBand = 8.0

/// How far a held handle moves before its first movement directs the press (points).
nonisolated let directionSlop = 4.0

/// What a touch at (`x`, `y`) is on (Kotlin `GestureLayer.target`). `lifted` is the lifted item's key: its handles
/// win over everything under them.
nonisolated public func touchTarget(
    x: Double,
    y: Double,
    frame f: CalendarFrame,
    snapshot: CalendarSnapshot,
    lifted: String?
) -> TouchTarget {
    let m = f.metrics
    if y < f.dateRowH { return .ignore }
    if abs(y - f.gridTop) < borderBand { return .border }
    if x < f.gutterW { return .ignore }
    let canvasX = f.scrollLeft + (x - f.gutterW)
    let day = f.geometry.dayAtX(canvasX)
    if f.inHeader(y) {
        let h = snapshot.header
        if h.from > h.to { return .cell(day: day) }
        let hx = canvasX - f.geometry.xOfDay(h.from)
        let hy = y - f.headerTop + f.laneScroll
        if let key = lifted, let b = h.bar(key), let part = m.barHandleAt(b, colW: f.colW, x: hx, y: hy) {
            return .bar(b, part: part)
        }
        guard let i = m.barAt(h.bars, colW: f.colW, x: hx, y: hy) else { return .cell(day: day) }
        let b = h.bars[i]
        let visible = f.scrollLeft - f.geometry.xOfDay(h.from)
        if m.onBarCheck(b, colW: f.colW, x: hx, stickyShift: m.stickyShift(b, colW: f.colW, visibleLeft: visible)) {
            return .check(.bar(b))
        }
        return .bar(b, part: nil)
    }
    let col = canvasX - f.geometry.xOfDay(day)
    let yIn = y - f.gridTop + f.scrollY
    let cards = snapshot.cards(day)
    let axis = f.axis
    if let key = lifted, let card = cards.first(where: { $0.key == key }),
       let part = m.handleAt(card, colW: f.colW, scale: f.scale, x: col, y: yIn, axis: axis) {
        return .card(card, part: part)
    }
    guard let i = m.cardAt(cards, colW: f.colW, scale: f.scale, x: col, y: yIn, axis: axis) else {
        if axis.isIdentity { return .slot(day: day, minute: yIn / f.scale) }
        let hit = axis.minuteAt(yIn, px: f.scale)
        if let piece = hit.piece { return .night(piece: piece, day: day, minute: hit.minute) }
        return .slot(day: day, minute: hit.minute)
    }
    let card = cards[i]
    if m.spotOf(card, colW: f.colW, scale: f.scale, x: col, y: yIn, axis: axis) == .check { return .check(.card(card)) }
    return .card(card, part: nil)
}

/// Where the ghost of a gesture stands (M3b §5.4): in the grid on `day` from `startMin` to `endMin`, or in the header
/// from `day` to `toDay` at `lane`. `allowed` is false where a drop changes nothing or is refused (the ghost stays at
/// the last allowed place, dimmed). `look` is the moved task's (nil for a new task's draft). A new value is made only
/// when the proposal changes (a step of the grid, a day), never per frame.
nonisolated public struct Ghost: Sendable, Hashable {
    public var header: Bool
    public var day: EpochDay
    public var toDay: EpochDay
    public var startMin: Int
    public var endMin: Int
    public var lane: Int
    public var allowed: Bool
    public var look: TaskLook?
    /// The time or the dates the ghost says.
    public var text: String
}

/// A schedule change dropped in the grid (or a bar stretched): the new span and the end that moved.
nonisolated public struct CalendarMove: Sendable, Hashable {
    public var span: CalendarSpan
    public var edge: CalendarEdge

    public init(span: CalendarSpan, edge: CalendarEdge) {
        self.span = span
        self.edge = edge
    }
}

/// The one call a drop makes.
nonisolated public enum CalendarDrop: Sendable, Hashable {
    /// A held empty slot released: a timed draft on `day`.
    case draft(day: EpochDay, startMin: Int, endMin: Int)
    /// A held all-day cell dragged over days, released.
    case allDayDraft(from: EpochDay, to: EpochDay)
    /// An item rescheduled in the grid, or a bar's end stretched.
    case move(CalendarItem, CalendarMove)
    /// An item dropped in the all-day lanes (a card made all-day, a bar moved or reordered).
    case headerMove(CalendarItem, CalendarHeaderMove)
    /// A task carried in from another surface dropped in the grid: timed at the slot (`task.setSchedule`).
    case carriedMove(task: String, CalendarMove)
    /// A task carried in from another surface dropped in the all-day lanes: all-day that day, at its place among the
    /// bars there (`task.headerMove`).
    case carriedHeaderMove(task: String, CalendarHeaderMove)
}

/// A task carried onto the calendar from another surface (the Tasks panel's row, Kotlin's `DragTask` as the calendar
/// reads it): its id, its look (the ghost's) and its schedule in the device zone's wall terms (nil: undated).
nonisolated public struct CarriedTask: Sendable, Hashable {
    public var task: String
    public var look: TaskLook
    public var current: CalendarSpan?

    public init(task: String, look: TaskLook, current: CalendarSpan?) {
        self.task = task
        self.look = look
        self.current = current
    }
}

/// One number of the proposal's inputs: it changes when the proposal can (the area, the day, the lane, the step).
nonisolated struct StepKey: Hashable {
    var header: Bool
    var day: EpochDay
    var lane: Int
    var step: Int
    var snap: Snap
}

/// The drag under way (Kotlin `GestureLayer`'s drag fields): its press, the item it moves, the last proposal and the
/// ghost. Fed the pointer's moves, it makes a new ghost only when a step is crossed; its drop is the one call.
nonisolated public struct DragSession: Sendable {
    public private(set) var press: Press
    public let item: CalendarItem?
    /// The task carried in from another surface (`item` is then nil).
    public let carried: CarriedTask?
    /// The item's schedule when the drag began (nil for a create, an item that is gone, or an undated carried task).
    public let current: CalendarSpan?
    public private(set) var proposal: Proposal = .none
    public private(set) var ghost: Ghost?
    /// A second finger is down: 5-minute steps.
    public var fine = false
    public private(set) var lastX: Double
    public private(set) var lastY: Double
    private var stepKey: StepKey?
    private let prefs: CalendarPrefs
    /// Where the pointer was when the press still waits for its first movement to direct it (`awaitDirection`).
    private var directFrom: (x: Double, y: Double)?
    /// The pointer's last minute in the grid off the collapsed strips (`GestureContext.nightFrom`).
    public private(set) var nightFrom: Double?
    /// The collapsed strip the pointer rests on in the grid, else nil: the hold to open counts while it is set.
    public private(set) var restingPiece: Int?

    /// A drag of `item` (nil: a create) from `press`, the pointer at (`x`, `y`).
    public init(press: Press, item: CalendarItem?, x: Double, y: Double, prefs: CalendarPrefs) {
        self.press = press
        self.item = item
        carried = nil
        switch item {
        case let .card(c): current = .timed(startDay: c.day, startMin: c.startMin, endDay: c.day, endMin: c.endMin)
        case let .bar(b): current = b.schedule
        case nil: current = nil
        }
        lastX = x
        lastY = y
        self.prefs = prefs
    }

    /// The press as the drag's first movement makes it (a handle dragged across its axis moves the item).
    public mutating func direct(dx: Double, dy: Double) { press = directed(press, dx: dx, dy: dy) }

    /// A task carried in from another surface (Kotlin's `enter`: `Press.Sidebar`), the pointer at (`x`, `y`).
    public init(carrying task: CarriedTask, x: Double, y: Double, prefs: CalendarPrefs) {
        press = .carried(id: task.task)
        item = nil
        carried = task
        current = task.current
        lastX = x
        lastY = y
        self.prefs = prefs
    }

    /// The press is directed by the pointer's first movement past `directionSlop` from where it is now (a held handle:
    /// the hold decided nothing about the axis yet).
    public mutating func awaitDirection() { directFrom = (lastX, lastY) }

    /// The key of the item a drag moves (dimmed in place), nil for a create.
    public var sourceKey: String? { item?.key }

    /// Whether the drag may hand its task over to another surface beyond the calendar's edge (the Tasks panel; the
    /// calendar-to-sidebar spec): a card's or a bar's body move only — never a resize, a stretch, a create or a task
    /// carried in from that surface.
    public var handsOver: Bool {
        guard item != nil else { return false }
        switch press {
        case .card(_, .body, _), .bar(_, .body, _): return true
        default: return false
        }
    }

    /// The pointer at (`x`, `y`): recomputes the proposal when it crossed a step. Returns whether the proposal changed
    /// to something allowed (a haptic tick), and leaves the new ghost in `ghost`.
    @discardableResult
    public mutating func update(x: Double, y: Double, frame f: CalendarFrame, header: CalendarHeader, force: Bool = false) -> Bool {
        lastX = x
        lastY = y
        if let from = directFrom, distance(x - from.x, y - from.y) >= directionSlop {
            directFrom = nil
            let before = press
            direct(dx: x - from.x, dy: y - from.y)
            if press != before { stepKey = nil }
        }
        let snap: Snap = fine ? .fine : .grid
        let inHeader = f.inHeader(y)
        let day = f.dayAt(x)
        let minute = f.minuteAt(y)
        let piece = f.nightPiece(y)
        // The hold counts only over the days (the web's `area === "grid"`), never over the gutter.
        restingPiece = x >= f.gutterW && x < f.width ? piece : nil
        if !inHeader, piece == nil { nightFrom = minute }
        // A press on a strip draws nothing while the pointer is on it; leaving it, it draws from the edge it left by.
        if case let .slot(at) = press, let held = at.nightPiece {
            if piece != nil {
                stepKey = nil
                proposal = .none
                ghost = nil
                return false
            }
            var from = minute
            if f.axis.collapsed, held < f.axis.pieces.count {
                let p = f.axis.pieces[held]
                from = Double((inHeader ? 0 : minute) < Double(p.from) ? p.from : p.to)
            }
            press = .slot(GridPoint(day: at.day, minute: from))
            stepKey = nil
        }
        let lane = inHeader ? max(0, Int(f.laneAt(y).rounded(.down))) : 0
        let key = stepKeyOf(inHeader: inHeader, day: day, minute: minute, lane: lane, snap: snap)
        if !force, key == stepKey { return false }
        stepKey = key
        let point: CalendarPoint = inHeader ? .header(day: day) : .grid(GridPoint(day: day, minute: minute))
        let ctx = GestureContext(snap: snap, defaultDurationMin: prefs.defaultDurationMin, axis: f.axis, nightFrom: nightFrom)
        let next: Proposal
        if case let .slot(at) = press {
            let p: Double = if case let .grid(g) = point { g.minute } else { at.minute }
            let range = draftRange(press: at.minute, pointer: p, defaultDurationMin: ctx.defaultDurationMin, snap: snap)
            next = draftOn(at.day, range, ctx, fixed: p >= at.minute ? .start : .end)
        } else {
            next = propose(press, current: current, pointer: point, ctx)
        }
        let changed = next != proposal
        proposal = next
        // A bar's body over its own start day in the lanes proposes no change, but its drop is a reorder there: the
        // ghost stands in the lane under the finger (owner 2026-11-24: a refused ghost read as "the order cannot change").
        var reorder = false
        if next == .none, inHeader, case let .bar(_, part, _) = press, part == .body { reorder = true }
        var shown = ghostOf(next.span, lane: lane, allowed: true)
        if shown == nil, reorder, var g = restingGhost(header: header) {
            g.lane = min(lane, max(0, header.laneCount - 1))
            shown = g
        }
        if shown == nil, var g = ghost {
            g.allowed = false
            shown = g
        }
        ghost = shown ?? restingGhost(header: header)
        return changed && !force && next != .none
    }

    private func stepKeyOf(inHeader: Bool, day: EpochDay, minute: Double, lane: Int, snap: Snap) -> StepKey {
        let step: Int
        if inHeader {
            step = 0
        } else {
            switch press {
            case let .card(_, part, at) where part == .body: step = snapMinute(minute - at.minute, step: snap.step, .round)
            case .card: step = snapMinute(minute, step: snap.step, .round)
            case .slot: step = snapMinute(minute, step: snap.step, .floor) * 2 + 1
            case let .bar(_, part, _) where part == .body: step = snapMinute(minute, step: snap.step, .floor)
            case .carried: step = snapMinute(minute, step: snap.step, .floor)
            default: step = 0
            }
        }
        return StepKey(header: inHeader, day: day, lane: lane, step: step, snap: snap)
    }

    private func ghostOf(_ span: CalendarSpan?, lane: Int, allowed: Bool) -> Ghost? {
        guard let span else { return nil }
        let look = item?.look ?? carried?.look
        if let card = cardOf(span) {
            let ends = formatTimeRange(card.startMinute, card.endMinute, hour12: prefs.hour12)
            return Ghost(
                header: false, day: card.day, toDay: card.day, startMin: card.startMinute, endMin: card.endMinute,
                lane: 0, allowed: allowed, look: look, text: "\(ends.start)–\(ends.end)"
            )
        }
        let from = span.firstDay
        let to = span.lastDay
        let first = formatDay(from, .chip, prefs.locale)
        let dates = to == from ? first : "\(first) – \(formatDay(to, .chip, prefs.locale))"
        var text = dates
        if case let .timed(_, sm, _, _) = span { text = "\(formatTime(sm, hour12: prefs.hour12)), \(dates)" }
        return Ghost(header: true, day: from, toDay: to, startMin: 0, endMin: 0, lane: lane, allowed: allowed, look: look, text: text)
    }

    /// The ghost of a drag that has proposed nothing yet: the item where it stands.
    private func restingGhost(header: CalendarHeader) -> Ghost? {
        var lane = 0
        if case let .bar(id, _, _) = press { lane = header.bar(id)?.lane ?? 0 }
        return ghostOf(current, lane: lane, allowed: true)
    }

    /// The drop at the pointer's last place: the one call for the proposal, a reorder in the header, or nil.
    public func drop(frame f: CalendarFrame, header: CalendarHeader) -> CalendarDrop? {
        let inHeader = f.inHeader(lastY)
        switch proposal {
        case let .draft(span):
            switch span {
            case let .timed(sd, sm, ed, em):
                return .draft(day: sd, startMin: sm, endMin: ed == sd ? em : endOfDay)
            case let .allDay(from, to):
                return .allDayDraft(from: from, to: to)
            }
        case let .change(_, span, edge):
            if let carried {
                if inHeader { return .carriedHeaderMove(task: carried.task, place(f, header: header, span: span)) }
                return .carriedMove(task: carried.task, CalendarMove(span: span, edge: edge))
            }
            guard let item else { return nil }
            var intoHeader = false
            switch press {
            case .card: intoHeader = inHeader
            case let .bar(_, part, _): intoHeader = inHeader && part == .body
            default: break
            }
            if intoHeader { return .headerMove(item, place(f, header: header, span: span)) }
            return .move(item, CalendarMove(span: span, edge: edge))
        case .none:
            guard let item, inHeader, case let .bar(_, part, _) = press, part == .body else { return nil }
            let place = place(f, header: header, span: nil)
            // A drop on the bar's own place writes nothing (Kotlin: `headerKeys` is null and the schedule unchanged).
            if standsBelow(item.task, after: place.after, in: place.group) { return nil }
            return .headerMove(item, place)
        }
    }

    private func place(_ f: CalendarFrame, header: CalendarHeader, span: CalendarSpan?) -> CalendarHeaderMove {
        headerPlace(header: header, press: press, task: item?.task ?? carried?.task ?? "", day: f.dayAt(lastX), laneY: f.laneAt(lastY), span: span)
    }

    /// Whether `task` already stands directly below `after` in its start group (lane order).
    private func standsBelow(_ task: String, after: String?, in group: [GroupRow]) -> Bool {
        guard let i = group.firstIndex(where: { $0.task == task }) else { return false }
        return (i == 0 ? nil : group[i - 1].task) == after
    }
}

/// While dragging, the grid scrolls near its top and bottom edge and the ribbon pages after a hover at its sides
/// (Kotlin `nearEdge` and `autoScroll`). Distances in points, times in seconds.
nonisolated public struct EdgeRules: Sendable, Hashable {
    /// The band at the grid's top and bottom that scrolls it.
    public var edge = 40.0
    /// The fastest scroll, points per 1/60 s (Kotlin's per frame on a 60 Hz screen; here per time, so 120 Hz is no faster).
    public var maxStep = 20.0
    /// The band at the ribbon's sides that pages it.
    public var pageEdge = 32.0
    /// How long the pointer hovers at a side before a page turns, and between pages.
    public var hover = 0.45
    /// A page turn's length.
    public var pageDuration = 0.22

    public init() {}

    /// The pointer is where the grid auto-scrolls (near its top or bottom) or the ribbon pages (near a side).
    public func nearEdge(x: Double, y: Double, frame f: CalendarFrame) -> Bool {
        let top = f.gridTop
        let vertical = y >= top && (y < top + edge || y > f.height - edge)
        let inside = x >= 0 && x <= f.width
        return vertical || (inside && (x < f.gutterW + pageEdge || x > f.width - pageEdge))
    }

    /// The grid's scroll for `dt` seconds with the pointer at `y`: up near the top, down near the bottom, faster
    /// closer to the edge; 0 elsewhere and over the lanes.
    public func scrollDelta(y: Double, frame f: CalendarFrame, dt: Double) -> Double {
        let top = f.gridTop
        guard y >= top else { return 0 }
        let perStep: Double
        if y < top + edge {
            perStep = -maxStep * (1 - (y - top) / edge)
        } else if y > f.height - edge {
            perStep = maxStep * (1 - (f.height - y) / edge)
        } else {
            return 0
        }
        return perStep * dt * 60
    }

    /// The side the pointer pages toward: -1 (earlier), 1 (later) or 0.
    public func pageSide(x: Double, frame f: CalendarFrame) -> Int {
        if x < 0 || x > f.width { return 0 }
        if x < f.gutterW + pageEdge { return -1 }
        if x > f.width - pageEdge { return 1 }
        return 0
    }
}

/// The hover clock of edge paging: a page turns once the pointer has stayed at one side for `EdgeRules.hover`, and
/// again after each further `hover`.
nonisolated public struct PageHover: Sendable, Hashable {
    private var side = 0
    private var since = 0.0

    public init() {}

    /// The pointer at `side` at time `now` (seconds): the side to page toward now, or 0.
    public mutating func tick(side newSide: Int, now: Double, hover: Double) -> Int {
        if newSide == 0 {
            side = 0
            return 0
        }
        if newSide != side {
            side = newSide
            since = now
            return 0
        }
        if now - since >= hover {
            since = now
            return side
        }
        return 0
    }
}
