// Port of apps/android/ui/src/test/kotlin/com/todopia/ui/moment/MomentTest.kt (the parts below a window): each theme's
// moment draws over its length and is gone after it; the layer's pool never grows; the keyframe helpers are CSS's.
import CoreGraphics
import Testing
import UIKit

@testable import TPDesign

@MainActor
struct MomentTests {
    /// How many pixels of a 120 pt square around the box a moment paints `ms` after its start.
    private func painted(_ moment: ThemeMoment, at ms: Double, theme: ThemeID = .paper) -> Int {
        let side = 120
        let ctx = CGContext(
            data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        )!
        ctx.translateBy(x: CGFloat(side) / 2, y: CGFloat(side) / 2)
        MomentRun(moment: moment, side: 18, corner: 4, colors: theme.tokens.colors).draw(ctx, ms: ms)
        let bytes = ctx.data!.bindMemory(to: UInt8.self, capacity: side * side * 4)
        return (0..<(side * side)).count { bytes[$0 * 4 + 3] > 0 }
    }

    @Test(arguments: ThemeMoment.allCases.filter { $0 != .rays })
    func everyThemedMomentDrawsWhileItPlaysAndNothingAfter(moment: ThemeMoment) {
        let during = [60.0, 150, 250].map { painted(moment, at: $0) }
        #expect(during.contains { $0 > 0 }, "\(moment) draws")
        #expect(painted(moment, at: momentMilliseconds + 1) == 0)
    }

    @Test func theRaysAreTheCheckboxsOwnAndDrawNothingHere() {
        #expect(painted(.rays, at: 100) == 0)
    }

    @Test(arguments: ThemeID.allCases)
    func everyThemesMomentDrawsInItsColours(theme: ThemeID) {
        guard theme.moment != .rays else { return }
        #expect([80.0, 200].contains { painted(theme.moment, at: $0, theme: theme) > 0 })
    }

    @Test func aBurstOfCompletionsNeverGrowsThePoolAndRunsEndAfterTheirLength() {
        let canvas = MomentCanvas(frame: CGRect(x: 0, y: 0, width: 300, height: 300))
        var idle = 0
        canvas.onIdle = { idle += 1 }
        let run = MomentRun(moment: .snowball, side: 18, corner: 4, colors: ThemeID.christmas.tokens.colors)
        for i in 0..<20 { canvas.play(run, at: CGPoint(x: i, y: 0)) }
        #expect(canvas.playing == 8)
        canvas.advance(to: 1)
        #expect(canvas.playing == 8)
        canvas.advance(to: 1 + momentMilliseconds / 1000 + 0.001)
        #expect(canvas.playing == 0)
        #expect(idle == 1)
    }

    @Test func keyframesFollowCSS() {
        #expect(progress(-10, 0, 100) == 0, "backwards: the first keyframe during the delay")
        #expect(progress(50, 0, 100) == 0.5)
        #expect(progress(101, 0, 100) == nil, "gone after its end")
        let linear: (Double) -> Double = { $0 }
        #expect(kf(0.25, [0, 0.5, 1], [0, 10, 0], linear) == 5)
        #expect(kf(0.75, [0, 0.5, 1], [0, 10, 0], linear) == 5)
        #expect(kf(2, [0, 0.5, 1], [0, 10, 3], linear) == 3)
    }
}
