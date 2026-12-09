// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/Checkbox.kt (web/src/lib/ui/Checkbox.svelte)
import SwiftUI

/// What a checked box shows: the check (done) or the cross (won't do, which never plays the completion moment).
public enum CheckMark: Sendable {
    case check, cross
}

/// A task's checkbox. Controlled: it always shows `checked`, so a refused change snaps back. `priority` colours the
/// unchecked border (High red, Medium amber, Low blue, None muted) and nothing else: semantics are the same for every
/// priority. A checked box is the primary fill with a check; with `mark` = `.cross` (won't do) it keeps its resting
/// surface and shows a muted cross, announced as "Won't do".
///
/// The completion moment plays on the rising edge of `checked` of a mounted box (never on one that mounts checked) and
/// on the rising edge of `celebrate` (a repeating series' occurrence: the box shows checked for the moment, then
/// unchecked): the check draws in 150 ms, the box springs, eight rays tinted with the priority and the brand burst; at
/// most ``completeMilliseconds``. A theme with a moment of its own (``ThemeID/moment``, the web's `--moment`: Christmas's
/// snow, Paper's blot ...) draws the check only and hands its moment to the scene's ``MomentWindow``, over the page.
/// Under Reduce Motion the box holds its checked look for the same time without any of it. `label` is the accessible name; the touch target is 44 pt around the `boxSize` box. `overPhoto` draws it with the
/// colours of a control on a cover photo (``DopeColors/overPhoto()``).
public struct Checkbox: View {
    /// The checkbox's own moment's length: the burst's last ray ends within it, and a series' occurrence shows checked
    /// for it. A theme's moment over the page lives ``momentMilliseconds``.
    public static let completeMilliseconds = 340

    public let checked: Bool
    public let label: String
    public let priority: Priority
    public let mark: CheckMark
    public let celebrate: Bool
    public let boxSize: CGFloat
    public let overPhoto: Bool
    public let onChange: (Bool) -> Void

    public init(
        checked: Bool, label: String, priority: Priority = .none, mark: CheckMark = .check, celebrate: Bool = false,
        boxSize: CGFloat = 18, overPhoto: Bool = false, onChange: @escaping (Bool) -> Void
    ) {
        self.checked = checked
        self.label = label
        self.priority = priority
        self.mark = mark
        self.celebrate = celebrate
        self.boxSize = boxSize
        self.overPhoto = overPhoto
        self.onChange = onChange
    }

    @Environment(\.dope) private var dope
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The moment's clock in milliseconds; negative at rest.
    @State private var moment = -1.0
    /// A series' occurrence completing: the box shows checked for the moment while `checked` stays false.
    @State private var flashing = false
    @State private var run = Run(id: 0, active: false)

    private struct Run: Equatable {
        let id: Int
        let active: Bool
    }

