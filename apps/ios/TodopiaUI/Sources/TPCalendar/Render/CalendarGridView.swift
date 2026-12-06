// Port of apps/android/feature/calendar/src/main/kotlin/com/todopia/feature/calendar/CalendarController.kt (the live view
// state: offsets, zoom, the composed window, re-anchoring, the header's lanes) and the screen's layout of
// CalendarScreen.kt / ui/TimeGrid.kt / ui/RibbonDays.kt / ui/DateRow.kt / ui/HeaderLanes.kt, in UIKit.
//
// The view tree (spec §8.2; the scroll views are physics, the content is plain layers):
//
//   CalendarGridView
//   ├─ ribbon: UIScrollView, horizontal, right of the gutter — the canvas of 2R + 1 days (RibbonGeometry)
//   │   ├─ dateStrip    date cells at canvas x (scroll with the ribbon by themselves)
//   │   ├─ headerClip   the all-day lanes at canvas x; headerContent's bounds.y is the lanes' own scroll
//   │   └─ grid: UIScrollView, vertical, pinned at the ribbon's offset (frame.x = offset each frame)
//   │       └─ gridContent  day columns, cards, the now line, the ghost; bounds.x = the ribbon's offset
//   ├─ gutterClip > gutter   hour labels, its y the grid's offset
//   └─ corners, separators, the lanes' bottom fade
//
// A horizontal frame sets two values (the grid's x, gridContent's bounds.x); a vertical one sets the gutter's y; a
// zoom sets frames (never re-creates a view, never redraws text: the scale is the one input, root invariant 12). Views
// are recycled by key: a snapshot is diffed against the mounted views, and only what changed is configured.
public import TPComponents
import TPCore
public import TPDesign
import TPModel
public import UIKit

/// What the calendar asks of its host. Every closure runs on the main actor; a gesture calls one only on its drop.
public struct CalendarActions {
    /// A tap on a card or a bar (the compact editor).
    public var open: (CalendarItem) -> Void
    /// A tap on its checkbox (complete, reopen). The box shows the new state at once, until the next snapshot.
    public var toggle: (CalendarItem) -> Void
    /// A drop in the grid, or a bar's end stretched: the item's new schedule and the end that moved.
    public var move: (CalendarItem, CalendarMove) -> Void
    /// A drop in the all-day lanes (`task.headerMove`): a card made all-day, a bar moved or reordered.
    public var headerMove: (CalendarItem, CalendarHeaderMove) -> Void
    /// A held empty slot released: a draft on `day` from `startMin` to `endMin` (wall minutes, 1440 the midnight).
    public var draft: (_ day: EpochDay, _ startMin: Int, _ endMin: Int) -> Void
    /// A tap on an empty all-day cell (`from == to`), or a held cell dragged over days.
    public var allDayDraft: (_ from: EpochDay, _ to: EpochDay) -> Void
    /// The days on screen changed (the toolbar's month label; the host widens the snapshot's window).
    public var visibleDaysChanged: (ClosedRange<EpochDay>) -> Void
    /// The view state at rest changed (persist it per device).
    public var viewStateChanged: (CalendarViewState) -> Void
    /// What a task carried in from another surface (the Tasks panel) is to the calendar: its look and schedule, or nil
    /// when the calendar does not take it (a note, a closed or gone task). Asked when it first comes over the grid.
    public var carried: (_ task: String) -> CarriedTask?
    /// A carried task dropped in the grid: timed at the slot (`task.setSchedule`).
    public var moveCarried: (_ task: String, CalendarMove) -> Void
    /// A carried task dropped in the all-day lanes (`task.headerMove`).
    public var headerMoveCarried: (_ task: String, CalendarHeaderMove) -> Void
    /// The collapsed night's control or the open night's collapse ⌃ tapped (`calendar.toggleNightOpen`: the host flips
    /// its open state, which comes back as `CalendarGrid`'s `nightOpen`). Nil: the grid flips it itself and reports it.
    public var toggleNightOpen: (() -> Void)?
    /// The grid opened or collapsed the night itself (a gesture's hold to open and its end, a reveal; spec 2026-11-30
    /// §5, §6): the host's open state follows.
    public var nightOpenChanged: (Bool) -> Void
    /// A night handle released, or stepped by VoiceOver (`calendar.nightHours`): the new range.
    /// Whether a command was written (false: nothing changed, the grid drops its preview).
    public var nightHours: (_ start: Int, _ end: Int) -> Bool

    public init(
        open: @escaping (CalendarItem) -> Void = { _ in },
        toggle: @escaping (CalendarItem) -> Void = { _ in },
        move: @escaping (CalendarItem, CalendarMove) -> Void = { _, _ in },
        headerMove: @escaping (CalendarItem, CalendarHeaderMove) -> Void = { _, _ in },
        draft: @escaping (EpochDay, Int, Int) -> Void = { _, _, _ in },
        allDayDraft: @escaping (EpochDay, EpochDay) -> Void = { _, _ in },
        visibleDaysChanged: @escaping (ClosedRange<EpochDay>) -> Void = { _ in },
        viewStateChanged: @escaping (CalendarViewState) -> Void = { _ in },
        carried: @escaping (String) -> CarriedTask? = { _ in nil },
        moveCarried: @escaping (String, CalendarMove) -> Void = { _, _ in },
        headerMoveCarried: @escaping (String, CalendarHeaderMove) -> Void = { _, _ in },
        toggleNightOpen: (() -> Void)? = nil,
        nightOpenChanged: @escaping (Bool) -> Void = { _ in },
        nightHours: @escaping (Int, Int) -> Bool = { _, _ in false }
    ) {
        self.open = open
        self.toggle = toggle
        self.move = move
        self.headerMove = headerMove
        self.draft = draft
        self.allDayDraft = allDayDraft
        self.visibleDaysChanged = visibleDaysChanged
        self.viewStateChanged = viewStateChanged
        self.carried = carried
        self.moveCarried = moveCarried
        self.headerMoveCarried = headerMoveCarried
        self.toggleNightOpen = toggleNightOpen
        self.nightOpenChanged = nightOpenChanged
        self.nightHours = nightHours
    }
}

/// A request to reveal an item on the calendar ("Show in calendar"; spec 2026-11-30 §6, the reveal rule): when it lies
/// wholly inside a collapsed night, the night opens (and stays open) and the item scrolls into view. A new `id` is a
/// new request.
public struct CalendarReveal: Sendable, Hashable {
    public var id: Int
    public var day: EpochDay
    public var startMin: Int
    public var endMin: Int

    public init(id: Int, day: EpochDay, startMin: Int, endMin: Int) {
        self.id = id
        self.day = day
        self.startMin = startMin
        self.endMin = endMin
    }
}

/// Counters of the renderer's work (tests: a snapshot with one changed card configures one view).
public struct CalendarRenderStats: Sendable, Hashable {
    public var cardsCreated = 0
    public var cardConfigures = 0
    public var barsCreated = 0
    public var barConfigures = 0
    public var columnsCreated = 0
    public var cellsCreated = 0
    /// Accessibility lists made (only when an assistive technology asks: never by a scroll, a zoom or a snapshot).
    public var accessibilityLists = 0
    /// Axis changes laid out (a night opened, collapsed, its range or switch changed).
    public var axisChanges = 0
    /// The header corner's configures (only when its state, paint or strings change; never per frame).
    public var cornerConfigures = 0
}

