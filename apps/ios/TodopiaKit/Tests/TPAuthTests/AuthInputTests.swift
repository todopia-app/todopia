// Port of apps/android/auth/src/test/kotlin/com/todopia/auth/AuthInputTest.kt
import Testing
@testable import TPAuth

struct AuthInputTests {
    @Test(arguments: ["a@b.co", "  a@b.co  ", "first.last+tag@sub.example.com", "x@localhost", "o'brien@ex-ample.org"])
    func validEmails(_ email: String) {
        #expect(AuthInput.isValidEmail(email))
    }

    @Test(arguments: [
        "", " ", "a", "a@", "@b.co", "a b@c.co", "a@b..co", "a@-b.co", "a@b.co.", "a@@b.co", "Name <a@b.co>",
        "a@b.co\nx", "é@b.co",
    ])
    func invalidEmails(_ email: String) {
        #expect(!AuthInput.isValidEmail(email))
    }

    @Test func aTooLongEmailIsInvalid() {
        #expect(!AuthInput.isValidEmail(String(repeating: "a", count: 250) + "@b.co"))
        #expect(AuthInput.isValidEmail(String(repeating: "a", count: 249) + "@b.co"))
    }

    @Test func emailsAreTrimmed() {
        #expect(AuthInput.normalizeEmail("  a@b.co\n") == "a@b.co")
    }

    @Test func passwordLengthIsCountedInCodePoints() {
        #expect(!AuthInput.isValidPassword(String(repeating: "a", count: 9)))
        #expect(AuthInput.isValidPassword(String(repeating: "a", count: 10)))
        #expect(AuthInput.isValidPassword(String(repeating: "a", count: 128)))
        #expect(!AuthInput.isValidPassword(String(repeating: "a", count: 129)))
        // Ten emoji are twenty UTF-16 units but ten code points.
        #expect(AuthInput.isValidPassword(String(repeating: "😀", count: 10)))
        #expect(!AuthInput.isValidPassword(String(repeating: "😀", count: 9)))
        #expect(AuthInput.isValidPassword(String(repeating: "😀", count: 128)))
        #expect(!AuthInput.isValidPassword(String(repeating: "😀", count: 129)))
        // A family of four is one Character but seven code points: the server counts runes.
        #expect(AuthInput.isValidPassword("👨‍👩‍👧‍👦" + "abc"))
        #expect(!AuthInput.isValidPassword("👨‍👩‍👧‍👦" + "ab"))
    }

    @Test func codes() {
        #expect(AuthInput.normalizeCode("123 456") == "123456")
        #expect(AuthInput.normalizeCode("12-34-56-78") == "123456")
        #expect(AuthInput.normalizeCode("a1b2") == "12")
        #expect(AuthInput.normalizeCode("٣٤") == "") // Arabic-Indic digits are not digits here
        #expect(AuthInput.isCompleteCode("123456"))
        #expect(!AuthInput.isCompleteCode("12345"))
        #expect(!AuthInput.isCompleteCode("12345a"))
        #expect(!AuthInput.isCompleteCode("12345٣"))
    }
}
