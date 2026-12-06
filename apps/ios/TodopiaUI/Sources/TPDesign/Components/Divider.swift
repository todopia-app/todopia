// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/Divider.kt
import SwiftUI

/// A hairline (one device pixel) in the theme's `border`: horizontal fills the width, vertical the height.
public struct DopeDivider: View {
    public let axis: Axis

    public init(_ axis: Axis = .horizontal) {
        self.axis = axis
    }

    @Environment(\.dope) private var dope
    @Environment(\.displayScale) private var displayScale

    public var body: some View {
        let thickness = 1 / max(displayScale, 1)
        Rectangle()
            .fill(dope.colors.border.color)
            .frame(width: axis == .vertical ? thickness : nil, height: axis == .horizontal ? thickness : nil)
            .accessibilityHidden(true)
    }
}
