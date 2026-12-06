package com.todopia.auth

import java.security.SecureRandom
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

class PkceTest {
    @Test
    fun rfc7636AppendixBVector() {
        assertEquals(
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
            Pkce.challengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")
        )
    }

    @Test
    fun generatedPairIsWhatTheServerValidates() {
        val pair = Pkce.generate()
        assertEquals(43, pair.verifier.length)
        assertTrue(Pkce.isValidVerifier(pair.verifier))
        assertEquals(43, pair.challenge.length)
        assertTrue(pair.challenge.all { it.isLetterOrDigit() || it == '-' || it == '_' }, pair.challenge)
        assertEquals(Pkce.challengeFor(pair.verifier), pair.challenge)
    }

    @Test
    fun pairsDiffer() {
        assertNotEquals(Pkce.generate().verifier, Pkce.generate().verifier)
    }

    @Test
    fun aSeededRandomIsDeterministic() {
        fun seeded() = SecureRandom.getInstance("SHA1PRNG").apply { setSeed(7L) }
        assertEquals(Pkce.generate(seeded()), Pkce.generate(seeded()))
    }

    @Test
    fun verifierRules() {
        assertTrue(Pkce.isValidVerifier("a".repeat(43)))
        assertTrue(Pkce.isValidVerifier("A-._~z9".repeat(18).take(128)))
        assertFalse(Pkce.isValidVerifier("a".repeat(42)))
        assertFalse(Pkce.isValidVerifier("a".repeat(129)))
        assertFalse(Pkce.isValidVerifier("a".repeat(42) + "+"))
        assertFalse(Pkce.isValidVerifier("a".repeat(42) + " "))
    }

    @Test
    fun toStringHidesTheVerifier() {
        val pair = Pkce.generate()
        assertFalse(pair.toString().contains(pair.verifier))
    }
}
