// Ports of apps/android/ui/src/test/kotlin/com/todopia/ui/CheckMarkTest.kt, CheckboxTest.kt, ControlsTest.kt and
// ProgressRingTest.kt. Compose's semantics tests become pure tests of the geometry and the moment's curves, and
// renders of the views into bitmaps (which differ when the states do).
import SwiftUI
import Testing
import UIKit

@testable import TPDesign

// MARK: The check's drawing (CheckMarkTest)

struct CheckMarkGeometryTests {
    private static let points = CheckMarkGeometry.checkPoints
    private let segments = CheckMarkGeometry.checkPoints.count / 2 - 1

    @Test func theFinishedCheckDrawsBothStrokesWhole() {
        for segment in 0..<segments {
            #expect(abs(CheckMarkGeometry.segmentShare(points: Self.points, progress: 1, segment: segment) - 1) < 1e-4)
        }
    }

    @Test func theCheckDrawsItsFirstStrokeBeforeItsSecond() {
        for segment in 0..<segments {
            #expect(CheckMarkGeometry.segmentShare(points: Self.points, progress: 0, segment: segment) == 0)
        }
        let first = CheckMarkGeometry.segmentShare(points: Self.points, progress: 0.5, segment: 0)
        #expect(first > 0 && first < 1, "half way, the first stroke is under way (\(first))")
        #expect(CheckMarkGeometry.segmentShare(points: Self.points, progress: 0.5, segment: 1) == 0)
    }

    @Test func theDrawnLengthGrowsWithTheProgress() {
        var last: CGFloat = -1
        for step in 0...20 {
            let progress = CGFloat(step) / 20
            let drawn = (0..<segments).reduce(0) {
                $0 + CheckMarkGeometry.segmentShare(points: Self.points, progress: progress, segment: $1)
            }
            #expect(drawn >= last, "at \(progress) the check drew less than before")
            last = drawn
        }
        #expect(abs(last - CGFloat(segments)) < 1e-4)
    }

    @Test func theMarkShapeDrawsOnlyTheSharedLengthAndNothingAtZero() {
        let rect = CGRect(x: 0, y: 0, width: 18, height: 18)
        let none = MarkShape(points: Self.points, progress: 0, continuous: true).path(in: rect)
        let half = MarkShape(points: Self.points, progress: 0.5, continuous: true).path(in: rect)
        let whole = MarkShape(points: Self.points, progress: 1, continuous: true).path(in: rect)
        #expect(none.isEmpty)
        #expect(!half.isEmpty)
        #expect(half.boundingRect.width < whole.boundingRect.width)
        // The mark sits inside the box, a sixth from its edge.
        #expect(rect.insetBy(dx: 18 / 6 - 1e-6, dy: 18 / 6 - 1e-6).contains(whole.boundingRect))
    }

    @Test func theCrossIsTwoLinesAlwaysWhole() {
        let rect = CGRect(x: 0, y: 0, width: 18, height: 18)
        let cross = MarkShape(points: CheckMarkGeometry.crossPoints, progress: 1, continuous: false).path(in: rect)
        #expect(abs(cross.boundingRect.width - cross.boundingRect.height) < 1e-6)
        #expect(abs(cross.boundingRect.midX - 9) < 1e-6 && abs(cross.boundingRect.midY - 9) < 1e-6)
    }
}

// MARK: The completion moment's curves (CheckboxTest's moment)

struct CheckboxMotionTests {
    @Test func aBoxAtRestDrawsItsCheckWholeAtItsOwnSizeWithNoRays() {
        #expect(CheckboxMotion.draw(at: -1) == 1)
        #expect(CheckboxMotion.spring(at: -1) == 1)
        #expect(CheckboxMotion.burst(at: -1) == 0)
    }

    @Test func theMomentFitsItsBudget() {
        // The burst's last ray ends within the box's moment, which is within the spec's 360 ms.
        #expect(Checkbox.completeMilliseconds <= 360)
        #expect(CheckboxMotion.delayMilliseconds + CheckboxMotion.burstMilliseconds <= CheckboxMotion.totalMilliseconds)
        #expect(CheckboxMotion.delayMilliseconds + CheckboxMotion.drawMilliseconds <= CheckboxMotion.totalMilliseconds)
        #expect(Double(Checkbox.completeMilliseconds) == CheckboxMotion.totalMilliseconds)
    }

    @Test func theCheckDrawsInAfterItsDelayAndNeverBackwards() {
        #expect(CheckboxMotion.draw(at: 0) == 0)
        #expect(CheckboxMotion.draw(at: CheckboxMotion.delayMilliseconds) == 0)
        #expect(abs(CheckboxMotion.draw(at: CheckboxMotion.delayMilliseconds + CheckboxMotion.drawMilliseconds) - 1) < 1e-9)
        var last = 0.0
        for ms in stride(from: 0.0, through: 340, by: 5) {
            let value = CheckboxMotion.draw(at: ms)
            #expect(value >= last - 1e-9, "draw regressed at \(ms)")
            last = value
        }
    }

