// Port of web/src/lib/features/calendar/night/NightStrip.svelte, NightChips.svelte, HourLines.svelte and the gutter half
// of NightGutter.svelte ("Hide the night", spec 2026-11-30 §2, §5, §9), in UIKit: one band per piece of the night (a
// collapsed strip with its hatch, its edges, the per-day count chips, the sticky range text and the hold's fill; or,
// open, the night's wash), one layer of hour lines while a night is shown, and the gutter's controls (the strip's ☾,
// the two handles and the collapse ⌃ on the wake handle). Views exist only while the night is hidden: off is today's
// grid. Placed in the grid's content (canvas coordinates), as wide as the mounted days; a zoom sets frames only.
import QuartzCore
import TPCore
import TPModel
import UIKit

/// One piece of the night on the grid: collapsed, a `stripPoints` tall strip; open, the piece's hours washed.
final class NightBandView: UIView {
    private(set) var piece = 0
    private(set) var collapsed = true
    private let topEdge = StillLayer()
    private let bottomEdge = StillLayer()
    private let holdFill = StillLayer()
    private let holdEdge = StillLayer()
    let rangeLabel = UILabel()
    private var chips: [Int: UILabel] = [:]
    private var chipWidths: [Int: CGFloat] = [:]
    private var chipPool: [UILabel] = []
    private var rangeWidth: CGFloat = 0
    private weak var paint: CalendarPaint?
    /// The hatch tile the strip's ground repeats (a fixed tile: a zoom repaints none of it), for one paint at a time.
    private static weak var hatchPaint: CalendarPaint?
    private static var hatchColor: UIColor?
    /// The piece the hold to open counts on (its fill grows), and since when.
    private(set) var holding = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        accessibilityElementsHidden = true
        for l in [topEdge, bottomEdge, holdEdge] { layer.addSublayer(l) }
        layer.insertSublayer(holdFill, at: 0)
        holdFill.anchorPoint = CGPoint(x: 0, y: 0.5)
        holdFill.isHidden = true
        holdEdge.isHidden = true
        rangeLabel.numberOfLines = 1
        addSubview(rangeLabel)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    func configure(piece: Int, collapsed: Bool, paint: CalendarPaint) {
        let restyle = self.paint !== paint || collapsed != self.collapsed
        self.piece = piece
        self.collapsed = collapsed
        guard restyle else { return }
        self.paint = paint
        backgroundColor = collapsed ? Self.hatch(paint) : paint.nightWash
        topEdge.backgroundColor = paint.nightLine.cgColor
        bottomEdge.backgroundColor = paint.nightLine.cgColor
        topEdge.isHidden = !collapsed
        bottomEdge.isHidden = !collapsed
        holdFill.backgroundColor = paint.nightHoldFill.cgColor
        holdEdge.backgroundColor = paint.nightHoldLine.cgColor
        rangeLabel.font = paint.smallFont
        rangeLabel.textColor = paint.nightChipText
        rangeLabel.backgroundColor = paint.background
        rangeLabel.textAlignment = .center
        rangeLabel.layer.cornerRadius = 4
        rangeLabel.layer.masksToBounds = true
        rangeLabel.isHidden = !collapsed || rangeLabel.text == nil
        for l in chips.values { style(l, paint) }
        if !collapsed { setHold(false, from: 0, width: 0, reduceMotion: true) }
    }

    /// The strip's ground: the night colour with a fine diagonal hatch, one tile per paint.
    private static func hatch(_ paint: CalendarPaint) -> UIColor {
        if hatchPaint === paint, let c = hatchColor { return c }
        let side: CGFloat = 8
        let format = UIGraphicsImageRendererFormat()
        format.scale = paint.screenScale
        let image = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { ctx in
            paint.background.setFill()
            ctx.fill(CGRect(x: 0, y: 0, width: side, height: side))
            paint.nightStrip.setFill()
            ctx.fill(CGRect(x: 0, y: 0, width: side, height: side))
            let line = UIBezierPath()
            line.move(to: CGPoint(x: -1, y: side + 1))
            line.addLine(to: CGPoint(x: side + 1, y: -1))
            line.lineWidth = paint.pixel
            paint.nightLine.withAlphaComponent(paint.nightLine.cgColor.alpha * 0.6).setStroke()
            line.stroke()
        }
        let color = UIColor(patternImage: image)
        hatchPaint = paint
        hatchColor = color
        return color
    }

