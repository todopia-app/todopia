// Port of apps/android/components/src/main/kotlin/com/todopia/components/RowField.kt (web/src/lib/widgets/TaskRow.svelte
// `.edit`, features/sidebar/{TaskDraft,ListDraft}.svelte): the text field a row turns into while a new task, subtask or
// list is typed.
public import SwiftUI
import TPDesign

/// An inline field: it takes focus when it appears, Return calls `onDone` and keeps the keyboard (so Return can keep
/// adding), and losing focus after having had it calls `onBlur`. The owner decides what each means (create, cancel).
public struct RowField: View {
    @Binding private var text: String
    private let label: String
    private let placeholder: String
    private let onDone: () -> Void
    private let onBlur: () -> Void

    public init(
        text: Binding<String>, label: String, placeholder: String = "", onDone: @escaping () -> Void,
        onBlur: @escaping () -> Void
    ) {
        _text = text
        self.label = label
        self.placeholder = placeholder
        self.onDone = onDone
        self.onBlur = onBlur
    }

    @FocusState private var focused: Bool
    /// Return resigns the field before `onSubmit`; the focus it takes back right away is not a blur.
    @State private var submitting = false

    public var body: some View {
        TextField(text: $text, prompt: Text(verbatim: placeholder)) { Text(verbatim: label) }
            .dopeText(\.input)
            .textInputAutocapitalization(.sentences)
            .submitLabel(.done)
            .focused($focused)
            .onSubmit {
                submitting = true
                onDone()
                focused = true
            }
            .onChange(of: focused) { was, now in
                if now { submitting = false } else if was && !submitting { onBlur() }
            }
            .task { focused = true }
            .frame(minHeight: DopeMetrics.touchTarget)
            .accessibilityLabel(Text(verbatim: label))
    }
}
