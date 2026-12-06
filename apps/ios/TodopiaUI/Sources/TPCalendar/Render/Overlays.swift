// Port of apps/android/feature/calendar/src/main/kotlin/com/todopia/feature/calendar/ui/Overlays.kt (web Ghost.svelte:
// the gesture's ghost, a dashed card or bar in the list's colours with its time or dates; the lifted card's and bar's
// outline and handles, touch M3b §5.3), the gutter and the now line of ui/TimeGrid.kt (HourLabels, NowLine) and the
// header's corner of ui/HeaderLanes.kt ("All day" and its expand toggle). The gutter places its labels on the axis shown
// ("Hide the night": none on a collapsed strip, the open night's fainter) and holds the night's controls.
import TPCore
import TPModel
import UIKit

/// Which now dots show for today's column starting `todayX` points right of the grid's left edge (negative: scrolled
/// partly past it). The grid's scroll views clip at that edge, so the line's own dot (centred on the column's left edge,
/// NowLine.svelte's `left: -4px`) would be cut in half there: within a dot's radius of the edge the gutter draws it
/// instead (`edge`, over the edge, whole), and the line's own is hidden. The gutter's small dot marks the time on every
/// other day, except while one of the line's dots is beside it (two dots side by side read as a glitch, owner
/// 2026-11-23).
nonisolated struct NowDots: Equatable {
    /// The gutter's 6 point dot at its right edge.
    var gutter: Bool
    /// The line's 8 point dot drawn by the gutter, centred on the grid's edge plus `todayX`.
    var edge: Bool
    /// The line's own dot.
    var line: Bool

    init(gutter: Bool, edge: Bool, line: Bool) {
        self.gutter = gutter
        self.edge = edge
        self.line = line
    }

    init(todayX: CGFloat) {
        let r = NowLineView.dotSide / 2
        let edge = todayX >= -r && todayX < r
        self.init(gutter: !(todayX >= -r && todayX <= NowLineView.dotSide), edge: edge, line: !edge)
    }
}

/// The gutter's hour labels 1-23, right-aligned and centred on their line, and the now dots at its right edge. Its clip
/// is a line dot wider than the gutter (a strip over the grid that takes no touch), so the edge dot shows whole.
final class GutterView: UIView {
    private var labels: [UILabel] = []
    private let dot = StillLayer()
    let edgeDot = StillLayer()
    private var hour12: Bool?
    private var font: UIFont?
    private var ink: UIColor?
    /// The night's controls (built on first use: off, the gutter is today's).
    private(set) var night: NightGutterControls?
    /// The night as the gutter shows it (its controls' state), and the accessible elements made from it.
    private(set) var nightState: NightGutterState = .none
    /// The grid's handlers of the night's accessible controls: open / collapse, and a handle stepped by VoiceOver.
    var onNightToggle: (() -> Void)?
    /// A handle stepped a quarter hour (VoiceOver): the new range, or nil when the rule refuses it.
    var onNightStep: ((NightHandle, Int) -> Night?)?
    /// The collapsed night's control's name, made when VoiceOver asks.
    var nightName: () -> String = { "" }
    var nightStrings = CalendarStrings()
    /// The widest label with its padding: the gutter is at least this wide (a label is one line in a fixed width: a
    /// larger font widens the gutter rather than cut "13:00").
    private(set) var neededWidth: CGFloat = 0
    static let labelPad: CGFloat = 8
    static let dotSide: CGFloat = 6
    /// The period at noon (web `.period`, owner 2026-11-30): smaller and fainter than the figure.
    static let periodSize: CGFloat = 11
    static let periodAlpha: CGFloat = 0.6

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        for _ in 1..<24 {
            let l = UILabel()
            l.textAlignment = .right
            l.numberOfLines = 1
            l.isAccessibilityElement = false
            labels.append(l)
            addSubview(l)
        }
        dot.bounds = CGRect(x: 0, y: 0, width: Self.dotSide, height: Self.dotSide)
        dot.cornerRadius = Self.dotSide / 2
        layer.addSublayer(dot)
        edgeDot.bounds = CGRect(x: 0, y: 0, width: NowLineView.dotSide, height: NowLineView.dotSide)
        edgeDot.cornerRadius = NowLineView.dotSide / 2
        edgeDot.isHidden = true
        layer.addSublayer(edgeDot)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    /// Answers whether the gutter's needed width changed (the grid lays its columns out again).
    @discardableResult
    func configure(hour12: Bool, paint: CalendarPaint) -> Bool {
        backgroundColor = paint.background
        dot.backgroundColor = paint.nowLine.cgColor
        edgeDot.backgroundColor = paint.nowLine.cgColor
        guard hour12 != self.hour12 || paint.hourFont != font || paint.muted != ink else { return false }
        self.hour12 = hour12
        font = paint.hourFont
        ink = paint.muted
        var widest: CGFloat = 0
        for (i, l) in labels.enumerated() {
            let text = Self.label(i + 1, hour12: hour12, font: paint.hourFont, ink: paint.muted)
            l.attributedText = text
            widest = max(widest, paint.width(text))
        }
        let needed = widest + Self.labelPad
        defer { neededWidth = needed }
        return needed != neededWidth
    }