    @Test func theBoxSquashesThenOvershootsThenSettlesOnOne() {
        let samples = stride(from: 0.0, through: CheckboxMotion.totalMilliseconds, by: 1).map(CheckboxMotion.spring(at:))
        #expect(samples.min()! < 1 && samples.max()! > 1, "a squash and an overshoot")
        #expect(abs(CheckboxMotion.spring(at: CheckboxMotion.totalMilliseconds) - 1) < 1e-9)
        #expect(CheckboxMotion.spring(at: 0) == 1)
        #expect(samples.allSatisfy { $0 > 0.5 && $0 < 1.5 })
    }

    @Test func theRaysBurstOutwardOnlyWithinTheirWindow() {
        #expect(CheckboxMotion.burst(at: 0) == 0)
        #expect(CheckboxMotion.burst(at: CheckboxMotion.totalMilliseconds) == 0)
        var last = 0.0
        var seen = false
        for ms in stride(from: 41.0, to: 340, by: 1) {
            let t = CheckboxMotion.burst(at: ms)
            #expect(t >= last - 1e-9 && t <= 1)
            if t > 0 { seen = true }
            last = t
        }
        #expect(seen)
        #expect(last > 0.99)
    }

    @Test func eightRaysTravelOutAndShortenAroundTheCentre() {
        let rect = CGRect(x: 0, y: 0, width: 18, height: 18)
        let early = RaysShape(progress: 0.1, odd: false).path(in: rect).boundingRect
        let late = RaysShape(progress: 0.9, odd: false).path(in: rect).boundingRect
        #expect(late.width > early.width, "the rays travel out")
        #expect(abs(late.midX - 9) < 1e-6 && abs(late.midY - 9) < 1e-6, "around the centre")
        // Even and odd rays together are the eight.
        let even = RaysShape(progress: 0.5, odd: false).path(in: rect)
        let odd = RaysShape(progress: 0.5, odd: true).path(in: rect)
        var lines = 0
        for path in [even, odd] { path.forEach { if case .line = $0 { lines += 1 } } }
        #expect(lines == CheckboxMotion.rayCount)
    }
}

// MARK: Renders

/// A view rendered to RGBA bytes, for comparing states (the bitmaps differ when the states do).
@MainActor
private func render<V: View>(
    _ view: V, theme: ThemeID = .light, size: CGSize = CGSize(width: 60, height: 60)
) -> [UInt8] {
    let content = view
        .dopeTheme(theme)
        .frame(width: size.width, height: size.height)
        .background(theme.tokens.colors.background.color)
    let renderer = ImageRenderer(content: content)
    renderer.scale = 2
    guard let image = renderer.cgImage else { return [] }
    var data = [UInt8](repeating: 0, count: image.width * image.height * 4)
    let context = CGContext(
        data: &data, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: image.width * 4,
        space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )
    context?.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
    return data
}

struct RenderedPrimitivesTests {
    @Test func aCheckboxRendersEveryStateAndEachStateLooksDifferent() {
        let open = render(Checkbox(checked: false, label: "Task") { _ in })
        let done = render(Checkbox(checked: true, label: "Task") { _ in })
        let wontDo = render(Checkbox(checked: true, label: "Task", mark: .cross) { _ in })
        let high = render(Checkbox(checked: false, label: "Task", priority: .high) { _ in })
        let onPhoto = render(Checkbox(checked: true, label: "Task", overPhoto: true) { _ in })
        let all = [open, done, wontDo, high, onPhoto]
        #expect(all.allSatisfy { !$0.isEmpty })
        #expect(Set(all).count == all.count, "open, done, won't do, high priority and over a photo all differ")
    }

    @Test func aCheckboxIsDrawnInEveryTheme() {
        var renders: [[UInt8]] = []
        for theme in ThemeID.allCases {
            let bytes = render(Checkbox(checked: true, label: "Task") { _ in }, theme: theme)
            #expect(!bytes.isEmpty, "\(theme)")
            renders.append(bytes)
        }
        #expect(Set(renders).count > 1)
    }

    @Test func theNoteMarkDrawsInkAndDiffersFromABox() {
        let note = render(NoteMark())
        let box = render(Checkbox(checked: false, label: "Task") { _ in })
        let empty = render(Color.clear.frame(width: 18, height: 18))
        #expect(note != empty && note != box)
    }

