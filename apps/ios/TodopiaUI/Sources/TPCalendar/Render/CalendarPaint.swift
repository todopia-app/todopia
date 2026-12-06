// The style resolved for one trait collection (no Kotlin source: Compose resolves theme values per composition; UIKit
// resolves a dynamic colour per use, which costs on every card). Fonts, line heights and colours are resolved once per
// trait change, and the pieces every card shares are drawn once into cached images: a card's chrome (surface, colour
// edge, corners) as a stretchable image that a layer scales with `contentsCenter` (a zoom never redraws it), and the
// checkbox in each of its looks. Main actor only.
import UIKit

/// A sublayer that never animates implicitly: frames change per frame while scrolling and zooming.
nonisolated class StillLayer: CALayer {
    override func action(forKey event: String) -> (any CAAction)? { nil }
}

nonisolated final class StillShapeLayer: CAShapeLayer {
    override func action(forKey event: String) -> (any CAAction)? { nil }
}

nonisolated final class StillReplicatorLayer: CAReplicatorLayer {
    override func action(forKey event: String) -> (any CAAction)? { nil }
}

nonisolated final class StillGradientLayer: CAGradientLayer {
    override func action(forKey event: String) -> (any CAAction)? { nil }
}

/// A checkbox's look: open (its priority's border), done, or won't do (a cross).
enum CheckLook: Hashable {
    case open(CalendarPriority)
    case done
    case wontDo
    /// On a cover photo: white ink.
    case openOnPhoto
    case doneOnPhoto
}

/// A stretchable chrome image and the unit rectangle of it that stretches.
struct Chrome {
    let image: CGImage
    let center: CGRect
}

@MainActor
final class CalendarPaint {
    let style: CalendarStyle
    let traits: UITraitCollection
    let screenScale: CGFloat

    let titleFont: UIFont
    let smallFont: UIFont
    let hourFont: UIFont
    let weekdayFont: UIFont
    let dayNumberFont: UIFont
    /// One line of a title and of the small text, in points (rounded up to whole pixels).
    let titleLine: CGFloat
    let smallLine: CGFloat
    /// The date row's weekday line and the day number's box (the today mark), at these fonts.
    let weekdayLine: CGFloat
    let numberBox: CGFloat
    /// The date row's height: the style's, or taller when Dynamic Type's fonts need it.
    let dateRowHeight: CGFloat
    /// The style's metrics with bars and lanes fitted to the title line (what the renderer and hit-testing share).
    let metrics: CalendarMetrics

    let foreground: UIColor
    let muted: UIColor
    let border: UIColor
    let gridLine: UIColor
    let wash: UIColor
    let nowLine: UIColor
    let background: UIColor
    let brand: UIColor
    let brandForeground: UIColor
    let ring: UIColor
    /// A card's, bar's and the ghost's title and time on their fill (the style's card inks), and a bar's time
    /// (`cardAccent`; nil: the list's ink).
    let cardText: UIColor
    let cardTextMuted: UIColor
    let cardAccent: UIColor?
    let surfaces: [UIColor]
    let inks: [UIColor]
    /// The repeat icon before a series' title, in the title's size.
    let repeatIcon: UIImage?
    /// Hide the night (spec 2026-11-30 §9): the strip's ground, its hatch and edges, the open night's wash, the count
    /// chips, the hold's fill and edge; derived from the style's muted ink, border and highlight (the web's defaults of
    /// `--night-*`), so every theme has them.
    let nightStrip: UIColor
    let nightLine: UIColor
    let nightWash: UIColor
    let nightChip: UIColor
    let nightChipText: UIColor
    let nightHoldFill: UIColor
    let nightHoldLine: UIColor
    /// The open night's hour labels and lines (`--night-hour-opacity`).
    let nightHourOpacity: Float = 0.45

    private var chromes: [ChromeKey: Chrome] = [:]
    private var checks: [CheckLook: CGImage] = [:]

