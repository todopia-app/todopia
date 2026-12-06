// The fills of a task row's swipe actions (Android's SwipeBox draws `brand` / `brandForeground` on the right swipe and
// `secondary` / `secondaryForeground` on the left; iOS cannot draw the ink, see `SwipeTone.fill`). A dark theme's
// highlight is light under a dark ink, so its "Complete" / "Today" fill is that dark ink.
import TPDesign

/// The colour of one swipe action of a task row: a token pair of the theme designed to contrast (a fill and its ink).
enum SwipeTone: CaseIterable {
    /// "Complete" / "Reopen" (the right swipe): the highlight with its ink.
    case complete
    /// "Today" (the left swipe's first action): the highlight with its ink.
    case today
    /// "Schedule" (the left swipe's second action): the blue list hue (its ink on its surface), apart from "Today" beside
    /// it in every theme (`primary` is the highlight's own ink in half of them).
    case schedule

    /// The token pair of the action.
    func pair(_ c: DopeColors) -> (fill: RGBA, ink: RGBA) {
        switch self {
        case .complete, .today: (c.brand, c.brandForeground)
        case .schedule: (c.hues.blue.surface, c.hues.blue.ink)
        }
    }

    /// What `.tint` fills the action with. iOS draws a swipe action's title and icon white whatever the label's style
    /// asks (the tint is the fill only), so the pair is kept by its light half: the fill when the pair's ink is the
    /// lighter one (white on the highlight), else the ink itself (a pale fill's dark ink becomes the fill under the
    /// white title). Either way the white title sits on the half its pair contrasts it with. Sakura's pale-pink
    /// `secondary` fill under a white title was the unreadable "Schedule" (owner 2026-11-28).
    func fill(_ c: DopeColors) -> RGBA {
        let p = pair(c)
        return p.ink.relativeLuminance >= p.fill.relativeLuminance ? p.fill : p.ink
    }

    /// The colour iOS draws the action's title and icon in.
    static let title = RGBA.white
}