    @Test func aRingShowsItsProgressAndClosesFilled() {
        let none = render(ProgressRing(done: 0, total: 4, label: "Day"))
        let part = render(ProgressRing(done: 1, total: 4, label: "Day"))
        let most = render(ProgressRing(done: 3, total: 4, label: "Day"))
        let closed = render(ProgressRing(done: 4, total: 4, label: "Day"))
        let empty = render(ProgressRing(done: 0, total: 0, label: "Day"))
        #expect(Set([none, part, most, closed]).count == 4)
        #expect(empty == none, "no tasks looks like none done")
    }

    @Test func aRingFollowsTheThemesControlCorner() {
        // A pill theme draws a circle, a square one a rounded square (Paper): the renders differ.
        let pill = render(ProgressRing(done: 4, total: 4, label: "Day", size: 56), theme: .light)
        let square = render(ProgressRing(done: 4, total: 4, label: "Day", size: 56), theme: .paper)
        #expect(pill != square)
        #expect(ThemeID.paper.tokens.shapes.radiusControl < ThemeID.light.tokens.shapes.radiusControl)
    }

    @Test func theRingSharesItsProgressAsItsValue() {
        #expect(ProgressRing.share(done: 1, total: 4) == 0.25)
        #expect(ProgressRing.share(done: 3, total: 3) == 1)
        #expect(ProgressRing.share(done: 0, total: 0) == 0)
        #expect(ProgressRing.share(done: 9, total: 3) == 1, "clamped")
        #expect(ProgressRing.share(done: -1, total: 3) == 0, "clamped")
    }

    @Test func theRingOutlineStartsAtTwelveOClockAndStaysInsideItsBox() {
        for radius in [0.0, 1.5, 3, 5.5] {
            let path = RingOutline(radius: radius).path(in: CGRect(x: 0, y: 0, width: 14, height: 14))
            let box = path.boundingRect
            #expect(box.minX >= 1.5 - 1e-6 && box.maxX <= 12.5 + 1e-6, "radius \(radius)")
            #expect(abs(box.width - 11) < 1e-6)
            var first: CGPoint?
            path.forEach { if first == nil, case .move(let to) = $0 { first = to } }
            #expect(abs((first?.y ?? -1) - 1.5) < 1e-9 && abs((first?.x ?? -1) - (1.5 + radius)) < 1e-9)
        }
    }

    @Test func chipsAreFilledGhostOrHighlightedAndDifferInTheirFaces() {
        let filled = render(Chip(action: {}) { Text("Today") })
        let ghost = render(GhostChip(action: {}) { Text("Today") })
        let highlight = render(HighlightChip(highlighted: true, action: {}) { Text("Today") })
        let quiet = render(HighlightChip(highlighted: false, action: {}) { Text("Today") })
        #expect(Set([filled, ghost, highlight]).count == 3)
        #expect(quiet == render(GhostChip(action: {}) { Text("Today") }), "an unhighlighted Today is a ghost chip")
    }

    @Test func anIconButtonAndAnIconRender() {
        let plus = render(IconButton(.plus, label: "Add task") {})
        let flag = render(IconButton(.flag, label: "Priority") {})
        let icon = render(Icon(.check))
        #expect(plus != flag)
        #expect(icon != render(Color.clear.frame(width: 18, height: 18)))
    }

    @Test func aDividerDrawsAHairline() {
        let horizontal = render(DopeDivider(), size: CGSize(width: 40, height: 10))
        let vertical = render(DopeDivider(.vertical), size: CGSize(width: 10, height: 40))
        #expect(horizontal != render(Color.clear, size: CGSize(width: 40, height: 10)))
        #expect(vertical != horizontal)
    }

    @Test func aSnackbarCardRendersItsMessageAndAnAction() {
        let plain = render(SnackbarCard(message: SnackbarMessage("Saved"), onAction: {}), size: CGSize(width: 280, height: 70))
        let action = render(SnackbarCard(message: SnackbarMessage("Deleted", actionLabel: "Undo"), onAction: {}), size: CGSize(width: 280, height: 70))
        #expect(plain != action)
    }

    @Test func theTextModifierSetsTheThemesFontAndFollowsTheTheme() {
        let light = render(Text("Task").dopeText(\.body), theme: .light)
        let paper = render(Text("Task").dopeText(\.body), theme: .paper, size: CGSize(width: 60, height: 60))
        #expect(light != paper)
    }
}

struct MetricsTests {
    @Test func theTouchTargetIsFortyFourAndTheSmallestControlFits() {
        #expect(DopeMetrics.touchTarget == 44)
        #expect(DopeMetrics.inlineIconSize < DopeMetrics.iconSize)
        #expect(DopeMetrics.disabledOpacity > 0 && DopeMetrics.disabledOpacity < 1)
        // The snackbar's action chip: a 32 pt face in the 44 pt target leaves 6 pt each side, so the card's end is 10.
        #expect(SnackbarCard.actionInset == 10)
    }
}