    init(style: CalendarStyle, traits: UITraitCollection) {
        self.style = style
        self.traits = traits
        screenScale = max(1, traits.displayScale)
        titleFont = style.cardTitle.resolved(traits)
        smallFont = style.small.resolved(traits)
        hourFont = style.hourLabel.resolved(traits)
        weekdayFont = style.weekday.resolved(traits)
        dayNumberFont = style.dayNumber.resolved(traits)
        let px = 1 / max(1, traits.displayScale)
        titleLine = (titleFont.lineHeight / px).rounded(.up) * px
        smallLine = (smallFont.lineHeight / px).rounded(.up) * px
        weekdayLine = weekdayFont.lineHeight.rounded(.up)
        numberBox = max(Self.minNumberBox, dayNumberFont.lineHeight.rounded(.up) + 8)
        dateRowHeight = max(style.dateRowHeight, weekdayLine + numberBox + 2 * Self.dateRowPad)
        metrics = style.metrics.fitting(titleLine: Double(titleLine))
        func r(_ c: UIColor) -> UIColor { c.resolvedColor(with: traits) }
        foreground = r(style.foreground)
        muted = r(style.mutedForeground)
        border = r(style.border)
        gridLine = r(style.gridLine)
        wash = r(style.weekendWash)
        nowLine = r(style.nowLine)
        background = r(style.background)
        brand = r(style.brand)
        brandForeground = r(style.brandForeground)
        ring = r(style.ring)
        cardText = r(style.cardText)
        cardTextMuted = r(style.cardTextMuted)
        cardAccent = style.cardAccent.map(r)
        surfaces = style.hues.map { r($0.surface) }
        inks = style.hues.map { r($0.ink) }
        func a(_ c: UIColor, _ k: CGFloat) -> UIColor { c.withAlphaComponent(c.cgColor.alpha * k) }
        nightStrip = a(muted, 0.08)
        nightLine = a(border, 0.9)
        nightWash = a(muted, 0.06)
        nightChip = a(muted, 0.16)
        nightChipText = muted
        nightHoldFill = a(brand, 0.22)
        nightHoldLine = a(brand, 0.7)
        let config = UIImage.SymbolConfiguration(font: titleFont, scale: .small)
        repeatIcon = UIImage(systemName: "repeat", withConfiguration: config)?.withRenderingMode(.alwaysTemplate)
    }

    var pixel: CGFloat { 1 / screenScale }

    /// The today mark's least side, and the least room above and below the date row's two lines.
    static let minNumberBox: CGFloat = 32
    static let dateRowPad: CGFloat = 4

    func surface(_ h: CalendarHue) -> UIColor { surfaces[h.rawValue] }
    func ink(_ h: CalendarHue) -> UIColor { inks[h.rawValue] }

    /// The corner of a card `height` points tall (Card.svelte: at most 15 % of its height), in half points so a zoom
    /// swaps among few cached images.
    func cardRadius(height: CGFloat) -> CGFloat {
        let r = min(style.cardRadius, height * 0.15)
        return max(0, (r * 2).rounded(.down) / 2)
    }

    private struct ChromeKey: Hashable {
        var fill: UIColor?
        var edge: UIColor?
        var radius: CGFloat
        var squareStart: Bool
        var squareEnd: Bool
    }

    /// A card's or bar's chrome: `fill` (nil: none, a photo shows under it) in a rounded rectangle of `radius`, the
    /// colour `edge` on its left (nil: none), the start or end side square where the window cuts a bar.
    func chrome(fill: UIColor?, edge: UIColor?, radius: CGFloat, squareStart: Bool = false, squareEnd: Bool = false) -> Chrome {
        let key = ChromeKey(fill: fill, edge: edge, radius: radius, squareStart: squareStart, squareEnd: squareEnd)
        if let hit = chromes[key] { return hit }
        let edgeW = edge == nil ? 0 : style.cardEdge
        // Each cap carries 2 points of plain surface past its corner or edge, and the stretched centre is 2 points wide
        // with a 1 pixel sample in its middle: a linear filter never blends the edge's ink into the stretch.
        let pad: CGFloat = 2
        let leftCap = max(radius, edgeW).rounded(.up) + pad
        let rightCap = radius.rounded(.up) + pad
        let cap = radius.rounded(.up) + pad
        let mid: CGFloat = 2
        let size = CGSize(width: leftCap + mid + rightCap, height: cap * 2 + mid)
        let format = UIGraphicsImageRendererFormat()
        format.scale = screenScale
        format.opaque = false
        let image = UIGraphicsImageRenderer(size: size, format: format).image { ctx in
            let cg = ctx.cgContext
            var corners: UIRectCorner = []
            if !squareStart { corners.formUnion([.topLeft, .bottomLeft]) }
            if !squareEnd { corners.formUnion([.topRight, .bottomRight]) }
            let path = UIBezierPath(
                roundedRect: CGRect(origin: .zero, size: size),
                byRoundingCorners: corners,
                cornerRadii: CGSize(width: radius, height: radius)
            )
            path.addClip()
            if let fill {
                cg.setFillColor(fill.cgColor)
                cg.fill(CGRect(origin: .zero, size: size))
            }
            if let edge, edgeW > 0 {
                cg.setFillColor(edge.cgColor)
                cg.fill(CGRect(x: 0, y: 0, width: edgeW, height: size.height))
            }
        }
        guard let cgImage = image.cgImage else { preconditionFailure("an image renderer always makes a bitmap") }
        let chrome = Chrome(
            image: cgImage,
            center: CGRect(
                x: (leftCap + mid / 2) / size.width, y: (cap + mid / 2) / size.height,
                width: 1 / (size.width * screenScale), height: 1 / (size.height * screenScale)
            )
        )
        chromes[key] = chrome
        return chrome
    }

