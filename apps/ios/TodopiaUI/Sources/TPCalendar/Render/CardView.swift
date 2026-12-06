// Port of apps/android/feature/calendar/src/main/kotlin/com/todopia/feature/calendar/ui/CardView.kt (web Card.svelte:
// the card's anatomy, its short-card rules, a covered card's look). A timed card as a recycled UIView with manual frames
// and no Auto Layout: the chrome is the layer's own stretchable image, the checkbox a layer of a cached image, the title
// and the time two one-line labels measured by their font's line only, so a new height (a zoom) moves them and never
// redraws text. `configure` runs when the card's content changes; `place` on every frame change.
import UIKit

/// What the accessible actions of a card or bar ask the grid for.
@MainActor
protocol CalendarItemHost: AnyObject {
    func openItem(_ item: CalendarItem)
    func toggleItem(_ item: CalendarItem)
    /// An accessible move: the same call a drop makes.
    func moveItem(_ item: CalendarItem, _ move: CalendarMove)
    var strings: CalendarStrings { get }
}

extension CalendarItemHost {
    /// VoiceOver's actions on `item` of schedule `span`: complete or reopen, open, then each move the schedule takes.
    func accessibleActions(_ item: CalendarItem, span: CalendarSpan, checked: Bool, card: Bool) -> [UIAccessibilityCustomAction] {
        let s = strings
        var actions = [
            UIAccessibilityCustomAction(name: checked ? s.reopen : s.complete) { [weak self] _ in
                self?.toggleItem(item)
                return true
            },
            UIAccessibilityCustomAction(name: s.open) { [weak self] _ in
                self?.openItem(item)
                return true
            },
        ]
        for step in AccessibleStep.allCases {
            guard let move = accessibleMove(span, step, card: card) else { continue }
            let timed = if case .timed = span { true } else { false }
            actions.append(UIAccessibilityCustomAction(name: s.name(of: step, timed: timed)) { [weak self] _ in
                self?.moveItem(item, move)
                return true
            })
        }
        return actions
    }
}

/// The words the calendar says (accessibility); English until the app's string catalogue hands its own in.
public struct CalendarStrings: Sendable, Hashable {
    public var open = "Open"
    public var complete = "Complete"
    public var reopen = "Reopen"
    public var done = "Done"
    public var wontDo = "Won't do"
    public var today = "today"
    public var allDay = "All day"
    public var expandAllDay = "Show all all-day tasks"
    public var collapseAllDay = "Show fewer all-day tasks"
    public var now = "Now"
    public var lifted = "Lifted: drag to move, or drag a handle to resize"
    public var moveEarlier = "Move 15 minutes earlier"
    public var moveLater = "Move 15 minutes later"
    public var movePreviousDay = "Move to the previous day"
    public var moveNextDay = "Move to the next day"
    public var shorter = "Make 15 minutes shorter"
    public var longer = "Make 15 minutes longer"
    public var dayShorter = "End a day earlier"
    public var dayLonger = "End a day later"
    /// An hour slot of a day: "New task at 9:00" (`String(format:)` with the hour's time).
    public var newTaskFormat = "New task at %@"

    /// "3 of 5 subtasks done" (`String(format:)` with two integers).
    public var subtasksFormat = "%d of %d subtasks done"
    /// "2 of 4 tasks done".
    public var dayProgressFormat = "%d of %d tasks done"
    /// The collapsed night's control (spec 2026-11-30 §6): "Show night hours, 01:00–07:00, 3 items hidden"
    /// (`String(format:)` with the range and the count of the days on screen).
    public var showNightFormat = "Show night hours, %@, %d items hidden"
    /// A day's count chip: "3 items hidden at night".
    public var hiddenAtNightFormat = "%d items hidden at night"
    public var collapseNight = "Collapse night hours"
    public var nightStart = "Night starts"
    public var nightEnd = "Night ends"

    public init() {}

    /// The name of an accessible move (a timed item's end moves by minutes, an all-day item's by days).
    func name(of step: AccessibleStep, timed: Bool) -> String {
        switch step {
        case .earlier: moveEarlier
        case .later: moveLater
        case .previousDay: movePreviousDay
        case .nextDay: moveNextDay
        case .shorter: timed ? shorter : dayShorter
        case .longer: timed ? longer : dayLonger
        }
    }
}