/// The days mounted beyond the visible ones on each side at rest (Kotlin `REST_MARGIN_DAYS`; Kotlin widens to a page
/// for wider views, here not: a mounted day holds text backing stores, and a page's days mount one by one as a
/// swipe brings them in).
let restMarginDays = 2

/// The viewports of minutes mounted above and below the visible ones (Kotlin: one). Half a viewport plus the 2-hour
/// bucket still mounts a card well before a fling brings it in, with a third fewer cards (and their text's backing
/// stores) mounted at 1 point per minute (`GridMemoryTests`).
let minuteMargin = 0.5

/// The most spare views a pool keeps (more go away: their backing stores are memory).
let poolLimit = 160

public final class CalendarGridView: UIView, CalendarItemHost {
    // ---- Inputs ----
    public var actions = CalendarActions()
    /// The theme a completion's moment is drawn in (`CalendarGrid` passes the environment's).
    public var dope = Dope(.light)
    public var strings = CalendarStrings() {
        didSet {
            if strings != oldValue {
                gutter.nightStrings = strings
                reconfigureAll()
            }
        }
    }
    /// The photo of a cover URL when it is loaded (nil: not yet; the card shows its list's surface). Call
    /// `reloadCovers()` when one arrives.
    public var coverImage: ((URL) -> UIImage?)?
    /// The last `setCoversRevision`.
    private var coversRevision = 0
    public private(set) var snapshot: CalendarSnapshot
    public private(set) var style: CalendarStyle

    /// The view state in effect: the stored span, the zoom, the header's lanes.
    public internal(set) var viewState: CalendarViewState
    /// The days on screen, partially visible ones included.
    public private(set) var visibleDays: ClosedRange<EpochDay>
    /// The renderer's work so far.
    public internal(set) var stats = CalendarRenderStats()

    // ---- Views ----
    let ribbon = UIScrollView()
    let dateStrip = LazyAccessibilityView()
    let headerClip = UIView()
    let headerContent = LazyAccessibilityView()
    let grid = UIScrollView()
    let gridContent = LazyAccessibilityView()
    let gutterClip = UIView()
    let gutter = GutterView()
    let dateCorner = UIView()
    let headerCorner = HeaderCornerView()
    let dateLine = UIView()
    let headerLine = UIView()
    let headerFade = StillGradientLayer()
    let nowLine = NowLineView()
    let ghostView = GhostView()
    let liftedView = LiftedView()

    // ---- State ----
    var paint: CalendarPaint
    var geometry: RibbonGeometry?
    var columns = RibbonColumns(colW: 1, gutterW: 0)
    var origin: EpochDay
    /// Points per minute.
    var scale: CGFloat
    var lastSize: CGSize = .zero
    /// A day to put at the left edge with the next geometry (a jump, a span change, a restored state).
    var alignDay: EpochDay?
    var placed = false
    var pendingTop: Int?
    var warm = false
    var restDay: EpochDay
    var mounted: ClosedRange<EpochDay>?
    var minuteWindow = MinuteWindow(from: 0, to: 0)
    var lastReported: CalendarViewState?
    var lastVisible: ClosedRange<EpochDay>?
    /// Inside `applyHostUpdate`: reports wait for the next main-actor turn.
    private var hostUpdates = 0
    private var deferredVisible: ClosedRange<EpochDay>?
    private var deferredState: CalendarViewState?
    private var flushQueued = false
    /// The header's height in lanes while its border is dragged (fractional), else nil.
    var headerDragLanes: Double?
    var laneScroll: CGFloat = 0

    var cardViews: [String: CardView] = [:]
    var cardPool: [CardView] = []
    var barViews: [String: BarView] = [:]
    var barPool: [BarView] = []
    var columnViews: [EpochDay: DayColumnView] = [:]
    var columnPool: [DayColumnView] = []
    var cellViews: [EpochDay: DateCellView] = [:]
    var cellPool: [DateCellView] = []

    /// Item key to the checked state a tap asked for, until the next snapshot.
    var pending: [String: Bool] = [:]
    /// The lifted item's key: its handles show and a new touch on it drags without a hold.
    var lifted: String?
    /// The drag under way.
    var session: DragSession?
    var sourceKey: String?
    let gestures = GestureDriver()
    /// The drop zone of a task carried from the Tasks panel (a system drag session over the grid).
    let carriedDrop = CarriedDrop()
    /// The surfaces a card or bar dragged beyond the calendar's edge hands its task over to (the Tasks panel in the wide
    /// layout); nil: none, a drag stays the calendar's wherever the finger goes.
    public var dropZones: TaskDropZones?
    /// The drag's task while it is handed over to another surface, and its copy following the finger over the window.
    var handedOver: HandedOver?
    var floatingChip: UIView?

    // ---- The night (spec 2026-11-30, ADR 0056) ----
    /// The device's open state as the grid knows it: the host's `nightOpen`, or a hold to open, a gesture's end, a
    /// reveal. Collapsed whenever the grid is made.
    var nightOpen = false
    /// The axis laid out and measured with: the requested one (`requestedAxis`) except while a gesture holds the grid
    /// (a change then waits for its release, so its ghost, proposal and drop stay on one axis).
    var shownAxis: TimeAxis
    /// A handle's live range while it drags (and until the snapshot carrying its command arrives).
    var nightPreview: Night?
    var previewAwaitsSnapshot = false
    var nightBands: [NightBandView] = []
    var nightLines: NightLinesView?
    /// Per mounted day, the hidden cards per collapsed piece (`dayHidden`), made when the cards or the axis change.
    var nightCounts: [EpochDay: [Int]] = [:]
    var nightCountsDirty = true
    /// The collapsed piece a gesture's hold to open counts on (its strip's fill grows).
    var nightHold: Int?
    var lastRevealID: Int?
    /// The unfold's masks still running.
    var nightMasks: [UIView] = []
    /// The strip's range text and what it was made for.
    var nightLabelCache: (night: Night, hour12: Bool, text: String)?
    /// A report of the night's open state held back during a host update.
    var deferredNightOpen: Bool?

    /// A narrow window shows at most three days (ViewRules.kt; owner 2026-11-23).
    var compact: Bool { bounds.width < 600 }