    /// An hour line's label (web Calendar.svelte): the figure, and the small faint period at noon only (`gutterHour`).
    static func label(_ hour: Int, hour12: Bool, font: UIFont, ink: UIColor) -> NSAttributedString {
        let label = gutterHour(hour, hour12: hour12)
        let text = NSMutableAttributedString(string: label.figure, attributes: [.font: font, .foregroundColor: ink])
        if let period = label.period {
            text.append(NSAttributedString(string: " \(period)", attributes: [
                .font: font.withSize(periodSize), .foregroundColor: ink.withAlphaComponent(periodAlpha),
            ]))
        }
        return text
    }

    /// The labels for `scale` points per minute in a gutter `width` wide, on `axis` (a collapsed strip's hours hidden,
    /// an open night's fainter: `range`, the night as shown), and the night's controls in `nightState`.
    func place(
        width: CGFloat,
        scale: CGFloat,
        lineHeight: CGFloat,
        axis: TimeAxis = .identity,
        range: Night? = nil,
        nightState: NightGutterState = .none,
        paint: CalendarPaint? = nil
    ) {
        let w = max(0, width - Self.labelPad)
        for (i, l) in labels.enumerated() {
            let hour = i + 1
            if axis.pieces.isEmpty {
                let y = CGFloat(hour) * 60 * scale - lineHeight / 2
                l.frame = CGRect(x: 0, y: y.rounded(), width: w, height: lineHeight)
                l.isHidden = false
                l.alpha = 1
                continue
            }
            let y = CGFloat(axis.yAt(Double(hour * 60), px: Double(scale))) - lineHeight / 2
            l.frame = CGRect(x: 0, y: y.rounded(), width: w, height: lineHeight)
            l.isHidden = hourOnStrip(hour, axis: axis) || covered(hour, nightState)
            l.alpha = range.map { hourDimmed(hour, axis: axis, range: $0) } == true ? CGFloat(paint?.nightHourOpacity ?? 0.45) : 1
        }
        self.nightState = nightState
        if case .none = nightState, night == nil { return }
        let controls = night ?? NightGutterControls(in: self)
        night = controls
        if let paint {
            controls.place(nightState, axis: axis, width: width, px: scale, contentH: bounds.height, hour12: hour12 ?? false, paint: paint)
        }
        placeNightElements()
    }

    /// An hour label a handle covers: the one on its own line (whose time the handle shows; owner 2026-11-30).
    private func covered(_ hour: Int, _ state: NightGutterState) -> Bool {
        guard case let .open(range) = state else { return false }
        return hour * 60 == range.start || hour * 60 == range.end
    }

    /// The night control under `p` (this view's coordinates), if any: the strip's ☾ (collapsed), a handle or the ⌃.
    func nightTarget(_ p: CGPoint) -> NightTarget? {
        guard let night else { return nil }
        let slop: CGFloat = 10
        switch nightState {
        case .none:
            return nil
        case .collapsed:
            for l in night.moons where !l.isHidden && l.frame.insetBy(dx: 0, dy: -slop / 2).contains(p) { return .open }
            return nil
        case .open:
            if night.collapse.frame.insetBy(dx: -4, dy: -slop).contains(p) { return .collapse }
            if night.endHandle.frame.insetBy(dx: -4, dy: -slop).contains(p) { return .handle(.end) }
            if night.startHandle.frame.insetBy(dx: -4, dy: -slop).contains(p) { return .handle(.start) }
            return nil
        }
    }

    // VoiceOver: the night's controls (the strip's control a button, the handles adjustable, the collapse a button) are
    // four persistent elements whose frames and values follow every `place`, so VoiceOver's focus and a handle's value
    // stay right across the night's changes.
    private lazy var stripElement = NightAccessibleControl(container: self) { [weak self] in self?.onNightToggle?() }
    private lazy var startElement = NightAccessibleHandle(container: self) { [weak self] d in self?.step(.start, d) }
    private lazy var endElement = NightAccessibleHandle(container: self) { [weak self] d in self?.step(.end, d) }
    private lazy var collapseElement = NightAccessibleControl(container: self) { [weak self] in self?.onNightToggle?() }

