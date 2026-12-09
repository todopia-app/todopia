// Port of the geometry and the timing of apps/android/ui/src/main/kotlin/com/todopia/ui/Checkbox.kt (web
// Checkbox.svelte's completion moment): pure functions, so the moment's shape is testable without a view.
import CoreGraphics
import SwiftUI

/// The check's and the cross's polylines in Feather's 24 x 24 box, and how much of each stroke a drawing-in shows.
nonisolated enum CheckMarkGeometry {
    static let units: CGFloat = 24
    /// The check: two strokes, `x0 y0 x1 y1 x2 y2`.
    static let checkPoints: [CGFloat] = [20, 6, 9, 17, 4, 12]
    /// The cross: two separate lines, `x0 y0 x1 y1` each.
    static let crossPoints: [CGFloat] = [17, 7, 7, 17, 7, 7, 17, 17]

    /// How much of `segment` (0-based) of the polyline `points` is drawn when `progress` of its whole length is (0...1).
    /// Lengths are in the points' own units, so the share does not depend on the box's size or the screen's scale.
    static func segmentShare(points: [CGFloat], progress: CGFloat, segment: Int) -> CGFloat {
        var before: CGFloat = 0
        for earlier in 0..<segment { before += segmentLength(points, earlier) }
        let length = segmentLength(points, segment)
        let drawn = polylineLength(points) * progress - before
        return length <= 0 ? 1 : min(1, max(0, drawn / length))
    }

    static func segmentLength(_ points: [CGFloat], _ segment: Int) -> CGFloat {
        let i = segment * 2
        return hypot(points[i + 2] - points[i], points[i + 3] - points[i + 1])
    }

    static func polylineLength(_ points: [CGFloat]) -> CGFloat {
        (0..<(points.count / 2 - 1)).reduce(0) { $0 + segmentLength(points, $1) }
    }
}

/// The timing of the checkbox's own completion moment: the check draws in (150 ms after 40), the box springs and eight
/// rays burst (300 ms after 40), all within `totalMilliseconds` (spec §8.4: at most 360 ms). A time of `ms < 0` is rest.
nonisolated enum CheckboxMotion {
    static let totalMilliseconds = 340.0
    static let drawMilliseconds = 150.0
    static let burstMilliseconds = 300.0
    static let delayMilliseconds = 40.0
    static let rayCount = 8
    static let rayFirstAngle = 22.5
    static let rayStep = 45.0

    /// Compose's `FastOutSlowInEasing`.
    private static let fastOutSlowIn = UnitCurve.bezier(
        startControlPoint: UnitPoint(x: 0.4, y: 0), endControlPoint: UnitPoint(x: 0.2, y: 1)
    )
    private static let burstEasing = UnitCurve.bezier(
        startControlPoint: UnitPoint(x: 0.15, y: 0.75), endControlPoint: UnitPoint(x: 0.35, y: 1)
    )
    private static let snowballPressEasing = UnitCurve.bezier(
        startControlPoint: UnitPoint(x: 0.2, y: 0.8), endControlPoint: UnitPoint(x: 0.3, y: 1)
    )
    /// The spring's keyframes: time (ms) and scale, each segment eased on `fastOutSlowIn`.
    private static let springFrames: [(ms: Double, scale: Double)] = [
        (0, 1), (60, 0.8), (170, 1.2), (245, 0.95), (300, 1.03), (340, 1),
    ]
    /// Christmas snowball's inward press and spring recoil starting at impact (185 ms).
    private static let snowballPressFrames: [(ms: Double, scale: Double)] = [
        (185, 1), (255, 0.8), (365, 1.11), (440, 0.97), (505, 1),
    ]

    /// How much of the check is drawn (0...1); a box at rest shows it whole.
    static func draw(at ms: Double) -> Double {
        guard ms >= 0 else { return 1 }
        return fastOutSlowIn.value(at: min(1, max(0, (ms - delayMilliseconds) / drawMilliseconds)))
    }

    /// Snowball's check draw: hidden until impact (175 ms), then drawn over 165 ms.
    static func snowballDraw(at ms: Double) -> Double {
        guard ms >= 0 else { return 1 }
        return fastOutSlowIn.value(at: min(1, max(0, (ms - 175) / 165)))
    }

    /// The box's scale.
    static func spring(at ms: Double) -> Double {
        guard ms >= 0, ms < totalMilliseconds else { return 1 }
        for index in 1..<springFrames.count where ms <= springFrames[index].ms {
            let from = springFrames[index - 1]
            let to = springFrames[index]
            let fraction = fastOutSlowIn.value(at: (ms - from.ms) / (to.ms - from.ms))
            return from.scale + (to.scale - from.scale) * fraction
        }
        return 1
    }

    /// Snowball's tactile inward press and recoil after impact (185...505 ms).
    static func snowballSpring(at ms: Double) -> Double {
        guard ms >= 185, ms < 505 else { return 1 }
        for index in 1..<snowballPressFrames.count where ms <= snowballPressFrames[index].ms {
            let from = snowballPressFrames[index - 1]
            let to = snowballPressFrames[index]
            let fraction = snowballPressEasing.value(at: (ms - from.ms) / (to.ms - from.ms))
            return from.scale + (to.scale - from.scale) * fraction
        }
        return 1
    }

    /// The rays' progress: 0 before and after the burst (nothing drawn at either end), 0...1 within it.
    static func burst(at ms: Double) -> Double {
        guard ms >= 0, ms < delayMilliseconds + burstMilliseconds else { return 0 }
        return burstEasing.value(at: max(0, (ms - delayMilliseconds) / burstMilliseconds))
    }
}