    public init(snapshot: CalendarSnapshot, style: CalendarStyle = .standard, viewState: CalendarViewState = CalendarViewState()) {
        self.snapshot = snapshot
        self.style = style
        self.viewState = viewState
        let home = viewState.firstDay ?? snapshot.today
        origin = home
        alignDay = home
        restDay = home
        visibleDays = home...home
        scale = CGFloat(viewState.scale)
        pendingTop = viewState.scrollMinute
        shownAxis = axisOf(snapshot.prefs.night, open: false)
        paint = CalendarPaint(style: style, traits: UITraitCollection.current)
        super.init(frame: .zero)
        build()
        registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitPreferredContentSizeCategory.self, UITraitDisplayScale.self]) {
            (view: CalendarGridView, _: UITraitCollection) in
            view.traitsChanged()
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    private func build() {
        clipsToBounds = true
        for s in [ribbon, grid] {
            s.contentInsetAdjustmentBehavior = .never
            s.scrollsToTop = false
            s.showsHorizontalScrollIndicator = false
            s.showsVerticalScrollIndicator = false
            s.delaysContentTouches = false
            s.delegate = self
        }
        ribbon.decelerationRate = .fast
        ribbon.alwaysBounceVertical = false
        ribbon.isDirectionalLockEnabled = true
        grid.alwaysBounceHorizontal = false
        addSubview(ribbon)
        ribbon.addSubview(dateStrip)
        ribbon.addSubview(headerClip)
        headerClip.clipsToBounds = true
        headerClip.addSubview(headerContent)
        ribbon.addSubview(grid)
        grid.addSubview(gridContent)
        gridContent.addSubview(nowLine)
        addSubview(gutterClip)
        gutterClip.clipsToBounds = true
        gutterClip.isUserInteractionEnabled = false // its strip over the grid (the edge dot's) takes no touch
        gutterClip.addSubview(gutter)
        addSubview(dateCorner)
        addSubview(headerCorner)
        addSubview(dateLine)
        addSubview(headerLine)
        layer.addSublayer(headerFade)
        headerCorner.onToggle = { [weak self] in self?.toggleHeader() }
        ghostView.isHidden = true
        liftedView.isHidden = true
        gestures.attach(to: self)
        carriedDrop.attach(to: self)
        wireAccessibility()
        applyPaint()
    }

    // ---- Public surface ----

    /// A new snapshot: the mounted views are diffed against it; the checkboxes tapped since the last one let go.
    public func setSnapshot(_ s: CalendarSnapshot) {
        if s == snapshot && pending.isEmpty { return }
        let old = snapshot
        snapshot = s
        let tapped = Set(pending.keys)
        pending.removeAll()
        nightCountsDirty = true
        // A handle's preview goes once the snapshot carries it, or another range arrived (a sync won).
        if previewAwaitsSnapshot, let p = nightPreview, s.prefs.night == p || s.prefs.night != old.prefs.night {
            previewAwaitsSnapshot = false
            nightPreview = nil
        }
        if s.prefs != old.prefs || s.today != old.today {
            if gutter.configure(hour12: s.prefs.hour12, paint: paint) { setNeedsLayout() }
            if viewState.shownKind(compact: compact) == .week { alignWeek() }
            syncAxis()
            mountDays(force: true)
            return
        }
        guard let window = mounted, geometry != nil else { return }
        // Only the days whose data changed (an unchanged day's arrays compare by identity: O(1) when the integration
        // reuses them, as Kotlin's `CalendarData` returns the same `DayModel`), and the days of tapped checkboxes.
        var changed = Set<EpochDay>()
        for d in window where old.days[d] != s.days[d] { changed.insert(d) }
        for key in tapped { if let d = cardViews[key]?.card?.day { changed.insert(d) } }
        if !changed.isEmpty {
            mountCards(days: changed)
            for d in changed { refreshCell(d) }
        }
        if old.header != s.header || tapped.contains(where: { barViews[$0] != nil }) {
            mountBars()
            for d in window { refreshCell(d) }
        }
        if old.nowMinute != s.nowMinute { placeNow() }
        if s.prefs.nightShown { placeNight() }
        raiseOverlays()
        placeOverlays()
    }

    /// The date cell of `day` with the snapshot's progress.
    func refreshCell(_ day: EpochDay) {
        guard let cell = cellViews[day] else { return }
        let isDay = viewState.shownKind(compact: compact) == .day
        cell.configure(
            day: day, today: day == snapshot.today, progress: snapshot.progress(day), prefs: snapshot.prefs,
            shift: isDay ? -CGFloat(columns.gutterW) / 2 : 0, paint: paint,
            label: DateNames.label(day, today: snapshot.today, locale: snapshot.prefs.locale, todayWord: strings.today),
            strings: strings
        )
    }

    public func setStyle(_ s: CalendarStyle) {
        if s == style { return }
        style = s
        paint = CalendarPaint(style: s, traits: traitCollection)
        applyPaint()
        // The mounted cards, bars and cells hold the old paint (its fonts and colours): restyle them now.
        reconfigureAll()
        lastSize = .zero
        setNeedsLayout()
    }

    /// A view state from the host (a restore, a change from elsewhere): adopted unless it is the one last reported.
    public func setViewState(_ v: CalendarViewState) {
        if v == lastReported || v == viewState { return }
        let spanChanged = v.span != viewState.span
        viewState = v
        scale = max(CGFloat(v.scale), zoomFloor())
        if let day = v.firstDay {
            jump(to: viewState.shownKind(compact: compact) == .week ? weekStartDay(day, snapshot.prefs.weekStart) : day)
        } else if spanChanged, viewState.shownKind(compact: compact) == .week {
            alignDay = weekStartDay(currentLeftDay(), snapshot.prefs.weekStart)
        }
        if let m = v.scrollMinute {
            if placed { setGridY(yOfMinute(Double(m))) } else { pendingTop = m }
        }
        lastSize = .zero
        setNeedsLayout()
        layoutIfNeeded()
    }

    /// Applies what the host hands in during its own update (SwiftUI's `updateUIView`): the reports this raises
    /// (`visibleDaysChanged`, `viewStateChanged`) reach the host on the next main-actor turn, never while it updates
    /// (a SwiftUI state written during a view update is undefined behaviour).
    /// Inside `applyHostUpdate`: a report waits for the next main-actor turn.
    var hostUpdating: Bool { hostUpdates > 0 }

    public func applyHostUpdate(_ update: () -> Void) {
        hostUpdates += 1
        defer { hostUpdates -= 1 }
        update()
    }

    func emitVisibleDays(_ days: ClosedRange<EpochDay>) {
        if hostUpdates > 0 {
            deferredVisible = days
            flushReportsLater()
        } else {
            deferredVisible = nil
            actions.visibleDaysChanged(days)
        }
    }

    func emitViewState(_ state: CalendarViewState) {
        if hostUpdates > 0 {
            deferredState = state
            flushReportsLater()
        } else {
            deferredState = nil
            actions.viewStateChanged(state)
        }
    }

    private func flushReportsLater() {
        if flushQueued { return }
        flushQueued = true
        Task { @MainActor [weak self] in self?.flushReports() }
    }

    /// The reports held back during a host update, the latest of each kind.
    func flushReports() {
        flushQueued = false
        if let days = deferredVisible {
            deferredVisible = nil
            actions.visibleDaysChanged(days)
        }
        if let state = deferredState {
            deferredState = nil
            actions.viewStateChanged(state)
        }
    }

    /// `n` days (1 Day, 7 Week aligned on the week's start, else N days; a narrow window shows at most three).
    public func setSpan(_ n: Int) {
        let next = CalendarViewState(
            span: n, scale: viewState.scale, headerLanes: viewState.headerLanes, headerExpanded: viewState.headerExpanded
        )
        if next.span == viewState.span { return }
        let left = currentLeftDay()
        viewState.span = next.span
        alignDay = viewState.shownKind(compact: compact) == .week ? weekStartDay(left, snapshot.prefs.weekStart) : left
        lastSize = .zero
        lower()
        setNeedsLayout()
        layoutIfNeeded()
        report()
    }

    /// Shows `day` at the left (Week: its week's start), animated when it is near. A day outside
    /// `CalendarViewState.dayRange` shows its bound.
    public func show(day: EpochDay, animated: Bool) {
        let day = CalendarViewState.clampDay(day)
        let target = viewState.shownKind(compact: compact) == .week ? weekStartDay(day, snapshot.prefs.weekStart) : day
        lower()
        guard let geo = geometry, abs(target - geo.origin) <= RibbonGeometry.canvasRadius / 2 else {
            jump(to: target)
            return
        }
        let x = CGFloat(geo.scrollOf(target))
        if animated, abs(x - ribbon.contentOffset.x) >= 0.5 {
            animateRibbon(to: x, day: target)
        } else {
            stopRibbonAnimation()
            ribbon.contentOffset.x = x
            ribbonRested()
        }
    }

    /// The zoom, in points per minute (0.25-4; at least the scale at which the day fills the grid).
    public var timeScale: Double { Double(scale) }

    public func setTimeScale(_ s: Double) {
        zoom(to: CGFloat(CalendarViewState.clampScale(s)), focalY: gridViewportHeight / 2)
        report()
    }

    /// Re-reads the cover photos (one has loaded): a card whose photo is now another (most often: there at last) is
    /// configured again; the rest are untouched.
    public func reloadCovers() {
        for v in cardViews.values {
            guard let c = v.card, c.look.coverURL != nil else { continue }
            let image = cover(c)
            if image === v.shownCover { continue }
            v.configure(c, checked: v.checked, paint: paint, cover: image)
            stats.cardConfigures += 1
        }
    }

    /// The host's count of cover photos loaded so far. A finished load changes no snapshot (the card's cover URL is the
    /// same), so the count is what tells the grid to re-read its covers: a new one runs `reloadCovers`.
    public func setCoversRevision(_ revision: Int) {
        if revision == coversRevision { return }
        coversRevision = revision
        reloadCovers()
    }

    /// The state to persist: the view with the current zoom, the left day and the top minute.
    public func currentViewState() -> CalendarViewState {
        CalendarViewState(
            span: viewState.span,
            scale: Double(scale),
            headerLanes: viewState.headerLanes,
            headerExpanded: viewState.headerExpanded,
            firstDay: currentLeftDay(),
            scrollMinute: scale > 0 ? Int(minuteOfY(grid.contentOffset.y)) : nil
        )
    }

    // ---- CalendarItemHost ----

    func openItem(_ item: CalendarItem) {
        lower()
        actions.open(item)
    }

    func toggleItem(_ item: CalendarItem) {
        let checked: Bool
        switch item {
        case let .card(c): checked = pending[c.key] ?? c.state.closed
        case let .bar(b): checked = pending[b.key] ?? b.state.closed
        }
        pending[item.key] = !checked
        if case let .card(c) = item, let v = cardViews[c.key] {
            v.configure(c, checked: !checked, paint: paint, cover: cover(c))
            stats.cardConfigures += 1
        }
        if case let .bar(b) = item, let v = barViews[b.key] {
            v.configure(b, checked: !checked, paint: paint)
            stats.barConfigures += 1
        }
        actions.toggle(item)
        if !checked { playMoment(item) }
    }

    /// A completion's theme moment over the page from the item's checkbox (TPDesign's `MomentWindow`; nothing for the
    /// Defaults' rays, which a calendar card does not draw, or under Reduce Motion).
    private func playMoment(_ item: CalendarItem) {
        let source: (UIView, CGRect?)? =
            switch item {
            case let .card(c): cardViews[c.key].map { ($0, $0.checkFrame) }
            case let .bar(b): barViews[b.key].map { ($0, $0.checkFrame) }
            }
        guard let (view, box) = source, let box else { return }
        MomentWindow.play(dope.theme.moment, in: box, from: view, corner: style.checkRadius, colors: dope.colors)
    }

    // ---- Paint ----

    private func traitsChanged() {
        paint = CalendarPaint(style: style, traits: traitCollection)
        applyPaint()
        reconfigureAll()
        lastSize = .zero
        setNeedsLayout()
    }

    private func applyPaint() {
        backgroundColor = paint.background
        dateCorner.backgroundColor = paint.background
        dateLine.backgroundColor = paint.border
        headerLine.backgroundColor = paint.border
        headerFade.colors = [paint.background.withAlphaComponent(0).cgColor, paint.background.cgColor]
        if gutter.configure(hour12: snapshot.prefs.hour12, paint: paint) { setNeedsLayout() }
        nowLine.configure(paint: paint, label: strings.now)
        for b in nightBands { b.configure(piece: b.piece, collapsed: b.collapsed, paint: paint) }
    }

    func reconfigureAll() {
        for v in cardViews.values {
            guard let c = v.card else { continue }
            v.configure(c, checked: v.checked, paint: paint, cover: cover(c))
        }
        for v in barViews.values {
            guard let b = v.bar else { continue }
            v.configure(b, checked: v.checked, paint: paint)
        }
        for v in columnViews.values { v.configure(day: v.day, wash: washes(v.day), paint: paint) }
        cellViews.removeAll(keepingCapacity: true)
        for v in dateStrip.subviews { v.removeFromSuperview() }
        cellPool.removeAll()
        mountDays(force: true)
    }

    func washes(_ day: EpochDay) -> Bool { snapshot.prefs.highlightWeekends && weekdayOfEpochDay(day) >= 6 }

    func cover(_ c: CalendarCard) -> UIImage? {
        guard let url = c.look.coverURL else { return nil }
        return coverImage?(url)
    }

    // ---- Geometry and layout ----

    var dateRowH: CGFloat { paint.dateRowHeight }

    /// The sizes in effect (the style's, fitted to the fonts): frames and hit-testing read the same ones.
    var metrics: CalendarMetrics { paint.metrics }

    /// The lanes the header shows (fractional while its border is dragged).
    var shownLanes: Double { headerDragLanes ?? Double(viewState.shownLanes(laneCount: snapshot.header.laneCount)) }

    var headerH: CGFloat { CGFloat(metrics.headerHeight(lanes: shownLanes)) }

    var gridTop: CGFloat { dateRowH + headerH }

    var gridViewportHeight: CGFloat { max(0, bounds.height - gridTop) }

    var contentHeight: CGFloat { shownAxis.isIdentity ? 1440 * scale : CGFloat(shownAxis.dayHeight(px: Double(scale))) }

    /// The smallest zoom: the day fills the grid's height (no band below midnight), at least the model's minimum; with a
    /// collapsed night the visible day fills it (the strips do not scale).
    func zoomFloor() -> CGFloat {
        let h = gridViewportHeight
        if shownAxis.isIdentity { return max(CGFloat(CalendarViewState.minScale), h > 0 ? h / 1440 : 0) }
        let rest = h - CGFloat(shownAxis.stripCount) * CGFloat(stripPoints)
        return max(CGFloat(CalendarViewState.minScale), rest > 0 ? rest / CGFloat(shownAxis.visibleMin) : 0)
    }

    /// The content y of wall minute `m` on the axis shown.
    func yOfMinute(_ m: Double) -> CGFloat {
        shownAxis.isIdentity ? CGFloat(m) * scale : CGFloat(shownAxis.yAt(m, px: Double(scale)))
    }

    /// The wall minute at content y `y` on the axis shown (a collapsed strip's proportional one).
    func minuteOfY(_ y: CGFloat) -> Double {
        shownAxis.isIdentity ? Double(y / scale) : shownAxis.minuteAt(Double(y), px: Double(scale)).minute
    }

    func currentLeftDay() -> EpochDay {
        guard let geo = geometry else { return alignDay ?? origin }
        return geo.leftDay(Double(ribbon.contentOffset.x))
    }

    /// Points rounded to the screen's pixels.
    func px(_ v: CGFloat) -> CGFloat { (v * paint.screenScale).rounded() / paint.screenScale }

    override public func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.width > 0, bounds.height > 0 else { return }
        if bounds.size != lastSize {
            lastSize = bounds.size
            layOut()
        }
    }

    /// Lays the ribbon out for the current size, span, origin and header (Kotlin `layOut` + the screen's measure).
    func layOut() {
        // A page turn or an animated jump cut short by the new layout (a rotation, a span change) lands on its day:
        // the offset set below ends the animation without `scrollViewDidEndScrollingAnimation`.
        if isAnimatingRibbon {
            if alignDay == nil { alignDay = ribbonTarget }
            stopRibbonAnimation()
            restAfterLayout = true
        }
        let span = viewState.shownSpan(compact: compact)
        columns = measureColumns(Int(bounds.width), days: span, gutterMin: Int(max(style.gutter, gutter.neededWidth).rounded(.up)))
        let prev = geometry
        let next = RibbonGeometry(
            origin: origin, colW: Double(columns.colW), viewportW: Double(bounds.width) - Double(columns.gutterW), days: span
        )
        let left: Double
        if let day = alignDay {
            left = next.scrollOf(day)
        } else if let prev {
            // Keep the left day and the share of it scrolled past (an origin move, a resize, a new span).
            let s = Double(ribbon.contentOffset.x)
            let day = prev.dayAtX(s)
            let share = (s - prev.xOfDay(day)) / prev.colW
            left = next.clampScrollLeft(next.xOfDay(day) + share * next.colW)
        } else {
            left = next.scrollOf(origin)
        }
        alignDay = nil
        geometry = next
        layOutFrames(scrollLeft: CGFloat(left))
        if !placed, gridViewportHeight > 0 {
            scale = min(max(scale, zoomFloor()), CGFloat(CalendarViewState.maxScale))
            layOutVertical()
            let y = pendingTop.map { yOfMinute(Double($0)) } ?? CGFloat(scrollForNow(
                snapshot.nowMinute, scale: Double(scale), viewportH: Double(gridViewportHeight), axis: shownAxis
            ))
            setGridY(y)
            placed = true
            pendingTop = nil
        } else {
            scale = min(max(scale, zoomFloor()), CGFloat(CalendarViewState.maxScale))
            layOutVertical()
            setGridY(grid.contentOffset.y)
        }
        relayoutHorizontal()
        syncWindow(force: true)
        if !warm {
            Task { @MainActor [weak self] in
                guard let self else { return }
                warm = true
                syncWindow(force: false)
            }
        }
        if restAfterLayout {
            restAfterLayout = false
            ribbonRested()
        }
    }

    /// The frames of the containers (the header's height may be mid-drag).
    func layOutFrames(scrollLeft: CGFloat) {
        guard let geo = geometry else { return }
        let w = bounds.width
        let h = bounds.height
        let gutterW = CGFloat(columns.gutterW)
        let viewportW = w - gutterW
        let canvasW = CGFloat(geo.canvasWidth)
        let pixel = paint.pixel
        ribbon.frame = CGRect(x: gutterW, y: 0, width: viewportW, height: h)
        ribbon.contentSize = CGSize(width: canvasW, height: h)
        if ribbon.contentOffset.x != scrollLeft { ribbon.contentOffset = CGPoint(x: scrollLeft, y: 0) }
        dateStrip.frame = CGRect(x: 0, y: 0, width: canvasW, height: dateRowH)
        layOutHeaderFrames()
        dateCorner.frame = CGRect(x: 0, y: 0, width: gutterW, height: dateRowH)
        dateLine.frame = CGRect(x: 0, y: dateRowH - pixel, width: w, height: pixel)
        _ = pixel
    }

    /// The frames that follow the header's height: the lanes, the grid below them, the gutter, the corner, the fade.
    func layOutHeaderFrames() {
        guard let geo = geometry else { return }
        let w = bounds.width
        let h = bounds.height
        let gutterW = CGFloat(columns.gutterW)
        let viewportW = w - gutterW
        let canvasW = CGFloat(geo.canvasWidth)
        let top = gridTop
        let s = ribbon.contentOffset.x
        let laneContent = CGFloat(metrics.headerHeight(lanes: Double(snapshot.header.laneCount)))
        laneScroll = min(max(laneScroll, 0), max(0, laneContent - headerH))
        headerClip.frame = CGRect(x: 0, y: dateRowH, width: canvasW, height: headerH)
        headerContent.frame = CGRect(x: 0, y: 0, width: canvasW, height: max(headerH, laneContent))
        headerContent.bounds.origin.y = laneScroll
        let gridFrame = CGRect(x: s, y: top, width: viewportW, height: max(0, h - top))
        if grid.frame != gridFrame { grid.frame = gridFrame }
        gutterClip.frame = CGRect(x: 0, y: top, width: gutterW + gutterReach, height: max(0, h - top))
        headerCorner.frame = CGRect(x: 0, y: dateRowH, width: gutterW, height: headerH)
        let overflows = snapshot.header.laneCount > Int(shownLanes.rounded(.down))
        if headerCorner.configure(
            overflows: overflows, expanded: viewState.headerExpanded, lineHeight: CGFloat(metrics.lane), paint: paint, strings: strings
        ) {
            stats.cornerConfigures += 1
        }
        headerLine.frame = CGRect(x: 0, y: top - paint.pixel, width: w, height: paint.pixel)
        headerFade.isHidden = !(overflows && laneScroll < laneContent - headerH - 1)
        headerFade.frame = CGRect(x: gutterW, y: top - 12, width: viewportW, height: 12)
    }

    /// Everything that follows the zoom: the grid's content, the columns, the cards, the gutter, the now line.
    func layOutVertical() {
        let gutterW = CGFloat(columns.gutterW)
        let viewportW = bounds.width - gutterW
        grid.contentSize = CGSize(width: viewportW, height: contentHeight)
        let s = ribbon.contentOffset.x
        gridContent.frame = CGRect(x: 0, y: 0, width: viewportW, height: contentHeight)
        gridContent.bounds.origin.x = s
        gutter.frame = CGRect(x: 0, y: -grid.contentOffset.y, width: gutterW, height: contentHeight)
        placeGutter()
        placeColumns()
        placeCards()
        placeNow()
        placeNight()
        placeOverlays()
    }

    /// Everything that follows the ribbon's offset (per frame): the pinned grid, the bars' sticky content, the gutter's
    /// now dot.
    func relayoutHorizontal() {
        let s = ribbon.contentOffset.x
        if grid.frame.origin.x != s { grid.frame.origin.x = s }
        if gridContent.bounds.origin.x != s { gridContent.bounds.origin.x = s }
        updateStickyBars()
        updateGutterNow()
        if !nightBands.isEmpty { placeNightSticky() }
    }

    func setGridY(_ y: CGFloat) {
        let clamped = CGFloat(clampScrollY(Double(y), contentH: Double(contentHeight), viewportH: Double(gridViewportHeight)))
        if grid.contentOffset.y != clamped { grid.contentOffset = CGPoint(x: 0, y: clamped) }
        gridMoved()
    }

    /// The canvas x of a day's left edge.
    func x(_ day: EpochDay) -> CGFloat {
        guard let geo = geometry else { return 0 }
        return CGFloat(geo.xOfDay(day))
    }

    var colW: CGFloat { CGFloat(columns.colW) }

    // ---- The window of mounted days ----

    /// Updates the mounted days from the offset (Kotlin `syncWindow`): at rest the visible days and two more on each
    /// side; while the ribbon moves the window stays as long as it holds the visible days ±1.
    func syncWindow(force: Bool) {
        guard let geo = geometry else { return }
        let s = Double(ribbon.contentOffset.x)
        let left = geo.leftDay(s)
        let right = geo.rightDay(s)
        let moving = ribbon.isDragging || ribbon.isDecelerating || isAnimatingRibbon
        var from = left - 1
        var to = right + 1
        if !warm {
            // The first frame mounts what it shows; the margin follows right after it (Kotlin's `warm`).
            from = left
            to = right
        } else if !moving {
            from = left - restMarginDays
            to = right + restMarginDays
        } else if let m = mounted, m.lowerBound <= from, m.upperBound >= to {
            from = m.lowerBound
            to = m.upperBound
        }
        if !moving { restDay = left }
        let window = from...to
        if force || window != mounted {
            mounted = window
            mountDays(force: force)
        }
        let visible = left...right
        visibleDays = visible
        if visible != lastVisible {
            lastVisible = visible
            emitVisibleDays(visible)
        }
    }

    /// The ribbon or the grid moves under the finger or by itself (a fling, a page turn).
    var scrollMoving: Bool {
        isAnimatingRibbon || ribbon.isDecelerating || grid.isDecelerating || ribbon.isDragging || grid.isDragging
    }

    /// The ribbon runs an animation of its own (`animateRibbon`): a page turn, a settle, an animated jump.
    private(set) var isAnimatingRibbon = false
    /// The day that animation lands on.
    var ribbonTarget: EpochDay?
    /// The next layout ends with a rest (a far jump, an animation it cut short): the window widens, the state is reported.
    var restAfterLayout = false
    var zooming = false

    /// Animates the ribbon to `x`, the day `day` at the left; the window holds still until it lands.
    func animateRibbon(to x: CGFloat, day: EpochDay) {
        isAnimatingRibbon = true
        ribbonTarget = day
        ribbon.setContentOffset(CGPoint(x: x, y: 0), animated: true)
    }

    /// Ends the ribbon's animation where it is (an offset set without animation ends it with no delegate call).
    func stopRibbonAnimation() {
        guard isAnimatingRibbon else { return }
        isAnimatingRibbon = false
        ribbonTarget = nil
        ribbon.setContentOffset(ribbon.contentOffset, animated: false)
    }

    /// Mounts the columns, date cells, cards and bars of the window; recycles the rest.
    func mountDays(force: Bool) {
        guard let window = mounted, geometry != nil else { return }
        for (day, v) in columnViews where !window.contains(day) {
            columnViews[day] = nil
            v.isHidden = true
            columnPool.append(v)
        }
        for (day, v) in cellViews where !window.contains(day) {
            cellViews[day] = nil
            v.isHidden = true
            cellPool.append(v)
        }
        let pixel = paint.pixel
        let isDay = viewState.shownKind(compact: compact) == .day
        let shift: CGFloat = isDay ? -CGFloat(columns.gutterW) / 2 : 0
        for day in window {
            let column: DayColumnView
            if let v = columnViews[day] {
                column = v
                if force { v.configure(day: day, wash: washes(day), paint: paint) }
            } else {
                column = columnPool.popLast() ?? {
                    stats.columnsCreated += 1
                    let v = DayColumnView()
                    v.host = self
                    gridContent.insertSubview(v, at: 0)
                    return v
                }()
                column.isHidden = false
                column.configure(day: day, wash: washes(day), paint: paint)
                columnViews[day] = column
            }
            column.place(x: x(day), colW: colW, scale: scale, pixel: pixel, height: contentHeight, night: snapshot.prefs.nightShown)
            let cell: DateCellView
            let isNew: Bool
            if let v = cellViews[day] {
                cell = v
                isNew = false
            } else {
                cell = cellPool.popLast() ?? {
                    stats.cellsCreated += 1
                    let v = DateCellView()
                    dateStrip.addSubview(v)
                    return v
                }()
                cell.isHidden = false
                cellViews[day] = cell
                isNew = true
            }
            if isNew || force {
                cell.configure(
                    day: day, today: day == snapshot.today, progress: snapshot.progress(day), prefs: snapshot.prefs,
                    shift: shift, paint: paint,
                    label: DateNames.label(day, today: snapshot.today, locale: snapshot.prefs.locale, todayWord: strings.today),
                    strings: strings
                )
            }
            cell.place(CGRect(x: x(day), y: 0, width: colW, height: dateRowH - pixel))
        }
        mountCards()
        mountBars()
        placeNow()
        nightCountsDirty = true
        placeNight()
        placeOverlays()
        raiseOverlays()
    }

    /// The now line, the lifted outline and the ghost stay above the cards (subview order: a render and the screen agree).
    func raiseOverlays() {
        gridContent.bringSubviewToFront(nowLine)
        for v in [liftedView, ghostView] where v.superview != nil { v.superview?.bringSubviewToFront(v) }
    }

    func placeColumns() {
        let pixel = paint.pixel
        let height = contentHeight
        let night = snapshot.prefs.nightShown
        for (day, v) in columnViews { v.place(x: x(day), colW: colW, scale: scale, pixel: pixel, height: height, night: night) }
    }

    // ---- Cards ----

    func cardFrame(_ c: CalendarCard) -> CGRect {
        let m = metrics
        let left = px(x(c.day) + CGFloat(m.cardLeft(c, colW: Double(colW))))
        let right = px(x(c.day) + CGFloat(m.cardLeft(c, colW: Double(colW)) + m.cardWidth(c, colW: Double(colW))))
        let axis = shownAxis
        let top = px(CGFloat(m.cardTop(c, scale: Double(scale), axis: axis)))
        let bottom = px(CGFloat(m.cardTop(c, scale: Double(scale), axis: axis) + m.cardHeight(c, scale: Double(scale), axis: axis)))
        return CGRect(x: left, y: top, width: max(0, right - left), height: max(0, bottom - top))
    }

    /// Diffs the window's cards against the mounted views: a new card takes a pooled view, a changed one is configured,
    /// an unchanged one only placed, a gone one goes back to the pool.
    func mountCards(days only: Set<EpochDay>? = nil) {
        guard let window = mounted else { return }
        var live = Set<String>(minimumCapacity: cardViews.count)
        let days: [EpochDay] = only.map { $0.filter { window.contains($0) }.sorted() } ?? Array(window)
        let axis = shownAxis
        let m = metrics
        for day in days {
            for card in snapshot.cards(day) {
                // A card wholly inside a collapsed piece is not drawn: its strip's chip counts it.
                if m.hidden(card, axis: axis) { continue }
                guard minuteWindow.meets(card.startMin, max(card.endMin, card.startMin + minPackMinutes)) else { continue }
                live.insert(card.key)
                let checked = pending[card.key] ?? card.state.closed
                let view: CardView
                if let v = cardViews[card.key] {
                    view = v
                    if v.card != card || v.checked != checked {
                        v.configure(card, checked: checked, paint: paint, cover: cover(card))
                        stats.cardConfigures += 1
                    }
                } else {
                    view = cardPool.popLast() ?? {
                        stats.cardsCreated += 1
                        let v = CardView()
                        v.host = self
                        gridContent.addSubview(v)
                        return v
                    }()
                    view.isHidden = false
                    view.configure(card, checked: checked, paint: paint, cover: cover(card))
                    stats.cardConfigures += 1
                    cardViews[card.key] = view
                }
                view.setSource(card.key == sourceKey, opacity: style.sourceOpacity)
                view.place(cardFrame(card))
            }
        }
        for (key, v) in cardViews where !live.contains(key) {
            if let only, let d = v.card?.day, !only.contains(d), window.contains(d) { continue }
            cardViews[key] = nil
            if cardPool.count < poolLimit {
                v.recycle()
                cardPool.append(v)
            } else {
                v.removeFromSuperview()
            }
        }
    }

    /// Places the mounted cards; during a pinch only those of the visible days (the rest at its end).
    func placeCards() {
        let days = visibleDays
        for v in cardViews.values {
            guard let c = v.card else { continue }
            if zooming, !days.contains(c.day) { continue }
            v.place(cardFrame(c))
        }
    }

    // ---- Bars ----

    func barFrame(_ b: CalendarBar) -> CGRect {
        let m = metrics
        let base = x(snapshot.header.from)
        let left = px(base + CGFloat(m.barLeft(b, colW: Double(colW))))
        let width = px(CGFloat(m.barWidth(b, colW: Double(colW))))
        return CGRect(x: left, y: CGFloat(m.barTop(b)), width: max(0, width), height: CGFloat(m.barHeight))
    }

    func mountBars() {
        var live = Set<String>()
        let header = snapshot.header
        for bar in header.bars {
            live.insert(bar.key)
            let checked = pending[bar.key] ?? bar.state.closed
            let view: BarView
            if let v = barViews[bar.key] {
                view = v
                if v.bar != bar || v.checked != checked {
                    v.configure(bar, checked: checked, paint: paint)
                    stats.barConfigures += 1
                }
            } else {
                view = barPool.popLast() ?? {
                    stats.barsCreated += 1
                    let v = BarView()
                    v.host = self
                    headerContent.addSubview(v)
                    return v
                }()
                view.isHidden = false
                view.configure(bar, checked: checked, paint: paint)
                stats.barConfigures += 1
                barViews[bar.key] = view
            }
            view.setSource(bar.key == sourceKey, opacity: style.sourceOpacity)
            view.place(barFrame(bar))
        }
        for (key, v) in barViews where !live.contains(key) {
            barViews[key] = nil
            if barPool.count < poolLimit {
                v.recycle()
                barPool.append(v)
            } else {
                v.removeFromSuperview()
            }
        }
        layOutHeaderFrames()
        updateStickyBars()
    }

    func updateStickyBars() {
        guard let geo = geometry, !barViews.isEmpty else { return }
        let visible = Double(ribbon.contentOffset.x) - geo.xOfDay(snapshot.header.from)
        let m = metrics
        for v in barViews.values {
            guard let b = v.bar else { continue }
            v.setShift(px(CGFloat(m.stickyShift(b, colW: Double(colW), visibleLeft: visible))))
        }
    }

    // ---- The now line ----

    func placeNow() {
        let today = snapshot.today
        guard let window = mounted, window.contains(today) else {
            nowLine.isHidden = true
            updateGutterNow()
            return
        }
        nowLine.isHidden = false
        nowLine.place(x: x(today), y: px(yOfMinute(Double(snapshot.nowMinute))), colW: colW)
        updateGutterNow()
    }

    /// The now dots as today's column moves past the grid's edge (`NowDots`): the gutter's on every day, the line's
    /// drawn whole by the gutter while the grid's edge would cut it.
    func updateGutterNow() {
        let todayX = x(snapshot.today) - ribbon.contentOffset.x
        let dots = NowDots(todayX: todayX)
        nowLine.dot.isHidden = !dots.line
        gutter.setNow(y: px(yOfMinute(Double(snapshot.nowMinute))), width: CGFloat(columns.gutterW), dots: dots, todayX: todayX)
    }

    // ---- Vertical scroll and zoom ----

    func gridMoved() {
        gutter.frame.origin.y = -grid.contentOffset.y
        let w = composedMinutes(
            scrollY: Double(grid.contentOffset.y), viewportH: Double(gridViewportHeight), scale: Double(scale), margin: minuteMargin,
            axis: shownAxis
        )
        if w != minuteWindow {
            // During a pinch the window only grows: a card that leaves mid-pinch would be recycled and made again.
            let next = zooming ? MinuteWindow(from: min(w.from, minuteWindow.from), to: max(w.to, minuteWindow.to)) : w
            if next == minuteWindow { return }
            minuteWindow = next
            mountCards()
            raiseOverlays()
        }
    }

    /// Zooms the time axis to `newScale` around `focalY` (points from the grid's visible top): the minute under it stays.
    func zoom(to newScale: CGFloat, focalY: CGFloat, keepMinute: Double? = nil) {
        let clamped = min(max(newScale, zoomFloor()), CGFloat(CalendarViewState.maxScale))
        let old = scale
        if shownAxis.isIdentity {
            let minute = keepMinute ?? Double(grid.contentOffset.y + focalY) / Double(old)
            scale = clamped
            layOutVertical()
            setGridY(CGFloat(minute) * clamped - focalY)
            return
        }
        // On a collapsed night: the minute under the focus stays (a pinch keeps the minute it began on: on a strip its
        // proportional one, so the strip, which does not scale, stays under the fingers).
        let y = keepMinute.map { shownAxis.yAt($0, px: Double(old)) - Double(focalY) } ?? Double(grid.contentOffset.y)
        let next = anchoredScroll(y, focalY: Double(focalY), from: Double(old), to: Double(clamped), axis: shownAxis)
        scale = clamped
        layOutVertical()
        setGridY(CGFloat(next))
    }

    /// A pinch began: the mounted minutes only grow until it ends.
    func beginZoom() { zooming = true }

    /// A pinch ended: the minutes shrink back to the viewport's, the state is reported.
    func endZoom() {
        zooming = false
        placeCards()
        gridMoved()
        report()
    }

    // ---- The header ----

    func toggleHeader() {
        viewState.headerExpanded.toggle()
        laneScroll = 0
        layOutHeaderFrames()
        zoom(to: scale, focalY: 0)
        report()
    }

    /// Re-lays everything after the header's height changed (its border dragged, expanded).
    func headerHeightChanged() {
        layOutHeaderFrames()
        scale = max(scale, zoomFloor())
        layOutVertical()
        setGridY(grid.contentOffset.y)
    }

    // ---- Rest ----

    /// The ribbon came to rest: the canvas re-anchors when it drifted far from its origin, the window widens, the
    /// state is reported.
    func ribbonRested() {
        isAnimatingRibbon = false
        ribbonTarget = nil
        guard let geo = geometry else { return }
        if session == nil {
            let shift = geo.reanchorShift(Double(ribbon.contentOffset.x))
            if shift != 0 {
                origin += shift
                lastSize = .zero
                layOut()
            }
        }
        syncWindow(force: false)
        report()
    }

    /// Reports the state at rest, unless it is the one reported last.
    func report() {
        let s = currentViewState()
        if s == lastReported { return }
        lastReported = s
        // The state is the one at rest: a host's way back to the old first day (Today) is a change, not this state.
        viewState = s
        emitViewState(s)
    }

    /// Jumps to `day` at the left: on the canvas when near, else with the origin moved onto it.
    func jump(to day: EpochDay) {
        let day = CalendarViewState.clampDay(day)
        stopRibbonAnimation()
        if let geo = geometry, abs(day - geo.origin) <= RibbonGeometry.canvasRadius / 2 {
            ribbon.contentOffset.x = CGFloat(geo.scrollOf(day))
            ribbonRested()
            return
        }
        // The canvas moves onto the day; the layout that follows rests there (and reports the new left day).
        origin = day
        alignDay = day
        restAfterLayout = true
        lastSize = .zero
        setNeedsLayout()
    }

    /// Week shows whole weeks: a left day off its week's start moves to it.
    func alignWeek() {
        let left = currentLeftDay()
        let start = weekStartDay(left, snapshot.prefs.weekStart)
        if start != left { jump(to: start) }
    }

    /// The lifted item comes down (a scroll, a tap elsewhere).
    func lower() {
        guard lifted != nil else { return }
        lifted = nil
        placeOverlays()
    }

    // ---- Accessibility ----

    /// VoiceOver reads the date row, the lanes' bars, then each day as a group of its hours and cards in time order.
    /// Every list is made when an assistive technology asks for it (`LazyAccessibilityView`, `DayColumnView`), so a
    /// snapshot, a scroll or a zoom does no accessibility work while none runs.
    private func wireAccessibility() {
        gridContent.elements = { [weak self] in
            guard let self, let window = mounted else { return [] }
            stats.accessibilityLists += 1
            return window.compactMap { columnViews[$0] }
        }
        headerContent.elements = { [weak self] in
            guard let self else { return [] }
            stats.accessibilityLists += 1
            return snapshot.header.bars
                .sorted { ($0.startCol, $0.lane) < ($1.startCol, $1.lane) }
                .compactMap { barViews[$0.key] }
        }
        dateStrip.elements = { [weak self] in
            guard let self, let window = mounted else { return [] }
            stats.accessibilityLists += 1
            return window.compactMap { cellViews[$0] }
        }
    }

    /// The accessibility elements of a day's group in time order: its hours (an hour activated drafts a task there)
    /// and its mounted cards, each hour before the cards that start in it, and the now line on today.
    func accessibleElements(of day: EpochDay, column: DayColumnView) -> [Any] {
        stats.accessibilityLists += 1
        let cards = snapshot.cards(day).compactMap { cardViews[$0.key] }
            .sorted { ($0.card?.startMin ?? 0) < ($1.card?.startMin ?? 0) }
        let hours = column.hourElements(
            scale: scale, colW: colW, hour12: snapshot.prefs.hour12, format: strings.newTaskFormat, axis: shownAxis
        )
        var elements: [Any] = []
        elements.reserveCapacity(cards.count + hours.count + 1)
        var i = 0
        for hour in hours {
            while i < cards.count, (cards[i].card?.startMin ?? 0) < hour.hour * 60 {
                elements.append(cards[i])
                i += 1
            }
            elements.append(hour)
        }
        for card in cards[i...] { elements.append(card) }
        if day == snapshot.today, !nowLine.isHidden { elements.append(nowLine) }
        return elements
    }

    /// An hour slot activated: a draft of the default length from its start, as a held slot makes.
    func draftAt(day: EpochDay, hour: Int) {
        lower()
        let start = hour * 60
        actions.draft(day, start, min(endOfDay, start + snapshot.prefs.defaultDurationMin))
    }

    func moveItem(_ item: CalendarItem, _ move: CalendarMove) {
        lower()
        actions.move(item, move)
        // Moved wholly into a collapsed night (the reveal rule, spec 2026-11-30 §6): the night opens (and stays open).
        if let card = cardOf(move.span), let piece = shownAxis.hiddenWhole(card.startMinute, card.endMinute) {
            openNight(anchor: Double(shownAxis.pieces[piece].from))
        }
    }

    func dayLabel(_ day: EpochDay) -> String {
        DateNames.label(day, today: snapshot.today, locale: snapshot.prefs.locale, todayWord: strings.today)
    }
}

