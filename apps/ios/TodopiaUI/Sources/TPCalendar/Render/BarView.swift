// Port of BarView of apps/android/feature/calendar/src/main/kotlin/com/todopia/feature/calendar/ui/HeaderLanes.kt (web
// HeaderLanes.svelte): a header bar with the card's surface, edge and corners (a side the window clips has no edge and
// a square corner), the checkbox, a timed bar's start time in the edge's ink, the 600 title. The content stays at the
// days' left edge while the bar starts off screen (`setShift`, per ribbon frame, only when it changes).
import UIKit

final class BarView: UIView {
    private(set) var bar: CalendarBar?
    private(set) var checked = false
    weak var host: (any CalendarItemHost)?

    private let titleLabel = UILabel()
    private let timeLabel = UILabel()
    let checkLayer = StillLayer()
    /// The checkbox's box in the bar (a theme's moment starts there).
    var checkFrame: CGRect? { checkLayer.isHidden ? nil : checkLayer.frame }
    private var shift: CGFloat = 0
    private var timeW: CGFloat = 0
    private weak var paint: CalendarPaint?
    private var baseOpacity: Float = 1
    /// The content's inset from the colour edge (HeaderLanes.svelte's `.content` left padding, 0.375rem).
    static let contentPad: CGFloat = 6
    /// The gap between the checkbox, the time and the title (`.content`'s `gap`, 0.25rem), and the right padding.
    static let gap: CGFloat = 4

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
        layer.addSublayer(checkLayer)
        isAccessibilityElement = true
        accessibilityTraits = .button
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    func configure(_ bar: CalendarBar, checked: Bool, paint: CalendarPaint) {
        self.bar = bar
        self.checked = checked
        self.paint = paint
        let style = paint.style
        let ink = paint.ink(bar.look.hue)
        if bar.look.repeats {
            titleLabel.attributedText = paint.title(bar.look, color: paint.cardText)
        } else {
            titleLabel.font = paint.titleFont
            titleLabel.textColor = paint.cardText
            titleLabel.text = bar.look.title
        }
        if let time = bar.time {
            timeLabel.isHidden = false
            timeLabel.font = paint.smallFont
            timeLabel.textColor = paint.cardAccent ?? ink
            timeLabel.text = time
            timeW = paint.width(time, font: paint.smallFont)
        } else {
            timeLabel.isHidden = true
            timeLabel.text = nil
            timeW = 0
        }
        let fill = bar.state.wontDo ? style.wontDoTint.resolvedColor(with: paint.traits) : paint.surface(bar.look.hue)
        let chrome = paint.chrome(
            fill: fill,
            edge: style.cardEdge > 0 && !bar.clippedStart ? ink : nil,
            radius: style.cardRadius,
            squareStart: bar.clippedStart,
            squareEnd: bar.clippedEnd
        )
        layer.contents = chrome.image
        layer.contentsCenter = chrome.center
        layer.contentsScale = paint.screenScale
        checkLayer.contents = paint.check(paint.checkLook(state: bar.state, checked: checked, priority: bar.look.priority, onPhoto: false))
        checkLayer.contentsScale = paint.screenScale
        baseOpacity = style.opacity(bar.state)
        layer.opacity = baseOpacity
        accessibilityLabel = bar.label
        accessibilityValue = bar.state.wontDo ? host?.strings.wontDo : (bar.state.done ? host?.strings.done : nil)
        arrange()
    }

    func setSource(_ on: Bool, opacity: Float) { layer.opacity = on ? opacity : baseOpacity }

    func place(_ frame: CGRect) {
        if self.frame == frame { return }
        let sized = self.frame.size != frame.size
        self.frame = frame
        if sized { arrange() }
    }

    /// The content's shift right (`CalendarMetrics.stickyShift`), so its start stays on screen.
    func setShift(_ s: CGFloat) {
        if s == shift { return }
        shift = s
        arrange()
    }

    private func arrange() {
        guard let paint else { return }
        let style = paint.style
        let h = bounds.height
        let box = style.checkBox
        // The colour edge is drawn inside the bar (a clipped start has none): the content starts past it, as the web's
        // `border-left` and `.content` padding.
        let edge = style.cardEdge > 0 && bar?.clippedStart == false ? style.cardEdge : 0
        let left = shift + edge + Self.contentPad
        checkLayer.frame = CGRect(x: left, y: ((h - box) / 2).rounded(), width: box, height: box)
        var x = left + box + Self.gap
        let right = bounds.width - Self.gap
        if timeW > 0 {
            timeLabel.frame = CGRect(x: x, y: ((h - paint.smallLine) / 2).rounded(), width: min(timeW, max(0, right - x)), height: paint.smallLine)
            x += timeW + Self.gap
        }
        titleLabel.frame = CGRect(x: x, y: ((h - paint.titleLine) / 2).rounded(), width: max(0, right - x), height: paint.titleLine)
    }

    override var accessibilityCustomActions: [UIAccessibilityCustomAction]? {
        get {
            guard let bar, let host else { return nil }
            return host.accessibleActions(.bar(bar), span: bar.schedule, checked: checked, card: false)
        }
        set {}
    }

    override func accessibilityActivate() -> Bool {
        guard let bar, let host else { return false }
        host.openItem(.bar(bar))
        return true
    }

    func recycle() {
        bar = nil
        titleLabel.text = nil
        titleLabel.attributedText = nil
        timeLabel.text = nil
        isHidden = true
    }
}
