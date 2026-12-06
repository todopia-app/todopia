// Port of apps/android/feature/editor/src/main/kotlin/com/todopia/feature/editor/description/DescriptionSection.kt and
// FormatBar.kt (web TaskEditor.svelte's description, spec M2c §6.5; Android spec §8.3). The Markdown source is shown
// formatted, what you see is what you get, in one live text view (`LiveMarkdownField.swift`), the same layout read-only
// and while edited (owner 2026-11-28: the web's TipTap editor is the model). Read-only (not edited, not empty) a link
// opens, a box toggles, a heading folds and a tap edits there. Saved after a 1 s pause in typing, when the field gives
// up the keyboard and when the editor closes, as `task.setDescription` of the editor's session (one undo step per
// session); a draft keeps it until it is created. A box toggled saves at once. While it is edited the editor shows the
// formatting bar instead of its footer (each button one pure edit of `MarkdownEdits`, a mark with no selection marks
// what is typed next), and typing follows `LiveEditing.swift`: Return continues a list, Backspace deletes what is shown.
import Observation
import SwiftUI
import TPDesign
import UIKit

/// The description's save delay after the last keystroke.
let saveDelayMilliseconds = 1000

struct DescriptionSection: View {
    @Bindable var model: EditorModel
    let controller: DescriptionController
    @Binding var editing: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            MarkdownTextView(
                text: $model.description, controller: controller, editable: editing || model.description.isEmpty,
                folded: model.folded, placeholder: EditorStrings.descriptionPlaceholder,
                onTaskToggled: { model.flushDescription() },
                onReadOnlyToggle: { model.toggleTaskItem(line: $0) },
                onToggleFold: model.isDraft ? nil : { model.toggleFold($0) },
                onSetFolds: { model.setFolds($0) }
            ) { focused in
                if !focused { model.flushDescription() }
                editing = focused
            }
            .frame(maxWidth: .infinity, minHeight: DopeMetrics.touchTarget, alignment: .topLeading)
            if model.descriptionTooLong {
                Text(verbatim: EditorStrings.descriptionTooLong).dopeText(\.body).dopeInk(\.destructive)
            }
        }
        // The save after a pause in typing; every keystroke restarts the wait.
        .task(id: model.description) {
            do {
                try await Task.sleep(for: .milliseconds(saveDelayMilliseconds))
            } catch {
                return
            }
            model.flushDescription()
        }
    }
}

/// The bridge between the formatting bar and the text view: the edits apply to the view's text and selection, and the
/// bar's lit buttons follow the selection.
@Observable
@MainActor
final class DescriptionController {
    private(set) var state = FormatState()
    @ObservationIgnored weak var textView: UITextView?
    /// Hands the edited text back to the binding.
    @ObservationIgnored var onText: ((String) -> Void)?
    /// True while an edit of the bar (or of Return) is being written: the view's own delegate stays out.
    @ObservationIgnored private(set) var applying = false
    /// The marks a bar button set with no selection: what is typed next takes (true) or leaves (false) them.
    @ObservationIgnored var pending: [Mark: Bool] = [:] {
        didSet { if pending != oldValue { selectionChanged() } }
    }
    /// True while the link prompt is up: the field's losing the keyboard to it is no end of editing.
    @ObservationIgnored private(set) var prompting = false

    private var live: LiveTextView? { textView as? LiveTextView }

    func selectionChanged() {
        guard let v = textView else { return }
        let sel = selection(of: v)
        var next = formatState(U16(v.text ?? ""), sel)
        // With no selection the marks are the caret's (TipTap's: the text before it, a pending choice first).
        if sel.collapsed, let live, let doc = live.styler.doc, live.styler.isCurrent(live.textStorage) {
            next.bold = pending[.bold] ?? caretIsIn(doc, sel.start, .bold)
            next.italic = pending[.italic] ?? caretIsIn(doc, sel.start, .italic)
            next.strike = pending[.strike] ?? caretIsIn(doc, sel.start, .strike)
            next.code = pending[.code] ?? caretIsIn(doc, sel.start, .code)
            next.link = linkSpan(doc, sel) != nil
        }
        if next != state { state = next }
    }

