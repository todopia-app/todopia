// The themes' bundled fonts (ADR 0048): the web's own files per theme, read by Core Text on the simulator, Cyrillic in
// the theme's family through the cascade, weights on the `wght` axis or the static file CSS matching picks.
import CoreText
import Foundation
import Testing
import UIKit

@testable import TPDesign

struct ThemeFontTests {
    /// The CSS that loads a theme's family on the web: Default Light / Dark's Inter is the shell's `fonts.css`.
    private static func css(_ theme: ThemeID) throws -> String {
        try RepoRoot.read(theme == .light || theme == .dark ? "web/src/lib/ui/fonts.css" : "web/src/lib/ui/themes/\(theme.id).css")
    }

    /// The family `--font-sans` names first (the CSS of Default Light / Dark sets it in `tokens.css`).
    private static func webFamily(_ theme: ThemeID) throws -> String {
        let source = try theme == .light || theme == .dark ? RepoRoot.read("web/src/lib/ui/tokens.css") : css(theme)
        let match = try #require(source.firstMatch(of: try Regex(#"--font-sans:\s*"([^"]+)""#)))
        let name = String(match.output[1].substring ?? "")
        return name.hasSuffix(" Variable") ? String(name.dropLast(" Variable".count)) : name
    }

    private static let cyrillic = "Привет, мир"

