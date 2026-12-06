// Port of apps/android/auth/src/test/kotlin/com/todopia/auth/OAuthRedirectTest.kt
import Testing
@testable import TPAuth

struct OAuthRedirectTests {
    let code = String(repeating: "c", count: 43)

    @Test func aCode() {
        #expect(OAuthRedirect.parse("com.todopia.app:/oauth?code=\(code)") == .code(code))
    }

    @Test func aPercentEncodedCodeIsDecoded() {
        #expect(OAuthRedirect.parse("com.todopia.app:/oauth?code=a%20b%2Bc") == .code("a b+c"))
        #expect(OAuthRedirect.parse("com.todopia.app:/oauth?code=a+b") == .code("a b"))
    }

    @Test(arguments: [
        ("oauth_cancelled", OAuthErrorKind.cancelled),
        ("oauth_failed", .failed),
        ("oauth_email_unverified", .emailUnverified),
        ("oauth_identity_taken", .identityTaken),
        ("oauth_new_thing", .other),
    ])
    func theKnownErrors(_ error: String, _ kind: OAuthErrorKind) {
        #expect(OAuthRedirect.parse("com.todopia.app:/oauth?error=\(error)") == .error(kind: kind, code: error))
    }

    @Test func anErrorBeatsACode() {
        #expect(
            OAuthRedirect.parse("com.todopia.app:/oauth?code=\(code)&error=oauth_failed")
                == .error(kind: .failed, code: "oauth_failed")
        )
    }

    @Test func ourPathWithoutACodeIsAnError() {
        let missing = OAuthCallback.error(kind: .other, code: "missing_code")
        #expect(OAuthRedirect.parse("com.todopia.app:/oauth") == missing)
        #expect(OAuthRedirect.parse("com.todopia.app:/oauth?code=") == missing)
        #expect(OAuthRedirect.parse("com.todopia.app:/oauth?state=x") == missing)
    }

    @Test func theFirstValueOfAKeyWins() {
        #expect(OAuthRedirect.parse("com.todopia.app:/oauth?code=first&code=second") == .code("first"))
    }

    @Test func aFragmentAndExtraParametersAreIgnored() {
        #expect(OAuthRedirect.parse("com.todopia.app:/oauth?x=1&code=\(code)#frag") == .code(code))
    }

    @Test func theSchemeIsCaseInsensitive() {
        #expect(OAuthRedirect.parse("COM.TODOPIA.APP:/oauth?code=\(code)") == .code(code))
    }

    @Test func otherURIsAreNotOurs() {
        for uri in [
            "https://todopia.app/oauth?code=\(code)",
            "com.todopia.app:/other?code=\(code)",
            "com.todopia.app:/oauth/extra?code=\(code)",
            "com.todopia.app://oauth?code=\(code)",
            "com.todopia.app://user@/oauth?code=\(code)",
            "com.other.app:/oauth?code=\(code)",
            "not a uri at all",
            "com.todopia.app:/oauth?code=%zz", // a malformed escape is not a URI
            "",
        ] {
            #expect(OAuthRedirect.parse(uri) == .notOurs, "\(uri)")
        }
    }

    @Test func theSchemeAndPathAreConfigurable() {
        #expect(
            OAuthRedirect.parse("com.todopia.app.debug:/cb?code=\(code)", scheme: "com.todopia.app.debug", path: "/cb")
                == .code(code)
        )
        #expect(OAuthRedirect.parse("com.todopia.app:/oauth?code=\(code)", path: "/cb") == .notOurs)
    }

    @Test func theCodeIsNotPrinted() {
        let callback = OAuthCallback.code(code)
        #expect(String(describing: callback) == "code(<redacted>)")
        #expect(!String(reflecting: callback).contains(code))
        var dumped = ""
        dump(callback, to: &dumped)
        #expect(!dumped.contains(code))
    }
}
