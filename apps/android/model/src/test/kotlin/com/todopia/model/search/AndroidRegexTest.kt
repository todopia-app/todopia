package com.todopia.model.search

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * Android's ICU regex engine refuses the JVM's `(?U)` flag (`UNICODE_CHARACTER_CLASS`): a pattern with it passes every
 * JVM test and throws on the phone (Search crashed, 2026-11-23). No main source of the app may use it.
 */
class AndroidRegexTest {
    @Test
    fun noMainSourceUsesTheUnicodeCharacterClassFlag() {
        val android = File(System.getProperty("tp.repoRoot"), "apps/android")
        val code = Regex("""Regex\(\s*"+\(\?U\)|Pattern\.compile\(\s*"+\(\?U\)|UNICODE_CHARACTER_CLASS""")
        val offenders = android.walkTopDown()
            .onEnter { it.name != "build" && it.name != "test" }
            .filter { it.isFile && it.extension == "kt" && "/src/main/" in it.path }
            .filter { file ->
                file.readLines().any { line ->
                    !line.trimStart().startsWith("//") &&
                        code.containsMatchIn(line)
                }
            }
            .map { it.relativeTo(android).path }
            .toList()
        assertEquals(emptyList(), offenders)
    }

    @Test
    fun unicodeWhiteSpaceStillSeparatesWords() {
        // A no-break space and an ideographic space part words as JavaScript's `\s` does.
        assertEquals("a b c", plainText("**a** b　c"))
    }
}
