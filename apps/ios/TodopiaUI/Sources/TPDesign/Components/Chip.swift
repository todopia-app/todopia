// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/Chip.kt
import SwiftUI

/// A chip: a control-cornered pill on the theme's `muted` surface, interface text, a 44 pt touch target around a 32 pt
/// face. `leading` sits before the content (a list's dot, an icon). `isSelected` is announced; the face fills with the
/// accent while pressed.
public struct Chip<Leading: View, Label: View>: View {
    private let face: ChipFace<Leading, Label>

    public init(
        isSelected: Bool = false, action: @escaping () -> Void, @ViewBuilder leading: () -> Leading,
        @ViewBuilder label: () -> Label
    ) {
        face = ChipFace(kind: .filled, isSelected: isSelected, action: action, leading: leading(), label: label())
    }

    public var body: some View { face }
}

extension Chip where Leading == EmptyView {
    public init(isSelected: Bool = false, action: @escaping () -> Void, @ViewBuilder label: () -> Label) {
        self.init(isSelected: isSelected, action: action, leading: { EmptyView() }, label: label)
    }
}

/// A chip with no surface of its own: quiet values (an empty schedule, a list's name) that fill with the accent on
/// press.
public struct GhostChip<Leading: View, Label: View>: View {
    private let face: ChipFace<Leading, Label>

    public init(
        isSelected: Bool = false, action: @escaping () -> Void, @ViewBuilder leading: () -> Leading,
        @ViewBuilder label: () -> Label
    ) {
        face = ChipFace(kind: .ghost, isSelected: isSelected, action: action, leading: leading(), label: label())
    }

    public var body: some View { face }
}

extension GhostChip where Leading == EmptyView {
    public init(isSelected: Bool = false, action: @escaping () -> Void, @ViewBuilder label: () -> Label) {
        self.init(isSelected: isSelected, action: action, leading: { EmptyView() }, label: label)
    }
}

/// A chip filled with the theme's highlight (`brand`, its ink `brandForeground`) when `highlighted`, else a
/// ``GhostChip``: the calendar's Today while today is off screen (the web's `.today-slot.away`).
public struct HighlightChip<Label: View>: View {
    private let face: ChipFace<EmptyView, Label>

    public init(highlighted: Bool, action: @escaping () -> Void, @ViewBuilder label: () -> Label) {
        face = ChipFace(
            kind: highlighted ? .highlight : .ghost, isSelected: false, action: action, leading: EmptyView(),
            label: label()
        )
    }

    public var body: some View { face }
}

enum ChipKind {
    case filled, ghost, highlight
}

private struct ChipFace<Leading: View, Label: View>: View {
    let kind: ChipKind
    let isSelected: Bool
    let action: () -> Void
    let leading: Leading
    let label: Label

    var body: some View {
        Button(action: action) {
            ChipContent(kind: kind, leading: leading, label: label)
        }
        .buttonStyle(ChipButtonStyle(kind: kind))
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}

private struct ChipContent<Leading: View, Label: View>: View {
    let kind: ChipKind
    let leading: Leading
    let label: Label
    @Environment(\.dope) private var dope

    var body: some View {
        let colors = dope.colors
        let ink: RGBA =
            switch kind {
            case .highlight: colors.brandForeground
            case .ghost: colors.mutedForeground
            case .filled: colors.foreground
            }
        HStack(spacing: 8) {
            leading
            label
        }
        .dopeText(\.body)
        .foregroundStyle(ink.color)
        .padding(.horizontal, 12)
        .frame(height: 32)
    }
}

/// The face and the press of a chip, inside a 44 pt target.
private struct ChipButtonStyle: ButtonStyle {
    let kind: ChipKind

    func makeBody(configuration: Configuration) -> some View {
        ChipButtonBody(configuration: configuration, kind: kind)
    }
}

private struct ChipButtonBody: View {
    let configuration: ButtonStyleConfiguration
    let kind: ChipKind
    @Environment(\.dope) private var dope
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        let colors = dope.colors
        let shape = dope.shapes.control
        let face: RGBA? =
            switch kind {
            case .highlight: colors.brand
            case .filled: colors.muted
            case .ghost: nil
            }
        configuration.label
            // The press fills over the face (a later `background` sits behind an earlier one).
            .background {
                if configuration.isPressed { shape.fill(colors.accent.color) }
            }
            .background {
                if let face { shape.fill(face.color) }
            }
            .opacity(isEnabled ? 1 : DopeMetrics.disabledOpacity)
            .frame(minWidth: DopeMetrics.touchTarget, minHeight: DopeMetrics.touchTarget)
            .contentShape(Rectangle())
    }
}

/// A list's dot (the hue's ink, 10 pt) for a chip's `leading` slot or a row. A circle by design: it does not follow the
/// theme's control corner (`--radius-full` stays round).
public struct HueDot: View {
    public let ink: RGBA
    public let size: CGFloat

    public init(ink: RGBA, size: CGFloat = 10) {
        self.ink = ink
        self.size = size
    }

    public var body: some View {
        Circle().fill(ink.color).frame(width: size, height: size).accessibilityHidden(true)
    }
}