    func selection(of v: UITextView) -> TextSel {
        let r = v.selectedRange
        return TextSel(r.location, r.location + r.length)
    }

    /// Runs one formatting edit at the view's selection.
    func apply(_ edit: (U16, TextSel) -> TextEdit?) {
        guard let v = textView, let e = edit(U16(v.text ?? ""), selection(of: v)) else { return }
        write(e, into: v)
    }

    /// A mark button: on a selection it marks or unmarks it; with none, what is typed next (TipTap's stored marks).
    func toggleMark(_ mark: Mark) {
        guard let v = live, v.selectedRange.length == 0, let doc = v.styler.doc, v.styler.isCurrent(v.textStorage) else {
            apply { TPEditor.toggleMark($0, $1, mark) }
            return
        }
        let inside = caretIsIn(doc, v.selectedRange.location, mark)
        let next = !(pending[mark] ?? inside)
        pending[mark] = next == inside ? nil : next
    }

    /// Writes `e`'s changes as the view's own replacements (so the system's undo knows them), then its selection.
    func write(_ e: TextEdit, into v: UITextView) {
        applying = true
        defer { applying = false }
        let expected = e.apply(to: v.text ?? "")
        for c in e.changes.reversed() {
            guard let from = v.position(from: v.beginningOfDocument, offset: c.start),
                  let to = v.position(from: v.beginningOfDocument, offset: c.end),
                  let range = v.textRange(from: from, to: to) else { continue }
            v.replace(range, withText: c.text)
        }
        // The text system may still "smarten" what is written (`---` into a dash when another view's input traits are
        // in effect): the edit's text is the source, so it is put back as computed.
        if v.text != expected {
            v.textStorage.replaceCharacters(in: NSRange(location: 0, length: v.textStorage.length), with: expected)
        }
        let length = (v.text as NSString?)?.length ?? 0
        let lo = min(max(e.selection.min, 0), length)
        let hi = min(max(e.selection.max, lo), length)
        v.selectedRange = NSRange(location: lo, length: hi - lo)
        (v as? LiveTextView)?.restyle()
        onText?(v.text ?? "")
        selectionChanged()
    }

    /// Checks or unchecks `task`'s box in place (the selection stays).
    func toggle(_ task: LiveTask) {
        guard let v = textView else { return }
        let sel = selection(of: v)
        write(TextEdit(changes: [Change(task.box, task.box + 1, task.checked ? " " : "x")], selection: sel), into: v)
    }

    /// The link button: a prompt for the link's address (and, with nothing selected, its text); in a link it edits the
    /// address or removes the link.
    func editLink() {
        guard let v = live, let doc = v.styler.doc, v.styler.isCurrent(v.textStorage),
              let host = v.window?.rootViewController else { return }
        var top = host
        while let next = top.presentedViewController { top = next }
        let sel = selection(of: v)
        let hit = linkSpan(doc, sel)
        let ns = doc.text as NSString
        let alert = UIAlertController(title: EditorStrings.formatLink, message: nil, preferredStyle: .alert)
        let asksText = hit == nil && sel.collapsed
        if asksText { alert.addTextField { $0.placeholder = EditorStrings.linkText } }
        alert.addTextField { field in
            field.placeholder = EditorStrings.linkURL
            field.keyboardType = .URL
            field.autocapitalizationType = .none
            field.autocorrectionType = .no
            field.text = hit.map { ns.substring(with: NSRange(location: $0.url.lowerBound, length: $0.url.count)) } ?? linkPlaceholder
        }
        let finish = { [weak self, weak v] (edit: ((LiveDoc) -> TextEdit?)?) in
            guard let self, let v else { return }
            self.prompting = false
            v.becomeFirstResponder()
            v.selectedRange = sel.nsRange
            guard let edit, let doc = v.styler.doc, v.styler.isCurrent(v.textStorage), let e = edit(doc) else { return }
            self.write(e, into: v)
        }
        alert.addAction(UIAlertAction(title: EditorStrings.cancel, style: .cancel) { _ in finish(nil) })
        if hit != nil {
            alert.addAction(UIAlertAction(title: EditorStrings.linkRemove, style: .destructive) { _ in
                finish { doc in toggleLink(U16(doc.text), sel) }
            })
        }
        alert.addAction(UIAlertAction(title: EditorStrings.linkSave, style: .default) { [weak alert] _ in
            let fields = alert?.textFields ?? []
            let url = fields.last?.text ?? ""
            let label = asksText ? fields.first?.text ?? "" : ""
            finish { doc in isOpenableLink(url) ? setLink(doc, sel, url: url, label: label) : nil }
        })
        prompting = true
        top.present(alert, animated: true)
    }
}