    private func step(_ handle: NightHandle, _ delta: Int) -> String? {
        guard let next = onNightStep?(handle, delta) else { return nil }
        return handleValue(handle, next)
    }

    private func handleValue(_ handle: NightHandle, _ range: Night) -> String {
        formatTime(handle == .start ? range.start : range.end, hour12: hour12 ?? false)
    }

    private func placeNightElements() {
        guard let night else { return }
        switch nightState {
        case .none:
            break
        case let .collapsed(startIndex):
            let moon = night.moons[min(max(startIndex, 0), night.moons.count - 1)]
            stripElement.accessibilityFrameInContainerSpace = moon.frame
            stripElement.accessibilityTraits = .button
        case let .open(range):
            startElement.accessibilityFrameInContainerSpace = night.startHandle.frame
            startElement.accessibilityLabel = nightStrings.nightStart
            startElement.accessibilityValue = handleValue(.start, range)
            endElement.accessibilityFrameInContainerSpace = night.endHandle.frame
            endElement.accessibilityLabel = nightStrings.nightEnd
            endElement.accessibilityValue = handleValue(.end, range)
            collapseElement.accessibilityFrameInContainerSpace = night.collapse.frame
            collapseElement.accessibilityLabel = nightStrings.collapseNight
            collapseElement.accessibilityTraits = .button
        }
    }

    override var accessibilityElements: [Any]? {
        get {
            guard night != nil else { return nil }
            switch nightState {
            case .none:
                return nil
            case .collapsed:
                stripElement.accessibilityLabel = nightName()
                return [stripElement]
            case .open:
                return [startElement, endElement, collapseElement]
            }
        }
        set {}
    }

    /// The now dots at `y` (the now line's) in a gutter `width` wide, today's column `todayX` right of its edge.
    func setNow(y: CGFloat, width: CGFloat, dots: NowDots, todayX: CGFloat) {
        dot.isHidden = !dots.gutter
        if dots.gutter { dot.position = CGPoint(x: width - Self.dotSide / 2, y: y) }
        edgeDot.isHidden = !dots.edge
        if dots.edge { edgeDot.position = CGPoint(x: width + todayX, y: y) }
    }
}

/// The now line (NowLine.svelte): a 2 point line in the now colour at half strength and an 8 point dot at its left.
final class NowLineView: UIView {
    nonisolated static let dotSide: CGFloat = 8
    private let line = StillLayer()
    let dot = StillLayer()

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        layer.addSublayer(line)
        layer.addSublayer(dot)
        dot.cornerRadius = Self.dotSide / 2
        layer.zPosition = 10_000_000
        isAccessibilityElement = true
        accessibilityTraits = .staticText
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    func configure(paint: CalendarPaint, label: String) {
        line.backgroundColor = paint.nowLine.withAlphaComponent(paint.nowLine.cgColor.alpha * 0.5).cgColor
        dot.backgroundColor = paint.nowLine.cgColor
        accessibilityLabel = label
    }

    /// The line over the column at `x`, `colW` wide, at `y`.
    func place(x: CGFloat, y: CGFloat, colW: CGFloat) {
        let r = Self.dotSide / 2
        frame = CGRect(x: x - r, y: y - r, width: colW + r, height: Self.dotSide)
        dot.frame = CGRect(x: 0, y: 0, width: Self.dotSide, height: Self.dotSide)
        line.frame = CGRect(x: r, y: r - 1, width: colW, height: 2)
    }
}