/// A 14 point progress ring: the share done, clockwise from 12 o'clock (web ProgressRing.svelte); all done, it closes —
/// filled with its ink and a check in `checkInk` (the web's `.closed`: the highlight and its foreground).
nonisolated final class RingLayer: StillLayer {
    private let track = StillShapeLayer()
    private let fill = StillShapeLayer()
    private let check = StillShapeLayer()
    static let side: CGFloat = 14
    private(set) var closed = false

    override init() {
        super.init()
        bounds = CGRect(x: 0, y: 0, width: Self.side, height: Self.side)
        let r = (Self.side - 2) / 2
        let path = UIBezierPath(
            arcCenter: CGPoint(x: Self.side / 2, y: Self.side / 2), radius: r,
            startAngle: -.pi / 2, endAngle: .pi * 1.5, clockwise: true
        ).cgPath
        for l in [track, fill] {
            l.path = path
            l.fillColor = nil
            l.lineWidth = 2
            l.frame = bounds
            addSublayer(l)
        }
        fill.lineCap = .round
        // The web's check, in the ring's 14-unit box: 4.4 7.2 → 6.3 9 → 9.7 5.3.
        let mark = UIBezierPath()
        mark.move(to: CGPoint(x: 4.4, y: 7.2))
        mark.addLine(to: CGPoint(x: 6.3, y: 9))
        mark.addLine(to: CGPoint(x: 9.7, y: 5.3))
        check.path = mark.cgPath
        check.fillColor = nil
        check.lineWidth = 1.6
        check.lineCap = .round
        check.lineJoin = .round
        check.frame = bounds
        addSublayer(check)
    }

    override init(layer: Any) { super.init(layer: layer) }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    func set(done: Int, total: Int, ink: UIColor, trackInk: UIColor, checkInk: UIColor) {
        closed = total > 0 && done >= total
        track.strokeColor = trackInk.cgColor
        fill.strokeColor = ink.cgColor
        fill.strokeEnd = total > 0 ? CGFloat(min(done, total)) / CGFloat(total) : 0
        fill.fillColor = closed ? ink.cgColor : nil
        check.strokeColor = checkInk.cgColor
        check.isHidden = !closed
    }
}

final class CardView: UIView {
    private(set) var card: CalendarCard?
    private(set) var checked = false
    weak var host: (any CalendarItemHost)?

