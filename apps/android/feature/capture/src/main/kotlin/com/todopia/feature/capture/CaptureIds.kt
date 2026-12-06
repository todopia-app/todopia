package com.todopia.feature.capture

import java.util.concurrent.ThreadLocalRandom

/**
 * UUIDv7 task ids (RFC 9562: a 48-bit millisecond timestamp, version 7, variant 10, random rest), the same layout the
 * web client makes. Monotonic within the process: when the clock has not moved past the last id (or moved back), the
 * timestamp of the last id plus one millisecond is used, so ids sort in creation order.
 */
internal class UuidV7Generator(
    private val nowMillis: () -> Long = System::currentTimeMillis,
    private val randomLong: () -> Long = { ThreadLocalRandom.current().nextLong() }
) {
    private var lastMillis = -1L

    @Synchronized
    fun next(): String {
        val ms = maxOf(nowMillis(), lastMillis + 1)
        lastMillis = ms
        val high = (ms shl 16) or 0x7000L or (randomLong() and 0x0FFFL)
        val low = (randomLong() and 0x3FFF_FFFF_FFFF_FFFFL) or Long.MIN_VALUE
        return format(high, low)
    }

    private fun format(high: Long, low: Long): String {
        val out = CharArray(36)
        var pos = 0
        for (i in 0 until 32) {
            if (i == 8 || i == 12 || i == 16 || i == 20) out[pos++] = '-'
            val word = if (i < 16) high else low
            val shift = 60 - (i % 16) * 4
            out[pos++] = HEX[((word ushr shift) and 0xF).toInt()]
        }
        return String(out)
    }

    private companion object {
        val HEX = "0123456789abcdef".toCharArray()
    }
}

/** The process-wide task id source of the capture window. */
internal object CaptureIds {
    private val generator = UuidV7Generator()

    fun uuidv7(): String = generator.next()
}
