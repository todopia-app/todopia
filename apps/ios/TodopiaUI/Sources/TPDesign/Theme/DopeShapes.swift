// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/theme/DopeShapes.kt
import CoreGraphics
import SwiftUI

/// A card's drop shadow (Sakura's pink shadow); every other theme has none.
public nonisolated struct CardShadow: Sendable, Hashable {
    public let offsetY: CGFloat
    public let blur: CGFloat
    public let color: RGBA
}

/// The web's `--cover-vignette` (`radial-gradient(ellipse <widthShare> <height> at 0 0, <stops>)`): an ellipse centred on
/// a covered card's top-left corner, its x radius `widthShare` of the card's width and its y radius `height` points,
/// filled by `stops` (position 0...1 along the radius, colour).
public nonisolated struct CoverVignette: Sendable, Hashable {
    public let widthShare: CGFloat
    public let height: CGFloat
    public let stops: [Stop]

    public struct Stop: Sendable, Hashable {
        public let location: CGFloat
        public let color: RGBA
    }

    init(widthShare: CGFloat, height: CGFloat, stops: [(CGFloat, RGBA)]) {
        self.widthShare = widthShare
        self.height = height
        self.stops = stops.map { Stop(location: $0.0, color: $0.1) }
    }
}

/// A theme's shapes and looks of the same names as the web's tokens, in points. A "pill" theme sets a 9999 control
/// radius: a corner is clamped to half the side (`DopeShapes.clamped(_:side:)`; SwiftUI's rounded rectangle does it
/// itself), so it is a circle or a stadium wherever it is used.
public nonisolated struct DopeShapes: Sendable, Hashable {
    /// Every control's corner: buttons, chips, inputs, rows, the progress rings.
    public let radiusControl: CGFloat
    public let radiusCard: CGFloat
    public let radiusPanel: CGFloat
    public let radiusSm: CGFloat
    public let radiusMd: CGFloat
    public let radiusLg: CGFloat
    public let radiusXl: CGFloat
    /// The checkbox's corner.
    public let radiusCheck: CGFloat
    /// A menu's corner, derived from its rows' (`min(lg, min(control, 16) + 8)`).
    public let radiusMenu: CGFloat
    /// The list-colour edge on a calendar card's left; 0 = none (Sakura).
    public let cardEdge: CGFloat
    public let cardShadow: CardShadow?
    /// The task cover is a mounted print with small corners (Paper, Espresso).
    public let coverMount: Bool
    /// Black over a cover photo in a dark theme, 0...1.
    public let coverDim: CGFloat
    /// A covered card's photo is clear: no dark scrim under its text (the web's `--cover-lit: 1`, Neon).
    public let coverLit: Bool
    /// A soft shade behind a covered card's text, over the scrim (the web's optional `--cover-vignette`), or nil.
    public let coverVignette: CoverVignette?
    /// A won't-do card's and bar's opacity (the web's `--wont-do-opacity`).
    public let wontDoOpacity: CGFloat

    init(
        radiusControl: CGFloat, radiusCard: CGFloat, radiusPanel: CGFloat, radiusSm: CGFloat, radiusMd: CGFloat,
        radiusLg: CGFloat, radiusXl: CGFloat, radiusCheck: CGFloat, radiusMenu: CGFloat, cardEdge: CGFloat,
        cardShadow: CardShadow?, coverMount: Bool, coverDim: CGFloat, coverLit: Bool, coverVignette: CoverVignette?,
        wontDoOpacity: CGFloat = DopeShapes.wontDo
    ) {
        self.radiusControl = radiusControl
        self.radiusCard = radiusCard
        self.radiusPanel = radiusPanel
        self.radiusSm = radiusSm
        self.radiusMd = radiusMd
        self.radiusLg = radiusLg
        self.radiusXl = radiusXl
        self.radiusCheck = radiusCheck
        self.radiusMenu = radiusMenu
        self.cardEdge = cardEdge
        self.cardShadow = cardShadow
        self.coverMount = coverMount
        self.coverDim = coverDim
        self.coverLit = coverLit
        self.coverVignette = coverVignette
        self.wontDoOpacity = wontDoOpacity
    }

    /// A calendar card's corner, a quarter of the card radius.
    public var radiusCalendarCard: CGFloat { radiusCard / 4 }

    /// The web's `--wont-do-opacity`, no theme overrides it.
    public static let wontDo: CGFloat = 0.4
    /// The opacity of a done calendar card (the calendar's literal on the web).
    public static let doneOpacity: CGFloat = 0.55
    /// The opacity of a not-yet-real occurrence (the calendar's literal on the web).
    public static let occurrenceOpacity: CGFloat = 0.7

    /// `radius` clamped to half of `side`: what a rounded rectangle draws for a 9999 pill radius.
    public static func clamped(_ radius: CGFloat, side: CGFloat) -> CGFloat {
        min(radius, side / 2)
    }

    // The theme's shapes as SwiftUI shapes (circular corners, as the web's `border-radius`).
    public var control: RoundedRectangle { RoundedRectangle(cornerRadius: radiusControl) }
    public var check: RoundedRectangle { RoundedRectangle(cornerRadius: radiusCheck) }
    public var card: RoundedRectangle { RoundedRectangle(cornerRadius: radiusCard) }
    public var menu: RoundedRectangle { RoundedRectangle(cornerRadius: radiusMenu) }
    public var sm: RoundedRectangle { RoundedRectangle(cornerRadius: radiusSm) }
    public var md: RoundedRectangle { RoundedRectangle(cornerRadius: radiusMd) }
    public var lg: RoundedRectangle { RoundedRectangle(cornerRadius: radiusLg) }
    public var xl: RoundedRectangle { RoundedRectangle(cornerRadius: radiusXl) }
    /// The corner of a calendar card or header bar.
    public var calendarCard: RoundedRectangle { RoundedRectangle(cornerRadius: radiusCalendarCard) }
}