/// The description's field: a self-sizing `LiveTextView` in the theme's body font (Dynamic Type), the Markdown shown
/// formatted, editable while `editable`, its typing rules `LiveEditing.swift`'s.
struct MarkdownTextView: UIViewRepresentable {
    @Binding var text: String
    let controller: DescriptionController
    var editable = true
    var folded: Set<String> = []
    let placeholder: String
    var onTaskToggled: () -> Void = {}
    /// A box toggled while not editing: its line (the model rewrites and saves the description).
    var onReadOnlyToggle: ((Int) -> Void)?
    var onToggleFold: ((String) -> Void)?
    /// The field changed the folds (a renamed or removed folded heading, a section the caret entered).
    var onSetFolds: (([String]) -> Void)?
    let onFocus: (Bool) -> Void
    @Environment(\.dope) private var dope

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> LiveTextView {
        let v = LiveTextView()
        v.isScrollEnabled = false
        v.backgroundColor = .clear
        v.textContainerInset = UIEdgeInsets(top: 8, left: 0, bottom: 8, right: 0)
        v.textContainer.lineFragmentPadding = 0
        v.adjustsFontForContentSizeCategory = true
        v.autocapitalizationType = .sentences
        v.delegate = context.coordinator
        v.text = text
        v.isEditable = editable
        v.accessibilityLabel = EditorStrings.descriptionLabel
        v.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        context.coordinator.placeholder.isUserInteractionEnabled = false
        context.coordinator.placeholder.adjustsFontForContentSizeCategory = true
        context.coordinator.placeholder.isAccessibilityElement = false
        v.addSubview(context.coordinator.placeholder)
        controller.textView = v
        controller.onText = { [weak v] text in
            v?.boundText = text
            context.coordinator.parent.text = text
        }
        let coordinator = context.coordinator
        v.onToggleTask = { [weak v] task in
            guard let v else { return }
            if v.isEditable {
                coordinator.parent.controller.toggle(task)
                coordinator.parent.onTaskToggled()
            } else {
                coordinator.parent.onReadOnlyToggle?(task.line)
            }
        }
        v.onToggleFold = { coordinator.parent.onToggleFold?($0) }
        v.onEditAt = { [weak v] offset in
            guard let v else { return }
            v.isEditable = true
            v.restyle()
            v.becomeFirstResponder()
            v.selectedRange = NSRange(location: offset, length: 0)
        }
        v.onReplace = { [weak v] range, text in
            guard let v else { return }
            coordinator.replace(v, range, text)
        }
        return v
    }

