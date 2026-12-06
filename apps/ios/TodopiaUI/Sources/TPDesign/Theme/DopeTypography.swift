// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/theme/DopeTypography.kt

import CoreText
import SwiftUI
import UIKit

/// The Dynamic Type curve a style scales on (`UIFontMetrics` text style): a 15 pt body follows the body curve, a
/// 12 pt time range the caption's.
public nonisolated enum DopeTextCategory: Sendable, Hashable {
    case caption, footnote, body, title3

    public var uiTextStyle: UIFont.TextStyle {
        switch self {
        case .caption: .caption1
        case .footnote: .footnote
        case .body: .body
        case .title3: .title3
        }
    }

    public var fontTextStyle: Font.TextStyle {
        switch self {
        case .caption: .caption
        case .footnote: .footnote
        case .body: .body
        case .title3: .title3
        }
    }
}

/// One text style: a size and a line height in points at the default Dynamic Type size, a CSS weight, the theme's
/// bundled family (or a system design), tracking in em and tabular figures. Sizes scale with Dynamic Type (``uiFont(scaledFor:)``, the `dopeText`
/// view modifier); the Android points (sp) map one to one.
public nonisolated struct DopeTextStyle: Sendable, Hashable {
    public let size: CGFloat
    public let lineHeight: CGFloat
    /// CSS weight, 100...900.
    public let weight: Int
    /// The theme's bundled family; nil draws the system font of `design`.
    public let family: ThemeFont?
    /// The system design: the font without a family, and the stand-in should the family's files fail to read.
    public let design: ThemeFontDesign
    /// Letter spacing in em (the web's `letter-spacing`).
    public let tracking: CGFloat
    /// Tabular figures (`font-feature-settings: "tnum"`), for times and counts that align.
    public let tabularFigures: Bool
    public let category: DopeTextCategory

    public init(
        size: CGFloat, lineHeight: CGFloat, weight: Int = 400, family: ThemeFont? = nil, design: ThemeFontDesign = .sans,
        tracking: CGFloat = 0, tabularFigures: Bool = false, category: DopeTextCategory = .body
    ) {
        self.size = size
        self.lineHeight = lineHeight
        self.weight = weight
        self.family = family
        self.design = family?.design ?? design
        self.tracking = tracking
        self.tabularFigures = tabularFigures
        self.category = category
    }

    /// The same style with other figures.
    func tabular() -> DopeTextStyle {
        DopeTextStyle(
            size: size, lineHeight: lineHeight, weight: weight, family: family, design: design, tracking: tracking,
            tabularFigures: true, category: category
        )
    }

    // MARK: UIKit

    /// The size at the given Dynamic Type setting (`traits` carries it; nil = the current one).
    public func scaledSize(for traits: UITraitCollection? = nil) -> CGFloat {
        UIFontMetrics(forTextStyle: category.uiTextStyle).scaledValue(for: size, compatibleWith: traits)
    }

    /// The theme family's font at `pointSize` (Core Text's, shared by UIKit and SwiftUI), nil without a family or when
    /// its files cannot be read.
    private func familyFont(pointSize: CGFloat) -> CTFont? {
        family.flatMap { ThemeFonts.font($0, weight: weight, size: pointSize, tabular: tabularFigures) }
    }

    /// The font at `pointSize` (the style's family or design, weight and figures).
    public func uiFont(pointSize: CGFloat) -> UIFont {
        if let themed = familyFont(pointSize: pointSize) { return themed.uiFont }
        var descriptor = UIFont.systemFont(ofSize: pointSize, weight: FontWeights.ui(weight)).fontDescriptor
        if design != .sans, let designed = descriptor.withDesign(design.systemDesign) { descriptor = designed }
        if tabularFigures {
            descriptor = descriptor.addingAttributes([
                .featureSettings: [[
                    UIFontDescriptor.FeatureKey.type: kNumberSpacingType,
                    UIFontDescriptor.FeatureKey.selector: kMonospacedNumbersSelector,
                ]],
            ])
        }
        return UIFont(descriptor: descriptor, size: pointSize)
    }

    /// The font, scaled for the Dynamic Type setting of `traits` (nil = the current one).
    public func uiFont(scaledFor traits: UITraitCollection? = nil) -> UIFont {
        uiFont(pointSize: scaledSize(for: traits))
    }

    /// The line height at `pointSize`: the style's ratio of line to size kept.
    public func scaledLineHeight(pointSize: CGFloat) -> CGFloat {
        (lineHeight * pointSize / size).rounded()
    }

    /// The paragraph style and kerning of the style at `pointSize`, for an `NSAttributedString` (a fixed line height,
    /// tracking in points).
    public func attributes(pointSize: CGFloat) -> [NSAttributedString.Key: Any] {
        let paragraph = NSMutableParagraphStyle()
        let line = scaledLineHeight(pointSize: pointSize)
        paragraph.minimumLineHeight = line
        paragraph.maximumLineHeight = line
        var attributes: [NSAttributedString.Key: Any] = [
            .font: uiFont(pointSize: pointSize),
            .paragraphStyle: paragraph,
        ]
        if tracking != 0 { attributes[.kern] = tracking * pointSize }
        return attributes
    }

    // MARK: SwiftUI

    /// The SwiftUI font at `pointSize`.
    public func font(pointSize: CGFloat) -> Font {
        if let themed = familyFont(pointSize: pointSize) { return Font(themed) }
        let base = Font.system(size: pointSize, weight: FontWeights.font(weight), design: design.fontDesign)
        return tabularFigures ? base.monospacedDigit() : base
    }

    /// The extra spacing between lines that makes the style's line height at `pointSize` (SwiftUI adds it to the
    /// font's own line height).
    public func lineSpacing(pointSize: CGFloat) -> CGFloat {
        max(0, scaledLineHeight(pointSize: pointSize) - uiFont(pointSize: pointSize).lineHeight)
    }
}

