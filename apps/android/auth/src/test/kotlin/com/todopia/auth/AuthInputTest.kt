package com.todopia.auth

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class AuthInputTest {
    @Test
    fun emails() {
        for (ok in listOf(
            "a@b.co",
            "  a@b.co  ",
            "first.last+tag@sub.example.com",
            "x@localhost",
            "o'brien@ex-ample.org"
        )) {
            assertTrue(AuthInput.isValidEmail(ok), ok)
        }
        for (bad in listOf(
            "", " ", "a", "a@", "@b.co", "a b@c.co", "a@b..co", "a@-b.co", "a@b.co.", "a@@b.co", "Name <a@b.co>"
        )) {
            assertFalse(AuthInput.isValidEmail(bad), bad)
        }
        assertFalse(AuthInput.isValidEmail("a".repeat(250) + "@b.co"))
    }

    @Test
    fun emailsAreTrimmed() {
        assertEquals("a@b.co", AuthInput.normalizeEmail("  a@b.co\n"))
    }

    @Test
    fun passwordLengthIsCountedInCodePoints() {
        assertFalse(AuthInput.isValidPassword("a".repeat(9)))
        assertTrue(AuthInput.isValidPassword("a".repeat(10)))
        assertTrue(AuthInput.isValidPassword("a".repeat(128)))
        assertFalse(AuthInput.isValidPassword("a".repeat(129)))
        // Ten emoji are twenty UTF-16 chars but ten code points.
        assertTrue(AuthInput.isValidPassword("😀".repeat(10)))
        assertFalse(AuthInput.isValidPassword("😀".repeat(9)))
        assertTrue(AuthInput.isValidPassword("😀".repeat(128)))
        assertFalse(AuthInput.isValidPassword("😀".repeat(129)))
    }

    @Test
    fun codes() {
        assertEquals("123456", AuthInput.normalizeCode("123 456"))
        assertEquals("123456", AuthInput.normalizeCode("12-34-56-78"))
        assertEquals("12", AuthInput.normalizeCode("a1b2"))
        assertEquals("", AuthInput.normalizeCode("٣٤")) // Arabic-Indic digits are not digits here
        assertTrue(AuthInput.isCompleteCode("123456"))
        assertFalse(AuthInput.isCompleteCode("12345"))
        assertFalse(AuthInput.isCompleteCode("12345a"))
    }
}
