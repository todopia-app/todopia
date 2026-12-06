// Port of apps/android/auth/src/main/kotlin/com/todopia/auth/AuthInput.kt
/// Client-side input rules, applied before a request is sent. The web validates through its form fields
/// (`type=email`, `minlength=10`, web/src/lib/features/auth, `normalizeCode` of web/src/lib/widgets/code.ts); the server
/// stays the authority (`weak_password`, `invalid_email`, `invalid_code` answer what these let through).
public enum AuthInput {
    public static let passwordMin = 10
    public static let passwordMax = 128
    public static let codeLength = 6
    private static let emailMax = 254 // RFC 5321's path limit, the server's `maxEmailLen`

    /// What to send: trimmed (the server trims and lowercases).
    public static func normalizeEmail(_ raw: String) -> String {
        raw.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    public static func isValidEmail(_ raw: String) -> Bool {
        let email = normalizeEmail(raw)
        // The WHATWG "valid email address" of `<input type=email>`, which the web's fields use.
        let pattern = #/[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*/#
        return email.utf16.count <= emailMax && email.wholeMatch(of: pattern) != nil
    }

    /// 10 to 128 characters, counted in code points like the server (`password.Check` counts runes).
    public static func isValidPassword(_ password: String) -> Bool {
        (passwordMin...passwordMax).contains(password.unicodeScalars.count)
    }

    /// A typed or pasted code as the digits it holds, at most six (`123 456` becomes `123456`).
    public static func normalizeCode(_ raw: String) -> String {
        String(String.UnicodeScalarView(raw.unicodeScalars.filter(isASCIIDigit).prefix(codeLength)))
    }

    public static func isCompleteCode(_ code: String) -> Bool {
        code.unicodeScalars.count == codeLength && code.unicodeScalars.allSatisfy(isASCIIDigit)
    }

    private static func isASCIIDigit(_ scalar: Unicode.Scalar) -> Bool {
        ("0"..."9").contains(scalar)
    }
}
