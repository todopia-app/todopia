// Port of apps/android/feature/account/src/main/kotlin/com/todopia/feature/account/Form.kt, in SwiftUI idioms: native
// text fields with content types (the system's password manager and one-time-code autofill), the return key moving
// focus, Dynamic Type through TPDesign's text styles.
import SwiftUI
import TPDesign

/// Where the signed-out flow is.
enum AccountRoute: Hashable {
    case signIn, signUp, reset
}

/// The fields of the account screens, for focus.
enum AccountField: Hashable {
    case email, password, code, newPassword
}

/// The signed-out screens' page: the theme's background, a centred card at most 400 pt wide that scrolls above the
/// keyboard. A screen's content never blocks the rest of the page.
struct AccountPage<Content: View>: View {
    @Environment(\.dope) private var dope
    let content: Content

    init(@ViewBuilder content: () -> Content) {
        self.content = content()
    }

    var body: some View {
        let colors = dope.colors
        let shape = dope.shapes.xl
        ScrollView {
            VStack(alignment: .leading, spacing: 16) { content }
                .padding(24)
                .frame(maxWidth: 400)
                .background(colors.card.color, in: shape)
                .overlay { shape.strokeBorder(colors.border.color, lineWidth: 1) }
                .padding(.horizontal, 16)
                .padding(.vertical, 24)
                .frame(maxWidth: .infinity)
        }
        .scrollBounceBehavior(.basedOnSize)
        .scrollDismissesKeyboard(.interactively)
        .background(colors.background.color.ignoresSafeArea())
    }
}

/// The app's name (the package has no image resources: the mark itself is the shell's).
struct Brand: View {
    var body: some View {
        Text(verbatim: AccountStrings.brand).dopeText(\.title).accessibilityHidden(true)
    }
}

struct FormTitle: View {
    let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(verbatim: text).dopeText(\.title).accessibilityAddTraits(.isHeader)
    }
}

/// A line of explanation in the muted ink.
struct Hint: View {
    let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(verbatim: text).dopeText(\.body).dopeInk(\.mutedForeground).fixedSize(horizontal: false, vertical: true)
    }
}

/// A failure, announced to VoiceOver when it appears or changes; the text is an `AuthMessages` sentence.
struct ErrorText: View {
    @Environment(\.dope) private var dope
    let message: String?

    init(_ message: String?) {
        self.message = message
    }

    var body: some View {
        if let message {
            Text(verbatim: message)
                .dopeText(\.body)
                .foregroundStyle(dope.colors.hues.red.ink.color)
                .fixedSize(horizontal: false, vertical: true)
                .id(message)
                .onAppear { AccessibilityNotification.Announcement(message).post() }
        }
    }
}

/// A confirmation or progress line, announced politely.
struct StatusText: View {
    let message: String?

    init(_ message: String?) {
        self.message = message
    }

    var body: some View {
        if let message {
            Text(verbatim: message)
                .dopeText(\.body)
                .dopeInk(\.mutedForeground)
                .fixedSize(horizontal: false, vertical: true)
                .id(message)
                .onAppear { AccessibilityNotification.Announcement(message).post() }
        }
    }
}

/// A field with its visible label above it; the label is also the field's accessible name. `secure` hides the text.
struct LabeledField<Trailing: View>: View {
    @Environment(\.dope) private var dope
    let label: String
    @Binding var text: String
    let id: AccountField
    let focus: FocusState<AccountField?>.Binding
    let keyboard: UIKeyboardType
    let contentType: UITextContentType?
    let secure: Bool
    let submitLabel: SubmitLabel
    let onSubmit: () -> Void
    let trailing: Trailing

    init(
        label: String, text: Binding<String>, id: AccountField, focus: FocusState<AccountField?>.Binding,
        keyboard: UIKeyboardType = .default, contentType: UITextContentType? = nil, secure: Bool = false,
        submitLabel: SubmitLabel = .next, onSubmit: @escaping () -> Void, @ViewBuilder trailing: () -> Trailing
    ) {
        self.label = label
        _text = text
        self.id = id
        self.focus = focus
        self.keyboard = keyboard
        self.contentType = contentType
        self.secure = secure
        self.submitLabel = submitLabel
        self.onSubmit = onSubmit
        self.trailing = trailing()
    }

    var body: some View {
        let colors = dope.colors
        let shape = dope.shapes.control
        VStack(alignment: .leading, spacing: 6) {
            Text(verbatim: label).dopeText(\.small).dopeInk(\.mutedForeground).accessibilityHidden(true)
            HStack(spacing: 8) {
                field
                    .dopeText(\.input)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(keyboard)
                    .textContentType(contentType)
                    .submitLabel(submitLabel)
                    .focused(focus, equals: id)
                    .onSubmit(onSubmit)
                    .accessibilityLabel(Text(verbatim: label))
                trailing
            }
            .padding(.leading, 12)
            .padding(.trailing, 4)
            .frame(minHeight: DopeMetrics.touchTarget)
            .background(colors.background.color, in: shape)
            .overlay { shape.strokeBorder(colors.input.color, lineWidth: 1) }
            .contentShape(shape)
            .onTapGesture { focus.wrappedValue = id }
        }
    }

    @ViewBuilder private var field: some View {
        if secure {
            SecureField("", text: $text)
        } else {
            TextField("", text: $text)
        }
    }
}