/// The ghost of the drag under way. Its base frame is set when its size changes (a resize, a new duration); the
/// position moves by the layer's transform only (root invariant 12).
final class GhostView: UIView {
    let outline = StillShapeLayer()
    let titleLabel = UILabel()
    let textLabel = UILabel()
    private(set) var ghost: Ghost?
    private var radius: CGFloat = 6
    /// The look and the paint the colours and fonts were set for; none until the first `configure`. A fresh view has
    /// none (a shape layer's default fill is opaque black, a label's font the system's): a new task's draft has no look
    /// either, so a test of the look alone would leave a first draft black (owner 2026-11-28).
    private var styledLook: TaskLook??
    private weak var styledPaint: CalendarPaint?
    /// A restyle shows or hides the title: the next `place` lays the labels out even at the same size.
    private var needsArrange = true

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        layer.addSublayer(outline)
        outline.lineWidth = 1.5
        outline.lineDashPattern = [6, 4]
        for l in [titleLabel, textLabel] {
            l.numberOfLines = 1
            l.lineBreakMode = .byTruncatingTail
            addSubview(l)
        }
        layer.zPosition = 20_000_000
        isAccessibilityElement = true
        accessibilityTraits = .updatesFrequently
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    func configure(_ g: Ghost, paint: CalendarPaint) {
        let restyle = styledLook != .some(g.look) || styledPaint !== paint
        ghost = g
        if restyle {
            styledLook = .some(g.look)
            styledPaint = paint
            needsArrange = true
            let hue = g.look?.hue ?? .neutral
            let surface = paint.surface(hue)
            outline.fillColor = surface.withAlphaComponent(surface.cgColor.alpha * 0.85).cgColor
            outline.strokeColor = (g.look == nil ? paint.ring : paint.ink(hue)).cgColor
            if let look = g.look {
                titleLabel.isHidden = false
                titleLabel.attributedText = paint.title(look, color: paint.cardText)
            } else {
                titleLabel.isHidden = true
            }
            textLabel.font = paint.smallFont
            textLabel.textColor = paint.cardTextMuted
        }
        textLabel.text = g.text
        alpha = g.allowed ? 1 : 0.45
        radius = paint.style.cardRadius
        accessibilityLabel = g.text
    }

    /// The ghost at `rect` (content coordinates): a new size lays it out, a new place only moves it.
    func place(_ rect: CGRect, paint: CalendarPaint) {
        if bounds.size != rect.size || needsArrange {
            needsArrange = false
            transform = .identity
            frame = CGRect(origin: .zero, size: rect.size)
            let r = min(radius, rect.height / 2)
            outline.frame = bounds
            outline.path = UIBezierPath(roundedRect: bounds.insetBy(dx: 0.75, dy: 0.75), cornerRadius: r).cgPath
            let pad: CGFloat = 6
            var y: CGFloat = 2
            if !titleLabel.isHidden {
                titleLabel.frame = CGRect(x: pad, y: y, width: max(0, rect.width - 2 * pad), height: paint.titleLine)
                y += paint.titleLine
            }
            textLabel.frame = CGRect(x: pad, y: titleLabel.isHidden ? ((rect.height - paint.smallLine) / 2).rounded(.down) : y, width: max(0, rect.width - 2 * pad), height: paint.smallLine)
            if titleLabel.isHidden == false, rect.height < paint.titleLine + paint.smallLine + 2 {
                textLabel.isHidden = true
            } else {
                textLabel.isHidden = false
            }
        }
        transform = CGAffineTransform(translationX: rect.minX, y: rect.minY)
    }
}

/// The lifted item (touch): an outline in the list's ink over it and its round handles, on a card's top and bottom
/// edge (the top one from 24 points of height) or a bar's unclipped ends.
final class LiftedView: UIView {
    private let outline = StillShapeLayer()
    private let handles = StillShapeLayer()
    private(set) var key: String?
    static let handleSide: CGFloat = 10

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        layer.addSublayer(outline)
        layer.addSublayer(handles)
        outline.fillColor = nil
        outline.lineWidth = 2
        handles.lineWidth = 2
        layer.zPosition = 15_000_000
        isAccessibilityElement = false
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    func configure(key: String, hue: CalendarHue, paint: CalendarPaint) {
        self.key = key
        outline.strokeColor = paint.ink(hue).cgColor
        handles.strokeColor = paint.ink(hue).cgColor
        handles.fillColor = paint.background.cgColor
    }

    /// Over a card at `rect`: handles on the vertical edges' middles.
    func placeCard(_ rect: CGRect, topHandle: Bool, radius: CGFloat) {
        frame = rect
        let b = CGRect(origin: .zero, size: rect.size)
        outline.frame = b
        handles.frame = b
        outline.path = UIBezierPath(roundedRect: b, cornerRadius: radius).cgPath
        let p = CGMutablePath()
        let r = Self.handleSide / 2 - 1
        if topHandle { p.addEllipse(in: CGRect(x: b.midX - r, y: -r, width: 2 * r, height: 2 * r)) }
        p.addEllipse(in: CGRect(x: b.midX - r, y: b.maxY - r, width: 2 * r, height: 2 * r))
        handles.path = p
    }