extension CalendarGridView: UIScrollViewDelegate {
    public func scrollViewDidScroll(_ scrollView: UIScrollView) {
        if scrollView === ribbon {
            relayoutHorizontal()
            syncWindow(force: false)
            gestures.contentMoved(self)
        } else if scrollView === grid {
            gridMoved()
            gestures.contentMoved(self)
        }
    }

    public func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
        // A finger on the ribbon ends its animation (UIKit calls no `scrollViewDidEndScrollingAnimation` then).
        if scrollView === ribbon {
            isAnimatingRibbon = false
            ribbonTarget = nil
        }
        lower()
    }

    /// A release turns one page (Day: a day, N days: the N days from the rest, Week: a week) or settles on an edge.
    public func scrollViewWillEndDragging(
        _ scrollView: UIScrollView,
        withVelocity velocity: CGPoint,
        targetContentOffset: UnsafeMutablePointer<CGPoint>
    ) {
        guard scrollView === ribbon, let geo = geometry else { return }
        let kind = viewState.shownKind(compact: compact)
        let span = viewState.shownSpan(compact: compact)
        let anchor: EpochDay = switch kind {
        case .week: weekStartDay(restDay, snapshot.prefs.weekStart)
        case .day: geo.origin
        case .days: restDay
        }
        let page = kind == .week ? 7 : (kind == .day ? 1 : span)
        let target = geo.clampScrollLeft(
            geo.restingScroll(
                Double(scrollView.contentOffset.x), velocity: Double(velocity.x) * 1000, anchorDay: anchor, pageDays: page,
                slowToDay: kind == .days
            )
        )
        targetContentOffset.pointee.x = CGFloat(target)
    }

    public func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
        if scrollView === ribbon, !decelerate { ribbonRested() }
        if scrollView === grid, !decelerate { report() }
    }

    public func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) {
        if scrollView === ribbon { ribbonRested() } else { report() }
    }

    public func scrollViewDidEndScrollingAnimation(_ scrollView: UIScrollView) {
        if scrollView === ribbon { ribbonRested() } else { report() }
    }
}
