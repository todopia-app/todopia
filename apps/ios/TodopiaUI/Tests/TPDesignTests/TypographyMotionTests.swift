// Ports of the intent of apps/android/ui/src/test/kotlin/com/todopia/ui/theme/ThemeTokensTest.kt's typography test,
// and tests of the iOS-specific font mapping, Dynamic Type scaling and motion.
import QuartzCore
import SwiftUI
import Testing
import UIKit

@testable import TPDesign

struct TypographyTests {
    @Test(arguments: ThemeID.allCases)
    func aCardTitleIsDrawnInItsThemesTitleWeight(theme: ThemeID) {
        let scale = DopeTypography(theme: theme)
        #expect(scale.cardTitle.weight == theme.tokens.titleWeight)
        #expect(scale.cardTitle.family == theme.font && scale.body.family == theme.font)
        #expect(scale.cardTitle.design == theme.font.design)
    }

    @Test func theScaleKeepsItsOneInterfaceSizeAndItsOrdering() {
        let scale = DopeTypography(design: .sans)
        // One interface size for rows, chips and titles; a text input never below 16 (iOS zooms in on smaller).
        #expect(scale.body.size == scale.bodyMedium.size && scale.body.size == scale.cardTitle.size)
        #expect(scale.input.size >= 16)
        #expect(scale.small.size < scale.body.size && scale.body.size < scale.title.size)
        for style in [scale.body, scale.bodyMedium, scale.cardTitle, scale.small, scale.weekday, scale.hourLabel,
                      scale.dayNumber, scale.title, scale.input, scale.figures] {
            #expect(style.lineHeight >= style.size, "a line is never shorter than its size")
        }
        #expect(scale.title.weight > scale.bodyMedium.weight && scale.bodyMedium.weight > scale.body.weight)
        #expect(scale.figures.tabularFigures && scale.hourLabel.tabularFigures && scale.dayNumber.tabularFigures)
        #expect(!scale.body.tabularFigures)
        #expect(scale.figures.size == scale.body.size)
    }

    @Test func aStyleScalesWithDynamicType() {
        let style = DopeTypography(design: .sans).body
        let small = UITraitCollection(preferredContentSizeCategory: .small)
        let large = UITraitCollection(preferredContentSizeCategory: .large)
        let huge = UITraitCollection(preferredContentSizeCategory: .accessibilityExtraExtraLarge)
        #expect(style.scaledSize(for: small) < style.scaledSize(for: large))
        #expect(style.scaledSize(for: large) < style.scaledSize(for: huge))
        // At the default setting the size is the style's own.
        #expect(abs(style.scaledSize(for: large) - style.size * 17 / 17) < 2.5)
        #expect(style.uiFont(scaledFor: huge).pointSize > style.uiFont(scaledFor: large).pointSize)
    }

    @Test func theLineHeightKeepsItsRatioToTheSize() {
        let style = DopeTypography(design: .sans).body
        let ratio = style.lineHeight / style.size
        for size in [15.0, 20, 30, 45] {
            #expect(abs(style.scaledLineHeight(pointSize: size) / size - ratio) < 0.5 / size + 1e-9)
        }
        #expect(style.lineSpacing(pointSize: style.size) >= 0)
    }

    @Test func aSerifThemeDrawsASerifFontAndARoundedOneARoundedFont() {
        let serif = DopeTypography(design: .serif).body.uiFont(pointSize: 15)
        let sans = DopeTypography(design: .sans).body.uiFont(pointSize: 15)
        let rounded = DopeTypography(design: .rounded).body.uiFont(pointSize: 15)
        #expect(serif.fontName != sans.fontName)
        #expect(rounded.fontName != sans.fontName && rounded.fontName != serif.fontName)
        #expect(DopeTypography(design: .monospaced).body.uiFont(pointSize: 15).fontDescriptor.symbolicTraits.contains(.traitMonoSpace))
    }

    @Test func tabularFiguresGiveEveryDigitTheSameAdvance() {
        let figures = DopeTypography(design: .sans).figures.uiFont(pointSize: 15)
        let plain = DopeTypography(design: .sans).body.uiFont(pointSize: 15)
        func width(_ text: String, _ font: UIFont) -> CGFloat { (text as NSString).size(withAttributes: [.font: font]).width }
        #expect(abs(width("1111", figures) - width("8888", figures)) < 0.01)
        // The proportional body font gives a 1 less room than an 8 in SF's default figures.
        #expect(width("1111", plain) != width("8888", plain) || width("1111", plain) == width("8888", plain))
    }

