import CoreGraphics
import Testing

@testable import TPDesign

/// The parser on hand-checked paths (the bounding boxes are the tight ones, control points excluded).
struct SVGPathTests {
    private func box(_ data: String) throws -> CGRect {
        try SVGPath.parse(data).boundingBoxOfPath
    }

    private func expectBox(_ data: String, _ x: Double, _ y: Double, _ w: Double, _ h: Double, tolerance: Double = 1e-3) throws {
        let b = try box(data)
        #expect(abs(b.minX - x) < tolerance, "\(data): minX \(b.minX)")
        #expect(abs(b.minY - y) < tolerance, "\(data): minY \(b.minY)")
        #expect(abs(b.width - w) < tolerance, "\(data): width \(b.width)")
        #expect(abs(b.height - h) < tolerance, "\(data): height \(b.height)")
    }

    @Test func absoluteLinesAndTheirRelativeTwins() throws {
        try expectBox("M2 3L12 3L12 8", 2, 3, 10, 5)
        try expectBox("m2 3l10 0l0 5", 2, 3, 10, 5)
    }

    @Test func horizontalAndVerticalLinesAndClose() throws {
        try expectBox("M0 0H10V10H0Z", 0, 0, 10, 10)
        try expectBox("M0 0h10v10h-10z", 0, 0, 10, 10)
    }

    @Test func closingReturnsToTheStartOfTheSubpath() throws {
        // After `z` a relative move starts from the subpath's start, not from where the last line stopped.
        try expectBox("M10 10l5 0l0 5zl-4 -4", 6, 6, 9, 9)
    }

    @Test func numbersMayRunTogetherWithSignsAndDots() throws {
        try expectBox("M1-1L5-1", 1, -1, 4, 0)
        try expectBox("M.5.5L2.5.5", 0.5, 0.5, 2, 0)
        try expectBox("M1,1,5,1", 1, 1, 4, 0)
        try expectBox("M1e1 1L2e1 1", 10, 1, 10, 0)
    }

    @Test func extraPairsAfterAMoveAreImplicitLines() throws {
        try expectBox("M0 0 10 0 10 10", 0, 0, 10, 10)
        try expectBox("m0 0 10 0 0 10", 0, 0, 10, 10)
    }

    @Test func aCubicIsDrawnToItsEndAndKeepsItsExtremum() throws {
        // A symmetric arch: the top is at 3/4 of the control height.
        try expectBox("M0 0C0 8 10 8 10 0", 0, 0, 10, 6)
    }

    @Test func aSmoothCubicReflectsThePreviousControlPoint() throws {
        // The second curve's first control point is the reflection (10, -8 → 10, +8 mirrored about (10,0)), so the two
        // arches face opposite ways and the whole has a symmetric height.
        let combined = try box("M0 0C0 8 10 8 10 0S20 -8 20 0")
        #expect(abs(combined.minY + 6) < 1e-3 && abs(combined.maxY - 6) < 1e-3)
        // Without a previous curve the control point is the current point.
        // c1 = (0,0), c2 = (10,8): the rise peaks at t = 2/3, 8 * 3 * (1/3) * (4/9).
        try expectBox("M0 0S10 8 10 0", 0, 0, 10, 32.0 / 9.0)
    }

    @Test func aQuadraticAndItsSmoothContinuation() throws {
        try expectBox("M0 0Q5 10 10 0", 0, 0, 10, 5)
        let combined = try box("M0 0Q5 10 10 0T20 0")
        #expect(abs(combined.minY + 5) < 1e-3 && abs(combined.maxY - 5) < 1e-3 && abs(combined.width - 20) < 1e-3)
    }

    @Test func aSemicircleArcSweepsTheSideTheSweepFlagSays() throws {
        // r 5 from (0,0) to (10,0): sweep 1 turns clockwise on screen (y down), through (5,-5); sweep 0 through (5,5).
        try expectBox("M0 0a5 5 0 0 1 10 0", 0, -5, 10, 5)
        try expectBox("M0 0a5 5 0 0 0 10 0", 0, 0, 10, 5)
    }

