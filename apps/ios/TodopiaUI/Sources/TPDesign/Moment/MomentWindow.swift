// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/moment/MomentLayer.kt (the web's fixed layer on `<body>`,
// `moments.ts`): the themes' completion moments drawn over everything a scene shows.
import QuartzCore
import UIKit

/// The moments over a scene: a window of its own above the app's (a sheet, a card or a list that clips its content does
/// not cut them, and a moment outlives its row — a done task leaves its list). It takes no touch, never becomes key and
/// is hidden while nothing plays; frames run only while a moment plays. The shell installs one per scene
/// (``install(in:)``); a checkbox (``Checkbox``) or a calendar card hands its moment to it with ``play(_:in:from:corner:colors:)``.
public final class MomentWindow: UIWindow {
    private let canvas = MomentCanvas()

    /// The scene's moment window, made on its first call. The caller keeps it (the scene delegate): a scene holds its
    /// windows weakly, so a window nobody keeps is gone at once and no moment ever shows.
    public static func install(in scene: UIWindowScene) -> MomentWindow {
        if let existing = window(of: scene) { return existing }
        let window = MomentWindow(windowScene: scene)
        window.windowLevel = .normal + 1
        window.isUserInteractionEnabled = false
        window.backgroundColor = .clear
        window.canvas.frame = window.bounds
        window.canvas.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        window.addSubview(window.canvas)
        window.canvas.onIdle = { [weak window] in window?.isHidden = true }
        window.isHidden = true
        return window
    }

    private static var snowballParity = true

    /// Plays the theme's `moment` centred on `rect` (a checkbox's box, in `view`'s coordinates) in the moment window of
    /// `view`'s scene; nothing without one, for ``ThemeMoment/rays`` (the checkbox's own) or under Reduce Motion.
    public static func play(_ moment: ThemeMoment, in rect: CGRect, from view: UIView, corner: CGFloat, colors: DopeColors) {
        guard moment != .rays, !UIAccessibility.isReduceMotionEnabled,
              let source = view.window, let scene = source.windowScene, let target = window(of: scene)
        else { return }
        let startX: CGFloat = moment == .snowball ? (snowballParity ? -24 : 22) : -24
        if moment == .snowball { snowballParity.toggle() }
        let centre = view.convert(CGPoint(x: rect.midX, y: rect.midY), to: target.canvas)
        target.isHidden = false
        target.canvas.play(
            MomentRun(moment: moment, side: rect.width, corner: corner, colors: colors, snowballStartX: startX),
            at: centre
        )
    }

    /// How many moments play in `scene` now (tests).
    public static func playing(in scene: UIWindowScene) -> Int { window(of: scene)?.canvas.playing ?? 0 }

    private static func window(of scene: UIWindowScene) -> MomentWindow? {
        scene.windows.lazy.compactMap { $0 as? MomentWindow }.first
    }

    override public var canBecomeKey: Bool { false }

    override public func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? { nil }
}

/// The moments playing in a moment window: a fixed pool of runs, drawn by one view while any plays.
final class MomentCanvas: UIView {
    private static let maxRuns = 8

    private struct Live {
        let run: MomentRun
        let centre: CGPoint
        /// The first frame's time (s), or nil before it.
        var start: CFTimeInterval?
    }

    private var runs: [Live] = []
    private var link: CADisplayLink?
    var onIdle: (() -> Void)?

    var playing: Int { runs.count }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        backgroundColor = .clear
        isUserInteractionEnabled = false
        contentMode = .redraw
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    func play(_ run: MomentRun, at centre: CGPoint) {
        // A burst of completions never grows the pool: the oldest goes.
        if runs.count >= Self.maxRuns { runs.removeFirst() }
        runs.append(Live(run: run, centre: centre))
        if link == nil {
            let link = CADisplayLink(target: self, selector: #selector(tick))
            link.add(to: .main, forMode: .common)
            self.link = link
        }
        setNeedsDisplay()
    }

    @objc private func tick(_ link: CADisplayLink) {
        advance(to: link.targetTimestamp)
    }

    /// Advances to the frame at `now` (s): a run starts on its first frame and ends ``momentMilliseconds`` later.
    func advance(to now: CFTimeInterval) {
        for i in runs.indices where runs[i].start == nil { runs[i].start = now }
        runs.removeAll { now - ($0.start ?? now) > momentMilliseconds / 1000 }
        frameTime = now
        setNeedsDisplay()
        if runs.isEmpty {
            link?.invalidate()
            link = nil
            onIdle?()
        }
    }

    private var frameTime: CFTimeInterval = 0

    override func draw(_ rect: CGRect) {
        guard let c = UIGraphicsGetCurrentContext() else { return }
        for live in runs {
            let ms = live.start.map { (frameTime - $0) * 1000 } ?? 0
            c.saveGState()
            c.translateBy(x: live.centre.x, y: live.centre.y)
            live.run.draw(c, ms: ms)
            c.restoreGState()
        }
    }
}
