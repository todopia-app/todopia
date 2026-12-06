// Port of web/src/lib/core/id.test.ts and the link-id vector of web/src/lib/model/task-tag.test.ts
// (server/internal/planner/tasktag/tasktag_test.go TestLinkIDVector).
package com.todopia.core

import java.util.concurrent.ConcurrentHashMap
import kotlin.concurrent.thread
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class IdsTest {
    private val v7 = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
    private val dns = "6ba7b810-9dad-11d1-80b4-00c04fd430c8"

    @BeforeTest
    fun reset() = Ids.resetForTest()

    @Test
    fun uuidv7HasTheFormatAndVersion() {
        repeat(100) { assertTrue(v7.matches(Ids.uuidv7())) }
    }

    @Test
    fun uuidv7IsMonotonicWithinOneMillisecond() {
        val now = 1_700_000_000_000
        var prev = Ids.uuidv7(now)
        repeat(10_000) {
            val next = Ids.uuidv7(now)
            assertTrue(next > prev)
            prev = next
        }
    }

    @Test
    fun uuidv7StaysMonotonicWhenTheClockGoesBackwards() {
        val a = Ids.uuidv7(2_000_000_000_000)
        val b = Ids.uuidv7(1_000_000_000_000)
        assertTrue(b > a)
    }

    @Test
    fun uuidv7IsUniqueAndThreadSafe() {
        val seen = ConcurrentHashMap.newKeySet<String>()
        val threads = (1..8).map { thread { repeat(5_000) { seen.add(Ids.uuidv7()) } } }
        threads.forEach { it.join() }
        assertEquals(40_000, seen.size)
    }

    @Test
    fun floorOrdersLaterIdsAfterARestoredOneEvenIfTheClockWentBackwards() {
        val restored = Ids.uuidv7(2_000_000_000_000)
        Ids.resetForTest() // a new process: the generator's state is gone
        Ids.floor(restored)
        val fresh = Ids.uuidv7(1_000_000_000_000)
        assertTrue(fresh > restored)
        assertTrue(Ids.millisOf(fresh) >= 2_000_000_000_000)
    }

    @Test
    fun floorNeverLowersTheGenerator() {
        val a = Ids.uuidv7(3_000_000_000_000)
        Ids.floorMillis(1_000)
        assertTrue(Ids.uuidv7(3_000_000_000_000) > a)
    }

    @Test
    fun uuidv5Vector() {
        assertEquals("2ed6657d-e927-568b-95e1-2665a8aea6a2", Ids.uuidv5(dns, "www.example.com"))
    }

    @Test
    fun uuidv5KnownAnswers() {
        // Python's uuid.uuid5(uuid.NAMESPACE_DNS, name).
        val cases =
            listOf(
                "ключ" to "ff123a47-9d83-5361-b0a1-db044a308d6f",
                "日本語🙂" to "e7dcd0e3-8af7-535f-8aad-22d7d8ae8188",
                "x".repeat(200) to "ddcc691a-b8e2-53e5-b059-6a232874b2eb",
                "a".repeat(55) to "ab36061e-9983-59b3-a171-f60bda1e5897",
                "b".repeat(56) to "e676f367-ec8d-542e-a978-7a2613a3feca"
            )
        for ((name, want) in cases) assertEquals(want, Ids.uuidv5(dns, name), name)
    }

    @Test
    fun uuidv5HashesRawBytesAsTheyAre() {
        assertEquals("ff123a47-9d83-5361-b0a1-db044a308d6f", Ids.uuidv5(dns, "ключ".toByteArray(Charsets.UTF_8)))
        val raw = Ids.bytes("de2cde0f-1a39-55a1-bcaa-43c445f1f470")
        assertNotEquals(Ids.uuidv5(dns, raw), Ids.uuidv5(dns, String(raw, Charsets.UTF_8)))
    }

    @Test
    fun theTaskTagLinkIdMatchesTheGoVector() {
        val task = "01900000-0000-7000-8000-000000000001"
        val tag = "01900000-0000-7000-8000-000000000002"
        val namespace = "b22bf3e1-46d9-4d64-85c8-2ba2376bf4b2"
        assertEquals("de2cde0f-1a39-55a1-bcaa-43c445f1f470", Ids.uuidv5(namespace, Ids.bytes(task) + Ids.bytes(tag)))
        assertNotEquals(
            Ids.uuidv5(namespace, Ids.bytes(task) + Ids.bytes(tag)),
            Ids.uuidv5(namespace, Ids.bytes(tag) + Ids.bytes(task))
        )
    }

    @Test
    fun bytesParsesAUuidAndRejectsGarbage() {
        val b = Ids.bytes("01900000-0000-7000-8000-000000000001")
        assertEquals(listOf<Byte>(0, 1), b.takeLast(2))
        assertFailsWith<IllegalArgumentException> { Ids.bytes("nope") }
    }

    @Test
    fun millisOfReadsTheTimestampBack() {
        assertEquals(1_700_000_000_123, Ids.millisOf(Ids.uuidv7(1_700_000_000_123)))
        assertNull(Ids.millisOfOrNull("m1"))
        assertNull(Ids.millisOfOrNull("01900000-0000-4000-8000-000000000001")) // version 4
        assertFailsWith<IllegalArgumentException> { Ids.millisOf("m1") }
    }

    @Test
    fun uuidv5RejectsAMalformedNamespace() {
        assertFailsWith<IllegalArgumentException> { Ids.uuidv5("nope", "x") }
    }

    @Test
    fun uuidv7EncodesTheTimestampInTheFirst48Bits() {
        assertEquals("0fedcba98765", Ids.uuidv7(0x0fedcba98765).replace("-", "").substring(0, 12))
    }

    @Test
    fun isUuidAcceptsTheCanonicalFormOnly() {
        assertTrue(Ids.isUuid("01900000-0000-7000-8000-000000000001"))
        assertTrue(Ids.isUuid("01900000-0000-7000-8000-00000000000A"))
        assertFalse(Ids.isUuid("01900000000070008000000000000001"))
        assertFalse(Ids.isUuid("01900000-0000-7000-8000-00000000000g"))
        assertFalse(Ids.isUuid(""))
    }
}
