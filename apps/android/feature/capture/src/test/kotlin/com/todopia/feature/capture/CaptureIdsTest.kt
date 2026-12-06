package com.todopia.feature.capture

import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Test

class CaptureIdsTest {
    @Test
    fun anIdIsAVersion7Variant10Uuid() {
        val id = UuidV7Generator().next()
        assertEquals(36, id.length)
        assertEquals('7', id[14])
        assertTrue(id[19] in "89ab", "variant 10 in $id")
        val uuid = UUID.fromString(id)
        assertEquals(7, uuid.version())
        assertEquals(2, uuid.variant())
    }

    @Test
    fun theFirst48BitsAreTheMillisecondTimestamp() {
        val ms = 0x0190_A1B2_C3D4L
        val id = UuidV7Generator(nowMillis = { ms }, randomLong = { 0L }).next()
        assertEquals("0190a1b2-c3d4-7000-8000-000000000000", id)
    }

    @Test
    fun idsAreStrictlyIncreasingEvenWhenTheClockStandsStillOrGoesBack() {
        var now = 1_000_000L
        val generator = UuidV7Generator(nowMillis = { now })
        val ids = mutableListOf<String>()
        repeat(5) { ids += generator.next() }
        now -= 500
        repeat(5) { ids += generator.next() }
        assertEquals(ids.sorted(), ids)
        assertEquals(ids.size, ids.toSet().size)
    }

    @Test
    fun processWideIdsAreUnique() {
        val ids = (1..2000).map { CaptureIds.uuidv7() }
        assertEquals(ids.size, ids.toSet().size)
        assertEquals(ids.sorted(), ids)
    }
}

class CleanTitleTest {
    @Test
    fun trimsAndDropsNul() {
        assertEquals("Buy milk", cleanTitle("  Buy\u0000 milk \n"))
        assertEquals("", cleanTitle(" \u0000 \t"))
    }

    @Test
    fun capsAtFiveHundredCodePointsWithoutSplittingASurrogatePair() {
        val long = "😀".repeat(MAX_TITLE_CODE_POINTS + 20)
        val cleaned = cleanTitle(long)
        assertEquals(MAX_TITLE_CODE_POINTS, cleaned.codePointCount(0, cleaned.length))
        assertEquals("a".repeat(MAX_TITLE_CODE_POINTS), cleanTitle("a".repeat(900)))
    }
}