    func updateUIView(_ v: LiveTextView, context: Context) {
        context.coordinator.parent = self
        let colors = dope.colors
        let font = dope.type.body.uiFont(scaledFor: v.traitCollection)
        // Never taken out of editing under the keyboard (the binding follows the focus a moment later).
        if v.isEditable != editable && (editable || !v.isFirstResponder) { v.isEditable = editable }
        // The store's folds, when they changed there: the field changes its own at once and tells the store after.
        if v.storeFolds != folded {
            v.storeFolds = folded
            v.folded = folded
        }
        if v.showsFolds != (onToggleFold != nil) { v.showsFolds = onToggleFold != nil }
        v.onToggleFold = onToggleFold.map { f in { f($0) } }
        v.onSetFolds = onSetFolds
        Self.sync(v, text: text, look: LiveLook(dope: dope, font: font), tint: colors.ring.uiColor)
        let p = context.coordinator.placeholder
        if p.text != placeholder { p.text = placeholder }
        if p.font != font { p.font = font }
        let muted = colors.mutedForeground.uiColor
        if p.textColor != muted { p.textColor = muted }
        p.isHidden = !(v.text ?? "").isEmpty || v.markedTextRange != nil
        p.frame = CGRect(x: 0, y: v.textContainerInset.top, width: max(v.bounds.width, 1), height: font.lineHeight)
        v.customActions = { [weak coordinator = context.coordinator, weak v] in
            guard let coordinator, let v else { return [] }
            return coordinator.actions(v)
        }
    }