/// A resting checkbox drawn into a Core Graphics context, as ``Checkbox`` draws it at rest (the box filled with the
/// input's colour and bordered with the muted ink, or filled and bordered with the primary and checked): for text that
/// draws its boxes itself (the description's checklist, which lives in a text view's layout, not in views).
public nonisolated enum CheckboxArt {
    /// Draws the box in `rect` (a square) with the theme's `colors` and check corner `radius`.
    public static func draw(in ctx: CGContext, rect: CGRect, checked: Bool, colors: DopeColors, radius: CGFloat) {
        let side = min(rect.width, rect.height)
        let line = side / 12
        let corner = DopeShapes.clamped(radius, side: side)
        // Circular corners, as SwiftUI's `RoundedRectangle` draws them (`UIBezierPath`'s continuous corners turn a small
        // box with a third of its side for a corner into a circle).
        let box = CGPath(roundedRect: rect, cornerWidth: corner, cornerHeight: corner, transform: nil)
        ctx.saveGState()
        ctx.setFillColor((checked ? colors.primary : colors.input).cgColor)
        ctx.addPath(box)
        ctx.fillPath()
        // The border sits inside the box.
        let innerCorner = max(corner - line / 2, 0)
        let inner = CGPath(
            roundedRect: rect.insetBy(dx: line / 2, dy: line / 2), cornerWidth: innerCorner, cornerHeight: innerCorner,
            transform: nil
        )
        ctx.setStrokeColor((checked ? colors.primary : colors.priorityTone(.none)).cgColor)
        ctx.setLineWidth(line)
        ctx.addPath(inner)
        ctx.strokePath()
        if checked {
            let points = CheckMarkGeometry.checkPoints
            let unit = side * 2 / 3 / CheckMarkGeometry.units
            let origin = CGPoint(x: rect.midX - side / 2 + side / 6, y: rect.midY - side / 2 + side / 6)
            ctx.setStrokeColor(colors.primaryForeground.cgColor)
            ctx.setLineCap(.round)
            ctx.setLineJoin(.round)
            ctx.move(to: CGPoint(x: origin.x + points[0] * unit, y: origin.y + points[1] * unit))
            var i = 2
            while i + 1 < points.count {
                ctx.addLine(to: CGPoint(x: origin.x + points[i] * unit, y: origin.y + points[i + 1] * unit))
                i += 2
            }
            ctx.strokePath()
        }
        ctx.restoreGState()
    }
}
