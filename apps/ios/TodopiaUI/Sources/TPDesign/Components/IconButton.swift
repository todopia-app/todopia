// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/IconButton.kt (web/src/lib/ui/IconButton.svelte)
import SwiftUI

/// A ghost icon button: a 44 pt touch target around a 36 pt control-cornered face that fills with the accent while
/// pressed. `label` is the accessible name (the icon itself is decorative).
public struct IconButton: View {
    private static let face: CGFloat = 36

    public let icon: DopeIcon
    public let label: String
    public let tint: KeyPath<DopeColors, RGBA>
    public let iconSize: CGFloat
    public let action: () -> Void

    public init(
        _ icon: DopeIcon, label: String, tint: KeyPath<DopeColors, RGBA> = \.mutedForeground,
        iconSize: CGFloat = DopeMetrics.iconSize, action: @escaping () -> Void
    ) {
        self.icon = icon
        self.label = label
        self.tint = tint
        self.iconSize = iconSize
        self.action = action
    }

    public var body: some View {
        Button(action: action) {
            Icon(icon, size: iconSize)
                .dopeInk(tint)
                .frame(width: Self.face, height: Self.face)
        }
        .buttonStyle(.pressFeedback)
        .accessibilityLabel(Text(verbatim: label))
    }
}
