// The capture screen (spec §9; the iOS twin of apps/android/feature/capture/.../CaptureActivity.kt): one field with the
// keyboard up in its first frame, Return saves and closes, ＋ saves and clears for the next task. It reads no user data
// (it shows before the store hydrates): the theme comes from the environment the shell sets (`dopeTheme`).
public import SwiftUI
import TPDesign

public struct CaptureView: View {
    @Bindable private var model: CaptureModel
    private let onClose: () -> Void

    @FocusState private var focused: Bool
    @Environment(\.dope) private var dope

    /// `onClose` runs when the screen is done (Return or Done saved, or there was nothing to save).
    public init(model: CaptureModel, onClose: @escaping () -> Void) {
        self.model = model
        self.onClose = onClose
    }

    public var body: some View {
        let colors = dope.colors
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("New task")
                    .dopeText(\.title)
                    .dopeInk(\.foreground)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Button {
                    if model.close() { onClose() } else { focused = true }
                } label: {
                    Text("Done")
                        .dopeText(\.bodyMedium)
                        .dopeInk(\.foreground)
                        .frame(minWidth: DopeMetrics.touchTarget, minHeight: DopeMetrics.touchTarget)
                }
                .buttonStyle(.pressFeedback)
                .accessibilityLabel(Text("Done"))
            }
            HStack(spacing: 8) {
                TextField(text: $model.text, prompt: prompt) {
                    Text("Task title")
                }
                .focused($focused)
                .submitLabel(.done)
                .textInputAutocapitalization(.sentences)
                .autocorrectionDisabled(false)
                .dopeText(\.input)
                .foregroundStyle(colors.foreground.color)
                .tint(colors.brand.color)
                .onSubmit {
                    if model.submit() { onClose() } else { focused = true }
                }
                .accessibilityLabel(Text("Task title"))
                Button {
                    model.addAnother()
                    focused = true
                } label: {
                    Icon(.plus, size: DopeMetrics.iconSize)
                        .foregroundStyle(colors.brandForeground.color)
                        .frame(width: 36, height: 36)
                        .background(Circle().fill(colors.brand.color))
                        .frame(width: DopeMetrics.touchTarget, height: DopeMetrics.touchTarget)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.pressFeedback)
                .accessibilityLabel(Text("Add task and write another"))
            }
            .padding(.leading, 14)
            .padding(.trailing, 4)
            .padding(.vertical, 2)
            .background(dope.shapes.lg.fill(colors.card.color))
            .overlay(dope.shapes.lg.strokeBorder(colors.border.color, lineWidth: 1))
            status
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(colors.background.color.ignoresSafeArea())
        // The keyboard is up in the first frame: focus is set before the screen appears, without an animation.
        .defaultFocus($focused, true)
        .onAppear {
            var transaction = Transaction()
            transaction.disablesAnimations = true
            withTransaction(transaction) { focused = true }
        }
    }

    private var prompt: Text {
        model.status == .saved ? Text("Saved. Next task…") : Text("Add a task…")
    }

    @ViewBuilder
    private var status: some View {
        switch model.status {
        case .failed:
            Text("Could not save. Try again.")
                .dopeText(\.small)
                .dopeInk(\.destructive)
        case .saved:
            Text(savedLine)
                .dopeText(\.small)
                .dopeInk(\.mutedForeground)
        case .ready:
            EmptyView()
        }
    }

    private var savedLine: LocalizedStringKey {
        model.savedCount == 1 ? "1 task saved to Inbox" : "\(model.savedCount) tasks saved to Inbox"
    }
}
