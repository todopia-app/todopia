// The Swift data is a port of the Kotlin files; these tests read the Kotlin sources and fail while the two disagree
// (a theme or an icon changed on Android and was not ported here).
import CoreGraphics
import Foundation
import Testing

@testable import TPDesign

struct KotlinParityTests {
    // MARK: Themes (ThemeData.kt)

    private struct KotlinTheme {
        let function: String
        let body: String
    }

    private func kotlinThemes() throws -> [ThemeID: KotlinTheme] {
        let source = try RepoRoot.read("\(RepoRoot.kotlinTheme)/ThemeData.kt")
        // `ThemeId.Light -> light()`: the case and its function.
        let cases = try Regex(#"ThemeId\.(\w+) -> (\w+)\(\)"#)
        var functions: [String: String] = [:]
        for match in source.matches(of: cases) {
            functions[String(match.output[2].substring ?? "")] = String(match.output[1].substring ?? "")
        }
        let blocks = try Regex(#"private fun (\w+)\(\) = ThemeTokens\("#)
        let starts = source.matches(of: blocks)
        var result: [ThemeID: KotlinTheme] = [:]
        for (index, start) in starts.enumerated() {
            let name = String(start.output[1].substring ?? "")
            let end = index + 1 < starts.count ? starts[index + 1].range.lowerBound : source.endIndex
            let caseName = try #require(functions[name], "no ThemeId case for \(name)()")
            let theme = try #require(ThemeID(id: caseName.lowercased()), "unknown Kotlin theme \(caseName)")
            result[theme] = KotlinTheme(function: name, body: String(source[start.range.upperBound..<end]))
        }
        return result
    }

    private func argb(_ body: String, _ name: String, after: String? = nil) throws -> UInt32 {
        var scope = Substring(body)
        if let after, let found = body.range(of: after) { scope = body[found.upperBound...] }
        let rule = try Regex("\\b\(name) = Color\\(0x([0-9A-Fa-f]{8})\\)")
        let match = try #require(scope.firstMatch(of: rule), "no colour \(name)")
        return try #require(UInt32(match.output[1].substring ?? "", radix: 16))
    }

    private func number(_ body: String, _ name: String) throws -> Double {
        let rule = try Regex("\\b\(name) = (\\d+(?:\\.\\d+)?)")
        let match = try #require(body.firstMatch(of: rule), "no number \(name)")
        return try #require(Double(match.output[1].substring ?? ""))
    }

    @Test func everyThemeColourIsTheKotlinOne() throws {
        let themes = try kotlinThemes()
        #expect(themes.count == ThemeID.allCases.count)
        let core: [(String, KeyPath<DopeColors, RGBA>)] = [
            ("background", \.background), ("foreground", \.foreground), ("card", \.card),
            ("cardForeground", \.cardForeground), ("popover", \.popover), ("popoverForeground", \.popoverForeground),
            ("primary", \.primary), ("primaryForeground", \.primaryForeground), ("secondary", \.secondary),
            ("secondaryForeground", \.secondaryForeground), ("muted", \.muted), ("mutedForeground", \.mutedForeground),
            ("accent", \.accent), ("accentForeground", \.accentForeground), ("destructive", \.destructive),
            ("destructiveForeground", \.destructiveForeground), ("border", \.border), ("input", \.input),
            ("ring", \.ring), ("selectionRing", \.selectionRing), ("sidebar", \.sidebar),
            ("sidebarForeground", \.sidebarForeground), ("sidebarAccent", \.sidebarAccent),
            ("sidebarBorder", \.sidebarBorder), ("brand", \.brand), ("brandForeground", \.brandForeground),
            ("brandLine", \.brandLine), ("scrim", \.scrim),
        ]
        #expect(core.count == 28)
        for (theme, kotlin) in themes {
            let colors = theme.tokens.colors
            #expect(colors.isDark == kotlin.body.contains("isDark = true"), "\(theme): isDark")
            // The core colours come before `hues` in the Kotlin body: read only that part for them.
            let head = String(kotlin.body[..<(kotlin.body.range(of: "hues =")?.lowerBound ?? kotlin.body.endIndex)])
            for (name, token) in core {
                #expect(RGBA(try argb(head, name)) == colors[keyPath: token], "\(theme).\(name)")
            }
            for hue in ListHue.allCases {
                let palette = colors.hue(hue)
                #expect(RGBA(try argb(kotlin.body, "surface", after: "\(hue.key) =\n")) == palette.surface, "\(theme).\(hue.key).surface")
                #expect(RGBA(try argb(kotlin.body, "border", after: "\(hue.key) =\n")) == palette.border, "\(theme).\(hue.key).border")
                #expect(RGBA(try argb(kotlin.body, "ink", after: "\(hue.key) =\n")) == palette.ink, "\(theme).\(hue.key).ink")
            }
        }
    }

    /// A nullable colour of the Kotlin body (`name = null` or `name = Color(0x…)`), the first after `after`.
    private func optionalArgb(_ body: String, _ name: String, after: String) throws -> UInt32? {
        let found = try #require(body.range(of: after), "no \(after)")
        let rule = try Regex("\\b\(name) = (?:null|Color\\(0x([0-9A-Fa-f]{8})\\))")
        let match = try #require(body[found.upperBound...].firstMatch(of: rule), "no colour \(name)")
        guard let hex = match.output[1].substring else { return nil }
        let value: UInt32 = try #require(UInt32(hex, radix: 16))
        return value
    }

    @Test func everyThemesCardFillsInksAndCoverLookAreTheKotlinOnes() throws {
        // Neon (round 14): the calendar's fill and inks, a won't-do card's tint and a covered card's look.
        let inks: [(String, KeyPath<DopeColors, RGBA>)] = [
            ("cardText", \.cardText), ("cardTextMuted", \.cardTextMuted), ("cardCheck", \.cardCheck),
            ("cardCheckForeground", \.cardCheckForeground), ("cardRing", \.cardRing), ("cardSelection", \.cardSelection),
            ("wontDoTint", \.wontDoTint),
        ]
        let coverInks: [(String, KeyPath<CoverInks, RGBA?>)] = [
            ("text", \.text), ("time", \.time), ("input", \.input), ("tone", \.tone), ("primary", \.primary),
            ("primaryForeground", \.primaryForeground),
        ]
        for (theme, kotlin) in try kotlinThemes() {
            let colors = theme.tokens.colors
            for hue in ListHue.allCases {
                #expect(RGBA(try argb(kotlin.body, "card", after: "\(hue.key) =\n")) == colors.hue(hue).card, "\(theme).\(hue.key).card")
            }
            for (name, token) in inks {
                #expect(RGBA(try argb(kotlin.body, name)) == colors[keyPath: token], "\(theme).\(name)")
            }
            #expect(try optionalArgb(kotlin.body, "cardAccent", after: "cardSelection").map(RGBA.init) == colors.cardAccent, "\(theme).cardAccent")
            for (name, token) in coverInks {
                #expect(try optionalArgb(kotlin.body, name, after: "CoverInks(").map(RGBA.init) == colors.coverInks[keyPath: token], "\(theme).coverInks.\(name)")
            }
            #expect((colors.coverInks.textShadow == nil) == kotlin.body.contains("textShadow = null"), "\(theme).textShadow")
            let shapes = theme.tokens.shapes
            #expect(shapes.coverLit == kotlin.body.contains("coverLit = true"), "\(theme).coverLit")
            #expect((shapes.coverVignette == nil) == kotlin.body.contains("coverVignette = null"), "\(theme).coverVignette")
        }
        // Neon's text shadow and vignette, number for number.
        let neon = try #require(try kotlinThemes()[.neon])
        let shadowRule = try Regex(#"TextShadow\(offsetY = (\d+)\.dp, blur = (\d+)\.dp, color = Color\(0x([0-9A-Fa-f]{8})\)\)"#)
        let shadow = try #require(neon.body.firstMatch(of: shadowRule))
        let ours = try #require(ThemeID.neon.tokens.colors.coverInks.textShadow)
        #expect(ours.offsetY == CGFloat(Int(shadow.output[1].substring ?? "") ?? -1))
        #expect(ours.blur == CGFloat(Int(shadow.output[2].substring ?? "") ?? -1))
        #expect(ours.color == RGBA(UInt32(shadow.output[3].substring ?? "", radix: 16) ?? 0))
        let vignetteRule = try Regex(#"CoverVignette\(\s*widthShare = ([\d.]+)f,\s*height = ([\d.]+)\.dp,\s*stops ="#)
        let vignette = try #require(neon.body.firstMatch(of: vignetteRule), "no CoverVignette in Neon's Kotlin")
        let mine = try #require(ThemeID.neon.tokens.shapes.coverVignette)
        #expect(mine.widthShare == CGFloat(Double(vignette.output[1].substring ?? "") ?? -1))
        #expect(mine.height == CGFloat(Double(vignette.output[2].substring ?? "") ?? -1))
        let stopRule = try Regex(#"([\d.]+)f to Color\(0x([0-9A-Fa-f]{8})\)"#)
        let stops = neon.body[vignette.range.upperBound...].matches(of: stopRule).map {
            CoverVignette.Stop(location: CGFloat(Double($0.output[1].substring ?? "") ?? -1), color: RGBA(UInt32($0.output[2].substring ?? "", radix: 16) ?? 0))
        }
        #expect(stops == mine.stops)
    }

    @Test func everyThemeShapeAndWeightIsTheKotlinOne() throws {
        let shapeNames: [(String, KeyPath<DopeShapes, CGFloat>)] = [
            ("radiusControl", \.radiusControl), ("radiusCard", \.radiusCard), ("radiusPanel", \.radiusPanel),
            ("radiusSm", \.radiusSm), ("radiusMd", \.radiusMd), ("radiusLg", \.radiusLg), ("radiusXl", \.radiusXl),
            ("radiusCheck", \.radiusCheck), ("radiusMenu", \.radiusMenu), ("cardEdge", \.cardEdge),
            ("coverDim", \.coverDim),
        ]
        for (theme, kotlin) in try kotlinThemes() {
            let shapes = theme.tokens.shapes
            for (name, token) in shapeNames {
                #expect(abs(shapes[keyPath: token] - CGFloat(try number(kotlin.body, name))) < 1e-9, "\(theme).\(name)")
            }
            #expect(shapes.coverMount == kotlin.body.contains("coverMount = true"), "\(theme).coverMount")
            #expect((shapes.cardShadow == nil) == kotlin.body.contains("cardShadow = null"), "\(theme).cardShadow")
            #expect(theme.tokens.titleWeight == Int(try number(kotlin.body, "titleWeight")), "\(theme).titleWeight")
        }
        // Sakura's shadow.
        let source = try RepoRoot.read("\(RepoRoot.kotlinTheme)/ThemeData.kt")
        let shadow = try Regex(#"CardShadow\(offsetY = (\d+)\.dp, blur = (\d+)\.dp, color = Color\(0x([0-9A-Fa-f]{8})\)\)"#)
        let found = try #require(source.firstMatch(of: shadow))
        let ours = try #require(ThemeID.blossom.tokens.shapes.cardShadow)
        #expect(ours.offsetY == CGFloat(Int(found.output[1].substring ?? "") ?? -1))
        #expect(ours.blur == CGFloat(Int(found.output[2].substring ?? "") ?? -1))
        #expect(ours.color == RGBA(UInt32(found.output[3].substring ?? "", radix: 16) ?? 0))
    }

    @Test func theCatalogsFontFamiliesAndWeightsAreTheKotlinOnes() throws {
        let source = try RepoRoot.read("\(RepoRoot.kotlinTheme)/ThemeId.kt")
        let entry = try Regex(#"^\s+(\w+)\("([a-z0-9-]+)", "([^"]+)", ThemeScheme\.(\w+), ThemeFont\("([^"]+)"(?:, listOf\(([\d, ]+)\))?"#)
            .anchorsMatchLineEndings()
        let entries = source.matches(of: entry)
        #expect(entries.count == ThemeID.allCases.count)
        for match in entries {
            let id = String(match.output[2].substring ?? "")
            let theme = try #require(ThemeID(id: id))
            #expect(theme.title == String(match.output[3].substring ?? ""), "\(id)")
            #expect(theme.scheme.rawValue == String(match.output[4].substring ?? "").lowercased(), "\(id)")
            #expect(theme.font.googleName == String(match.output[5].substring ?? ""), "\(id)")
            let weights = match.output[6].substring.map { $0.split(separator: ",").compactMap { Int($0.trimmingCharacters(in: .whitespaces)) } }
            #expect(theme.font.weights == (weights ?? ThemeFont.defaultWeights), "\(id)")
        }
        #expect(entries.map { String($0.output[2].substring ?? "") } == ThemeID.allCases.map(\.id), "the order")
    }

    @Test func theTypeScaleSizesAreTheKotlinOnes() throws {
        let source = try RepoRoot.read("\(RepoRoot.kotlinTheme)/DopeTypography.kt")
        let scale = DopeTypography(design: .sans)
        let styles: [(String, DopeTextStyle)] = [
            ("body", scale.body), ("bodyMedium", scale.bodyMedium), ("cardTitle", scale.cardTitle),
            ("small", scale.small), ("weekday", scale.weekday), ("hourLabel", scale.hourLabel),
            ("dayNumber", scale.dayNumber), ("title", scale.title), ("input", scale.input),
        ]
        for (name, style) in styles {
            let rule = try Regex("val \(name): TextStyle = style\\((\\d+), (\\d+)")
            let match = try #require(source.firstMatch(of: rule), "no style \(name)")
            #expect(Int(match.output[1].substring ?? "") == Int(style.size), "\(name) size")
            #expect(Int(match.output[2].substring ?? "") == Int(style.lineHeight), "\(name) line height")
        }
    }

    // MARK: Icons (DopeIcons.kt)

    @Test func theIconsAreTheKotlinOnesInTheSameOrder() throws {
        let source = try RepoRoot.read("apps/android/ui/src/main/kotlin/com/todopia/ui/icons/DopeIcons.kt")
        let icon = try Regex(#"val (\w+): ImageVector by lazy \{\s*feather\(\s*"([^"]+)",([^)]*)\)"#)
        let string = try Regex(#""([^"]*)""#)
        let kotlin = source.matches(of: icon).map { match in
            (name: String(match.output[2].substring ?? ""),
             paths: String(match.output[3].substring ?? "").matches(of: string).map { String($0.output[1].substring ?? "") })
        }
        #expect(kotlin.count == DopeIcon.allCases.count)
        #expect(kotlin.map(\.name) == DopeIcon.allCases.map(\.featherName))
        for (theirs, ours) in zip(kotlin, DopeIcon.allCases) {
            #expect(theirs.paths == ours.paths, "\(theirs.name)")
        }
    }
}
