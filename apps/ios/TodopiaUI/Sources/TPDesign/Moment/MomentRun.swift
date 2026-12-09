// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/moment/MomentRun.kt (web/src/lib/ui/moments.ts and
// moments.css): each theme's completion moment, its shapes, keyframes and timings, drawn with Core Graphics.
import CoreGraphics
import SwiftUI

/// How long a theme's moment lives (ms): the web's layer is removed after `COMPLETE_MS`, whatever is still moving.
public nonisolated let momentMilliseconds = 540.0

/// The web's box (px) the moments are drawn for: a box of another size scales them (`scale = side / 18`).
private nonisolated let box: CGFloat = 18

/// One playing moment: what it is, at what size and in which colours. Made once when it starts (the gradients and the
/// paths that depend on the box's corner are made then), then drawn every frame centred on the context's origin.
nonisolated struct MomentRun {
    let moment: ThemeMoment
    /// Points per web pixel: the box's side over 18.
    let unit: CGFloat

    private let brand: RGBA
    private let foreground: RGBA
    private let background: RGBA
    private let muted: RGBA
    private let input: RGBA
    private let red: RGBA
    private let tint80: RGBA
    private let tint45: RGBA
    private let tint75: RGBA
    /// The box's corner in web pixels (Christmas's snowball, Olive's jar and OLED's hole take it).
    private let corner: CGFloat
    private let boxPath: CGPath?
    private let gradient: CGGradient?
    private let glowGradient: CGGradient?
    private let snowballStartX: CGFloat

    init(
        moment: ThemeMoment, side: CGFloat, corner cornerPoints: CGFloat, colors: DopeColors,
        snowballStartX: CGFloat = -24
    ) {
        self.moment = moment
        self.snowballStartX = snowballStartX
        unit = side / box
        brand = colors.brand
        foreground = colors.foreground
        background = colors.background
        muted = colors.mutedForeground
        input = colors.input
        red = colors.hues.red.ink
        // `color-mix(in oklch, var(--brand) N%, white)`: with white's missing hue, OKLCH and Oklab mixes agree.
        tint80 = RGBA.white.mixed(with: brand, fraction: 0.8)
        tint45 = RGBA.white.mixed(with: brand, fraction: 0.45)
        tint75 = RGBA.white.mixed(with: brand, fraction: 0.75)
        corner = min(cornerPoints / unit, box / 2)
        switch moment {
        case .snowball:
            gradient = Self.gradient([(0, .white), (0.68, snowballMid), (1, snowballEdge)])
            glowGradient = nil
            boxPath = roundRect(-9, -9, box, corner)
        case .glow:
            gradient = Self.gradient([(0, brand.withAlpha(0.8)), (0.5, brand.withAlpha(0.35)), (1, brand.withAlpha(0))])
            glowGradient = nil
            boxPath = nil
        case .meteor:
            gradient = Self.gradient([(0, brand.withAlpha(0)), (0.6, brand), (1, .white)])
            glowGradient = Self.gradient([(0, brand), (0.4, brand), (1, brand.withAlpha(0))])
            boxPath = nil
        case .fill:
            gradient = Self.gradient([(0, oilTop), (1, oilBottom)])
            glowGradient = nil
            boxPath = roundRect(0.75, 0.75, 16.5, corner)
        case .fireflies:
            gradient = nil
            glowGradient = Self.gradient([(0, fireflyGlow), (0.35, fireflyGlow), (1, fireflyGlow.withAlpha(0))])
            boxPath = nil
        case .glitch:
            gradient = nil
            glowGradient = nil
            boxPath = roundRect(-9, -9, box, corner)
        default:
            gradient = nil
            glowGradient = nil
            boxPath = nil
        }
    }

    private static func gradient(_ stops: [(CGFloat, RGBA)]) -> CGGradient? {
        CGGradient(
            colorsSpace: CGColorSpace(name: CGColorSpace.sRGB),
            colors: stops.map(\.1.cgColor) as CFArray,
            locations: stops.map(\.0)
        )
    }

    /// Draws the moment `ms` after its start, centred on the context's origin (the box's centre), in points.
    func draw(_ c: CGContext, ms: Double) {
        guard ms >= 0, ms <= momentMilliseconds else { return }
        c.saveGState()
        c.scaleBy(x: unit, y: unit)
        switch moment {
        case .snowball: snowball(c, ms)
        case .blot: blot(c, ms)
        case .sparkle: sparkle(c, ms)
        case .petals: petals(c, ms)
        case .leaves: leaves(c, ms)
        case .glow: glow(c, ms)
        case .compass: compass(c, ms)
        case .latte: latte(c, ms)
        case .fill: fill(c, ms)
        case .meteor: meteor(c, ms)
        case .ghost: ghost(c, ms)
        case .fireflies: fireflies(c, ms)
        case .glitch: glitch(c, ms)
        case .rays: break
        }
        c.restoreGState()
    }

    // A hand-packed snowball arcs away from the viewer into the box over 185 ms (an unchecked cover hides the check
    // until impact), then bursts into a powdery ring, twelve organic snow chunks and a brief frost rim (Christmas).
    private func snowball(_ c: CGContext, _ ms: Double) {
        guard let boxPath else { return }
        if ms < snowballHitMs {
            let t = min(1, max(0, ms / snowballHitMs))
            let coverAlpha: CGFloat = t < 0.96 ? 1 : (1 - t) / 0.04
            fill(c, boxPath, input, coverAlpha)
            stroke(c, boxPath, muted, coverAlpha, width: 1.5)
            guard let ballGrad = gradient else { return }
            let ballAlpha: CGFloat = t < 0.99 ? min(1, t * 4.5) : 0
            let x = snowballStartX * pow(1 - t, 1.2)
            let y = 26 * (1 - t) - 34 * sin(t * .pi)
            let s = 2.05 - 1.38 * pow(t, 0.85)
            c.saveGState()
            c.translateBy(x: x, y: y)
            c.rotate(by: radians(220 * t))
            c.scaleBy(x: s, y: s)
            c.setAlpha(ballAlpha)
            c.saveGState()
            c.addPath(Paths.snowball)
            c.clip()
            c.drawRadialGradient(
                ballGrad, startCenter: CGPoint(x: -2.1, y: -2.5), startRadius: 0,
                endCenter: CGPoint(x: -2.1, y: -2.5), endRadius: 9.5, options: [.drawsAfterEndLocation]
            )
            c.restoreGState()
            circle(c, CGPoint(x: -1.8, y: -2.1), 1.4, .white, 0.9)
            circle(c, CGPoint(x: 2.2, y: 1.8), 0.9, snowballDimple, 0.45)
            c.restoreGState()
            return
        }
        if let ringP = progress(ms, snowballHitMs, 260) {
            let e = easeOut(ringP)
            let r = 11 * (0.45 + 1.2 * e)
            let alpha = 0.92 * (1 - e)
            let ring = CGPath(ellipseIn: CGRect(x: -r, y: -r, width: r * 2, height: r * 2), transform: nil)
            stroke(c, ring, snowballGlow, alpha * 0.5, width: 5)
            stroke(c, ring, .white, alpha * 0.85, width: 2.5)
        }
        for chunk in snowballChunks {
            guard let p = progress(ms, snowballHitMs, chunk.life) else { continue }
            let drag = 1 - pow(1 - p, 2.2)
            let tx = chunk.dx * drag
            let ty = chunk.dy * drag + 16 * p * p
            let s = (chunk.size / 7) * (1 - 0.5 * p)
            let alpha = 1 - p * p
            let path = switch chunk.shape {
            case 0: Paths.chunk0
            case 1: Paths.chunk1
            default: Paths.chunk2
            }
            c.saveGState()
            c.translateBy(x: tx, y: ty)
            c.rotate(by: radians(160 * p))
            c.scaleBy(x: s, y: s)
            fill(c, path, chunk.icy ? snowballIce : .white, alpha)
            c.restoreGState()
        }
        if let frostP = progress(ms, snowballHitMs, 355) {
            let s = kf(frostP, atFrost, frostScale, easeOut)
            let alpha = kf(frostP, atFrost, frostOpacity, easeOut)
            c.saveGState()
            c.scaleBy(x: s, y: s)
            stroke(c, boxPath, snowballGlow, alpha * 0.5, width: 5)
            stroke(c, boxPath, .white, alpha, width: 1.5)
            c.restoreGState()
        }
    }

    // An ink blot spreads from under the box, breathes and fades; drops fly out (Paper). Its hole keeps the box crisp.
    private func blot(_ c: CGContext, _ ms: Double) {
        if let p = progress(ms, 0, 520) {
            let s = kf(p, atBlot, blotScale, easeInk)
            c.saveGState()
            c.rotate(by: radians(kf(p, atBlot, blotTurn, easeInk)))
            c.scaleBy(x: s, y: s)
            clipOut(c, Paths.hole3)
            c.translateBy(x: -20, y: -20)
            fill(c, Paths.blob, brand, kf(p, atBlotOpacity, blotOpacity, easeInk))
            c.restoreGState()
        }
        for d in drops {
            guard let q = progress(ms, d.3, 480) else { continue }
            let k = kf(q, atDrop, dropMove, easeInk)
            let s = 0.3 + (d.2 - 0.3) * k
            circle(c, CGPoint(x: d.0 * k, y: d.1 * k), 2 * s, brand, kf(q, atDrop, dropOpacity, easeInk))
        }
    }

    // Stars twinkle around the box, one after another, in a light tint of the brand (Ann).
    private func sparkle(_ c: CGContext, _ ms: Double) {
        for star in stars {
            guard let p = progress(ms, star.3, 420) else { continue }
            let s = star.2 * kf(p, atTwinkle, twinkleScale, easeInOut) * 1.1
            c.saveGState()
            c.translateBy(x: star.0, y: star.1)
            c.rotate(by: radians(kf(p, atTwinkle, twinkleTurn, easeInOut)))
            c.scaleBy(x: s, y: s)
            fill(c, Paths.star, tint80, kf(p, atTwinkle, twinkleOpacity, easeInOut))
            c.restoreGState()
        }
    }

    // A gust carries sakura petals past the box, left to right, turning (Sakura).
    private func petals(_ c: CGContext, _ ms: Double) {
        for petal in petalsData {
            guard let p = progress(ms, petal.3, 480) else { continue }
            let e = easeWind(p)
            let alpha = kf(p, atPetalOpacity, petalOpacity, easeWind)
            c.saveGState()
            c.translateBy(x: -30 + 64 * e, y: petal.0 + (petal.1 - petal.0) * e)
            c.rotate(by: radians(petal.2 * e))
            fill(c, Paths.petal, tint45, alpha)
            stroke(c, Paths.petalVein, tint75, alpha, width: 0.5)
            c.restoreGState()
        }
    }

    // Mint leaves spin out from the box and drift (Mint).
    private func leaves(_ c: CGContext, _ ms: Double) {
        for leaf in leavesData {
            guard let p = progress(ms, leaf.3, 450) else { continue }
            let alpha = kf(p, atLeafOpacity, leafOpacity, easePuff)
            c.saveGState()
            c.translateBy(
                x: leaf.0 * kf(p, atLeaf, leafX, easePuff),
                y: leaf.1 * kf(p, atLeaf, leafY, easePuff) + kf(p, atLeaf, leafDrop, easePuff)
            )
            c.rotate(by: radians(leaf.2 * kf(p, atLeaf, leafTurn, easePuff)))
            let s = kf(p, atLeaf, leafScale, easePuff) * 1.3
            c.scaleBy(x: s, y: s)
            fill(c, Paths.leaf, tint80, alpha)
            stroke(c, Paths.leafVein, brand, alpha, width: 0.5)
            c.restoreGState()
        }
    }

    // A calm glow of the brand wells up around the box and fades in place (Lavender); its hole keeps the box crisp.
    private func glow(_ c: CGContext, _ ms: Double) {
        guard let p = progress(ms, 0, 520), let gradient else { return }
        c.saveGState()
        clipOut(c, Paths.hole5)
        c.addPath(CGPath(roundedRect: CGRect(x: -26, y: -26, width: 52, height: 52), cornerWidth: 16, cornerHeight: 16, transform: nil))
        c.clip()
        c.setAlpha(kf(p, atGlow, glowOpacity, easeOut))
        c.drawRadialGradient(gradient, startCenter: .zero, startRadius: 0, endCenter: .zero, endRadius: 26, options: [])
        c.restoreGState()
    }

    // A compass dial turns around the box and settles north up with a damped swing (Nordic).
    private func compass(_ c: CGContext, _ ms: Double) {
        guard let p = progress(ms, 0, 540) else { return }
        let alpha = kf(p, atDialOpacity, dialOpacity, easeInk)
        let s = kf(p, atDial, dialScale, easeInk)
        c.saveGState()
        c.rotate(by: radians(kf(p, atDial, dialTurn, easeInk)))
        c.scaleBy(x: s, y: s)
        c.translateBy(x: -20, y: -20)
        stroke(c, CGPath(ellipseIn: CGRect(x: 20 - 17.6, y: 20 - 17.6, width: 35.2, height: 35.2), transform: nil), muted, alpha, width: 1)
        for (i, tick) in dialTicks.enumerated() {
            let line = CGMutablePath()
            line.move(to: CGPoint(x: tick.0, y: tick.1))
            line.addLine(to: CGPoint(x: tick.2, y: tick.3))
            stroke(c, line, i == 0 ? red : muted, alpha, width: i % 3 == 0 ? 1.4 : 0.7)
        }
        stroke(c, Paths.north, red, alpha, width: 0.75, join: .miter)
        c.restoreGState()
    }

    // A milk-foam heart is poured under the box, swells and fades (Espresso); its hole keeps the box crisp.
    private func latte(_ c: CGContext, _ ms: Double) {
        guard let p = progress(ms, 0, 540) else { return }
        let s = kf(p, atLatte, latteScale, easeInk)
        let alpha = kf(p, atLatteOpacity, latteOpacity, easeInk)
        c.saveGState()
        c.scaleBy(x: s, y: s)
        clipOut(c, Paths.hole3)
        c.translateBy(x: -20, y: -20)
        fill(c, Paths.heart, foreground, alpha)
        stroke(c, Paths.heart, brand, alpha, width: 1)
        c.restoreGState()
    }

    // The box fills with golden oil behind a moving wave, sloshes once and settles; then the oil leaves (Olive).
    private func fill(_ c: CGContext, _ ms: Double) {
        guard ms <= 460, let jar = boxPath, let oil = gradient else { return }
        let alpha = kf(ms / 460, atFillOut, fillOut, ease)
        let rise = 12 - 24 * easeRise(min(1, ms / 200))
        let tilt = ms < 160 ? 0 : kf(min(1, (ms - 160) / 300), atTilt, tiltValues, easeInOut)
        let wave = 18 * ms.truncatingRemainder(dividingBy: 250) / 250
        c.saveGState()
        c.translateBy(x: -9, y: -9)
        c.saveGState()
        c.addPath(jar)
        c.clip()
        fill(c, CGPath(rect: CGRect(x: 0, y: 0, width: box, height: box), transform: nil), input, alpha)
        c.translateBy(x: 9, y: 9)
        c.rotate(by: radians(tilt))
        c.translateBy(x: -9, y: -9)
        c.translateBy(x: wave, y: rise)
        c.saveGState()
        c.addPath(Paths.oil)
        c.clip()
        c.setAlpha(alpha)
        c.drawLinearGradient(oil, start: CGPoint(x: 0, y: 7.8), end: CGPoint(x: 0, y: 30), options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
        c.restoreGState()
        stroke(c, Paths.wave, oilShine, alpha * 0.8, width: 0.7)
        c.restoreGState()
        stroke(c, jar, muted, alpha, width: 1.5)
        c.restoreGState()
    }

    // A shooting star streaks past above the box with a glowing tail (Midnight).
    private func meteor(_ c: CGContext, _ ms: Double) {
        guard let p = progress(ms, 0, 420), let tail = gradient, let glow = glowGradient else { return }
        let e = easeStreak(p)
        let alpha = kf(p, atMeteorOpacity, meteorOpacity, easeStreak)
        c.saveGState()
        c.translateBy(x: 52 * e, y: 30 * e)
        c.translateBy(x: -3, y: -26)
        c.rotate(by: radians(30))
        c.translateBy(x: 3, y: 26)
        c.setAlpha(alpha)
        c.saveGState()
        c.addPath(CGPath(roundedRect: CGRect(x: -29, y: -27, width: 26, height: 2), cornerWidth: 1, cornerHeight: 1, transform: nil))
        c.clip()
        c.drawLinearGradient(tail, start: CGPoint(x: -29, y: 0), end: CGPoint(x: -3, y: 0), options: [])
        c.restoreGState()
        let head = CGPoint(x: -4, y: -26)
        c.drawRadialGradient(glow, startCenter: head, startRadius: 0, endCenter: head, endRadius: 8, options: [])
        c.setFillColor(RGBA.white.cgColor)
        c.fillEllipse(in: CGRect(x: head.x - 3, y: head.y - 3, width: 6, height: 6))
        c.restoreGState()
    }

    // A little ghost rises out of the box, sways and fades (Halloween).
    private func ghost(_ c: CGContext, _ ms: Double) {
        guard let p = progress(ms, 0, 540) else { return }
        let alpha = kf(p, atGhostOpacity, ghostOpacity, easeOut)
        let s = kf(p, atGhost, ghostScale, easeOut)
        c.saveGState()
        c.translateBy(x: 0, y: kf(p, atGhost, ghostRise, easeOut))
        c.translateBy(x: 0, y: -2)
        c.rotate(by: radians(kf(p, atGhost, ghostSway, easeOut)))
        c.scaleBy(x: s, y: s)
        c.translateBy(x: 0, y: 2)
        c.translateBy(x: -7, y: -10.75)
        c.scaleBy(x: 0.875, y: 0.875)
        fill(c, Paths.ghost, foreground, alpha)
        stroke(c, Paths.ghost, background, alpha, width: 0.8)
        for eye in [CGRect(x: 4.5, y: 6.4, width: 2.2, height: 3.2), CGRect(x: 9.3, y: 6.4, width: 2.2, height: 3.2),
                    CGRect(x: 6.8, y: 10.4, width: 2.4, height: 3.2)] {
            fill(c, CGPath(ellipseIn: eye, transform: nil), background, alpha)
        }
        c.restoreGState()
    }

    // Fireflies rise from the box, blinking their soft light (Forest): a firefly's own yellow-green, not a theme's.
    private func fireflies(_ c: CGContext, _ ms: Double) {
        guard let glow = glowGradient else { return }
        for fly in firefliesData {
            guard let p = progress(ms, fly.2, 440) else { continue }
            let k = kf(p, atFirefly, fireflyMove, easeOut)
            c.saveGState()
            c.translateBy(x: fly.0 * k, y: fly.1 * k)
            c.setAlpha(kf(p, atFireflyOpacity, fireflyOpacity, easeOut))
            c.drawRadialGradient(glow, startCenter: .zero, startRadius: 0, endCenter: .zero, endRadius: 8, options: [])
            c.setFillColor(firefly.cgColor)
            c.fillEllipse(in: CGRect(x: -2, y: -2, width: 4, height: 4))
            c.restoreGState()
        }
    }

    // The box glitches: cyan and magenta copies jump out to its sides in hard steps and snap back (OLED).
    private func glitch(_ c: CGContext, _ ms: Double) {
        guard let p = progress(ms, 0, 320), let hole = boxPath else { return }
        let cx = kf(p, atGlitch, glitchX, steps)
        let cy = kf(p, atGlitch, glitchY, steps)
        let alpha = kf(p, atGlitch, glitchOpacity, steps)
        c.saveGState()
        clipOut(c, hole)
        fill(c, roundRect(-9 + cx, -9 + cy, box, corner), glitchCyan, alpha)
        fill(c, roundRect(-9 - cx, -9 - cy, box, corner), glitchMagenta, alpha)
        c.restoreGState()
    }

    // MARK: Drawing

    private func fill(_ c: CGContext, _ path: CGPath, _ color: RGBA, _ alpha: CGFloat) {
        c.setFillColor(color.faded(Float(alpha)).cgColor)
        c.addPath(path)
        c.fillPath()
    }

    private func stroke(
        _ c: CGContext, _ path: CGPath, _ color: RGBA, _ alpha: CGFloat, width: CGFloat,
        cap: CGLineCap = .butt, join: CGLineJoin = .miter
    ) {
        c.setStrokeColor(color.faded(Float(alpha)).cgColor)
        c.setLineWidth(width)
        c.setLineCap(cap)
        c.setLineJoin(join)
        c.addPath(path)
        c.strokePath()
    }

    private func circle(_ c: CGContext, _ centre: CGPoint, _ radius: CGFloat, _ color: RGBA, _ alpha: CGFloat) {
        c.setFillColor(color.faded(Float(alpha)).cgColor)
        c.fillEllipse(in: CGRect(x: centre.x - radius, y: centre.y - radius, width: radius * 2, height: radius * 2))
    }

    /// Clips out `hole` (Compose's `ClipOp.Difference`): a large rect and the hole, even-odd.
    private func clipOut(_ c: CGContext, _ hole: CGPath) {
        c.addRect(CGRect(x: -1000, y: -1000, width: 2000, height: 2000))
        c.addPath(hole)
        c.clip(using: .evenOdd)
    }
}

/// A CSS animation's progress at `ms` with its `delay` and `duration` (ms): during the delay its first keyframe shows
/// (`backwards`, 0), after its end it is gone (nil), as every moment ends transparent.
nonisolated func progress(_ ms: Double, _ delay: Double, _ duration: Double) -> Double? {
    let t = ms - delay
    if t > duration { return nil }
    return t <= 0 ? 0 : t / duration
}

/// A property's value at progress `p` over its keyframes (`at`, 0...1) and `values`, each interval eased by `e` as CSS
/// eases between keyframes.
nonisolated func kf(_ p: Double, _ at: [Double], _ values: [Double], _ e: (Double) -> Double) -> CGFloat {
    if p <= at[0] { return values[0] }
    for i in 1..<at.count where p <= at[i] {
        let f = e((p - at[i - 1]) / (at[i] - at[i - 1]))
        return values[i - 1] + (values[i] - values[i - 1]) * f
    }
    return values[values.count - 1]
}

private nonisolated func radians(_ degrees: CGFloat) -> CGFloat { degrees * .pi / 180 }

private nonisolated func roundRect(_ left: CGFloat, _ top: CGFloat, _ side: CGFloat, _ radius: CGFloat) -> CGPath {
    let r = min(radius, side / 2)
    return CGPath(roundedRect: CGRect(x: left, y: top, width: side, height: side), cornerWidth: r, cornerHeight: r, transform: nil)
}

/// Parses a constant of this file; a malformed one is a programmer's error.
private nonisolated func svg(_ d: String) -> CGPath {
    do {
        return try SVGPath.parse(d)
    } catch {
        preconditionFailure("moment path \(d): \(error)")
    }
}

/// The moments' shapes, in the web's SVG units, parsed once. (`nonisolated(unsafe)`: a `CGPath` is immutable.)
private nonisolated enum Paths {
    /// Christmas's hand-packed snowball (14-unit frame) and three organic snow chunks (7-unit frame).
    nonisolated(unsafe) static let snowball = svg(
        "M-5.4,-1.2C-5.8,-4.2-3.1,-6-.2,-5.7 2.9,-5.9 5.5,-3.8 5.7,-.7 6,2.4 4.1,5.3 1,5.6-2.2,6-5.6,3.8-5.4,-1.2Z"
    )
    nonisolated(unsafe) static let chunk0 = svg(
        "M-3,-1.2C-3.2,-3.1-.8,-3.5 1.4,-2.8 3.3,-2.1 3.4,1.1 1.6,2.7-.5,3.5-3.1,2-3,-1.2Z"
    )
    nonisolated(unsafe) static let chunk1 = svg(
        "M-2.6,-2C-.6,-3.4 2.4,-2.6 3,-.2 3.2,2.1 1.1,3.3-1.2,2.6-3.2,1.8-3.5,-.5-2.6,-2Z"
    )
    nonisolated(unsafe) static let chunk2 = svg(
        "M-2.2,-2.4C.2,-3.2 2.8,-1.8 2.6,.8 2.3,2.8-.6,3.1-2.4,1.7-3.3,.5-3.2,-1.6-2.2,-2.4Z"
    )
    /// Paper's blot, in its 40-unit frame.
    nonisolated(unsafe) static let blob = svg(
        "M20 5.5c3.6-.2 4.6 3.4 7.6 3.6 3.2.2 6.4 2.2 5.6 6-.6 2.6 2.4 4.6 1 8.2-1.2 3-4.6 3.2-6.4 6" +
            "-1.8 3-5.4 2.4-8.2 1.4-2.8-1-5.6 1-7.8-2-1.8-2.4-5.2-3.4-4.6-7.4.4-2.8-2-5.2.2-8.4" +
            " 1.6-2.4 4.8-2.2 6.8-4.4 1.6-1.8 3.4-3 5.8-3z"
    )
    /// The hole a blot or a latte heart leaves for the box (19 units, a 3-unit corner), and the glow's (5).
    nonisolated(unsafe) static let hole3 = roundRect(-9.5, -9.5, 19, 3)
    nonisolated(unsafe) static let hole5 = roundRect(-9.5, -9.5, 19, 5)
    nonisolated(unsafe) static let star = svg("M0-4.6C.5-1 1-.5 4.6 0 1 .5.5 1 0 4.6-.5 1-1 .5-4.6 0-1-.5-.5-1 0-4.6z")
    nonisolated(unsafe) static let petal = svg("M0 4.6C-3.4 2.6-3.6-1.6-1.6-4.2-.8-3.4-.4-3.4 0-4.2c.4.8.8.8 1.6 0 2 2.6 1.8 6.8-1.6 8.8z")
    nonisolated(unsafe) static let petalVein = svg("M0 4C-1.6 2.4-1.8.4-1.2-1.6")
    nonisolated(unsafe) static let leaf = svg("M0-4.6C2.6-2.8 3.2.6 1.6 3 1 3.8.4 4.2 0 4.4-.4 4.2-1 3.8-1.6 3-3.2.6-2.6-2.8 0-4.6z")
    nonisolated(unsafe) static let leafVein = svg("M0-3.6V4")
    /// Nordic's "N" over the dial's north tick (the web's bold 5 px letter, as strokes).
    nonisolated(unsafe) static let north = svg("M18.6 1.2V-2.4L21.4 1.2V-2.4")
    /// Espresso's foam heart, in its 40-unit frame.
    nonisolated(unsafe) static let heart = svg("M20 33C6 24 6 11 13.4 9.6 16.6 9 19 11 20 13.4 21 11 23.4 9 26.6 9.6 34 11 34 24 20 33z")
    /// Olive's oil (its wave closed down below the box) and the wave's shine, in the 18-unit box.
    nonisolated(unsafe) static let oil = svg("M-18 9q4.5-2.4 9 0t9 0 9 0 9 0 9 0V30H-18z")
    nonisolated(unsafe) static let wave = svg("M-18 9q4.5-2.4 9 0t9 0 9 0 9 0 9 0")
    /// Halloween's ghost: a sheet with a wavy hem, in its 16 x 20 frame.
    nonisolated(unsafe) static let ghost = svg("M8 1C3.8 1 1.4 4.4 1.4 8.4V19l2.2-1.8 2.2 1.8 2.2-1.8 2.2 1.8 2.2-1.8 2.2 1.8V8.4C14.6 4.4 12.2 1 8 1z")
}

// Easings: the CSS curves of moments.css.
private nonisolated func bezier(_ x1: Double, _ y1: Double, _ x2: Double, _ y2: Double) -> @Sendable (Double) -> Double {
    let curve = UnitCurve.bezier(startControlPoint: UnitPoint(x: x1, y: y1), endControlPoint: UnitPoint(x: x2, y: y2))
    return { curve.value(at: $0) }
}

private nonisolated let ease = bezier(0.25, 0.1, 0.25, 1)
private nonisolated let easeOut = bezier(0, 0, 0.58, 1)
private nonisolated let easeInOut = bezier(0.42, 0, 0.58, 1)
private nonisolated let easePuff = bezier(0.2, 0.7, 0.3, 1)
private nonisolated let easeInk = bezier(0.2, 0.8, 0.3, 1)
private nonisolated let easeWind = bezier(0.3, 0.4, 0.5, 1)
private nonisolated let easeRise = bezier(0.3, 0.6, 0.4, 1)
private nonisolated let easeStreak = bezier(0.3, 0.5, 0.5, 1)
/// `steps(4)` (jump-end) in each keyframe interval.
private nonisolated let steps: @Sendable (Double) -> Double = { $0 >= 1 ? 1 : (($0 * 4).rounded(.down)) / 4 }

// Snowball (Christmas): 185 ms looming flight, powdery radial ring, twelve chunks and a frost rim.
private nonisolated let snowballHitMs = 185.0
private nonisolated let snowballMid = RGBA(0xFFF2_F7FC)
private nonisolated let snowballEdge = RGBA(0xFFC9_DCEB)
private nonisolated let snowballDimple = RGBA(0xFFB7_D0E6)
private nonisolated let snowballIce = RGBA(0xFFDC_EEFF)
private nonisolated let snowballGlow = RGBA(0xFFD2_EBFF)
private nonisolated let atFrost = [0.0, 0.5, 1.0]
private nonisolated let frostScale = [1.04, 1.0, 1.0]
private nonisolated let frostOpacity = [0.9, 0.45, 0.0]
private nonisolated struct SnowballChunk: Sendable {
    let dx, dy, size: CGFloat
    let life: Double
    let shape: Int
    let icy: Bool
}
private nonisolated let snowballChunks: [SnowballChunk] = (0..<12).map { i in
    let a = (2.0 * Double.pi * Double(i)) / 12.0 + Double((i % 3) - 1) * 0.14
    let dist = 17.0 + Double((i * 5) % 4) * 4.5
    return SnowballChunk(
        dx: CGFloat(cos(a) * dist), dy: CGFloat(sin(a) * dist), size: CGFloat(3.8 + Double(i % 3) * 1.3),
        life: 300.0 + Double(i % 4) * 18.0, shape: i % 3, icy: i % 4 == 0
    )
}

// Blot: `tp-blot`, and four drops, each its offset (px), size and delay (ms); `tp-drop`.
private nonisolated let atBlot = [0, 0.22, 0.4, 1]
private nonisolated let blotScale = [0.15, 1.04, 0.97, 1.08]
private nonisolated let blotTurn = [-20, 0, 4, 6.0]
private nonisolated let atBlotOpacity = [0, 0.22, 1]
private nonisolated let blotOpacity = [0.6, 0.45, 0]
private nonisolated let drops: [(CGFloat, CGFloat, CGFloat, Double)] = [(17, -14, 1, 0), (-16, 12, 0.8, 30), (19, 13, 0.7, 15), (-13, -16, 0.6, 45)]
private nonisolated let atDrop = [0, 0.3, 1]
private nonisolated let dropMove = [0, 1, 1.0]
private nonisolated let dropOpacity = [0.75, 0.65, 0]

// Sparkle: six stars, each its place (px from the centre), size and delay (ms); `tp-twinkle`.
private nonisolated let stars: [(CGFloat, CGFloat, CGFloat, Double)] = [
    (-12, -12, 1, 0), (20, -10, 0.8, 36), (24, 16, 1.1, 18), (-8, 22, 0.7, 66), (-18, 6, 0.9, 90), (8, -20, 0.6, 54),
]
private nonisolated let atTwinkle = [0, 0.4, 1]
private nonisolated let twinkleScale = [0, 1, 0.0]
private nonisolated let twinkleTurn = [0, 45, 90.0]
private nonisolated let twinkleOpacity = [0, 1, 0.0]

// Petals: five, each its start and end height (px), turn (deg) and delay (ms); `tp-petal-wind`.
private nonisolated let petalsData: [(CGFloat, CGFloat, CGFloat, Double)] = [
    (-6, -14, 200, 0), (2, -4, -160, 40), (-2, 8, 240, 80), (6, 2, -200, 30), (-10, -2, 180, 110),
]
private nonisolated let atPetalOpacity = [0, 0.2, 0.8, 1]
private nonisolated let petalOpacity = [0, 1, 1, 0.0]

// Leaves: four, each its offset (px), turn (deg) and delay (ms); `tp-leaf`.
private nonisolated let leavesData: [(CGFloat, CGFloat, CGFloat, Double)] = [
    (-20, -14, -120, 0), (18, -16, 130, 30), (20, 14, 220, 60), (-16, 16, -200, 90),
]
private nonisolated let atLeaf = [0, 0.5, 1]
private nonisolated let leafX = [0, 1, 1.25]
private nonisolated let leafY = [0, 1, 1.0]
private nonisolated let leafDrop = [0, 0, 8.0]
private nonisolated let leafTurn = [0, 1, 1.6]
private nonisolated let leafScale = [0.3, 1, 0.9]
private nonisolated let atLeafOpacity = [0, 0.15, 1]
private nonisolated let leafOpacity = [0, 1, 0.0]

// Glow: `tp-glow`.
private nonisolated let atGlow = [0, 0.3, 1]
private nonisolated let glowOpacity = [0, 1, 0.0]

// Compass: `tp-dial`; the twelve ticks of the 40-unit dial (north first, every third cardinal).
private nonisolated let atDial = [0, 0.3, 0.45, 0.6, 1]
private nonisolated let dialTurn = [-120, 8, -3, 0, 0.0]
private nonisolated let dialScale = [0.7, 1, 1, 1, 1.05]
private nonisolated let atDialOpacity = [0, 0.3, 0.8, 1]
private nonisolated let dialOpacity = [0, 1, 1, 0.0]
private nonisolated let dialTicks: [(CGFloat, CGFloat, CGFloat, CGFloat)] = [
    (20, 3, 20, 6.4), (28.5, 5.28, 27.5, 7.01), (34.72, 11.5, 32.99, 12.5),
    (37, 20, 33.6, 20), (34.72, 28.5, 32.99, 27.5), (28.5, 34.72, 27.5, 32.99),
    (20, 37, 20, 33.6), (11.5, 34.72, 12.5, 32.99), (5.28, 28.5, 7.01, 27.5),
    (3, 20, 6.4, 20), (5.28, 11.5, 7.01, 12.5), (11.5, 5.28, 12.5, 7.01),
]

// Latte: `tp-latte`.
private nonisolated let atLatte = [0, 0.35, 0.55, 1]
private nonisolated let latteScale = [0.2, 1.05, 0.98, 1.08]
private nonisolated let atLatteOpacity = [0, 0.35, 1]
private nonisolated let latteOpacity = [0.95, 0.95, 0]

// Fill: the oil's own gold (not a theme's colour) and `tp-fill-out`, `tp-fill-tilt`.
private nonisolated let oilTop = RGBA(0xFFF6_DD90)
private nonisolated let oilBottom = RGBA(0xFFBA_9232)
private nonisolated let oilShine = RGBA(0xFFFE_F2C5)
private nonisolated let atFillOut = [0, 0.72, 1]
private nonisolated let fillOut = [1, 1, 0.0]
private nonisolated let atTilt = [0, 0.3, 0.65, 1]
private nonisolated let tiltValues = [0, 8, -5, 0.0]

// Meteor: `tp-meteor`.
private nonisolated let atMeteorOpacity = [0, 0.15, 0.75, 1]
private nonisolated let meteorOpacity = [0, 1, 1, 0.0]

// Ghost: `tp-ghost`.
private nonisolated let atGhost = [0, 0.25, 0.5, 0.75, 1]
private nonisolated let ghostRise = [6, -10, -16, -20, -26.0]
private nonisolated let ghostSway = [0, -6, 6, -4, 0.0]
private nonisolated let ghostScale = [0.5, 1, 1, 1, 1]
private nonisolated let atGhostOpacity = [0, 0.25, 0.75, 1]
private nonisolated let ghostOpacity = [0, 0.95, 0.85, 0]

// Fireflies: six, each where it drifts to (px) and its delay (ms); `tp-firefly`; a firefly's own light.
private nonisolated let firefliesData: [(CGFloat, CGFloat, Double)] = [
    (-12, -24, 0), (6, -30, 50), (14, -18, 90), (-4, -34, 130), (-16, -12, 70), (10, -8, 110),
]
private nonisolated let atFirefly = [0, 0.7, 1]
private nonisolated let fireflyMove = [0, 0.8, 1]
private nonisolated let atFireflyOpacity = [0, 0.25, 0.5, 0.7, 1]
private nonisolated let fireflyOpacity = [0, 1, 0.4, 1, 0.0]
private nonisolated let firefly = RGBA(0xFFE8_FF71)
private nonisolated let fireflyGlow = RGBA(0xCCC3_F260)

// Glitch: `tp-glitch-c` (the magenta copy mirrors it), a glitch's own cyan and magenta.
private nonisolated let atGlitch = [0, 0.5, 1]
private nonisolated let glitchX = [-3, 2, 0.0]
private nonisolated let glitchY = [1, -1, 0.0]
private nonisolated let glitchOpacity = [0.9, 0.8, 0]
private nonisolated let glitchCyan = RGBA(0xFF48_D7FE)
private nonisolated let glitchMagenta = RGBA(0xFFFB_48CE)