    @Test func theLargeArcFlagPicksTheLongerWay() throws {
        // r 5 from (0,0) to (5,5): the short way is a quarter circle, the long way three quarters. The centre is
        // (5,0) for sweep 1 / small and (0,5) for the other; the long one bulges to x -5 or y -5 beyond the chord.
        let small = try box("M0 0A5 5 0 0 1 5 5")
        let large = try box("M0 0A5 5 0 1 1 5 5")
        #expect(large.width * large.height > small.width * small.height + 10)
        #expect(abs(small.width - 5) < 1e-3 && abs(small.height - 5) < 1e-3)
        #expect(abs(large.width - 10) < 1e-3 && abs(large.height - 10) < 1e-3)
    }

    @Test func aFullCircleFromTwoArcsIsTheCirclesBox() throws {
        // Feather's dots: `M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0Z`.
        try expectBox("M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0Z", 11, 11, 2, 2)
        try expectBox("M3 11a8 8 0 1 0 16 0a8 8 0 1 0 -16 0Z", 3, 3, 16, 16)
    }

    @Test func tooSmallRadiiAreScaledUpToSpanTheEndpoints() throws {
        // r 1 cannot span 10: it becomes the semicircle of r 5.
        try expectBox("M0 0A1 1 0 0 1 10 0", 0, -5, 10, 5)
    }

    @Test func anEllipseWithSwappedRadiiAndAQuarterTurnIsTheSameEllipse() throws {
        let plain = try box("M0 0a10 5 0 0 1 20 0")
        let turned = try box("M0 0a5 10 90 0 1 20 0")
        #expect(abs(plain.minX - turned.minX) < 1e-3 && abs(plain.maxX - turned.maxX) < 1e-3)
        #expect(abs(plain.minY - turned.minY) < 1e-3 && abs(plain.maxY - turned.maxY) < 1e-3)
        #expect(abs(plain.height - 5) < 1e-3)
    }

    @Test func aZeroRadiusArcIsALine() throws {
        try expectBox("M0 0A0 5 0 0 1 10 0", 0, 0, 10, 0)
    }

    @Test func arcFlagsMayBeWrittenWithoutSeparators() throws {
        // `a2 2 0 012 2`: flags 0 and 1 then the end x of 2.
        try expectBox("M0 0a2 2 0 012 2", 0, 0, 2, 2)
        try expectBox("M0 0a2 2 0 01 2 2", 0, 0, 2, 2)
    }

    @Test func featherSettingsGearIsOneClosedOutlineAndItsCircle() throws {
        let gear = try SVGPath.parse(DopeIcon.settings.paths[1])
        let bounds = gear.boundingBoxOfPath
        #expect(bounds.minX >= 0 && bounds.minY >= 0 && bounds.maxX <= 24 && bounds.maxY <= 24)
        #expect(bounds.width > 18)
    }

    @Test func malformedDataIsAnErrorWithItsOffset() {
        #expect(throws: SVGPathError.missingMoveTo) { try SVGPath.parse("L1 1") }
        #expect(throws: SVGPathError.missingNumber(offset: 5)) { try SVGPath.parse("M1 1L") }
        #expect(throws: SVGPathError.unexpectedCharacter(offset: 0)) { try SVGPath.parse("?") }
        #expect(throws: SVGPathError.invalidFlag(offset: 11)) { try SVGPath.parse("M0 0a1 1 0 2 0 1 1") }
        #expect(throws: SVGPathError.unexpectedCharacter(offset: 6)) { try SVGPath.parse("M0 0Z 1 2") }
    }

    @Test func anEmptyStringIsAnEmptyPath() throws {
        #expect(try SVGPath.parse("").isEmpty)
        #expect(try SVGPath.parse("  ").isEmpty)
    }
}