    /// Brings the view to the binding and the theme, touching only what differs. SwiftUI calls `updateUIView` on every
    /// keystroke (the binding changed): restyling the text or assigning it commits or cancels marked text
    /// mid-composition (Japanese / Chinese input, dictation). So the look is restyled only when something it reads
    /// changed (`LiveStyler.restyle`), and while the input method composes the text, the selection and the look are the
    /// view's own (the composed text reaches the binding through the delegate when it is committed).
    static func sync(_ v: LiveTextView, text: String, look: LiveLook, tint: UIColor) {
        if v.tintColor != tint { v.tintColor = tint }
        if v.look != look { v.look = look }
        guard v.markedTextRange == nil else { return }
        // A remote change shows (the model only changes the text while the user is not editing it). The binding
        // usually holds the string the view handed it: then nothing is compared.
        if v.boundText != text && v.text != text {
            let sel = v.selectedRange
            v.text = text
            let length = (text as NSString).length
            v.selectedRange = NSRange(location: min(sel.location, length), length: 0)
        }
        v.boundText = text
        v.restyle()
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: LiveTextView, context: Context) -> CGSize? {
        let width = proposal.width ?? UIView.layoutFittingExpandedSize.width
        // SwiftUI asks on every keystroke (and probes other widths): a text unchanged at a width is not laid out again.
        let key = LiveTextView.Fit(width: width, revision: uiView.styler.restyles, look: uiView.look)
        if let fit = uiView.lastFit, fit.key == key { return CGSize(width: width, height: fit.height) }
        let height = max(uiView.fittingHeight(width: width), DopeMetrics.touchTarget)
        uiView.lastFit = (key, height)
        return CGSize(width: width, height: height)
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: MarkdownTextView
        let placeholder = UILabel()
        /// The caret before the last selection change (a step left out of a prefix goes to the line above).
        private var lastCaret = 0
        /// Where the user's own typing left the caret (Backspace right there takes typed markers back), -1 otherwise.
        private var typedEnd = -1
        private var snapping = false

        init(_ parent: MarkdownTextView) { self.parent = parent }

        private var controller: DescriptionController { parent.controller }

        func textViewDidBeginEditing(_ textView: UITextView) {
            parent.onFocus(true)
            (textView as? LiveTextView)?.restyle()
            controller.selectionChanged()
        }

        func textViewDidEndEditing(_ textView: UITextView) {
            controller.pending = [:]
            guard !controller.prompting else { return }
            parent.onFocus(false)
        }

        func textViewDidChange(_ textView: UITextView) {
            placeholder.isHidden = !(textView.text ?? "").isEmpty
            (textView as? LiveTextView)?.restyle()
            guard !controller.applying else { return }
            let text = textView.text ?? ""
            (textView as? LiveTextView)?.boundText = text
            parent.text = text
            controller.selectionChanged()
        }

        func textViewDidChangeSelection(_ textView: UITextView) {
            guard let v = textView as? LiveTextView else { return }
            let r = v.selectedRange
            if !snapping, !controller.applying, r.length == 0, v.markedTextRange == nil, let doc = v.styler.doc,
               v.styler.isCurrent(v.textStorage) {
                // The caret never rests in a hidden prefix or marker (TipTap's caret cannot be there either).
                let to = restingCaret(doc, v.hiddenAt, old: lastCaret, new: r.location, typed: false)
                if to != r.location {
                    snapping = true
                    v.selectedRange = NSRange(location: to, length: 0)
                    snapping = false
                }
                // A move that is not the typing's own drops the pending marks.
                if typedEnd != v.selectedRange.location { controller.pending = [:] }
            }
            lastCaret = v.selectedRange.location
            v.restyle()
            controller.selectionChanged()
        }

        /// Writes a replacement the field made itself (a paste, a cut) through the replacement rules.
        func replace(_ v: LiveTextView, _ range: NSRange, _ text: String) {
            guard let doc = v.styler.doc, v.styler.isCurrent(v.textStorage) else { return }
            let e = replacing(doc, v.hiddenAt, range: range, with: text)
                ?? TextEdit(changes: [Change(range.location, NSMaxRange(range), text)],
                            selection: TextSel(range.location + text.utf16.count))
            typedEnd = -1
            controller.write(e, into: v)
        }

        /// The edit a typed change makes instead of the text system's, or nil (`LiveEditing.swift`).
        private func edit(_ v: LiveTextView, _ doc: LiveDoc, _ range: NSRange, _ text: String) -> TextEdit? {
            let sel = v.selectedRange
            let hidden = v.hiddenAt
            if text.isEmpty {
                guard range.length > 0 else { return nil }
                if sel.length == 0 && NSMaxRange(range) == sel.location {
                    return backspace(doc, hidden, range: range, justTyped: typedEnd == sel.location)
                }
                if sel.length == 0 { return nil }
                return replacing(doc, hidden, range: range, with: "")
            }
            if text == "\n" {
                guard range.length == 0 else { return nil }
                if let e = typedNewline(doc, at: range.location) { return e }
                // The newline itself (outside the marks it is typed in), then the list's changes on the text that holds it.
                let split = newlineInMarks(doc, at: range.location)
                let source = v.text ?? ""
                let newline = split?.edit
                    ?? TextEdit(changes: [Change(range.location, range.location, "\n")], selection: TextSel(range.location + 1))
                let at = split?.newline ?? range.location
                guard let list = continueList(U16(newline.apply(to: source)), at) else { return split?.edit }
                controller.write(newline, into: v)
                // The list's lead goes at the new line's start, before the reopened marks.
                return list
            }
            if range.length > 0 {
                if let edge = typedAtMarkEdge(doc, replacing: range, text: text) {
                    defer { controller.pending = Dictionary(uniqueKeysWithValues: edge.continues.map { ($0, true) }) }
                    return edge.edit
                }
                return replacing(doc, hidden, range: range, with: text)
            }
            if !controller.pending.isEmpty {
                // A pending mark decides; a space before the text it waits for is typed plain and the mark keeps waiting.
                guard let e = typedWithPending(doc, at: range.location, text: text, pending: controller.pending) else { return nil }
                controller.pending = [:]
                return e
            }
            if text == " ", let e = typedSpace(doc, at: range.location) { return e }
            if text == "|", let e = typedPipe(doc, at: range.location) { return e }
            if let edge = typedAtMarkEdge(doc, replacing: range, text: text) {
                defer { controller.pending = Dictionary(uniqueKeysWithValues: edge.continues.map { ($0, true) }) }
                return edge.edit
            }
            return nil
        }

        func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
            guard let v = textView as? LiveTextView, !controller.applying, textView.markedTextRange == nil,
                  let doc = v.styler.doc, v.styler.isCurrent(v.textStorage) else { return true }
            guard let e = edit(v, doc, range, text) else {
                typedEnd = text.isEmpty ? -1 : range.location + text.utf16.count
                return true
            }
            typedEnd = -1
            let pending = controller.pending
            controller.write(e, into: textView)
            controller.pending = pending
            return false
        }