    func place(_ frame: CGRect, pixel: CGFloat) {
        if self.frame != frame { self.frame = frame }
        topEdge.frame = CGRect(x: 0, y: 0, width: frame.width, height: pixel)
        bottomEdge.frame = CGRect(x: 0, y: frame.height - pixel, width: frame.width, height: pixel)
    }

    /// The per-day count chips of the days `window` (a day's left edge in this band's x by `x`, `width` wide, its count by
    /// `count`; none at 0). Allocates nothing per call once the chips exist (a zoom places them).
    func setChips(
        window: ClosedRange<EpochDay>,
        x: (EpochDay) -> CGFloat,
        width: CGFloat,
        count: (EpochDay) -> Int,
        label: (Int) -> String
    ) {
        guard let paint, collapsed else {
            for (day, l) in chips { drop(day, l) }
            return
        }
        for (day, l) in chips where !window.contains(day) || count(day) == 0 { drop(day, l) }
        let h = min(bounds.height - 6, paint.smallLine + 2)
        for day in window {
            let n = count(day)
            if n == 0 { continue }
            let l = chips[day] ?? {
                let l = chipPool.popLast() ?? {
                    let l = UILabel()
                    l.textAlignment = .center
                    l.layer.masksToBounds = true
                    addSubview(l)
                    return l
                }()
                style(l, paint)
                l.isHidden = false
                chips[day] = l
                return l
            }()
            let text = String(n)
            if l.text != text || chipWidths[day] == nil {
                l.text = text
                l.accessibilityLabel = label(n)
                chipWidths[day] = max(h, (l.intrinsicContentSize.width + 10).rounded(.up))
            }
            let w = chipWidths[day] ?? h
            l.frame = CGRect(x: x(day) + width - w - 6, y: ((bounds.height - h) / 2).rounded(), width: w, height: h)
            l.layer.cornerRadius = h / 2
        }
    }

    private func drop(_ day: EpochDay, _ l: UILabel) {
        l.isHidden = true
        chipPool.append(l)
        chips[day] = nil
        chipWidths[day] = nil
    }

    /// The count chips shown, by day (tests).
    var chipCounts: [EpochDay: Int] { chips.compactMapValues { Int($0.text ?? "") } }

    private func style(_ l: UILabel, _ paint: CalendarPaint) {
        l.font = paint.smallFont
        l.textColor = paint.nightChipText
        l.backgroundColor = paint.nightChip
    }

    /// The range text at the strip's left, held at the days' visible left edge (`x` in this band).
    func setRange(_ text: String?, x: CGFloat) {
        if rangeLabel.text != text {
            rangeLabel.text = text
            rangeWidth = rangeLabel.intrinsicContentSize.width.rounded(.up) + 8
        }
        rangeLabel.isHidden = text == nil || !collapsed
        guard text != nil, let paint else { return }
        rangeLabel.frame = CGRect(x: x + 4, y: ((bounds.height - paint.smallLine) / 2).rounded(), width: rangeWidth, height: paint.smallLine)
    }

    /// The hold to open (owner 2026-11-30, spec §5): while on, the strip's edge marked and a fill growing left → right
    /// across the days on screen (`from`, `width` in this band) over exactly `nightHoldSeconds`; standing full and still
    /// under Reduce Motion. Off removes it at once.
    func setHold(_ on: Bool, from: CGFloat, width: CGFloat, reduceMotion: Bool) {
        if !on {
            holding = false
            holdFill.removeAllAnimations()
            holdFill.isHidden = true
            holdEdge.isHidden = true
            return
        }
        holdEdge.frame = CGRect(x: from, y: bounds.height - 2, width: width, height: 2)
        holdEdge.isHidden = false
        holdFill.bounds = CGRect(x: 0, y: 0, width: width, height: bounds.height)
        holdFill.position = CGPoint(x: from, y: bounds.height / 2)
        guard !holding else { return }
        holding = true
        holdFill.isHidden = false
        holdFill.transform = CATransform3DIdentity
        if reduceMotion { return }
        let grow = CABasicAnimation(keyPath: "transform.scale.x")
        grow.fromValue = 0.0001
        grow.toValue = 1
        grow.duration = nightHoldSeconds
        grow.timingFunction = CAMediaTimingFunction(name: .linear)
        holdFill.add(grow, forKey: "grow")
    }
}

