package com.todopia.feature.account

import com.todopia.auth.OAuthCallback
import com.todopia.auth.OAuthErrorKind
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class NativeRedirectTest {
    private val link = "https://todopia.app/api/auth/oauth/native"

    @Test
    fun theAppLinkCarriesTheCode() {
        assertEquals(OAuthCallback.Code("abc"), NativeRedirect.parse("$link?code=abc"))
        assertEquals(OAuthCallback.Code("a b"), NativeRedirect.parse("$link?code=a%20b"))
    }

    @Test
    fun theAppLinkCarriesTheErrors() {
        assertEquals(
            OAuthCallback.Error(OAuthErrorKind.Cancelled, "oauth_cancelled"),
            NativeRedirect.parse("$link?error=oauth_cancelled")
        )
        assertEquals(
            OAuthCallback.Error(OAuthErrorKind.IdentityTaken, "oauth_identity_taken"),
            NativeRedirect.parse("$link?error=oauth_identity_taken")
        )
    }

    @Test
    fun theSchemeFormOfDevelopmentWorksToo() {
        assertEquals(OAuthCallback.Code("abc"), NativeRedirect.parse("com.todopia.app:/oauth?code=abc"))
    }

    @Test
    fun theHostIsCaseInsensitive() {
        assertEquals(
            OAuthCallback.Code("abc"),
            NativeRedirect.parse("HTTPS://ToDoPia.App/api/auth/oauth/native?code=abc")
        )
    }

    @Test
    fun anAppLinkOnAnotherHostPathPortOrWithUserInfoIsNotOurs() {
        for (uri in listOf(
            "https://evil.example/api/auth/oauth/native?code=abc",
            "https://todopia.app.evil.example/api/auth/oauth/native?code=abc",
            "https://todopia.app/api/auth/oauth/native/?code=abc",
            "https://todopia.app/api/auth/oauth/other?code=abc",
            "https://todopia.app:8443/api/auth/oauth/native?code=abc",
            "https://user@todopia.app/api/auth/oauth/native?code=abc",
            "http://todopia.app/api/auth/oauth/native?code=abc",
            "not a uri"
        )) {
            assertEquals(OAuthCallback.NotOurs, NativeRedirect.parse(uri), uri)
        }
    }

    @Test
    fun theHostCanFollowTheServersUrl() {
        assertEquals(
            OAuthCallback.Code("abc"),
            NativeRedirect.parse("https://dope.example/api/auth/oauth/native?code=abc", host = "dope.example")
        )
    }

    @Test
    fun anAppLinkWithoutACodeOrErrorIsAFailure() {
        assertEquals(OAuthCallback.Error(OAuthErrorKind.Other, "missing_code"), NativeRedirect.parse(link))
    }

    // The manifests repeat the constants: they must not drift apart.

    private fun manifest(path: String) = File(path).readText()

    @Test
    fun theMainManifestVerifiesTheAppLinkOfTheConstants() {
        val main = manifest("src/main/AndroidManifest.xml")
        assertTrue(main.contains("""android:host="${NativeRedirect.APP_LINK_HOST}""""))
        assertTrue(main.contains("""android:path="${NativeRedirect.APP_LINK_PATH}""""))
        assertTrue(main.contains("""android:autoVerify="true""""))
        assertTrue(main.contains("""android:scheme="https""""))
    }

    @Test
    fun onlyTheDebugManifestClaimsTheCustomScheme() {
        assertFalse(manifest("src/main/AndroidManifest.xml").contains("com.todopia.app"))
        assertTrue(manifest("src/debug/AndroidManifest.xml").contains("""android:scheme="com.todopia.app""""))
    }
}