        /// VoiceOver's actions on the field: edit it (read-only), fold or unfold each heading, check or uncheck each item.
        func actions(_ v: LiveTextView) -> [UIAccessibilityCustomAction] {
            var out: [UIAccessibilityCustomAction] = []
            if !v.isEditable {
                out.append(UIAccessibilityCustomAction(name: EditorStrings.editDescription) { [weak v] _ in
                    guard let v else { return false }
                    v.onEditAt?(v.textStorage.length)
                    return true
                })
            }
            guard let doc = v.styler.doc, v.styler.isCurrent(v.textStorage) else { return out }
            for (line, heading) in v.styler.folds.headings.sorted(by: { $0.key < $1.key }) {
                let name = v.visibleText(in: NSRange(location: doc.starts[line], length: doc.lineEnd(line) - doc.starts[line]))
                let verb = heading.folded ? EditorStrings.expandSection : EditorStrings.collapseSection
                out.append(UIAccessibilityCustomAction(name: "\(verb): \(name)") { [weak v] _ in
                    v?.toggleFold(heading.key)
                    return true
                })
            }
            for (k, task) in doc.tasks.enumerated() {
                let text = v.visibleText(in: NSRange(location: task.contentStart, length: doc.lineEnd(task.line) - task.contentStart))
                let name = task.checked ? EditorStrings.uncheckItem(text) : EditorStrings.checkItem(text)
                out.append(UIAccessibilityCustomAction(name: name) { [weak v] _ in
                    v?.toggleTask(at: k)
                    return true
                })
            }
            return out
        }
    }
}

extension LiveTextView {
    /// Whether the character at an offset has no glyph of its own (a hidden marker, a chip's padding), as drawn.
    var hiddenAt: HiddenAt {
        let storage = textStorage
        return { i in i >= 0 && i < storage.length && storage.attribute(.liveGlyph, at: i, effectiveRange: nil) != nil }
    }
}

/// The formatting bar over the keyboard while the description is edited (owner 2026-11-23): H (H1 → H2 → H3 → text),
/// bold, italic, strikethrough, checklist, bullets, numbers, outdent, indent, quote, code, link, table (the web's `/table`:
/// a 3 × 3 table with a header row), and Done. A button is
/// selected when the caret's line or text has its format.
struct FormatBar: View {
    let controller: DescriptionController
    @Environment(\.dope) private var dope

    var body: some View {
        let s = controller.state
        VStack(spacing: 0) {
            DopeDivider()
            HStack(spacing: 0) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 2) {
                        FormatButton(
                            label: s.heading > 0 ? EditorStrings.formatHeadingLevel(s.heading) : EditorStrings.formatHeading,
                            on: s.heading > 0, text: s.heading > 0 ? "H\(s.heading)" : "H"
                        ) { controller.apply { cycleHeading($0, $1) } }
                        mark(.bold, .bold, EditorStrings.formatBold, s.bold)
                        mark(.italic, .italic, EditorStrings.formatItalic, s.italic)
                        mark(.strikethrough, .strike, EditorStrings.formatStrike, s.strike)
                        block(.checkSquare, .task, EditorStrings.formatChecklist, s.block == .task)
                        block(.list, .bullet, EditorStrings.formatBullets, s.block == .bullet)
                        block(.listOrdered, .ordered, EditorStrings.formatNumbers, s.block == .ordered)
                        FormatButton(icon: .outdent, label: EditorStrings.formatOutdent, on: false) {
                            controller.apply { nest($0, $1, deeper: false) }
                        }
                        .disabled(!s.canOutdent)
                        FormatButton(icon: .indent, label: EditorStrings.formatIndent, on: false) {
                            controller.apply { nest($0, $1, deeper: true) }
                        }
                        .disabled(!s.canIndent)
                        block(.textQuote, .quote, EditorStrings.formatQuote, s.block == .quote)
                        mark(.code, .code, EditorStrings.formatCode, s.code)
                        FormatButton(icon: .link, label: EditorStrings.formatLink, on: s.link) {
                            controller.editLink()
                        }
                        FormatButton(label: EditorStrings.formatTable, on: false, glyph: AnyView(TableGlyph())) {
                            controller.apply { insertTable($0, $1) }
                        }
                    }
                    .padding(.horizontal, 8)
                }
                Button {
                    controller.textView?.resignFirstResponder()
                } label: {
                    Text(verbatim: EditorStrings.done)
                        .dopeText(\.bodyMedium)
                        .padding(.horizontal, 12)
                        .frame(minHeight: DopeMetrics.touchTarget)
                }
                .buttonStyle(.pressFeedback)
            }
        }
        .background(dope.colors.popover.color)
    }

    private func mark(_ icon: DopeIcon, _ m: Mark, _ label: String, _ on: Bool) -> FormatButton {
        FormatButton(icon: icon, label: label, on: on) { controller.toggleMark(m) }
    }

    private func block(_ icon: DopeIcon, _ kind: BlockKind, _ label: String, _ on: Bool) -> FormatButton {
        FormatButton(icon: icon, label: label, on: on) { controller.apply { toggleBlock($0, $1, kind) } }
    }
}