    /// The families of the runs Core Text lays `text` out in with `font` (the drawing path of UIKit's labels and text
    /// views).
    private static func runFamilies(_ text: String, _ font: UIFont) -> [String] {
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [.font: font]))
        let runs = CTLineGetGlyphRuns(line) as? [CTRun] ?? []
        return runs.map { run in
            let attributes = CTRunGetAttributes(run) as NSDictionary
            let runFont = attributes[kCTFontAttributeName] as! CTFont // swiftlint:disable:this force_cast
            return CTFontCopyFamilyName(runFont) as String
        }
    }

    private static func runFonts(_ text: String, _ font: UIFont) -> [CTFont] {
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [.font: font]))
        let runs = CTLineGetGlyphRuns(line) as? [CTRun] ?? []
        return runs.compactMap { (CTRunGetAttributes($0) as NSDictionary)[kCTFontAttributeName] as! CTFont? }
    }

    /// The font's `wght` value: its variation's, else the axis default (Core Text leaves a default value out).
    private static func wght(_ font: CTFont) -> Int? {
        let variation = CTFontCopyVariation(font) as? [Int: NSNumber]
        if let value = variation?[ThemeFonts.weightAxis] { return Int(value.doubleValue.rounded()) }
        let axes = CTFontCopyVariationAxes(font) as? [[String: Any]] ?? []
        let axis = axes.first { ($0[kCTFontVariationAxisIdentifierKey as String] as? NSNumber)?.intValue == ThemeFonts.weightAxis }
        return (axis?[kCTFontVariationAxisDefaultValueKey as String] as? NSNumber).map { Int($0.doubleValue.rounded()) }
    }

    @Test(arguments: ThemeID.allCases)
    func aThemeBundlesExactlyTheFilesItsWebCSSLoads(theme: ThemeID) throws {
        let source = try Self.css(theme)
        let url = try Regex(#"url\("@fontsource(?:-variable)?/[a-z0-9-]+/files/([a-z0-9-]+\.woff2)"\)"#)
        let webFiles = Set(source.matches(of: url).map { String($0.output[1].substring ?? "") })
        #expect(!webFiles.isEmpty, "\(theme.id)")
        #expect(Set(theme.font.files) == webFiles, "\(theme.id)")
        #expect(theme.font.googleName == (try Self.webFamily(theme)), "\(theme.id)")
        if case .fixed = theme.font.faces {
            let weight = try Regex(#"font-weight:\s*(\d+);"#)
            let webWeights = Set(source.matches(of: weight).compactMap { Int($0.output[1].substring ?? "") })
            #expect(Set(theme.font.weights) == webWeights, "\(theme.id): the static files are the web's weights")
        }
    }

    @Test func everyBundledFileIsReadByCoreText() throws {
        let directory = try #require(ThemeFonts.directory)
        var files = Set<String>()
        for theme in ThemeID.allCases {
            for file in theme.font.files {
                #expect(FileManager.default.fileExists(atPath: directory.appendingPathComponent(file).path), "\(file)")
                files.insert(file)
            }
            #expect(ThemeFonts.prepare(theme.font), "\(theme.id)")
        }
        let bundled = try FileManager.default.contentsOfDirectory(atPath: directory.path).filter { $0.hasSuffix(".woff2") }
        #expect(Set(bundled) == files, "no file the themes do not use")
        // Each family's licence ships with it.
        let licences = directory.appendingPathComponent("Licenses")
        for theme in ThemeID.allCases {
            let stem = switch theme.font.faces {
            case let .variable(stem), let .fixed(stem): stem
            }
            let text = try String(contentsOf: licences.appendingPathComponent("\(stem).txt"), encoding: .utf8)
            #expect(text.contains("SIL Open Font License"), "\(stem)")
        }
    }

    @Test(arguments: ThemeID.allCases)
    func theBodyAndTheTitlesDrawInTheThemesWebFamily(theme: ThemeID) {
        let scale = DopeTypography(theme: theme)
        for style in [scale.body, scale.bodyMedium, scale.cardTitle, scale.title, scale.small, scale.hourLabel] {
            let font = style.uiFont(pointSize: style.size)
            #expect(font.familyName.hasPrefix(theme.font.googleName), "\(theme.id): \(font.familyName)")
            #expect(!font.fontName.hasPrefix("."), "\(theme.id): not a system font")
            #expect(Self.runFamilies("Planner", font).allSatisfy { $0.hasPrefix(theme.font.googleName) }, "\(theme.id)")
        }
    }

    @Test(arguments: ThemeID.allCases)
    func cyrillicDrawsInTheThemesFamilyFromItsCyrillicFile(theme: ThemeID) throws {
        let font = DopeTypography(theme: theme).body.uiFont(pointSize: 15)
        // The latin file has no Cyrillic: the glyphs must come from the cascade's cyrillic file.
        let letters = Array("Привет".utf16)
        var glyphs = [CGGlyph](repeating: 0, count: letters.count)
        #expect(!CTFontGetGlyphsForCharacters(font as CTFont, letters, &glyphs, letters.count), "\(theme.id)")
        // Espresso was PT Serif until 2026-11-28: a family Core Text knows by name, whose Cyrillic it drew in Times New
        // Roman whatever the cascade said (ADR 0048). A theme's family must not be one the system catalogs.
        let families = Self.runFamilies(Self.cyrillic, font)
        #expect(!families.isEmpty)
        #expect(families.allSatisfy { $0.hasPrefix(theme.font.googleName) }, "\(theme.id): \(families)")
        let runs = Self.runFonts("Привет", font)
        #expect(runs.count == 1, "\(theme.id): one run, the cyrillic face")
        for run in runs {
            #expect(CTFontGetGlyphsForCharacters(run, letters, &glyphs, letters.count), "\(theme.id)")
            #expect((CTFontCopyFamilyName(run) as String).hasPrefix(theme.font.googleName), "\(theme.id)")
        }
    }

    @Test(arguments: ThemeID.allCases)
    func weightsAreTheCSSWeights(theme: ThemeID) throws {
        let scale = DopeTypography(theme: theme)
        for style in [scale.body, scale.bodyMedium, scale.cardTitle, scale.title] {
            let font = style.uiFont(pointSize: 15) as CTFont
            let (file, wght) = theme.font.face(for: style.weight)
            if case let .fixed(stem) = theme.font.faces {
                // The static file CSS matching picks: its PostScript name, the latin and the cyrillic run alike.
                let expected = try #require(file)
                let data = try Data(contentsOf: try #require(ThemeFonts.directory)
                    .appendingPathComponent("\(stem)-latin-\(expected)-normal.woff2"))
                let face = try #require((CTFontManagerCreateFontDescriptorsFromData(data as CFData) as? [CTFontDescriptor])?.first)
                let name = CTFontCopyPostScriptName(CTFontCreateWithFontDescriptor(face, 15, nil)) as String
                #expect(CTFontCopyPostScriptName(font) as String == name, "\(theme.id) \(style.weight)")
                #expect(Self.runFonts("Aa", font as UIFont).map { CTFontCopyPostScriptName($0) as String } == [name])
                for run in Self.runFonts("Aa" + Self.cyrillic, font as UIFont) {
                    #expect(CTFontCopyPostScriptName(run) as String == name, "\(theme.id) \(style.weight)")
                }
            } else {
                #expect(wght == style.weight)
                #expect(Self.wght(font) == style.weight, "\(theme.id) \(style.weight)")
                for run in Self.runFonts("Aa" + Self.cyrillic, font as UIFont) {
                    #expect(Self.wght(run) == style.weight, "\(theme.id) \(style.weight): the cyrillic run too")
                }
            }
        }
    }

    /// UIKit and SwiftUI pass a font to the screen by name; an unregistered font comes back as Helvetica (a keyed
    /// archive shows the same path).
    @Test(arguments: ThemeID.allCases)
    func aThemeFontSurvivesALookupByName(theme: ThemeID) throws {
        let style = DopeTypography(theme: theme).bodyMedium
        let font = style.uiFont(pointSize: 15)
        let byName = try #require(UIFont(name: font.fontName, size: 15), "\(theme.id): \(font.fontName) resolves")
        #expect(byName.familyName.hasPrefix(theme.font.googleName), "\(theme.id)")
        let archive = try NSKeyedArchiver.archivedData(withRootObject: font, requiringSecureCoding: true)
        let back = try #require(try NSKeyedUnarchiver.unarchivedObject(ofClass: UIFont.self, from: archive))
        #expect(back.familyName.hasPrefix(theme.font.googleName), "\(theme.id): \(back.familyName)")
        if case .variable = theme.font.faces {
            #expect(Self.wght(back as CTFont) == style.weight, "\(theme.id): the weight survives too")
        }
    }

    @Test func cssWeightMatchingPicksTheStaticFileAsBrowsersDo() {
        #expect(ThemeFont.matchWeight(400, among: [400, 700]) == 400)
        #expect(ThemeFont.matchWeight(500, among: [400, 700]) == 400)
        #expect(ThemeFont.matchWeight(600, among: [400, 700]) == 700)
        #expect(ThemeFont.matchWeight(550, among: [400, 500, 700]) == 700)
        #expect(ThemeFont.matchWeight(450, among: [400, 500, 700]) == 500)
        #expect(ThemeFont.matchWeight(300, among: [400, 700]) == 400)
        #expect(ThemeFont.matchWeight(800, among: [400, 700]) == 700)
        #expect(ThemeFont.matchWeight(600, among: [400, 500, 600, 700]) == 600)
    }

    @Test func preparingIsIdempotentAndAFontIsMadeOnce() {
        let font = ThemeID.blossom.font
        #expect(ThemeFonts.prepare(font))
        let loaded = ThemeFonts.loadedFileCount
        #expect(ThemeFonts.prepare(font))
        #expect(ThemeFonts.prepare(font))
        #expect(ThemeFonts.loadedFileCount == loaded, "a second prepare reads nothing")
        let first = ThemeFonts.font(font, weight: 500, size: 15)
        let second = ThemeFonts.font(font, weight: 500, size: 15)
        #expect(first != nil && first === second)
    }

    @Test func dynamicTypeScalingKeepsTheFamilyItsWeightAndTheCyrillicCascade() {
        let theme = ThemeID.paper
        let style = DopeTypography(theme: theme).bodyMedium
        let large = UITraitCollection(preferredContentSizeCategory: .large)
        let huge = UITraitCollection(preferredContentSizeCategory: .accessibilityExtraExtraLarge)
        let big = style.uiFont(scaledFor: huge)
        #expect(big.pointSize > style.uiFont(scaledFor: large).pointSize)
        #expect(big.familyName.hasPrefix(theme.font.googleName))
        // UIFontMetrics' own scaling (the calendar's `CalendarFont.resolved`) keeps the face, the weight and the cascade.
        let scaled = UIFontMetrics(forTextStyle: .body).scaledFont(for: style.uiFont(pointSize: 15), compatibleWith: huge)
        #expect(scaled.pointSize > 15)
        #expect(Self.runFamilies(Self.cyrillic, scaled).allSatisfy { $0.hasPrefix(theme.font.googleName) })
        #expect(Self.wght(scaled as CTFont) == 500)
    }

    @Test func tabularFiguresAreTheThemesFamilysOwn() {
        for theme in ThemeID.allCases {
            let figures = DopeTypography(theme: theme).figures.uiFont(pointSize: 15)
            #expect(figures.familyName.hasPrefix(theme.font.googleName), "\(theme.id)")
        }
        // Inter's figures are proportional by default and tabular with `tnum` (Core Text drops the feature from a
        // family that has none).
        func width(_ text: String, _ font: UIFont) -> CGFloat { (text as NSString).size(withAttributes: [.font: font]).width }
        let scale = DopeTypography(theme: .light)
        let figures = scale.figures.uiFont(pointSize: 15)
        let plain = scale.body.uiFont(pointSize: 15)
        #expect(width("1111", plain) < width("8888", plain))
        #expect(abs(width("1111", figures) - width("8888", figures)) < 0.01)
    }
}
