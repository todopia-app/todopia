// Port of apps/android/components/src/main/kotlin/com/todopia/components/TagChip.kt
// The tag chips of web/src/lib/widgets (TagField, the editor's tag row).
public import SwiftUI
public import TPDesign

/// A tag as a read-only chip: `#name` in the hue's ink on its surface, the control's corner. `colorKey` is the tag's
/// stored colour (`""` and unknown values read as neutral). Pair it with a tap target of its own where it is pressable.
public struct TagChip: View, Equatable {
    public let name: String
    public let colorKey: String

    public init(_ name: String, colorKey: String = "") {
        self.name = name
        self.colorKey = colorKey
    }

    @Environment(\.dope) private var dope

    public var body: some View {
        let palette = dope.colors.hue(ListHue(key: colorKey))
        Text(verbatim: "#\(name)")
            .dopeText(\.small)
            .foregroundStyle(palette.ink.color)
            .lineLimit(1)
            .padding(.horizontal, 8)
            .padding(.vertical, 2)
            .background(palette.surface.color, in: dope.shapes.control)
    }

    public nonisolated static func == (a: TagChip, b: TagChip) -> Bool { a.name == b.name && a.colorKey == b.colorKey }
}
