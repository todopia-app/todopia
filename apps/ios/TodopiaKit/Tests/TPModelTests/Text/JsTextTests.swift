// No Kotlin counterpart (Kotlin's JsText is exercised through cleanTitle / cleanName / cleanTagName / normalizeMotto):
// the scalar-level trims of `Text/JsText.swift`.
import Testing
@testable import TPModel

struct JsTextTests {
    @Test func trimsEveryJavaScriptWhiteSpaceAndLineTerminator() {
        let spaces = "\u{9}\u{A}\u{B}\u{C}\u{D}\u{20}\u{A0}\u{1680}\u{2000}\u{200A}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}"
        #expect((spaces + "a b" + spaces).trimJs() == "a b")
        #expect(("a" + spaces).trimEndJs() == "a")
        #expect((spaces + "a").trimEndJs() == spaces + "a")
        // NEL is not JS white space; a zero-width space neither.
        #expect("\u{85}a\u{200B}".trimJs() == "\u{85}a\u{200B}")
    }

    @Test func dropsNulEverywhereOnlyWhenAsked() {
        #expect("\u{0} a\u{0}b \u{0}".trimmedScalars(dropNul: true, isJsSpace) == "ab")
        #expect("\u{0}a".trimJs() == "\u{0}a")
    }

    @Test func countsCodePointsNotGraphemes() {
        #expect("e\u{301}🙂".codePointCount == 3)
    }
}
