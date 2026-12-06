// The app's mark as a one-colour glyph for the lock screen: the app icon's calendar pad (three rings on top) with its
// two eyes cut out; the "add" form trades the pad's folded corner for a ＋ in a notch. Drawn even-odd, so in the vibrant
// and accented modes the eyes show the wallpaper. The New task control's symbol (Widgets/Assets.xcassets,
// todopia.add.symbolset) is the add form of the same drawing.
public import SwiftUI

/// The calendar pad with eyes in a square of any size; fill it with `FillStyle(eoFill: true)`.
public nonisolated struct TodopiaMark: Shape {
    /// The add form: a ＋ in a notch at the bottom-right corner.
    public let plus: Bool

    public init(plus: Bool = false) {
        self.plus = plus
    }

    public func path(in rect: CGRect) -> Path {
        // Laid out on a 100 × 100 grid, scaled to the rect's shorter side and centred.
        let side = min(rect.width, rect.height)
        let unit = side / 100
        let origin = CGPoint(x: rect.midX - side / 2, y: rect.midY - side / 2)
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: origin.x + x * unit, y: origin.y + y * unit) }
        func r(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) -> CGRect {
            CGRect(x: origin.x + x * unit, y: origin.y + y * unit, width: w * unit, height: h * unit)
        }
        func round(_ rect: CGRect, _ radius: CGFloat) -> Path {
            Path(roundedRect: rect, cornerSize: CGSize(width: radius * unit, height: radius * unit))
        }
        let g = Self.self

        var path = Path()
        // The pad.
        path.move(to: p(g.left + g.radius, g.top))
        path.addLine(to: p(g.right - g.radius, g.top))
        path.addQuadCurve(to: p(g.right, g.top + g.radius), control: p(g.right, g.top))
        if plus {
            // Down to the notch, around it, and on along the bottom.
            path.addLine(to: p(g.right, g.notchRightY))
            path.addArc(
                center: p(g.notchX, g.notchY), radius: g.notchRadius * unit,
                startAngle: .degrees(g.notchStartDegrees), endAngle: .degrees(g.notchEndDegrees), clockwise: true
            )
        } else {
            // The folded corner.
            path.addLine(to: p(g.right, g.bottom - g.fold))
            path.addLine(to: p(g.right - g.fold, g.bottom))
        }
        path.addLine(to: p(g.left + g.radius, g.bottom))
        path.addQuadCurve(to: p(g.left, g.bottom - g.radius), control: p(g.left, g.bottom))
        path.addLine(to: p(g.left, g.top + g.radius))
        path.addQuadCurve(to: p(g.left + g.radius, g.top), control: p(g.left, g.top))
        path.closeSubpath()
        // The rings above the top edge (apart from the pad, so they punch no holes in it).
        for x in g.ringXs {
            path.addPath(round(r(x - g.ringWidth / 2, g.ringTop, g.ringWidth, g.ringHeight), g.ringWidth / 2))
        }
        // The eyes: holes under even-odd.
        for x in g.eyeXs {
            path.addPath(round(r(x - g.eyeWidth / 2, g.eyeTop, g.eyeWidth, g.eyeHeight), g.eyeWidth / 2))
        }
        if plus {
            // The ＋ inside the notch, apart from the pad: one outline (two overlapping bars would leave a hole).
            let cx = g.notchX, cy = g.notchY, a = g.plusArm, h = g.plusThickness / 2
            path.addLines([
                p(cx - h, cy - a), p(cx + h, cy - a), p(cx + h, cy - h), p(cx + a, cy - h), p(cx + a, cy + h),
                p(cx + h, cy + h), p(cx + h, cy + a), p(cx - h, cy + a), p(cx - h, cy + h), p(cx - a, cy + h),
                p(cx - a, cy - h), p(cx - h, cy - h),
            ])
            path.closeSubpath()
        } else {
            // The fold's flap: a hole, so it reads as the turned-up corner.
            path.move(to: p(g.right - g.fold + 4, g.bottom - 2))
            path.addLine(to: p(g.right - 2, g.bottom - g.fold + 4))
            path.addLine(to: p(g.right - g.fold + 6, g.bottom - g.fold + 6))
            path.closeSubpath()
        }
        return path
    }

    // The drawing on its 100 × 100 grid (the symbol's SVG is generated from the same numbers).
    static let top: CGFloat = 16, left: CGFloat = 10, right: CGFloat = 90, bottom: CGFloat = 92, radius: CGFloat = 16
    static let fold: CGFloat = 22
    static let ringXs: [CGFloat] = [28, 50, 72], ringTop: CGFloat = 2, ringWidth: CGFloat = 8, ringHeight: CGFloat = 11
    static let eyeXs: [CGFloat] = [36, 60], eyeTop: CGFloat = 40, eyeWidth: CGFloat = 11, eyeHeight: CGFloat = 24
    static let notchX: CGFloat = 80, notchY: CGFloat = 82, notchRadius: CGFloat = 26
    static let plusArm: CGFloat = 16, plusThickness: CGFloat = 7

    /// Where the notch's circle meets the pad's right edge and its bottom edge.
    static var notchRightY: CGFloat { notchY - (notchRadius * notchRadius - (right - notchX) * (right - notchX)).squareRoot() }
    static var notchBottomX: CGFloat {
        notchX - (notchRadius * notchRadius - (bottom - notchY) * (bottom - notchY)).squareRoot()
    }
    /// The notch's arc runs from the right edge round the inside (the upper left) to the bottom edge.
    static var notchStartDegrees: Double { atan2(Double(notchRightY - notchY), Double(right - notchX)) * 180 / .pi }
    static var notchEndDegrees: Double { atan2(Double(bottom - notchY), Double(notchBottomX - notchX)) * 180 / .pi }
}
