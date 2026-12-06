// Port of the shared constants of apps/android/ui/src/main/kotlin/com/todopia/ui (Press.kt `TouchTarget`, Icon.kt
// `IconSize`, IconButton.kt `DISABLED_ALPHA`).
import CoreGraphics

/// Sizes shared by the primitives, in points.
public nonisolated enum DopeMetrics {
    /// The smallest touch target.
    public static let touchTarget: CGFloat = 44
    /// The default icon size: 18 on buttons (16 inline in text rows).
    public static let iconSize: CGFloat = 18
    /// An icon inline in a text row.
    public static let inlineIconSize: CGFloat = 16
    /// The opacity of a disabled control.
    public static let disabledOpacity: Double = 0.45
}