    /// The checkbox in a look (web Checkbox.svelte: a 16 point box, the check or cross of Feather's 24 unit box).
    func check(_ look: CheckLook) -> CGImage {
        if let hit = checks[look] { return hit }
        let side = style.checkBox
        let format = UIGraphicsImageRendererFormat()
        format.scale = screenScale
        // A checked box is the card's (`cardCheck`: Neon's lit cards take a dark box); the checkbox is only on cards and bars.
        let primary = style.cardCheck.resolvedColor(with: traits)
        let primaryInk = style.cardCheckForeground.resolvedColor(with: traits)
        let input = style.input.resolvedColor(with: traits)
        let image = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { ctx in
            let cg = ctx.cgContext
            let line: CGFloat = 1.5
            let box = CGRect(x: line / 2, y: line / 2, width: side - line, height: side - line)
            let path = UIBezierPath(roundedRect: box, cornerRadius: max(0, style.checkRadius - line / 2))
            path.lineWidth = line
            let fill: UIColor
            let stroke: UIColor
            switch look {
            case let .open(p):
                fill = input
                stroke = style.priorityTone(p).resolvedColor(with: traits)
            case .done:
                fill = primary
                stroke = primary
            case .wontDo:
                fill = input
                stroke = muted
            case .openOnPhoto:
                fill = style.cover.input.resolvedColor(with: traits)
                stroke = .white
            case .doneOnPhoto:
                fill = .white
                stroke = .white
            }
            fill.setFill()
            path.fill()
            stroke.setStroke()
            path.stroke()
            // The mark as on the web: Feather's 24-unit check inset a sixth of the box on each side (the web's 3 px of an
            // 18 px box), stroked 3 units wide, not stretched over the whole box.
            let g = CheckGlyph(side: side)
            cg.setLineCap(.round)
            cg.setLineJoin(.round)
            cg.setLineWidth(g.lineWidth)
            switch look {
            case .done, .doneOnPhoto:
                cg.setStrokeColor((look == .done ? primaryInk : UIColor.black).cgColor)
                cg.move(to: g.point(20, 6))
                cg.addLine(to: g.point(9, 17))
                cg.addLine(to: g.point(4, 12))
                cg.strokePath()
            case .wontDo:
                cg.setStrokeColor(muted.cgColor)
                cg.move(to: g.point(17, 7))
                cg.addLine(to: g.point(7, 17))
                cg.move(to: g.point(7, 7))
                cg.addLine(to: g.point(17, 17))
                cg.strokePath()
            case .open, .openOnPhoto:
                break
            }
        }
        guard let cgImage = image.cgImage else { preconditionFailure("an image renderer always makes a bitmap") }
        checks[look] = cgImage
        return cgImage
    }

    /// The checkbox look of an item: closed shows the check or the cross, open the priority's border.
    func checkLook(state: ItemState, checked: Bool, priority: CalendarPriority, onPhoto: Bool) -> CheckLook {
        if state.wontDo, checked { return .wontDo }
        if onPhoto { return checked ? .doneOnPhoto : .openOnPhoto }
        return checked ? .done : .open(priority)
    }

    /// A one-line text's width in whole points (a label's `sizeThatFits` keeps a layout cache per label; this does not).
    func width(_ text: String, font: UIFont) -> CGFloat {
        (text as NSString).size(withAttributes: [.font: font]).width.rounded(.up)
    }

    func width(_ text: NSAttributedString) -> CGFloat {
        text.size().width.rounded(.up)
    }

    /// A title with the repeat icon before it (a series), as the label shows it.
    func title(_ look: TaskLook, color: UIColor) -> NSAttributedString {
        let attrs: [NSAttributedString.Key: Any] = [.font: titleFont, .foregroundColor: color]
        guard look.repeats, let icon = repeatIcon else { return NSAttributedString(string: look.title, attributes: attrs) }
        let out = NSMutableAttributedString()
        let attachment = NSTextAttachment(image: icon.withTintColor(color, renderingMode: .alwaysOriginal))
        let side = titleFont.capHeight + 2
        attachment.bounds = CGRect(x: 0, y: -1, width: side * icon.size.width / max(1, icon.size.height), height: side)
        out.append(NSAttributedString(attachment: attachment))
        out.append(NSAttributedString(string: "\u{2009}" + look.title, attributes: attrs))
        return out
    }
}

/// The checkbox mark's geometry in a box `side` wide (web Checkbox.svelte: the 24-unit mark in the box less a sixth on
/// each side, stroke 3 units).
struct CheckGlyph: Equatable {
    let side: CGFloat

    /// The inset on each side: a sixth of the box.
    var inset: CGFloat { side / 6 }
    /// One of the mark's 24 units.
    var unit: CGFloat { (side - 2 * inset) / 24 }
    var lineWidth: CGFloat { 3 * unit }

    func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
        CGPoint(x: inset + x * unit, y: inset + y * unit)
    }
}