private struct FormatButton: View {
    var icon: DopeIcon?
    let label: String
    let on: Bool
    var text: String?
    var glyph: AnyView?
    let action: () -> Void
    @Environment(\.dope) private var dope
    @Environment(\.isEnabled) private var isEnabled

    init(icon: DopeIcon, label: String, on: Bool, action: @escaping () -> Void) {
        self.icon = icon
        self.label = label
        self.on = on
        self.action = action
    }

    init(label: String, on: Bool, text: String, action: @escaping () -> Void) {
        self.label = label
        self.on = on
        self.text = text
        self.action = action
    }

    init(label: String, on: Bool, glyph: AnyView, action: @escaping () -> Void) {
        self.label = label
        self.on = on
        self.glyph = glyph
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            Group {
                if let icon {
                    Icon(icon, size: DopeMetrics.iconSize)
                } else if let glyph {
                    glyph.frame(width: DopeMetrics.iconSize, height: DopeMetrics.iconSize)
                } else {
                    Text(verbatim: text ?? "").dopeText(\.bodyMedium)
                }
            }
            .foregroundStyle((on ? dope.colors.accentForeground : dope.colors.mutedForeground).color)
            .frame(width: 36, height: 36)
            .background { if on { dope.shapes.control.fill(dope.colors.accent.color) } }
            .opacity(isEnabled ? 1 : DopeMetrics.disabledOpacity)
        }
        .buttonStyle(.pressFeedback)
        .accessibilityLabel(Text(verbatim: label))
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// The table button's glyph, drawn as a Feather icon is (a 24-unit box, stroke 2, round caps): a frame, the header's
/// line and two columns. Not a `DopeIcon`: that set mirrors Android's icons one to one (`KotlinParityTests`).
private struct TableGlyph: View {
    var body: some View {
        GeometryReader { geo in
            let k = min(geo.size.width, geo.size.height) / 24
            Path { p in
                p.addRoundedRect(in: CGRect(x: 3 * k, y: 3 * k, width: 18 * k, height: 18 * k), cornerSize: CGSize(width: 2 * k, height: 2 * k))
                p.move(to: CGPoint(x: 3 * k, y: 9 * k))
                p.addLine(to: CGPoint(x: 21 * k, y: 9 * k))
                p.move(to: CGPoint(x: 3 * k, y: 15 * k))
                p.addLine(to: CGPoint(x: 21 * k, y: 15 * k))
                p.move(to: CGPoint(x: 9 * k, y: 9 * k))
                p.addLine(to: CGPoint(x: 9 * k, y: 21 * k))
                p.move(to: CGPoint(x: 15 * k, y: 9 * k))
                p.addLine(to: CGPoint(x: 15 * k, y: 21 * k))
            }
            .stroke(style: StrokeStyle(lineWidth: 2 * k, lineCap: .round, lineJoin: .round))
        }
    }
}
