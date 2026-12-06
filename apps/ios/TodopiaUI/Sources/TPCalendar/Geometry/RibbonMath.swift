// Port of apps/android/feature/calendar/src/main/kotlin/com/todopia/feature/calendar/ribbon/RibbonMath.kt. The
// ribbon's touch arithmetic, pure: where a fling comes to rest (a page of the days shown: a day in Day, the N days in
// N days, a week from its start in Week; spec §8.2's snap to a span), the time axis zoomed around a focal point (web
// zoom.svelte.ts: the focal minute stays under the fingers), the vertical scroll's limits and the days and minutes a
// scroll offset shows. Every function returns a value type: they run per frame.
public import TPCore
public import TPModel

/// A release slower than this (points per second) settles on the nearest edge instead of turning a page.
nonisolated public let pageFlingVelocity = 400.0

/// Less than this past a day edge (points) is still that edge: an animation's float steps stop a fraction short.
nonisolated let edgePoints = 0.5

nonisolated private let epsilon = 1e-6

nonisolated extension RibbonGeometry {
    /// Where a horizontal scroll at `current` (canvas points) comes to rest after a release with `velocity` (points per
    /// second, positive scrolls forward), on the page edges `anchorDay + k * pageDays`: a flick turns to the next page
    /// edge in its direction, however fast; a slow release rests on the nearest page edge, or, with `slowToDay`, on the
    /// nearest day edge. Day turns a day, Week a week (anchored on its start), N days the days shown (anchored on the
    /// day the ribbon last rested on, `slowToDay`: a drag still moves it by single days).
    public func restingScroll(
        _ current: Double,
        velocity: Double,
        anchorDay: EpochDay,
        pageDays: Int,
        slowToDay: Bool = false
    ) -> Double {
        let anchor = xOfDay(anchorDay)
        let step = Double(pageDays) * colW
        let page = (current - anchor) / step
        let k: Double
        if velocity > pageFlingVelocity {
            k = (page + epsilon).rounded(.down) + 1
        } else if velocity < -pageFlingVelocity {
            k = (page - epsilon).rounded(.up) - 1
        } else if slowToDay {
            return anchor + ((current - anchor) / colW + 0.5).rounded(.down) * colW
        } else {
            k = (page + 0.5).rounded(.down)
        }
        return anchor + k * step
    }

    /// The left visible day at `scrollLeft`.
    public func leftDay(_ scrollLeft: Double) -> EpochDay { dayAtX(scrollLeft + edgePoints) }

    /// The last day the viewport shows at `scrollLeft`, partially visible ones included.
    public func rightDay(_ scrollLeft: Double) -> EpochDay {
        firstDay + Int(((scrollLeft + viewportW - edgePoints) / colW).rounded(.up)) - 1
    }

    /// The scroll offset that shows `day` at the left edge, held within the canvas.
    public func scrollOf(_ day: EpochDay) -> Double { clampScrollLeft(xOfDay(day)) }

    /// `x` held within the canvas.
    public func clampScrollLeft(_ x: Double) -> Double { min(max(x, 0), max(0, canvasWidth - viewportW)) }
}

/// The vertical scroll that keeps the minute under `focalY` (points from the grid's visible top) still when the scale
/// goes from `oldScale` to `newScale` (points per minute).
nonisolated public func zoomedScroll(_ scrollY: Double, focalY: Double, oldScale: Double, newScale: Double) -> Double {
    (scrollY + focalY) / oldScale * newScale - focalY
}

/// `y` held within a content of `contentH` points in a viewport of `viewportH` points.
nonisolated public func clampScrollY(_ y: Double, contentH: Double, viewportH: Double) -> Double {
    min(max(y, 0), max(0, contentH - viewportH))
}

/// The scroll that puts wall `minute` at a third of the viewport's height (the web's first show of now), on `axis` (a
/// minute inside a collapsed night: its place on the strip, so the strip sits at a third).
nonisolated public func scrollForNow(_ minute: Int, scale: Double, viewportH: Double, axis: TimeAxis = .identity) -> Double {
    axis.yAt(Double(minute), px: scale) - viewportH / 3
}

/// The minutes worth mounting for a viewport (`composedMinutes`): `from` ... `to`, whole buckets.
nonisolated public struct MinuteWindow: Sendable, Hashable {
    public var from: Int
    public var to: Int

    /// Whether `[start, end)` minutes meet the window.
    public func meets(_ start: Int, _ end: Int) -> Bool { end >= from && start <= to }
}

nonisolated private let maxMinute = 1440 + 120

/// The minutes worth mounting for a viewport at `scrollY` of `viewportH` points: the visible minutes and `margin`
/// viewports above and below (Kotlin: one), widened to whole `bucket` buckets so the set changes only when a bucket is
/// crossed.
nonisolated public func composedMinutes(
    scrollY: Double,
    viewportH: Double,
    scale: Double,
    bucket: Int = 120,
    margin: Double = 1,
    axis: TimeAxis = .identity
) -> MinuteWindow {
    let topY = scrollY - margin * viewportH
    let bottomY = scrollY + (1 + margin) * viewportH
    let top = axis.isIdentity ? topY / scale : (topY <= 0 ? topY / scale : axis.minuteAt(topY, px: scale).minute)
    let bottom = axis.isIdentity ? bottomY / scale : axis.minuteAt(bottomY, px: scale).minute + max(0, bottomY - axis.dayHeight(px: scale)) / scale
    let b = Double(bucket)
    let from = Int((top / b).rounded(.down)) * bucket
    let to = Int((bottom / b).rounded(.up)) * bucket
    return MinuteWindow(from: min(max(from, 0), maxMinute), to: min(max(to, 0), maxMinute))
}

/// The absolute distance in points between two offsets (for "did the pointer move").
nonisolated public func distance(_ dx: Double, _ dy: Double) -> Double { abs(dx) + abs(dy) }
