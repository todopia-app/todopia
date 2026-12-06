// Port of apps/android/feature/account/src/main/kotlin/com/todopia/feature/account/SettingsControls.kt
// (web/src/lib/features/account/Group.svelte, Row.svelte, Switch.svelte, ui/Segmented.svelte): a titled group of rows on
// the theme's card, a row with its label and hint, a switch, a segmented control, a menu-trigger chip. The controls
// are the system's (Toggle, Picker, Menu, NavigationLink) drawn in the theme's tokens, so Dynamic Type, VoiceOver and
// the keyboard come with them.
import SwiftUI
import TPDesign

/// A titled group of rows (web `Group.svelte`): the title above, the rows on the theme's card with no outline, clipped
/// to the theme's large corner, a groove of the page's ground between the rows (``RowDivider``).
struct SettingsGroup<Content: View>: View {
    @Environment(\.dope) private var dope
    let title: String
    let footer: String?
    let content: Content

    init(_ title: String, footer: String? = nil, @ViewBuilder content: () -> Content) {
        self.title = title
        self.footer = footer
        self.content = content()
    }

    var body: some View {
        let colors = dope.colors
        VStack(alignment: .leading, spacing: 8) {
            Text(verbatim: title)
                .dopeText(\.bodyMedium)
                .dopeInk(\.mutedForeground)
                .padding(.horizontal, 16)
                .accessibilityAddTraits(.isHeader)
            VStack(spacing: 0) { content }
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(colors.card.color)
                .clipShape(dope.shapes.lg)
            if let footer {
                Text(verbatim: footer)
                    .dopeText(\.small)
                    .dopeInk(\.mutedForeground)
                    .padding(.horizontal, 16)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

/// The groove between the rows of a group: the page's ground showing through, inset like the rows' text.
struct RowDivider: View {
    @Environment(\.dope) private var dope

    var body: some View {
        Rectangle().fill(dope.colors.background.color).frame(height: 1).padding(.horizontal, 16).accessibilityHidden(true)
    }
}

/// A row's label with its hint under it.
struct RowText: View {
    let label: String
    let hint: String?

    init(_ label: String, hint: String? = nil) {
        self.label = label
        self.hint = hint
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: label).dopeText(\.body)
            if let hint {
                Text(verbatim: hint).dopeText(\.small).dopeInk(\.mutedForeground)
            }
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
    }
}

/// A row (web `Row.svelte`): the label and its hint on the leading side, the control on the trailing side. When the label
/// would not fit on one line beside the control (a large text size), the control goes under the text; `fill` puts a
/// wide control (a segmented one) under it always, filling the row. A disabled row is muted.
struct SettingsRow<Trailing: View>: View {
    @Environment(\.isEnabled) private var isEnabled
    let label: String
    let hint: String?
    let fill: Bool
    let trailing: Trailing

    init(_ label: String, hint: String? = nil, fill: Bool = false, @ViewBuilder trailing: () -> Trailing) {
        self.label = label
        self.hint = hint
        self.fill = fill
        self.trailing = trailing()
    }

    var body: some View {
        Group {
            if fill {
                stacked
            } else {
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .center, spacing: 16) {
                        RowText(label, hint: hint)
                        Spacer(minLength: 8)
                        trailing
                    }
                    stacked
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .frame(minHeight: DopeMetrics.touchTarget + 8, alignment: .leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        .opacity(isEnabled ? 1 : DopeMetrics.disabledOpacity)
    }

    private var stacked: some View {
        VStack(alignment: .leading, spacing: 10) {
            RowText(label, hint: hint)
            trailing
        }
    }
}

extension SettingsRow where Trailing == EmptyView {
    init(_ label: String, hint: String? = nil) {
        self.init(label, hint: hint, fill: false) { EmptyView() }
    }
}

/// A row with a switch: the whole row is the toggle (a switch to VoiceOver, the label its name, the hint its hint).
struct SwitchRow: View {
    let label: String
    let hint: String?
    let isOn: Bool
    let set: @MainActor (Bool) -> Void

    init(_ label: String, isOn: Bool, hint: String? = nil, set: @escaping @MainActor (Bool) -> Void) {
        self.label = label
        self.hint = hint
        self.isOn = isOn
        self.set = set
    }

    var body: some View {
        Toggle(isOn: Binding(get: { isOn }, set: set)) {
            RowText(label, hint: hint)
        }
        .toggleStyle(DopeSwitchStyle())
    }
}

/// The switch's look in the theme's tokens: a track in the primary (the border when off) and a knob in its foreground
/// (the page's ground when off), so a theme whose highlight is white still shows where the knob is. The row is the
/// button; its state is announced as a switch's.
struct DopeSwitchStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        DopeSwitchBody(configuration: configuration)
    }
}

private struct DopeSwitchBody: View {
    let configuration: ToggleStyleConfiguration
    @Environment(\.dope) private var dope
    @Environment(\.isEnabled) private var isEnabled

    private static let width: CGFloat = 51
    private static let height: CGFloat = 31
    private static let inset: CGFloat = 2

    var body: some View {
        let colors = dope.colors
        let on = configuration.isOn
        Button {
            configuration.isOn.toggle()
        } label: {
            HStack(alignment: .center, spacing: 16) {
                configuration.label
                Spacer(minLength: 8)
                ZStack(alignment: on ? .trailing : .leading) {
                    Capsule().fill((on ? colors.primary : colors.border).color)
                    Circle()
                        .fill((on ? colors.primaryForeground : colors.background).color)
                        .padding(Self.inset)
                        .frame(width: Self.height, height: Self.height)
                }
                .frame(width: Self.width, height: Self.height)
                .dopeAnimation(\.fast, value: on)
                .accessibilityHidden(true)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .frame(minHeight: DopeMetrics.touchTarget + 8)
            .contentShape(Rectangle())
            .opacity(isEnabled ? 1 : DopeMetrics.disabledOpacity)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityValue(Text(verbatim: on ? SettingsStrings.on : SettingsStrings.off))
        .accessibilityAddTraits(.isToggle)
    }
}

/// A segmented control (web `ui/Segmented.svelte`): one segment is chosen, raised on the track in the page's ground; a tap
/// on a segment runs `select`, also on the chosen one (choosing the current sound plays it again). Drawn in the theme's
/// control corner, not the system's, so a theme that squares or rounds its controls does it here too. The group is
/// named `label` and each segment is a button that is selected or not. At a text size where the segments no longer fit
/// in a row they stack.
struct SegmentedChoice<Value: Hashable>: View {
    @Environment(\.dope) private var dope
    let label: String
    let options: [ChoiceOption<Value>]
    let selection: Value
    let select: @MainActor (Value) -> Void

    private static var gap: CGFloat { 2 }

    var body: some View {
        ViewThatFits(in: .horizontal) {
            track(HStack(spacing: Self.gap) { segments(wrap: false) })
            track(VStack(spacing: Self.gap) { segments(wrap: true) })
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(verbatim: label))
    }

    private func track(_ segments: some View) -> some View {
        segments
            .padding(Self.gap)
            .background(dope.colors.muted.color, in: dope.shapes.control)
    }

    private func segments(wrap: Bool) -> some View {
        ForEach(options) { option in
            let on = option.value == selection
            Button {
                select(option.value)
            } label: {
                Text(verbatim: option.title)
                    .dopeText(\.body)
                    .fontWeight(on ? .medium : .regular)
                    .foregroundStyle((on ? dope.colors.foreground : dope.colors.mutedForeground).color)
                    .lineLimit(wrap ? nil : 1)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 12)
                    .frame(maxWidth: .infinity, minHeight: DopeMetrics.touchTarget - 2 * Self.gap)
                    .background {
                        if on {
                            dope.shapes.control.fill(dope.colors.background.color)
                            dope.shapes.control.strokeBorder(dope.colors.border.color, lineWidth: 1)
                        }
                    }
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(on ? .isSelected : [])
        }
    }
}

/// A chip showing the current choice with a chevron; a tap opens a menu of the options, the current one marked
/// (Android's `ChoiceChip`). Announced as "`label`, `current`".
struct ChoiceMenu<Value: Hashable>: View {
    @Environment(\.dope) private var dope
    let label: String
    let options: [ChoiceOption<Value>]
    let selection: Value
    let select: @MainActor (Value) -> Void

    var body: some View {
        let current = options.first { $0.value == selection }?.title ?? ""
        Menu {
            Picker(selection: Binding(get: { selection }, set: select)) {
                ForEach(options) { Text(verbatim: $0.title).tag($0.value) }
            } label: {
                Text(verbatim: label)
            }
        } label: {
            HStack(spacing: 6) {
                Text(verbatim: current).dopeText(\.body).lineLimit(1)
                Icon(.chevronDown, size: DopeMetrics.inlineIconSize)
            }
            .foregroundStyle(dope.colors.mutedForeground.color)
            .padding(.horizontal, 12)
            .frame(minHeight: DopeMetrics.touchTarget)
            .contentShape(Rectangle())
        }
        .accessibilityLabel(Text(verbatim: label))
        .accessibilityValue(Text(verbatim: current))
    }
}

/// A row that is one action: its text in the ink, a trailing accessory, the whole row the button.
struct ActionRowLabel: View {
    @Environment(\.dope) private var dope
    let title: String
    let accessory: DopeIcon?

    var body: some View {
        HStack(spacing: 8) {
            Text(verbatim: title).dopeText(\.body)
            Spacer(minLength: 0)
            if let accessory { Icon(accessory, size: DopeMetrics.inlineIconSize).dopeInk(\.mutedForeground) }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .frame(minHeight: DopeMetrics.touchTarget + 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }
}