extension LabeledField where Trailing == EmptyView {
    init(
        label: String, text: Binding<String>, id: AccountField, focus: FocusState<AccountField?>.Binding,
        keyboard: UIKeyboardType = .default, contentType: UITextContentType? = nil, secure: Bool = false,
        submitLabel: SubmitLabel = .next, onSubmit: @escaping () -> Void
    ) {
        self.init(
            label: label, text: text, id: id, focus: focus, keyboard: keyboard, contentType: contentType,
            secure: secure, submitLabel: submitLabel, onSubmit: onSubmit, trailing: { EmptyView() }
        )
    }
}

/// A password field with a Show / Hide switch. The field is swapped between its hidden and visible forms over one text;
/// the swap keeps the focus the field had.
struct PasswordField: View {
    let label: String
    @Binding var text: String
    let id: AccountField
    let focus: FocusState<AccountField?>.Binding
    var isNew = false
    var submitLabel: SubmitLabel = .done
    let onSubmit: () -> Void
    @State private var visible = false

    init(
        label: String, text: Binding<String>, id: AccountField, focus: FocusState<AccountField?>.Binding,
        isNew: Bool = false, submitLabel: SubmitLabel = .done, onSubmit: @escaping () -> Void
    ) {
        self.label = label
        _text = text
        self.id = id
        self.focus = focus
        self.isNew = isNew
        self.submitLabel = submitLabel
        self.onSubmit = onSubmit
    }

    var body: some View {
        LabeledField(
            label: label, text: $text, id: id, focus: focus, keyboard: .default,
            contentType: isNew ? .newPassword : .password, secure: !visible, submitLabel: submitLabel,
            onSubmit: onSubmit
        ) {
            GhostChip(action: toggle) {
                Text(verbatim: visible ? AccountStrings.hide : AccountStrings.show)
            }
            .accessibilityLabel(Text(verbatim: visible ? AccountStrings.hidePassword : AccountStrings.showPassword))
        }
    }

    private func toggle() {
        let hadFocus = focus.wrappedValue == id
        visible.toggle()
        // The swapped field is a new view: give it the focus the old one had once it exists.
        if hadFocus { Task { focus.wrappedValue = id } }
    }
}

/// The look of an `AccountButton`: the web's `Button` variants (primary, secondary, danger).
enum AccountButtonKind {
    case primary, secondary, danger
}

/// A full-width button: `busy` shows a spinner and refuses another press (the page stays usable); `kind` picks the
/// primary, secondary or danger look.
struct AccountButton: View {
    let title: String
    var kind: AccountButtonKind = .primary
    var busy = false
    let action: () -> Void

    var body: some View {
        Button {
            if !busy { action() }
        } label: {
            AccountButtonLabel(title: title, kind: kind, busy: busy)
        }
        .buttonStyle(AccountButtonStyle(kind: kind))
        .accessibilityValue(busy ? Text(verbatim: AccountStrings.working) : Text(verbatim: ""))
    }
}

private struct AccountButtonLabel: View {
    @Environment(\.dope) private var dope
    let title: String
    let kind: AccountButtonKind
    let busy: Bool

    var body: some View {
        HStack(spacing: 8) {
            if busy { ProgressView().controlSize(.small).tint(AccountButtonStyle.ink(kind, dope.colors).color) }
            Text(verbatim: title).dopeText(\.bodyMedium).lineLimit(1).minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity, minHeight: DopeMetrics.touchTarget)
        .padding(.horizontal, 16)
    }
}

private struct AccountButtonStyle: ButtonStyle {
    let kind: AccountButtonKind

    static func ink(_ kind: AccountButtonKind, _ colors: DopeColors) -> RGBA {
        switch kind {
        case .primary: colors.primaryForeground
        case .secondary: colors.secondaryForeground
        case .danger: colors.hues.red.ink
        }
    }

    func makeBody(configuration: Configuration) -> some View {
        AccountButtonBody(configuration: configuration, kind: kind)
    }
}

private struct AccountButtonBody: View {
    let configuration: ButtonStyleConfiguration
    let kind: AccountButtonKind
    @Environment(\.dope) private var dope
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        let colors = dope.colors
        let shape = dope.shapes.control
        let fill: RGBA =
            switch kind {
            case .primary: colors.primary
            case .secondary: colors.secondary
            case .danger: colors.hues.red.surface
            }
        let edge: RGBA? = kind == .danger ? colors.hues.red.border : nil
        configuration.label
            .foregroundStyle(AccountButtonStyle.ink(kind, colors).color)
            .background(fill.color, in: shape)
            .overlay {
                if let edge { shape.strokeBorder(edge.color, lineWidth: 1) }
            }
            // The press shows in the same frame as the touch.
            .opacity(configuration.isPressed ? 0.7 : (isEnabled ? 1 : DopeMetrics.disabledOpacity))
            .contentShape(shape)
    }
}

/// An underlined text link (a 44 pt touch target).
struct TextLink: View {
    @Environment(\.dope) private var dope
    let title: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(verbatim: title)
                .dopeText(\.body)
                .underline()
                .multilineTextAlignment(.leading)
                .frame(minHeight: DopeMetrics.touchTarget, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(dope.colors.foreground.color)
    }
}