    /// Over a bar at `rect`: handles on its unclipped ends.
    func placeBar(_ rect: CGRect, start: Bool, end: Bool, radius: CGFloat) {
        frame = rect
        let b = CGRect(origin: .zero, size: rect.size)
        outline.frame = b
        handles.frame = b
        outline.path = UIBezierPath(roundedRect: b, cornerRadius: radius).cgPath
        let p = CGMutablePath()
        let r = Self.handleSide / 2 - 1
        if start { p.addEllipse(in: CGRect(x: -r, y: b.midY - r, width: 2 * r, height: 2 * r)) }
        if end { p.addEllipse(in: CGRect(x: b.maxX - r, y: b.midY - r, width: 2 * r, height: 2 * r)) }
        handles.path = p
    }
}

/// The corner over the gutter beside the lanes: "All day", and the expand / collapse chevron when the bars need more
/// lanes than shown (the owner turned down a "+N" there, 2026-11-19: the toggle and the lanes' bottom fade say it).
final class HeaderCornerView: UIView {
    private let label = UILabel()
    private let chevron = UIImageView()
    private(set) var toggles = false
    private var expanded = false
    var onToggle: (() -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        label.numberOfLines = 2
        label.textAlignment = .right
        label.adjustsFontSizeToFitWidth = true
        label.minimumScaleFactor = 0.8
        addSubview(label)
        addSubview(chevron)
        chevron.contentMode = .center
        isAccessibilityElement = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    /// What the corner was last configured with (its paint by identity: a new paint is a new trait or style).
    private weak var lastPaint: CalendarPaint?
    private var lastStrings: CalendarStrings?
    private var lineHeight: CGFloat = 0

    /// Shows the corner's state; returns false (and does nothing) when nothing changed: the header's frames are laid
    /// out every frame of a lanes' pan or a border drag.
    @discardableResult
    func configure(overflows: Bool, expanded: Bool, lineHeight: CGFloat, paint: CalendarPaint, strings: CalendarStrings) -> Bool {
        let toggles = overflows || expanded
        if lastPaint === paint, lastStrings == strings, toggles == self.toggles, expanded == self.expanded,
           lineHeight == self.lineHeight {
            return false
        }
        self.toggles = toggles
        self.expanded = expanded
        self.lineHeight = lineHeight
        lastPaint = paint
        lastStrings = strings
        backgroundColor = paint.background
        label.font = paint.smallFont
        label.textColor = paint.muted
        label.text = strings.allDay
        chevron.isHidden = !toggles
        chevron.tintColor = paint.muted
        let config = UIImage.SymbolConfiguration(pointSize: 10, weight: .semibold)
        chevron.image = UIImage(systemName: expanded ? "chevron.up" : "chevron.down", withConfiguration: config)
        accessibilityLabel = toggles ? (expanded ? strings.collapseAllDay : strings.expandAllDay) : strings.allDay
        accessibilityTraits = toggles ? .button : .staticText
        setNeedsLayout()
        return true
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let pad: CGFloat = 8
        let chevronW: CGFloat = toggles ? 12 : 0
        // The first lane's line: "All day" sits beside the first bar.
        let lineH = lineHeight
        chevron.frame = CGRect(x: bounds.width - pad - chevronW, y: 0, width: chevronW, height: lineH)
        label.frame = CGRect(x: 2, y: 0, width: max(0, bounds.width - pad - chevronW - 2 - (toggles ? 2 : 0)), height: lineH)
    }

    override func accessibilityActivate() -> Bool {
        guard toggles else { return false }
        onToggle?()
        return true
    }
}

/// A night control of the gutter a touch is on.
nonisolated enum NightTarget: Equatable {
    /// The strip's ☾: opens the night.
    case open
    /// The collapse ⌃ on the wake handle.
    case collapse
    case handle(NightHandle)
}

/// A night control for VoiceOver (activating it runs `action`).
final class NightAccessibleControl: UIAccessibilityElement {
    private let action: () -> Void

    init(container: UIView, action: @escaping () -> Void) {
        self.action = action
        super.init(accessibilityContainer: container)
    }

    override func accessibilityActivate() -> Bool {
        action()
        return true
    }
}

/// A night handle for VoiceOver: swiping up or down moves it a quarter hour (one command per step); its value is the
/// new time before the swipe returns (nil from `step`: the rule refused it, the value stays).
final class NightAccessibleHandle: UIAccessibilityElement {
    private let step: (Int) -> String?

    init(container: UIView, step: @escaping (Int) -> String?) {
        self.step = step
        super.init(accessibilityContainer: container)
        accessibilityTraits = .adjustable
    }

    override func accessibilityIncrement() {
        if let value = step(1) { accessibilityValue = value }
    }

    override func accessibilityDecrement() {
        if let value = step(-1) { accessibilityValue = value }
    }
}