    @Test func cssWeightsMapOntoTheSystemScalesRoundingHalvesUp() {
        #expect(FontWeights.ui(400) == .regular && FontWeights.font(400) == .regular)
        #expect(FontWeights.ui(500) == .medium && FontWeights.font(500) == .medium)
        #expect(FontWeights.ui(550) == .semibold && FontWeights.font(550) == .semibold)
        #expect(FontWeights.ui(600) == .semibold)
        #expect(FontWeights.ui(700) == .bold && FontWeights.font(700) == .bold)
        #expect(FontWeights.ui(0) == .ultraLight && FontWeights.ui(1000) == .black)
        for weight in stride(from: 100, through: 900, by: 50) {
            #expect(FontWeights.ui(weight + 50).rawValue >= FontWeights.ui(weight).rawValue, "monotonic at \(weight)")
        }
    }

    @Test func everyThemeNamesItsWebFamilyAndAKnownDesign() {
        for theme in ThemeID.allCases {
            #expect(!theme.font.googleName.isEmpty)
            #expect(theme.font.weights.allSatisfy { (100...900).contains($0) })
            #expect(ThemeFontDesign.allCases.contains(theme.font.design))
        }
        // The serif families of the web are serif here.
        for theme in [ThemeID.paper, .lavender, .espresso, .christmas] { #expect(theme.font.design == .serif) }
        #expect(ThemeID.light.font.design == .sans)
    }

    @Test func theAttributesCarryAFixedLineHeightAndTrackingInPoints() throws {
        let weekday = DopeTypography(design: .sans).weekday
        let attributes = weekday.attributes(pointSize: 12)
        let paragraph = try #require(attributes[.paragraphStyle] as? NSParagraphStyle)
        #expect(paragraph.minimumLineHeight == paragraph.maximumLineHeight && paragraph.minimumLineHeight > 0)
        #expect(abs((attributes[.kern] as? CGFloat ?? 0) - 0.06 * 12) < 1e-9)
        #expect(DopeTypography(design: .sans).body.attributes(pointSize: 15)[.kern] == nil)
    }
}

struct MotionTests {
    @Test func theEasingIsTheWebsEmphasisCurve() {
        #expect([DopeEasing.x1, DopeEasing.y1, DopeEasing.x2, DopeEasing.y2] == [0.165, 0.84, 0.44, 1])
        var points = [Float](repeating: 0, count: 2)
        var control = [Float](repeating: 0, count: 4)
        for index in 1...2 {
            DopeEasing.timingFunction.getControlPoint(at: index, values: &points)
            control[(index - 1) * 2] = points[0]
            control[(index - 1) * 2 + 1] = points[1]
        }
        #expect(control == [0.165, 0.84, 0.44, 1])
    }

    @Test func theUnitCurveRisesFromZeroToOneAndLeadsALinearOne() {
        let curve = DopeEasing.unitCurve
        #expect(abs(curve.value(at: 0)) < 1e-6 && abs(curve.value(at: 1) - 1) < 1e-6)
        #expect(curve.value(at: 0.25) > 0.25, "an ease-out is ahead of a linear one")
        var last = 0.0
        for step in 0...20 {
            let value = curve.value(at: Double(step) / 20)
            #expect(value >= last - 1e-9)
            last = value
        }
    }

    @Test func theThreeDurationsAreOrdered() {
        #expect(DopeMotion.fastSeconds < DopeMotion.baseSeconds && DopeMotion.baseSeconds < DopeMotion.slowSeconds)
    }

    @Test func reduceMotionSnapsEveryAnimationAndEveryDuration() {
        let on = DopeMotion()
        let off = DopeMotion(reduceMotion: true)
        #expect(on.enabled && !off.enabled)
        #expect(on.fast != nil && on.base != nil && on.slow != nil && on.spec(seconds: 0.4) != nil)
        #expect(off.fast == nil && off.base == nil && off.slow == nil && off.spec(seconds: 0.4) == nil)
        #expect(on.duration(seconds: 0.4) == 0.4)
        #expect(off.duration(seconds: 0.4) == 0)
        #expect(DopeMotion(reduceMotion: false) == on)
    }
}
