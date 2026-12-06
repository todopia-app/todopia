// The description's source field under input methods: SwiftUI updates the text view on every keystroke, and a restyle
// or an assignment of its text while an input method composes (Japanese / Chinese, dictation) commits or cancels the
// marked text. The field's sync restyles only what changed and leaves a composition alone.
import Testing
import TPDesign
@testable import TPEditor
import UIKit

@MainActor
struct DescriptionFieldTests {
    let font = UIFont.systemFont(ofSize: 15)

    private func sync(_ v: LiveTextView, _ text: String, font: UIFont? = nil) {
        MarkdownTextView.sync(v, text: text, look: LiveLook(dope: Dope(.light), font: font ?? self.font), tint: .systemBlue)
    }

    @Test func anUnchangedLookIsNotRestyledAgain() {
        let v = LiveTextView()
        sync(v, "a")
        let styled = v.styler.restyles
        sync(v, "a")
        #expect(v.styler.restyles == styled)
        sync(v, "ab")
        #expect(v.styler.restyles == styled + 1)
        #expect(v.text == "ab")
        // A new Dynamic Type size is applied.
        sync(v, "ab", font: UIFont.systemFont(ofSize: 21))
        #expect((v.textStorage.attribute(.font, at: 0, effectiveRange: nil) as? UIFont)?.pointSize == 21)
    }

    @Test func aCompositionInProgressIsLeftToTheInputMethod() throws {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 300))
        let v = LiveTextView()
        v.frame = CGRect(x: 0, y: 0, width: 390, height: 100)
        window.addSubview(v)
        window.makeKeyAndVisible()
        sync(v, "- Plan ")
        try #require(v.becomeFirstResponder())
        v.selectedRange = NSRange(location: 7, length: 0)
        v.setMarkedText("に", selectedRange: NSRange(location: 1, length: 0))
        try #require(v.markedTextRange != nil)
        let styled = v.styler.restyles

        // The binding has not heard of the marked text yet: an update must not write its older text over it, nor
        // restyle under it.
        sync(v, "- Plan ")
        #expect(v.markedTextRange != nil)
        #expect(v.text == "- Plan に")
        #expect(v.styler.restyles == styled)

        v.unmarkText()
        sync(v, "- Plan に")
        #expect(v.text == "- Plan に")
        v.resignFirstResponder()
    }
}
