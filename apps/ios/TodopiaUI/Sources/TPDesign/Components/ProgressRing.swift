// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/ProgressRing.kt (web/src/lib/ui/ProgressRing.svelte)
import SwiftUI

/// A progress ring: the share `done` / `total`, clockwise from 12 o'clock. All done is closed: filled with the highlight
/// and a check. A rounded square whose corner is half the theme's control corner: a circle under a pill theme, a small
/// square under a square one. Closing it while mounted pops it once and calls `onClose`; a ring that mounts closed
/// shows it still. `label` is its accessible name; the progress is its value. `overPhoto` draws it with the colours of a
/// control on a cover photo.
public struct ProgressRing: View {
    public let done: Int
    public let total: Int
    public let label: String
    public let size: CGFloat
    public let overPhoto: Bool
    public let onClose: (() -> Void)?

    public init(
        done: Int, total: Int, label: String, size: CGFloat = 14, overPhoto: Bool = false,
        onClose: (() -> Void)? = nil
    ) {
        self.done = done
        self.total = total
        self.label = label
        self.size = size
        self.overPhoto = overPhoto
        self.onClose = onClose
    }

    @Environment(\.dope) private var dope
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var pops = 0

    static let popScale = 1.35

    /// The share done, 0...1 (nothing done for an empty ring).
    static func share(done: Int, total: Int) -> Double {
        total <= 0 ? 0 : min(1, max(0, Double(done) / Double(total)))
    }

    public var body: some View {
        let colors = overPhoto ? dope.onPhoto : dope.colors
        let closed = total > 0 && done == total
        let share = Self.share(done: done, total: total)
        let motion = DopeMotion(reduceMotion: reduceMotion)
        // Half the theme's control corner, in the 14-unit box (at most half the ring's side: a circle).
        let radius = min(dope.shapes.radiusControl / size * RingGeometry.units / 2, RingGeometry.side / 2)
        let scale = size / RingGeometry.units
        let ring = RingOutline(radius: radius)
        ZStack {
            ring.fill(colors.brand.color).opacity(closed ? 1 : 0)
            ring.stroke(colors.border.color, lineWidth: RingGeometry.stroke * scale)
            ring.trim(from: 0, to: share)
                .stroke(colors.brand.color, style: StrokeStyle(lineWidth: RingGeometry.stroke * scale, lineCap: .round))
                .animation(motion.spec(seconds: 0.4), value: share)
            RingCheck()
                .stroke(
                    colors.brandForeground.color,
                    style: StrokeStyle(lineWidth: RingGeometry.checkStroke * scale, lineCap: .round, lineJoin: .round)
                )
                .opacity(closed ? 1 : 0)
        }
        .animation(motion.base, value: closed)
        .frame(width: size, height: size)
        .keyframeAnimator(initialValue: 1.0, trigger: pops) { content, scale in
            content.scaleEffect(scale)
        } keyframes: { _ in
            // 280 ms: up to 1.35 at 45 %, then back.
            KeyframeTrack {
                CubicKeyframe(Self.popScale, duration: 0.28 * 0.45)
                CubicKeyframe(1, duration: 0.28 * 0.55)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: label))
        .accessibilityValue(Text(share, format: .percent.precision(.fractionLength(0))))
        .onChange(of: closed) { old, new in
            guard new && !old else { return }
            onClose?()
            if motion.enabled { pops += 1 }
        }
    }
}

/// The ring's geometry on its 14-unit box.
nonisolated enum RingGeometry {
    static let units: CGFloat = 14
    static let inset: CGFloat = 1.5
    static let side: CGFloat = 11
    static let stroke: CGFloat = 1.75
    static let checkStroke: CGFloat = 1.6
}

/// The ring's outline from 12 o'clock (the top edge after the top-left corner), clockwise, in the 14-unit box scaled
/// into the rect.
struct RingOutline: Shape {
    let radius: CGFloat

    nonisolated func path(in rect: CGRect) -> Path {
        let unit = RingGeometry.units
        let left = RingGeometry.inset
        let top = RingGeometry.inset
        let right = RingGeometry.inset + RingGeometry.side
        let bottom = RingGeometry.inset + RingGeometry.side
        var path = Path()
        path.move(to: CGPoint(x: left + radius, y: top))
        path.addArc(tangent1End: CGPoint(x: right, y: top), tangent2End: CGPoint(x: right, y: bottom), radius: radius)
        path.addArc(tangent1End: CGPoint(x: right, y: bottom), tangent2End: CGPoint(x: left, y: bottom), radius: radius)
        path.addArc(tangent1End: CGPoint(x: left, y: bottom), tangent2End: CGPoint(x: left, y: top), radius: radius)
        path.addArc(tangent1End: CGPoint(x: left, y: top), tangent2End: CGPoint(x: right, y: top), radius: radius)
        path.closeSubpath()
        return path.applying(
            CGAffineTransform(translationX: rect.minX, y: rect.minY)
                .scaledBy(x: rect.width / unit, y: rect.height / unit)
        )
    }
}

/// The check inside a closed ring, in the 14-unit box scaled into the rect.
struct RingCheck: Shape {
    nonisolated func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: 4.4, y: 7.2))
        path.addLine(to: CGPoint(x: 6.3, y: 9))
        path.addLine(to: CGPoint(x: 9.7, y: 5.3))
        return path.applying(
            CGAffineTransform(translationX: rect.minX, y: rect.minY)
                .scaledBy(x: rect.width / RingGeometry.units, y: rect.height / RingGeometry.units)
        )
    }
}
