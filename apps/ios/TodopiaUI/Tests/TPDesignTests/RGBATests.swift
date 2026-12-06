import Testing
import UIKit

@testable import TPDesign

struct RGBATests {
    @Test func anArgbLiteralSplitsIntoItsChannels() {
        let color = RGBA(0x80FF_8000)
        #expect(abs(color.alpha - 128 / 255) < 1e-6)
        #expect(color.red == 1)
        #expect(abs(color.green - 128 / 255) < 1e-6)
        #expect(color.blue == 0)
        #expect(RGBA(0xFF00_0000) == .black)
        #expect(RGBA(0xFFFF_FFFF) == .white)
    }

    @Test func contrastOfBlackOnWhiteIsTwentyOneAndOfAColourOnItselfOne() {
        #expect(abs(RGBA.black.contrastRatio(over: .white) - 21) < 1e-9)
        #expect(abs(RGBA.white.contrastRatio(over: .black) - 21) < 1e-9)
        let grey = RGBA(red: 0.4, green: 0.4, blue: 0.4)
        #expect(abs(grey.contrastRatio(over: grey) - 1) < 1e-9)
    }

    @Test func aTranslucentColourIsCompositedOverItsGroundBeforeItsContrastIsTaken() {
        let half = RGBA.black.withAlpha(0.5)
        let composited = half.composited(over: .white)
        #expect(abs(composited.red - 0.5) < 1e-6 && composited.alpha == 1)
        #expect(half.contrastRatio(over: .white) < RGBA.black.contrastRatio(over: .white))
        #expect(half.contrastRatio(over: .white) > 1)
    }

    @Test func mixingMovesChannelByChannelFromOneColourToTheOther() {
        let mid = RGBA.black.mixed(with: .white, fraction: 0.5)
        #expect(mid == RGBA(red: 0.5, green: 0.5, blue: 0.5))
        #expect(RGBA.black.mixed(with: .white, fraction: 0) == .black)
        #expect(RGBA.black.mixed(with: .white, fraction: 1) == .white)
    }

    @Test func aFadeMultipliesTheOpacity() {
        #expect(RGBA.white.withAlpha(0.5).faded(0.5).alpha == 0.25)
    }

    @Test func thePlatformColoursCarryTheSameChannels() {
        let color = RGBA(red: 0.2, green: 0.4, blue: 0.6, alpha: 0.8)
        var (r, g, b, a) = (CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0))
        color.uiColor.getRed(&r, green: &g, blue: &b, alpha: &a)
        #expect(abs(r - 0.2) < 1e-3 && abs(g - 0.4) < 1e-3 && abs(b - 0.6) < 1e-3 && abs(a - 0.8) < 1e-3)
        #expect(color.cgColor.numberOfComponents == 4)
    }
}
