// Folded headings while the description is edited (owner 2026-11-28: "fold / unfold is missing"; web `folds.ts`): the
// chevrons and folded sections stay while editing, a caret or selection in a folded section unfolds what hides it,
// folding the caret's section moves the caret to the heading's end, a renamed folded heading stays folded under its new
// key, a heading gone drops its fold, and the Markdown never changes.
import Foundation
import Testing
import TPDesign
@testable import TPEditor
import UIKit

@MainActor
struct LiveFoldsTests {
    private let look = LiveLook(dope: Dope(.light), font: UIFont.systemFont(ofSize: 15))
    private let text = "# Plan\nstep one\n## Detail\ndeep\n# Next\nshown"

    private func doc(_ t: String) -> LiveDoc { LiveMarkdown().analyze(t) }

    private func key(_ t: String, _ line: Int) -> String {
        foldHeadings(doc(t)).first { $0.line == line }?.key ?? "?"
    }

    // MARK: Pure

    @Test func aRenamedFoldedHeadingKeepsItsFoldUnderItsNewKey() {
        let plan = key(text, 0)
        let renamed = text.replacingOccurrences(of: "# Plan", with: "# Plans")
        #expect(carriedFolds(from: doc(text), to: doc(renamed), [plan]) == [key(renamed, 0)])
        // Lines added above or below move nothing.
        let above = "intro\n" + text
        #expect(carriedFolds(from: doc(text), to: doc(above), [plan]) == [plan])
        let below = text + "\nmore"
        #expect(carriedFolds(from: doc(text), to: doc(below), [plan]) == [plan])
    }

    @Test func aHeadingGoneOrTurnedIntoAnotherBlockDropsItsFold() {
        let plan = key(text, 0)
        let lifted = text.replacingOccurrences(of: "# Plan", with: "Plan")
        #expect(carriedFolds(from: doc(text), to: doc(lifted), [plan]).isEmpty)
        let deleted = text.replacingOccurrences(of: "# Plan\n", with: "")
        #expect(carriedFolds(from: doc(text), to: doc(deleted), [plan]).isEmpty)
        // Another fold is untouched.
        let next = key(text, 4)
        #expect(carriedFolds(from: doc(text), to: doc(lifted), [plan, next]) == [next])
    }

    @Test func aCaretInAFoldedSectionUnfoldsWhatHidesIt() {
        let d = doc(text)
        let plan = key(text, 0)
        let detail = key(text, 2)
        #expect(LiveFolds.of(d, folded: [plan, detail]).hidden == [1, 2, 3])
        // In the nested folded section: both folds open.
        #expect(unfolded(d, [plan, detail], lines: 3...3).isEmpty)
        // On a heading's own line: nothing opens; after the section: nothing.
        #expect(unfolded(d, [plan], lines: 0...0) == [plan])
        #expect(unfolded(d, [plan], lines: 5...5) == [plan])
        // A selection across the section opens it.
        #expect(unfolded(d, [plan], lines: 0...4).isEmpty)
    }

    // MARK: The field

