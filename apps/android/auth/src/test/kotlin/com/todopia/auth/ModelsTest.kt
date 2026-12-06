package com.todopia.auth

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ModelsTest {
    private val me = Me("u-1", "a@b.co", true, listOf("google"), "w-1", true, 10)
    private val token = "secret-token-value"

    @Test
    fun aSessionKeepsItsIdentityForStorage() {
        assertEquals(StoredAccount(token, "u-1", "w-1", "a@b.co"), Session(token, me).toStoredAccount())
    }

    @Test
    fun tokensAreNeverPrinted() {
        assertFalse(Session(token, me).toString().contains(token))
        assertFalse(StoredAccount(token, "u-1", "w-1", "a@b.co").toString().contains(token))
    }

    @Test
    fun everyErrorHasAMessage() {
        val errors = listOf(
            AuthError.InvalidRequest, AuthError.InvalidEmail, AuthError.WeakPassword, AuthError.InvalidCode,
            AuthError.CodeExpired, AuthError.InvalidCredentials, AuthError.Unauthenticated, AuthError.ForbiddenOrigin,
            AuthError.NotFound, AuthError.AccountExists, AuthError.NoPassword, AuthError.LastMethod,
            AuthError.RateLimited(null), AuthError.MailFailed, AuthError.Unavailable, AuthError.Unknown("x"),
            AuthError.Network, AuthError.Server(500)
        )
        for (e in errors) assertTrue(AuthMessages.forError(e).isNotBlank(), e.toString())
        for (k in OAuthErrorKind.entries) assertTrue(AuthMessages.forOAuth(k).isNotBlank(), k.toString())
    }

    @Test
    fun rateLimitedNamesTheWait() {
        assertEquals("Too many attempts. Try again in 1 second.", AuthMessages.forError(AuthError.RateLimited(1)))
        assertEquals("Too many attempts. Try again in 30 seconds.", AuthMessages.forError(AuthError.RateLimited(30)))
        assertEquals("Too many attempts. Try again in a moment.", AuthMessages.forError(AuthError.RateLimited(null)))
    }

    @Test
    fun resultHelpers() {
        val ok: AuthResult<Int> = AuthResult.Ok(2)
        val failed: AuthResult<Int> = AuthResult.Failure(AuthError.Network)
        assertEquals(2, ok.getOrNull())
        assertEquals(null, failed.getOrNull())
        assertEquals(AuthError.Network, failed.errorOrNull())
        assertEquals(AuthResult.Ok(4), ok.map { it * 2 })
        assertEquals(failed, failed.map { it * 2 })
    }
}
