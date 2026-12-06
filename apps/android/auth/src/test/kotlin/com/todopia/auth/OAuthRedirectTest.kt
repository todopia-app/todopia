package com.todopia.auth

import kotlin.test.Test
import kotlin.test.assertEquals

class OAuthRedirectTest {
    private val code = "c".repeat(43)

    @Test
    fun aCode() {
        assertEquals(OAuthCallback.Code(code), OAuthRedirect.parse("com.todopia.app:/oauth?code=$code"))
    }

    @Test
    fun aPercentEncodedCodeIsDecoded() {
        assertEquals(OAuthCallback.Code("a b+c"), OAuthRedirect.parse("com.todopia.app:/oauth?code=a%20b%2Bc"))
    }

    @Test
    fun theKnownErrors() {
        val cases = mapOf(
            "oauth_cancelled" to OAuthErrorKind.Cancelled,
            "oauth_failed" to OAuthErrorKind.Failed,
            "oauth_email_unverified" to OAuthErrorKind.EmailUnverified,
            "oauth_identity_taken" to OAuthErrorKind.IdentityTaken,
            "oauth_new_thing" to OAuthErrorKind.Other
        )
        for ((error, kind) in cases) {
            assertEquals(
                OAuthCallback.Error(kind, error),
                OAuthRedirect.parse("com.todopia.app:/oauth?error=$error"),
                error
            )
        }
    }

    @Test
    fun anErrorBeatsACode() {
        assertEquals(
            OAuthCallback.Error(OAuthErrorKind.Failed, "oauth_failed"),
            OAuthRedirect.parse("com.todopia.app:/oauth?code=$code&error=oauth_failed")
        )
    }

    @Test
    fun ourPathWithoutACodeIsAnError() {
        val missing = OAuthCallback.Error(OAuthErrorKind.Other, "missing_code")
        assertEquals(missing, OAuthRedirect.parse("com.todopia.app:/oauth"))
        assertEquals(missing, OAuthRedirect.parse("com.todopia.app:/oauth?code="))
        assertEquals(missing, OAuthRedirect.parse("com.todopia.app:/oauth?state=x"))
    }

    @Test
    fun aFragmentAndExtraParametersAreIgnored() {
        assertEquals(OAuthCallback.Code(code), OAuthRedirect.parse("com.todopia.app:/oauth?x=1&code=$code#frag"))
    }

    @Test
    fun theSchemeIsCaseInsensitive() {
        assertEquals(OAuthCallback.Code(code), OAuthRedirect.parse("COM.TODOPIA.APP:/oauth?code=$code"))
    }

    @Test
    fun otherUrisAreNotOurs() {
        val notOurs = OAuthCallback.NotOurs
        assertEquals(notOurs, OAuthRedirect.parse("https://todopia.app/oauth?code=$code"))
        assertEquals(notOurs, OAuthRedirect.parse("com.todopia.app:/other?code=$code"))
        assertEquals(notOurs, OAuthRedirect.parse("com.todopia.app:/oauth/extra?code=$code"))
        assertEquals(notOurs, OAuthRedirect.parse("com.todopia.app://oauth?code=$code"))
        assertEquals(notOurs, OAuthRedirect.parse("com.other.app:/oauth?code=$code"))
        assertEquals(notOurs, OAuthRedirect.parse("not a uri at all"))
        assertEquals(notOurs, OAuthRedirect.parse(""))
    }

    @Test
    fun theSchemeAndPathAreConfigurable() {
        assertEquals(
            OAuthCallback.Code(code),
            OAuthRedirect.parse(
                "com.todopia.app.debug:/cb?code=$code",
                scheme = "com.todopia.app.debug",
                path = "/cb"
            )
        )
        assertEquals(OAuthCallback.NotOurs, OAuthRedirect.parse("com.todopia.app:/oauth?code=$code", path = "/cb"))
    }

    @Test
    fun theCodeIsNotPrinted() {
        assertEquals("Code(<redacted>)", OAuthCallback.Code(code).toString())
    }
}
