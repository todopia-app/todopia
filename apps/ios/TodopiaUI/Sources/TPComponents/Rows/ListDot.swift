// Port of apps/android/components/src/main/kotlin/com/todopia/components/ListDot.kt
// The dot of web/src/lib/widgets/ListRow.svelte (and the colour dot of the list chips).
public import SwiftUI
public import TPDesign
public import TPModel

/// A list's colour dot: the hue's ink on a ring of its surface (the web's 10 px dot with a 3 px `box-shadow`). The ring
/// is drawn outside the dot's own `size`, so it takes no layout room.
public struct ListDot: View, Equatable {
    public let hue: ListHue
    public let size: CGFloat

    public init(_ hue: ListHue, size: CGFloat = TreeIndent.dotSize) {
        self.hue = hue
        self.size = size
    }

    @Environment(\.dope) private var dope
    private static let ring: CGFloat = 3

    public var body: some View {
        let palette = dope.colors.hue(hue)
        Circle()
            .fill(palette.ink.color)
            .frame(width: size, height: size)
            .background(Circle().fill(palette.surface.color).padding(-Self.ring))
            .accessibilityHidden(true)
    }

    public nonisolated static func == (a: ListDot, b: ListDot) -> Bool { a.hue == b.hue && a.size == b.size }
}

extension Hue {
    /// The theme hue of the model's hue (the rows carry the model's enum, the theme draws `ListHue`).
    public nonisolated var listHue: ListHue { ListHue(key: id) }
}