/// The hour lines while a night is shown (HourLines.svelte): one layer over the mounted days instead of each column's
/// replicator, a line per hour placed by the axis; none inside a collapsed piece (the strip draws its edges), all 23
/// on an open night with those inside the night fainter.
final class NightLinesView: UIView {
    private var lines: [StillLayer] = []

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        for _ in 1..<24 {
            let l = StillLayer()
            lines.append(l)
            layer.addSublayer(l)
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    /// The lines over `width` points for `axis` at `px` points per minute; `range` is the night shown (dims an open one).
    private weak var paint: CalendarPaint?

    func place(axis: TimeAxis, px: CGFloat, width: CGFloat, range: Night, paint: CalendarPaint) {
        if self.paint !== paint {
            self.paint = paint
            for l in lines { l.backgroundColor = paint.gridLine.cgColor }
        }
        for (i, l) in lines.enumerated() {
            let h = i + 1
            let m = Double(h * 60)
            if axis.collapsed, axis.pieceOf(m) != nil {
                l.isHidden = true
                continue
            }
            l.isHidden = false
            l.opacity = hourDimmed(h, axis: axis, range: range) ? paint.nightHourOpacity : 1
            l.frame = CGRect(x: 0, y: CGFloat(axis.yAt(m, px: Double(px))), width: width, height: paint.pixel)
        }
    }

    /// The hours drawn (tests).
    var shownHours: [Int] { lines.enumerated().filter { !$0.element.isHidden }.map { $0.offset + 1 } }
}

/// What the gutter shows of the night: collapsed, a ☾ on each strip (the open control); open, the two handles on the
/// range's lines (☾ start, ☀ end with the collapse ⌃) — always shown on a touch device (spec §2).
nonisolated public enum NightGutterState: Sendable, Hashable {
    case none
    /// Collapsed: a ☾ on each strip; `startIndex` is the piece holding the night's start (its VoiceOver control).
    case collapsed(startIndex: Int)
    case open(range: Night)
}

/// The gutter's night controls, drawn inside `GutterView` (which takes no touch: the grid's recognizers hit-test the
/// frames these report, `GutterView.nightTarget`). The handles are pills of the highlight with their line's time (a small
/// ☾ / ☀ before it) anchored at the gutter's left edge at their natural width, the collapse ⌃ right of the wake handle:
/// they overflow right over the strip and the wash, as the web's do, and never widen the gutter (48 pt: the owner's).
/// Texts and images are made when their content changes; a zoom or a scroll sets frames only.
@MainActor
final class NightGutterControls {
    let moons: [UILabel] = [UILabel(), UILabel()]
    let startHandle = UILabel()
    let endHandle = UILabel()
    let collapse = UIImageView()
    static let handleHeight: CGFloat = 20
    static let collapseSide: CGFloat = 20
    static let pillPad: CGFloat = 8
    static let left: CGFloat = 2
    /// What the texts were made for (a new value remakes them).
    private var made: (start: Int, end: Int, hour12: Bool)?
    private weak var madePaint: CalendarPaint?
    private weak var moonPaint: CalendarPaint?
    private var widths: (start: CGFloat, end: CGFloat) = (0, 0)

    init(in view: UIView) {
        for l in moons + [startHandle, endHandle] {
            l.textAlignment = .center
            l.numberOfLines = 1
            l.isHidden = true
            l.isOpaque = false
            l.backgroundColor = .clear
            l.layer.masksToBounds = true
            l.isAccessibilityElement = false
            view.addSubview(l)
        }
        collapse.contentMode = .center
        collapse.isHidden = true
        collapse.isOpaque = false
        collapse.layer.masksToBounds = true
        view.addSubview(collapse)
    }

    private static func symbol(_ name: String, _ size: CGFloat, _ ink: UIColor) -> NSAttributedString {
        let config = UIImage.SymbolConfiguration(pointSize: size, weight: .semibold)
        guard let image = UIImage(systemName: name, withConfiguration: config)?.withTintColor(ink, renderingMode: .alwaysOriginal) else {
            return NSAttributedString(string: "")
        }
        return NSAttributedString(attachment: NSTextAttachment(image: image))
    }