    private let titleLabel = UILabel()
    private let timeLabel = UILabel()
    private let checkLayer = StillLayer()
    /// The checkbox's box in the card, nil while the card is too short to show it (a theme's moment starts there).
    var checkFrame: CGRect? { checkLayer.isHidden ? nil : checkLayer.frame }
    private var ring: RingLayer?
    private var photo: StillLayer?
    private var scrim: StillLayer?
    /// The theme's soft shade behind a covered card's text (`CalendarCoverLook.vignette`, Neon), made on first use.
    private var vignette: StillGradientLayer?
    private var edgeLayer: StillLayer?
    private var radius: CGFloat = -1
    private var covered = false
    /// The photo shown (nil: the list's surface), so a reload of the covers configures only the cards it changes.
    private(set) var shownCover: UIImage?
    private weak var paint: CalendarPaint?
    /// The opacity of the item's state; a gesture's source dims below it.
    private var baseOpacity: Float = 1
    /// The time text's width (measured once per configure): a card narrower than it shows no time, never a cut one.
    private var timeW: CGFloat = 0
    /// The title's own width: its label is no wider (a label's backing store is its bounds).
    private var titleW: CGFloat = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        layer.allowsGroupOpacity = false
        isUserInteractionEnabled = false
        for l in [titleLabel, timeLabel] {
            l.numberOfLines = 1
            l.lineBreakMode = .byTruncatingTail
            l.isAccessibilityElement = false
            addSubview(l)
        }
        timeLabel.lineBreakMode = .byClipping
        checkLayer.contentsGravity = .resize
        layer.addSublayer(checkLayer)
        isAccessibilityElement = true
        accessibilityTraits = .button
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    /// Shows `card` (a content change: texts, colours, the checkbox, the ring).
    func configure(_ card: CalendarCard, checked: Bool, paint: CalendarPaint, cover: UIImage?) {
        self.card = card
        self.checked = checked
        self.paint = paint
        let look = card.look
        covered = cover != nil
        shownCover = cover
        let coverLook = paint.style.cover
        let titleInk: UIColor = covered ? coverLook.text : paint.cardText
        if look.repeats {
            let title = paint.title(look, color: titleInk)
            titleLabel.attributedText = title
            titleW = paint.width(title)
        } else {
            titleLabel.font = paint.titleFont
            titleLabel.textColor = titleInk
            titleLabel.text = look.title
            titleW = paint.width(look.title, font: paint.titleFont)
        }
        timeLabel.font = paint.smallFont
        timeLabel.textColor = covered ? coverLook.time : paint.cardTextMuted
        for label in [titleLabel, timeLabel] { shade(label, covered ? coverLook.textShadow : nil) }
        let time = card.timeText
        timeLabel.text = time
        timeW = paint.width(time, font: paint.smallFont)
        checkLayer.contents = paint.check(paint.checkLook(state: card.state, checked: checked, priority: look.priority, onPhoto: covered))
        checkLayer.contentsScale = paint.screenScale
        if look.subtasksTotal > 0 {
            let r = ring ?? {
                let r = RingLayer()
                layer.addSublayer(r)
                ring = r
                return r
            }()
            r.isHidden = false
            r.set(
                done: look.subtasksDone, total: look.subtasksTotal,
                ink: covered ? .white : paint.brand,
                trackInk: covered ? UIColor.white.withAlphaComponent(0.35) : paint.border,
                checkInk: covered ? .black : paint.brandForeground
            )
        } else {
            ring?.isHidden = true
        }
        if let cover {
            let p = photo ?? addPhotoLayers()
            p.contents = cover.cgImage
            p.isHidden = false
            // A clear cover (`lit`, Neon) has no scrim; its vignette shades the text from the top left instead.
            scrim?.isHidden = coverLook.lit
            if let look = coverLook.vignette {
                let v = vignette ?? addVignette()
                v.colors = look.colors.map { $0.resolvedColor(with: paint.traits).cgColor }
                v.locations = look.locations.map { NSNumber(value: Double($0)) }
                v.isHidden = false
            } else {
                vignette?.isHidden = true
            }
            edgeLayer?.isHidden = false
        } else {
            photo?.isHidden = true
            photo?.contents = nil
            scrim?.isHidden = true
            vignette?.isHidden = true
            edgeLayer?.isHidden = true
        }
        baseOpacity = paint.style.opacity(card.state)
        layer.opacity = baseOpacity
        layer.zPosition = CGFloat(card.column) * 2000 + CGFloat(card.startMin)
        radius = -1 // the chrome follows the new look
        accessibilityLabel = card.label
        accessibilityValue = card.state.wontDo ? host?.strings.wontDo : (card.state.done ? host?.strings.done : nil)
        if bounds.size != .zero { arrange() }
    }

    private func addPhotoLayers() -> StillLayer {
        let p = StillLayer()
        p.contentsGravity = .resizeAspectFill
        p.masksToBounds = true
        let s = StillLayer()
        s.backgroundColor = UIColor.black.withAlphaComponent(0.32).cgColor
        let e = StillLayer()
        layer.insertSublayer(p, at: 0)
        layer.insertSublayer(s, above: p)
        layer.insertSublayer(e, above: s)
        photo = p
        scrim = s
        edgeLayer = e
        return p
    }

    private func addVignette() -> StillGradientLayer {
        let v = StillGradientLayer()
        v.type = .radial
        v.startPoint = .zero
        v.masksToBounds = true
        layer.insertSublayer(v, above: scrim ?? photo)
        vignette = v
        return v
    }

    /// A label's text shadow on a photo (nil: none). A label is a layer of its own, so the shadow follows its glyphs.
    private func shade(_ label: UILabel, _ shadow: CalendarTextShadow?) {
        guard let shadow else {
            if label.layer.shadowOpacity != 0 { label.layer.shadowOpacity = 0 }
            return
        }
        guard let paint else { return }
        label.layer.shadowColor = shadow.color.resolvedColor(with: paint.traits).cgColor
        label.layer.shadowOpacity = 1
        label.layer.shadowOffset = CGSize(width: 0, height: shadow.offsetY)
        label.layer.shadowRadius = shadow.blur / 2
    }

    /// The gesture's source dims in place (the web's `.source`); false restores the state's opacity.
    func setSource(_ on: Bool, opacity: Float) { layer.opacity = on ? opacity : baseOpacity }