    private func editingField(_ t: String, folded: Set<String>) throws -> (LiveTextView, UIWindow, () -> [String]?) {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 600))
        let v = LiveTextView()
        v.frame = CGRect(x: 0, y: 0, width: 390, height: 500)
        v.textContainer.lineFragmentPadding = 0
        window.addSubview(v)
        window.makeKeyAndVisible()
        v.showsFolds = true
        v.folded = folded
        var reported: [String]?
        v.onSetFolds = { reported = $0 }
        MarkdownTextView.sync(v, text: t, look: look, tint: .systemBlue)
        try #require(v.becomeFirstResponder())
        v.selectedRange = NSRange(location: (t as NSString).range(of: "shown").location, length: 0)
        v.restyle()
        return (v, window, { reported })
    }

    /// Lets the field's report to the store (dispatched to the main queue) arrive.
    private func settle() async throws { try await Task.sleep(for: .milliseconds(50)) }

    @Test func foldsStayWhileEditing() throws {
        let plan = key(text, 0)
        let (v, _, _) = try editingField(text, folded: [plan])
        #expect(v.isEditable)
        #expect(v.styler.folds.headings[0]?.folded == true)
        #expect(v.styler.folds.hidden == [1, 2, 3])
        #expect(v.visibleText().contains("step one") == false, "the section is not shown")
        #expect(v.text == text)
        v.resignFirstResponder()
    }

    @Test func aCaretMovedIntoAFoldedSectionUnfoldsIt() async throws {
        let plan = key(text, 0)
        let (v, _, reported) = try editingField(text, folded: [plan])
        v.selectedRange = NSRange(location: (text as NSString).range(of: "step").location, length: 0)
        v.restyle()
        #expect(v.folded.isEmpty)
        #expect(v.styler.folds.hidden.isEmpty)
        try await settle()
        #expect(reported() == [])
        #expect(v.text == text)
        v.resignFirstResponder()
    }

    @Test func returnAtAFoldedHeadingsEndUnfoldsIt() throws {
        let plan = key(text, 0)
        let (v, _, _) = try editingField(text, folded: [plan])
        v.selectedRange = NSRange(location: 6, length: 0)
        v.insertText("\n")
        v.restyle()
        #expect(v.folded.isEmpty, "the new line is in the section: no edit out of sight")
        v.resignFirstResponder()
    }

    @Test func foldingTheCaretsSectionMovesTheCaretToTheHeadingsEnd() throws {
        let (v, _, _) = try editingField(text, folded: [])
        v.selectedRange = NSRange(location: (text as NSString).range(of: "deep").location + 2, length: 0)
        v.restyle()
        var toggled: String?
        v.onToggleFold = { toggled = $0 }
        let plan = key(text, 0)
        v.toggleFold(plan)
        #expect(v.selectedRange == NSRange(location: 6, length: 0))
        #expect(v.styler.folds.hidden == [1, 2, 3])
        #expect(toggled == plan)
        #expect(v.text == text)
        v.resignFirstResponder()
    }

    @Test func typingInAFoldedHeadingKeepsItFoldedUnderItsNewName() async throws {
        let plan = key(text, 0)
        let (v, _, reported) = try editingField(text, folded: [plan])
        v.selectedRange = NSRange(location: 6, length: 0)
        v.insertText("s")
        v.restyle()
        let typed = text.replacingOccurrences(of: "# Plan", with: "# Plans")
        #expect(v.text == typed, "the Markdown is only what was typed")
        #expect(v.folded == [key(typed, 0)])
        #expect(v.styler.folds.hidden == [1, 2, 3])
        try await settle()
        #expect(reported() == [key(typed, 0)])
        v.resignFirstResponder()
    }

    @Test func liftingAFoldedHeadingDropsItsFold() throws {
        let plan = key(text, 0)
        let (v, _, _) = try editingField(text, folded: [plan])
        v.textStorage.replaceCharacters(in: NSRange(location: 0, length: 2), with: "")
        v.selectedRange = NSRange(location: 0, length: 0)
        v.restyle()
        #expect(v.folded.isEmpty)
        #expect(v.styler.folds.hidden.isEmpty)
        v.resignFirstResponder()
    }

    @Test func theModelStoresTheFieldsFolds() {
        let env = Env(tasks: [task("t") { $0.descriptionMd = text }])
        let m = env.model(.task(id: "t"))
        m.toggleFold(key(text, 0))
        m.setFolds([key(text, 4)])
        #expect(m.folded == [key(text, 4)])
        #expect(m.folds.folds(of: "t") == [key(text, 4)])
    }
}

@MainActor
struct DeviceHeadingFoldsTests {
    @Test func foldsOutlastTheEditorInTheDevicesDefaults() throws {
        let defaults = try #require(UserDefaults(suiteName: "tp.test.folds.\(UUID().uuidString)"))
        DeviceHeadingFolds(defaults: defaults).setFolds(["1|0|Plan"], of: "t")
        #expect(DeviceHeadingFolds(defaults: defaults).folds(of: "t") == ["1|0|Plan"])
        DeviceHeadingFolds(defaults: defaults).setFolds([], of: "t")
        #expect(DeviceHeadingFolds(defaults: defaults).folds(of: "t").isEmpty)
    }
}