    /// A handle's text: a small icon and its line's time (midnight at the day's end is 24:00 on a 24-hour clock).
    static func handleText(_ minute: Int, icon: String, hour12: Bool, font: UIFont, ink: UIColor) -> NSAttributedString {
        let text = NSMutableAttributedString(attributedString: symbol(icon, font.pointSize * 0.6, ink))
        let h = minute / 60
        let m = minute % 60
        let h12 = h % 12 == 0 ? 12 : h % 12
        let figure = !hour12 ? formatTime(minute, hour12: false) : m == 0 ? "\(h12)" : "\(h12):\(m < 10 ? "0" : "")\(m)"
        text.append(NSAttributedString(string: "\u{2009}\(figure)", attributes: [.font: font, .foregroundColor: ink]))
        return text
    }

    /// A handle text's width as a label lays it out (its icon attachment included).
    private static let measure = UILabel()

    static func textWidth(_ text: NSAttributedString) -> CGFloat {
        measure.attributedText = text
        return measure.intrinsicContentSize.width.rounded(.up)
    }

    /// How far right the open controls reach (this view's coordinates; 0 when hidden).
    var extent: CGFloat {
        guard !startHandle.isHidden else { return 0 }
        return max(startHandle.frame.maxX, collapse.frame.maxX) + 2
    }

    /// Lays the controls out for `state` on `axis` in a gutter `width` wide, its content `contentH` tall at `px` points
    /// per minute.
    func place(_ state: NightGutterState, axis: TimeAxis, width: CGFloat, px: CGFloat, contentH: CGFloat, hour12: Bool, paint: CalendarPaint) {
        let font = paint.hourFont
        switch state {
        case .none:
            for v in moons as [UIView] + [startHandle, endHandle, collapse] { v.isHidden = true }
        case .collapsed:
            startHandle.isHidden = true
            endHandle.isHidden = true
            collapse.isHidden = true
            if moonPaint !== paint {
                moonPaint = paint
                for l in moons {
                    l.attributedText = Self.symbol("moon.fill", font.pointSize * 0.85, paint.muted)
                    l.textAlignment = .right
                }
            }
            for (i, l) in moons.enumerated() {
                guard i < axis.pieces.count else {
                    l.isHidden = true
                    continue
                }
                l.isHidden = false
                let y = CGFloat(axis.yAt(Double(axis.pieces[i].from), px: Double(px)))
                l.frame = CGRect(x: 0, y: y, width: max(0, width - GutterView.labelPad), height: CGFloat(stripPoints))
            }
        case let .open(range):
            for l in moons { l.isHidden = true }
            let end = range.end == 0 ? 1440 : range.end
            let key = (start: range.start, end: end, hour12: hour12)
            if madePaint !== paint || made == nil || made! != key {
                made = key
                madePaint = paint
                startHandle.attributedText = Self.handleText(range.start, icon: "moon.fill", hour12: hour12, font: font, ink: paint.brandForeground)
                endHandle.attributedText = Self.handleText(end, icon: "sun.max.fill", hour12: hour12, font: font, ink: paint.brandForeground)
                for l in [startHandle, endHandle] { l.backgroundColor = paint.brand }
                widths = (
                    Self.textWidth(startHandle.attributedText ?? NSAttributedString()) + Self.pillPad,
                    Self.textWidth(endHandle.attributedText ?? NSAttributedString()) + Self.pillPad
                )
                let config = UIImage.SymbolConfiguration(pointSize: 10, weight: .bold)
                collapse.image = UIImage(systemName: "chevron.up", withConfiguration: config)?
                    .withTintColor(paint.brandForeground, renderingMode: .alwaysOriginal)
                collapse.backgroundColor = paint.brand
            }
            let h = Self.handleHeight
            for (handle, label, w) in [(NightHandle.start, startHandle, widths.start), (.end, endHandle, widths.end)] {
                label.isHidden = false
                let cy = handleCenterY(lineY: handleLineY(range, handle: handle, px: Double(px)), height: Double(h), contentH: Double(contentH))
                label.frame = CGRect(x: Self.left, y: (CGFloat(cy) - h / 2).rounded(), width: w, height: h)
                label.layer.cornerRadius = h / 2
            }
            collapse.isHidden = false
            let side = Self.collapseSide
            collapse.frame = CGRect(x: endHandle.frame.maxX + 2, y: endHandle.frame.midY - side / 2, width: side, height: side)
            collapse.layer.cornerRadius = side / 2
        }
    }
}