    public var body: some View {
        let colors = overPhoto ? dope.onPhoto : dope.colors
        let cross = mark == .cross
        let shown = checked || flashing
        let motion = DopeMotion(reduceMotion: reduceMotion)
        let tone = colors.priorityTone(priority)
        let border: RGBA = shown ? (cross ? colors.mutedForeground : colors.primary) : tone
        let target = max(boxSize, DopeMetrics.touchTarget)
        let themeMoment = dope.theme.moment
        let themed = themeMoment != .rays
        Button {
            onChange(!checked)
        } label: {
            CheckboxFace(
                momentMs: moment, shown: shown, cross: cross,
                fill: shown && !cross ? colors.primary : colors.input, border: border,
                checkInk: colors.primaryForeground, crossInk: colors.mutedForeground,
                rayEven: priority == .none ? colors.primary : tone, rayOdd: colors.brand,
                radius: dope.shapes.radiusCheck, side: boxSize, themeMoment: themeMoment
            )
            .overlay {
                // The theme's moment starts at the box: a probe placed for one run finds it in its window.
                if run.active, themed, motion.enabled {
                    MomentProbe(
                        moment: dope.theme.moment, corner: DopeShapes.clamped(dope.shapes.radiusCheck, side: boxSize),
                        colors: dope.colors
                    )
                    .frame(width: boxSize, height: boxSize)
                    .id(run.id)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
                }
            }
            .animation(motion.fast, value: shown)
            .frame(width: target, height: target)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: label))
        .accessibilityAddTraits(.isToggle)
        .accessibilityValue(cross && checked ? Text("Won't do") : Text(verbatim: checked ? "1" : "0"))
        .onChange(of: checked) { old, new in
            // Any new input ends a moment under way; a rising edge starts one.
            if new && !old && !cross { start() } else { stop() }
        }
        .onChange(of: celebrate) { old, new in
            if new && !old && !cross { start() } else if !new { stop() }
        }
        .onChange(of: mark) { _, _ in stop() }
        .task(id: run.id) { await play(run.active, motion: motion) }
    }

    private func start() {
        flashing = !checked
        run = Run(id: run.id + 1, active: true)
    }

    private func stop() {
        guard run.active else { return }
        run = Run(id: run.id + 1, active: false)
    }

    /// Runs the moment (or only holds the checked look under Reduce Motion) and returns the box to rest.
    private func play(_ active: Bool, motion: DopeMotion) async {
        guard active else {
            rest()
            return
        }
        var transaction = Transaction()
        transaction.disablesAnimations = true
        withTransaction(transaction) { moment = 0 }
        let totalMs = dope.theme.moment == .snowball ? momentMilliseconds : CheckboxMotion.totalMilliseconds
        if motion.enabled {
            withAnimation(.linear(duration: totalMs / 1000)) {
                moment = totalMs
            }
        }
        // A cancelled run (a new input) leaves the box to the next run or to `stop`'s rest.
        do {
            try await Task.sleep(for: .milliseconds(Int(totalMs)))
        } catch {
            return
        }
        rest()
    }

    private func rest() {
        var transaction = Transaction()
        transaction.disablesAnimations = true
        withTransaction(transaction) {
            moment = -1
            flashing = false
        }
    }
}

/// The box, its mark and its rays at one instant of the moment; `momentMs` is what a completion animates.
private struct CheckboxFace: View, Animatable {
    var momentMs: Double
    let shown: Bool
    let cross: Bool
    let fill: RGBA
    let border: RGBA
    let checkInk: RGBA
    let crossInk: RGBA
    let rayEven: RGBA
    let rayOdd: RGBA
    let radius: CGFloat
    let side: CGFloat
    /// A theme's moment plays over the page instead of the rays and the spring (snowball adds its own inward press).
    let themeMoment: ThemeMoment

    var animatableData: Double {
        get { momentMs }
        set { momentMs = newValue }
    }

    var body: some View {
        let corner = DopeShapes.clamped(radius, side: side)
        let themed = themeMoment != .rays
        let burst = themed ? 0 : CheckboxMotion.burst(at: momentMs)
        let drawProgress = themeMoment == .snowball ? CheckboxMotion.snowballDraw(at: momentMs) : CheckboxMotion.draw(at: momentMs)
        let scale = switch themeMoment {
        case .rays: CheckboxMotion.spring(at: momentMs)
        case .snowball: CheckboxMotion.snowballSpring(at: momentMs)
        default: 1.0
        }
        let box = RoundedRectangle(cornerRadius: corner)
        ZStack {
            box.fill(fill.color)
            // The border sits inside the box, a twelfth of its side wide.
            box.strokeBorder(border.color, lineWidth: side / 12)
            if shown {
                MarkShape(
                    points: cross ? CheckMarkGeometry.crossPoints : CheckMarkGeometry.checkPoints,
                    progress: cross ? 1 : drawProgress, continuous: !cross
                )
                .stroke(
                    (cross ? crossInk : checkInk).color,
                    style: StrokeStyle(lineWidth: side / 12, lineCap: .round, lineJoin: .round)
                )
                .transition(.identity)
            }
            if burst > 0 {
                RaysShape(progress: burst, odd: false)
                    .stroke(rayEven.faded(Float(1 - burst)).color, style: RaysShape.style(side: side, progress: burst))
                RaysShape(progress: burst, odd: true)
                    .stroke(rayOdd.faded(Float(1 - burst)).color, style: RaysShape.style(side: side, progress: burst))
            }
        }
        .frame(width: side, height: side)
        .scaleEffect(scale)
    }
}

