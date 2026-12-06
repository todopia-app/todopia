// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/Press.kt
import SwiftUI

/// Press feedback in the same frame as the touch: while the button is pressed the control shape fills with the theme's
/// `accent`. It also makes the button at least a touch target (44 pt) in both directions, with the whole of that area
/// tappable, and dims it while disabled. `Button(...).buttonStyle(.pressFeedback)`.
public struct PressFeedbackStyle: ButtonStyle {
    /// Whether the button grows to the 44 pt touch target.
    public let minTouch: Bool

    public init(minTouch: Bool = true) {
        self.minTouch = minTouch
    }

    public func makeBody(configuration: Configuration) -> some View {
        PressFeedbackBody(configuration: configuration, minTouch: minTouch)
    }
}

extension ButtonStyle where Self == PressFeedbackStyle {
    /// ``PressFeedbackStyle`` with the touch target.
    public static var pressFeedback: PressFeedbackStyle { PressFeedbackStyle() }
}

private struct PressFeedbackBody: View {
    let configuration: ButtonStyleConfiguration
    let minTouch: Bool
    @Environment(\.dope) private var dope
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        let shape = dope.shapes.control
        configuration.label
            .background(configuration.isPressed ? dope.colors.accent.color : .clear, in: shape)
            .frame(
                minWidth: minTouch ? DopeMetrics.touchTarget : nil,
                minHeight: minTouch ? DopeMetrics.touchTarget : nil
            )
            .contentShape(Rectangle())
            .opacity(isEnabled ? 1 : DopeMetrics.disabledOpacity)
    }
}
