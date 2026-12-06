package com.todopia.auth

import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

/** A PKCE pair (RFC 7636): the [verifier] stays in the app, the [challenge] goes to the server's start URL. */
data class PkcePair(val verifier: String, val challenge: String) {
    override fun toString(): String = "PkcePair(challenge=$challenge, verifier=<redacted>)"
}

/**
 * PKCE S256 for the native OAuth handoff (ADR 0044; the server validates in server/internal/identity/session/handoff.go:
 * a challenge is exactly 43 base64url characters of a sha256, a verifier 43 to 128 characters of `[A-Za-z0-9-._~]`).
 */
object Pkce {
    private const val VERIFIER_BYTES = 32 // 43 base64url characters
    private const val MIN_VERIFIER = 43
    private const val MAX_VERIFIER = 128

    fun generate(random: SecureRandom = SecureRandom()): PkcePair {
        val bytes = ByteArray(VERIFIER_BYTES).also(random::nextBytes)
        val verifier = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
        return PkcePair(verifier, challengeFor(verifier))
    }

    /** `base64url(sha256(verifier))` without padding (always 43 characters). */
    fun challengeFor(verifier: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII))
        return Base64.getUrlEncoder().withoutPadding().encodeToString(digest)
    }

    /** Whether [verifier] is a valid RFC 7636 §4.1 code verifier. */
    fun isValidVerifier(verifier: String): Boolean =
        verifier.length in MIN_VERIFIER..MAX_VERIFIER && verifier.all(::isUnreserved)

    private fun isUnreserved(c: Char): Boolean =
        c in 'A'..'Z' || c in 'a'..'z' || c in '0'..'9' || c == '-' || c == '.' || c == '_' || c == '~'
}