/// A box-sized view placed for one run of a themed moment: once it is in a window with its size, it hands the moment to
/// the scene's ``MomentWindow`` at its own frame.
private struct MomentProbe: UIViewRepresentable {
    let moment: ThemeMoment
    let corner: CGFloat
    let colors: DopeColors

    func makeUIView(context: Context) -> ProbeView {
        let view = ProbeView()
        view.isUserInteractionEnabled = false
        view.fire = { [moment, corner, colors] probe in
            MomentWindow.play(moment, in: probe.bounds, from: probe, corner: corner, colors: colors)
        }
        return view
    }

    func updateUIView(_ uiView: ProbeView, context: Context) {}

    final class ProbeView: UIView {
        var fire: ((UIView) -> Void)?

        override func layoutSubviews() {
            super.layoutSubviews()
            guard window != nil, bounds.width > 0, let fire else { return }
            self.fire = nil
            fire(self)
        }
    }
}

/// A polyline of 24-unit `points` inset a sixth of the box (the web's mark), drawn up to `progress` of its length.
struct MarkShape: Shape {
    let points: [CGFloat]
    var progress: Double
    let continuous: Bool

    nonisolated var animatableData: Double {
        get { progress }
        set { progress = newValue }
    }

    nonisolated func path(in rect: CGRect) -> Path {
        let side = min(rect.width, rect.height)
        let unit = side * 2 / 3 / CheckMarkGeometry.units
        let origin = CGPoint(x: rect.midX - side / 2 + side / 6, y: rect.midY - side / 2 + side / 6)
        func point(_ index: Int) -> CGPoint {
            CGPoint(x: origin.x + points[index] * unit, y: origin.y + points[index + 1] * unit)
        }
        var path = Path()
        if continuous {
            // One polyline: each segment drawn up to its share of `progress` of the whole length.
            for segment in 0..<(points.count / 2 - 1) {
                let share = CheckMarkGeometry.segmentShare(points: points, progress: progress, segment: segment)
                if share <= 0 { break }
                let a = point(segment * 2)
                let b = point(segment * 2 + 2)
                if segment == 0 { path.move(to: a) }
                path.addLine(to: CGPoint(x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share))
            }
        } else {
            var index = 0
            while index + 3 < points.count {
                path.move(to: point(index))
                path.addLine(to: point(index + 2))
                index += 4
            }
        }
        return path
    }
}

/// Four of the burst's eight rays (the even or the odd ones) around the box's centre; `progress` runs 0...1 and each ray
/// travels out and shortens.
struct RaysShape: Shape {
    var progress: Double
    let odd: Bool

    nonisolated var animatableData: Double {
        get { progress }
        set { progress = newValue }
    }

    /// The stroke: 2 units on an 18-unit box.
    nonisolated static func style(side: CGFloat, progress: Double) -> StrokeStyle {
        StrokeStyle(lineWidth: 2 * side / 18, lineCap: .round)
    }

    nonisolated func path(in rect: CGRect) -> Path {
        let k = min(rect.width, rect.height) / 18
        let distance = (10 + 11 * progress) * k
        let length = 6 * (1 - 0.8 * progress) * k
        let centre = CGPoint(x: rect.midX, y: rect.midY)
        var path = Path()
        for index in 0..<CheckboxMotion.rayCount where (index % 2 == 1) == odd {
            let angle = (CheckboxMotion.rayFirstAngle + CheckboxMotion.rayStep * Double(index)) * .pi / 180
            let direction = CGPoint(x: sin(angle), y: -cos(angle))
            let middle = CGPoint(x: centre.x + direction.x * distance, y: centre.y + direction.y * distance)
            let half = length / 2
            path.move(to: CGPoint(x: middle.x - direction.x * half, y: middle.y - direction.y * half))
            path.addLine(to: CGPoint(x: middle.x + direction.x * half, y: middle.y + direction.y * half))
        }
        return path
    }
}
