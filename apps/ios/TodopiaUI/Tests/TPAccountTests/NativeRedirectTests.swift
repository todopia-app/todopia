// Port of apps/android/feature/account/src/test/kotlin/com/todopia/feature/account/NativeRedirectTest.kt
import Foundation
import TPAuth
import Testing

@testable import TPAccount

struct NativeRedirectTests {
    private let link = "https://todopia.app/api/auth/oauth/native"

    @Test func theAppLinkCarriesTheCode() {
        #expect(NativeRedirect.parse("\(link)?code=abc") == .code("abc"))
        #expect(NativeRedirect.parse("\(link)?code=a%20b") == .code("a b"))
    }

    @Test func theAppLinkCarriesTheErrors() {
        #expect(NativeRedirect.parse("\(link)?error=oauth_cancelled") == .error(kind: .cancelled, code: "oauth_cancelled"))
        #expect(
            NativeRedirect.parse("\(link)?error=oauth_identity_taken")
                == .error(kind: .identityTaken, code: "oauth_identity_taken")
        )
    }

    @Test func theSchemeFormOfDevelopmentWorksToo() {
        #expect(NativeRedirect.parse("com.todopia.app:/oauth?code=abc") == .code("abc"))
    }

    @Test func theHostIsCaseInsensitive() {
        #expect(NativeRedirect.parse("HTTPS://ToDoPia.App/api/auth/oauth/native?code=abc") == .code("abc"))
    }

    @Test(arguments: [
        "https://evil.example/api/auth/oauth/native?code=abc",
        "https://todopia.app.evil.example/api/auth/oauth/native?code=abc",
        "https://todopia.app/api/auth/oauth/native/?code=abc",
        "https://todopia.app/api/auth/oauth/other?code=abc",
        "https://todopia.app:8443/api/auth/oauth/native?code=abc",
        "https://user@todopia.app/api/auth/oauth/native?code=abc",
        "https://todopia.app@evil.example/api/auth/oauth/native?code=abc",
        "http://todopia.app/api/auth/oauth/native?code=abc",
        "not a uri",
        "",
    ])
    func anAppLinkOnAnotherHostPathPortOrWithUserInfoIsNotOurs(_ uri: String) {
        #expect(NativeRedirect.parse(uri) == .notOurs)
    }

    @Test func theHostCanFollowTheServersUrl() {
        #expect(
            NativeRedirect.parse("https://dope.example/api/auth/oauth/native?code=abc", host: "dope.example")
                == .code("abc")
        )
        #expect(NativeRedirect.parse("https://todopia.app/api/auth/oauth/native?code=abc", host: "dope.example") == .notOurs)
    }

    @Test func anAppLinkWithoutACodeOrErrorIsAFailure() {
        #expect(NativeRedirect.parse(link) == .error(kind: .other, code: "missing_code"))
        #expect(NativeRedirect.parse("\(link)?code=") == .error(kind: .other, code: "missing_code"))
    }

    @Test func theFirstValueOfAKeyWinsAndAnErrorBeatsACode() {
        #expect(NativeRedirect.parse("\(link)?code=one&code=two") == .code("one"))
        #expect(NativeRedirect.parse("\(link)?code=abc&error=oauth_failed") == .error(kind: .failed, code: "oauth_failed"))
    }

    @Test func aFragmentIsNotPartOfTheQuery() {
        #expect(NativeRedirect.parse("\(link)?code=abc#frag") == .code("abc"))
        #expect(NativeRedirect.parse("\(link)#code=abc") == .error(kind: .other, code: "missing_code"))
    }

    @Test func theConstantsMatchTheServerAndTheAndroidManifest() throws {
        #expect(NativeRedirect.defaultAppLinkHost == "todopia.app")
        #expect(NativeRedirect.appLinkPath == "/api/auth/oauth/native")
        // The Android manifest verifies the same host and path: they must not drift apart.
        let manifest = try RepoRoot.read("apps/android/feature/account/src/main/AndroidManifest.xml")
        #expect(manifest.contains(#"android:host="\#(NativeRedirect.defaultAppLinkHost)""#))
        #expect(manifest.contains(#"android:path="\#(NativeRedirect.appLinkPath)""#))
    }
}