    /// Places the card at `frame` (layout only: nothing is redrawn unless the corner's bucket changes).
    func place(_ frame: CGRect) {
        if self.frame == frame { return }
        let sized = self.frame.size != frame.size
        self.frame = frame
        if sized { arrange() }
    }

    /// The short-card rules (Card.svelte's container queries), all by height: under 34 points no time, under 24 the
    /// title rises, under 20 it is centred, under 15 no text, at 18 or less no checkbox.
    private func arrange() {
        guard let card, let paint else { return }
        let style = paint.style
        let w = bounds.width
        let h = bounds.height
        let r = paint.cardRadius(height: h)
        if r != radius {
            radius = r
            let ink = paint.ink(card.look.hue)
            if covered {
                layer.contents = nil
                photo?.cornerRadius = r
                scrim?.cornerRadius = r
                vignette?.cornerRadius = r
                let edge = paint.chrome(fill: nil, edge: style.cardEdge > 0 ? ink : nil, radius: r)
                edgeLayer?.contents = edge.image
                edgeLayer?.contentsCenter = edge.center
                edgeLayer?.contentsScale = paint.screenScale
            } else {
                let fill = card.state.wontDo ? style.wontDoTint.resolvedColor(with: paint.traits) : paint.surface(card.look.hue)
                let chrome = paint.chrome(fill: fill, edge: style.cardEdge > 0 ? ink : nil, radius: r)
                layer.contents = chrome.image
                layer.contentsCenter = chrome.center
                layer.contentsScale = paint.screenScale
            }
        }
        if covered {
            photo?.frame = bounds
            scrim?.frame = bounds
            if let vignette, let look = style.cover.vignette, h > 0 {
                vignette.frame = bounds
                // A radial gradient's end point sets its radii in unit coordinates: the ellipse's height is in points.
                vignette.endPoint = CGPoint(x: look.widthShare, y: look.height / h)
            }
            edgeLayer?.frame = bounds
        }
        let bare = h <= paint.metrics.checkMinHeight
        let checkLeft = style.cardEdge + 4
        let left = bare ? checkLeft : checkLeft + style.checkBox + 6
        let hasRing = card.look.subtasksTotal > 0
        let right: CGFloat = 4 + (hasRing ? 16 : 0)
        let textW = max(0, w - left - right)
        let titleH = paint.titleLine
        if h >= 15 {
            let titleY: CGFloat = h < 20 ? ((h - titleH) / 2).rounded() : (h < 24 ? 1 : 3)
            titleLabel.isHidden = false
            // Each label as wide as its text (truncated at the card's width): the same look, smaller bitmaps.
            titleLabel.frame = CGRect(x: left, y: titleY, width: min(textW, titleW), height: titleH)
            // The whole range or none (owner 2026-11-21, `CardTime`: never cut).
            let showTime = h >= max(34, 3 + titleH + paint.smallLine) && timeW <= textW
            timeLabel.isHidden = !showTime
            if showTime { timeLabel.frame = CGRect(x: left, y: titleY + titleH, width: timeW, height: paint.smallLine) }
        } else {
            titleLabel.isHidden = true
            timeLabel.isHidden = true
        }
        checkLayer.isHidden = bare
        if !bare { checkLayer.frame = CGRect(x: checkLeft, y: 5, width: style.checkBox, height: style.checkBox) }
        if let ring, hasRing {
            ring.position = CGPoint(x: w - 4 - RingLayer.side / 2, y: 6 + RingLayer.side / 2)
        }
    }

    // ---- Accessibility ----

    override var accessibilityCustomActions: [UIAccessibilityCustomAction]? {
        get {
            guard let card, let host else { return nil }
            let span = CalendarSpan.timed(startDay: card.day, startMin: card.startMin, endDay: card.day, endMin: card.endMin)
            return host.accessibleActions(.card(card), span: span, checked: checked, card: true)
        }
        set {}
    }

    override func accessibilityActivate() -> Bool {
        guard let card, let host else { return false }
        host.openItem(.card(card))
        return true
    }

    /// A pooled view lets go of its text and photo (their backing stores) until it is used again.
    func recycle() {
        card = nil
        titleLabel.text = nil
        titleLabel.attributedText = nil
        timeLabel.text = nil
        photo?.contents = nil
        shownCover = nil
        isHidden = true
    }
}
