// Port of web/src/lib/core/id.ts (and the link id of web/src/lib/model/task-tag.ts through `uuidv5`).
package com.todopia.core

import java.security.MessageDigest
import java.security.SecureRandom

/**
 * UUID helpers. UUIDv7 follows RFC 9562 §6.2 method 1 (a 48-bit unix-ms timestamp, a 12-bit counter in rand_a, 62
 * random bits in rand_b): the counter is seeded randomly (top bit clear) on each new millisecond and incremented
 * within one; on counter overflow or a clock that went backwards the timestamp is held or advanced, so ids are
 * strictly increasing within the process. Thread-safe.
 */
object Ids {
    private val random = SecureRandom()
    private val lock = Any()
    private var lastMs = -1L
    private var counter = 0

    private val HEX = "0123456789abcdef".toCharArray()

    /** A new UUIDv7 from the system clock: monotonic within the process, canonical lowercase. */
    fun uuidv7(): String = uuidv7(Clock.System.now().toEpochMilli())

    /** A new UUIDv7 for the wall-clock time [nowMs]; still strictly after every id this process made. */
    fun uuidv7(nowMs: Long): String {
        val rnd = ByteArray(10)
        random.nextBytes(rnd)
        val ms: Long
        val c: Int
        synchronized(lock) {
            var t = nowMs
            if (t > lastMs) {
                lastMs = t
                counter = (((rnd[8].toInt() and 0xff) shl 8) or (rnd[9].toInt() and 0xff)) and 0x7ff
            } else {
                t = lastMs
                counter++
                if (counter > 0xfff) {
                    lastMs = ++t
                    counter = (((rnd[8].toInt() and 0xff) shl 8) or (rnd[9].toInt() and 0xff)) and 0x7ff
                }
            }
            ms = t
            c = counter
        }
        val b = ByteArray(16)
        var t = ms
        for (i in 5 downTo 0) {
            b[i] = (t and 0xff).toByte()
            t = t ushr 8
        }
        b[6] = (0x70 or (c shr 8)).toByte()
        b[7] = (c and 0xff).toByte()
        b[8] = (0x80 or (rnd[0].toInt() and 0x3f)).toByte()
        for (i in 1 until 8) b[8 + i] = rnd[i]
        return format(b)
    }

    /**
     * Never generate an id ≤ [id] afterwards, even if the clock has gone backwards since (a restored outbox after a
     * restart). Never lowers the generator. The counter is saturated so the next id in that millisecond rolls over to
     * the following one: restored ids of that millisecond may carry any counter value. A non-v7 [id] is ignored.
     */
    fun floor(id: String) {
        val ms = millisOfOrNull(id) ?: return
        floorMillis(ms)
    }

    /** [floor] by a timestamp: every later id sorts after any id whose timestamp is [ms]. */
    fun floorMillis(ms: Long) {
        synchronized(lock) {
            if (ms >= lastMs) {
                lastMs = ms
                counter = 0xfff
            }
        }
    }

    /** Unix milliseconds encoded in a UUIDv7; throws [IllegalArgumentException] for anything else. */
    fun millisOf(uuidv7: String): Long = requireNotNull(millisOfOrNull(uuidv7)) { "not a UUIDv7: $uuidv7" }

    /** Unix milliseconds encoded in a UUIDv7, or null when [id] is not a version-7 UUID. */
    fun millisOfOrNull(id: String): Long? {
        if (!isUuid(id) || id[14] != '7' || id[19].lowercaseChar() !in "89ab") return null
        return (id.substring(0, 8) + id.substring(9, 13)).toLong(16)
    }

    /** Name-based UUIDv5 (RFC 9562 §5.5) over the raw bytes [name]. */
    fun uuidv5(namespace: String, name: ByteArray): String {
        val sha1 = MessageDigest.getInstance("SHA-1")
        sha1.update(bytes(namespace))
        sha1.update(name)
        val b = sha1.digest().copyOf(16)
        b[6] = ((b[6].toInt() and 0x0f) or 0x50).toByte()
        b[8] = ((b[8].toInt() and 0x3f) or 0x80).toByte()
        return format(b)
    }

    /** Name-based UUIDv5 over the UTF-8 bytes of [name]. */
    fun uuidv5(namespace: String, name: String): String = uuidv5(namespace, name.toByteArray(Charsets.UTF_8))

    /** True for a UUID string in the 8-4-4-4-12 hex form (any case). */
    fun isUuid(s: String): Boolean {
        if (s.length != 36) return false
        for (i in s.indices) {
            val ch = s[i]
            if (i == 8 || i == 13 || i == 18 || i == 23) {
                if (ch != '-') return false
            } else if (Character.digit(ch, 16) < 0) {
                return false
            }
        }
        return true
    }

    /** The 16 raw bytes of a UUID string; throws [IllegalArgumentException] for anything else. */
    fun bytes(uuid: String): ByteArray {
        require(isUuid(uuid)) { "invalid uuid: \"$uuid\"" }
        val out = ByteArray(16)
        var j = 0
        var i = 0
        while (j < 16) {
            if (uuid[i] == '-') i++
            out[j++] = ((Character.digit(uuid[i], 16) shl 4) or Character.digit(uuid[i + 1], 16)).toByte()
            i += 2
        }
        return out
    }

    private fun format(b: ByteArray): String {
        val s = CharArray(36)
        var p = 0
        for (i in 0 until 16) {
            if (i == 4 || i == 6 || i == 8 || i == 10) s[p++] = '-'
            val v = b[i].toInt() and 0xff
            s[p++] = HEX[v ushr 4]
            s[p++] = HEX[v and 0x0f]
        }
        return String(s)
    }

    /** Test-only: forget the monotonic state so tests do not depend on each other. */
    internal fun resetForTest() {
        synchronized(lock) {
            lastMs = -1
            counter = 0
        }
    }
}