/// The type scale (web `--text-12 / 15 / 16 / 18`, plus the calendar's literals 13 and 20). One interface size, 15;
/// 12 for a card's time range; 13 for hour labels; 16 for a text input; 18 for a title; 20 for a day number. Line
/// heights follow the web's (1.45 on the body). The family is the theme's bundled font (a system design without one),
/// `titleWeight` its weight for the calendar's titles (web `--weight-title`, ``ThemeTokens/titleWeight``).
public nonisolated struct DopeTypography: Sendable, Hashable {
    /// Default Light and Dark's `--weight-title`.
    public static let defaultTitleWeight = 500

    /// All interface text: task titles, chips, menu rows.
    public let body: DopeTextStyle
    /// List names (500).
    public let bodyMedium: DopeTextStyle
    /// A calendar card's and bar's title (and its draft's and ghost's), in the theme's title weight.
    public let cardTitle: DopeTextStyle
    /// A card's time range.
    public let small: DopeTextStyle
    /// The date row's weekday; the caller upper-cases it.
    public let weekday: DopeTextStyle
    /// The calendar's hour labels, tabular figures.
    public let hourLabel: DopeTextStyle
    /// A date row's day number, tabular figures.
    public let dayNumber: DopeTextStyle
    /// The editor's title (600).
    public let title: DopeTextStyle
    /// A text input on a touch screen (16, never smaller).
    public let input: DopeTextStyle
    /// Counts and times in a row: the body with tabular figures.
    public let figures: DopeTextStyle

    /// The scale in a system design (no bundled family).
    public init(design: ThemeFontDesign, titleWeight: Int = DopeTypography.defaultTitleWeight) {
        self.init(family: nil, design: design, titleWeight: titleWeight)
    }

    /// The scale in a bundled family.
    public init(family: ThemeFont, titleWeight: Int = DopeTypography.defaultTitleWeight) {
        self.init(family: family, design: family.design, titleWeight: titleWeight)
    }

    private init(family: ThemeFont?, design: ThemeFontDesign, titleWeight: Int) {
        func style(
            _ size: CGFloat, _ line: CGFloat, _ weight: Int = 400, tracking: CGFloat = 0, tabular: Bool = false,
            category: DopeTextCategory = .body
        ) -> DopeTextStyle {
            DopeTextStyle(
                size: size, lineHeight: line, weight: weight, family: family, design: design, tracking: tracking,
                tabularFigures: tabular, category: category
            )
        }
        body = style(15, 22)
        bodyMedium = style(15, 22, 500)
        cardTitle = style(15, 20, titleWeight)
        small = style(12, 14, category: .caption)
        weekday = style(12, 14, 500, tracking: 0.06, category: .caption)
        hourLabel = style(13, 18, tabular: true, category: .footnote)
        dayNumber = style(20, 24, tabular: true, category: .title3)
        title = style(18, 25, 600, category: .title3)
        input = style(16, 22)
        figures = body.tabular()
    }

    /// The scale of a theme.
    public init(theme: ThemeID) {
        self.init(family: theme.font, titleWeight: theme.tokens.titleWeight)
    }
}
