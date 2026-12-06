// Port of web/src/lib/model/time-axis.test.ts: the shared corpus proto/testdata/time-axis/cases.json (the web's and
// iOS's too) and the web's property tests.
package com.todopia.model.view

import com.todopia.model.corpus
import com.todopia.model.str
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

class TimeAxisTest {
    private fun JsonObject.int(key: String): Int = getValue(key).jsonPrimitive.int
    private fun JsonObject.dbl(key: String): Double = getValue(key).jsonPrimitive.double
    private fun JsonObject.bool(key: String): Boolean = getValue(key).jsonPrimitive.boolean

    private fun close(expected: Double, actual: Double, what: String) =
        assertTrue(abs(expected - actual) < 1e-6, "$what: expected $expected, got $actual")

    @Test
    fun everyCaseOfTheCorpus() {
        val cases = corpus("time-axis/cases.json") as JsonArray
        assertTrue(cases.size >= 20, "corpus too small")
        for (e in cases) {
            val c = e as JsonObject
            val name = c.str("name")
            val a = axisOf(Night(c.bool("hidden"), c.int("start"), c.int("end")), c.bool("open"))
            for (ke in c.getValue("checks").jsonArray) {
                val k = ke.jsonObject
                val shapes = listOf(
                    "place",
                    "minuteAt",
                    "hiddenWhole",
                    "nextVisible",
                    "validNight",
                    "axis",
                    "nightLabel"
                )
                    .count { it in k }
                assertEquals(1, shapes, "$name: an unrecognised check $k")
                val what = "$name $k"
                when {
                    "validNight" in k -> assertEquals(k.bool("validNight"), validNight(k.int("a"), k.int("b")), what)

                    "axis" in k -> {
                        val want = k.getValue("axis").jsonObject
                        val pieces = want.getValue("pieces").jsonArray.map { p ->
                            p.jsonArray.let { Piece(it[0].jsonPrimitive.int, it[1].jsonPrimitive.int) }
                        }
                        assertEquals(pieces, a.pieces, what)
                        assertEquals(want.bool("collapsed"), a.collapsed, what)
                    }

                    "nightLabel" in k -> assertEquals(
                        k.str("nightLabel"),
                        nightLabel(c.int("start"), c.int("end"), k.bool("hour12")),
                        what
                    )

                    "place" in k -> {
                        val want = k.getValue("place").jsonObject
                        val got = place(a, k.dbl("m"))
                        close(want.dbl("vis"), got.vis, "$what vis")
                        close(want.dbl("strips"), got.strips, "$what strips")
                    }

                    "minuteAt" in k -> {
                        val want = k.getValue("minuteAt").jsonObject
                        val got = minuteAt(a, k.dbl("y"), k.dbl("px"))
                        close(want.dbl("minute"), got.minute, "$what minute")
                        assertEquals(if ("piece" in want) want.int("piece") else null, got.piece, "$what piece")
                        // The allocation-free forms agree.
                        close(got.minute, minuteOf(a, k.dbl("y"), k.dbl("px")), "$what minuteOf")
                        assertEquals(got.piece ?: -1, stripAt(a, k.dbl("y"), k.dbl("px")), "$what stripAt")
                    }

                    "hiddenWhole" in k -> {
                        val want = k.getValue("hiddenWhole")
                        val got = hiddenWhole(a, k.int("start"), k.int("end"))
                        if (want is JsonNull) assertNull(got, what) else assertEquals(want.jsonPrimitive.int, got, what)
                    }

                    "nextVisible" in k -> assertEquals(k.int("nextVisible"), nextVisible(a, k.int("m")), what)
                }
            }
        }
    }

    @Test
    fun sameAxisComparesPiecesAndCollapsedState() {
        val night = Night(true, 60, 420)
        assertTrue(sameAxis(axisOf(night, false), axisOf(night.copy(), false)))
        assertFalse(sameAxis(axisOf(night, false), axisOf(night, true)))
        assertFalse(sameAxis(axisOf(night, false), axisOf(night.copy(end = 480), false)))
        assertFalse(sameAxis(axisOf(Night(true, 1380, 420), false), axisOf(Night(true, 1380, 0), false)))
        assertTrue(sameAxis(IDENTITY, axisOf(night.copy(hidden = false), false)))
    }

    @Test
    fun minuteAtInvertsYAtOutsideTheStripsAndIsMonotonic() {
        for ((s, e) in listOf(60 to 420, 1380 to 420, 0 to 480, 1320 to 0)) {
            val a = axisOf(Night(true, s, e), false)
            var prev = -1.0
            for (m in 0..1440) {
                val y = yAt(a, m.toDouble(), 0.8)
                assertTrue(y >= prev, "monotonic at $m")
                prev = y
                val got = minuteAt(a, y, 0.8)
                close(m.toDouble(), got.minute, "minuteAt(yAt($m))")
                assertEquals(pieceOf(a, m), got.piece, "piece at $m")
            }
            close(visibleMin(a) * 0.8 + stripCount(a) * STRIP_PX, dayHeight(a, 0.8), "dayHeight")
        }
    }

    @Test
    fun theStripSizeIsAParameter() {
        // A calendar in px passes its strip's px (24 dp at its density): the same mapping, the strip scaled.
        val a = axisOf(Night(true, 60, 420), false)
        close(60 * 2.0 + 72.0, yAt(a, 420.0, 2.0, 72.0), "yAt with a 72 px strip")
        close(240.0, minuteAt(a, 120.0 + 36.0, 2.0, 72.0).minute, "the strip's middle")
        assertEquals(0, minuteAt(a, 120.0 + 36.0, 2.0, 72.0).piece)
        close(1080 * 2.0 + 72.0, dayHeight(a, 2.0, 72.0), "dayHeight with a 72 px strip")
    }

    @Test
    fun openAndIdentityAxesAreLinear() {
        val open = axisOf(Night(true, 60, 420), true)
        for (a in listOf(IDENTITY, open, axisOf(Night(false, 60, 420), false))) {
            assertTrue(isIdentity(a))
            for (m in 0..1440 step 15) close(m * 0.8, yAt(a, m.toDouble(), 0.8), "linear at $m")
            close(1440 * 0.8, dayHeight(a, 0.8), "dayHeight")
            assertEquals(0, stripCount(a))
            assertNull(pieceOf(a, 100))
        }
    }

    @Test
    fun aCollapsedAxisIsNotTheIdentity() {
        val a = axisOf(Night(true, 60, 420), false)
        assertFalse(isIdentity(a))
        assertEquals(1080, visibleMin(a))
        assertEquals(1, stripCount(a))
        assertEquals(0, pieceOf(a, 60))
        assertEquals(0, pieceOf(a, 419))
        assertNull(pieceOf(a, 420))
    }

    @Test
    fun nightPiecesAreOneOrTwoNeverAnEmptyOne() {
        assertEquals(listOf(Piece(60, 420)), nightPieces(60, 420))
        assertEquals(listOf(Piece(0, 420), Piece(1380, 1440)), nightPieces(1380, 420))
        assertEquals(listOf(Piece(1320, 1440)), nightPieces(1320, 0))
        assertEquals(listOf(Piece(0, 480)), nightPieces(0, 480))
    }
}
