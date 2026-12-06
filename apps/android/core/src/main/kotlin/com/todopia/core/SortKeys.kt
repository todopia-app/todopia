// Port of web/src/lib/core/order.ts
package com.todopia.core

/**
 * Fractional ordering keys. Base-62 digits in ASCII order (0-9A-Za-z), compared by UTF-16 code units
 * (`String.compareTo`), never by a collator. Validity matches the server's `IsValidSortKey`: non-empty, only
 * `[0-9A-Za-z]`, and not ending in '0' (so every key has a strictly smaller and larger neighbour). Keys are
 * fractions: "a" < "a1" < "b". Midpoint algorithm after D. Greenspan.
 */
object SortKeys {
    private const val DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
    private const val BASE = 62

    /** The (sort_key, id) order of siblings: the key by code units, then the id. */
    val ORDER: Comparator<Pair<String, String>> = Comparator { a, b -> compare(a.first, a.second, b.first, b.second) }

    fun compare(keyA: String, idA: String, keyB: String, idB: String): Int {
        val byKey = keyA.compareTo(keyB)
        return if (byKey != 0) byKey else idA.compareTo(idB)
    }

    fun isValid(key: String): Boolean = key.isNotEmpty() && key.all { digit(it) >= 0 } && key.last() != '0'

    private fun digit(c: Char): Int = DIGITS.indexOf(c)

    /** Midpoint of fractions a < b; a is "" for the lower bound, b is null for the upper bound. */
    private fun midpoint(a: String, b: String?): String {
        if (b != null) {
            // Strip the common prefix (a is implicitly padded with zeros).
            var n = 0
            while (n < b.length && (if (n < a.length) a[n] else '0') == b[n]) n++
            if (n > 0) return b.substring(0, n) + midpoint(a.drop(n), b.substring(n))
        }
        val digitA = if (a.isNotEmpty()) digit(a[0]) else 0
        val digitB = if (b != null) digit(b[0]) else BASE
        if (digitB - digitA > 1) return DIGITS[(digitA + digitB + 1) / 2].toString()
        if (b != null && b.length > 1) return b.substring(0, 1)
        return DIGITS[digitA].toString() + midpoint(a.drop(1), null)
    }

    /** Smallest-step successor: a valid key > a, growing by about one character per 61 calls. */
    private fun after(a: String): String {
        if (a.isEmpty()) return "V"
        val d = digit(a[0])
        if (d < BASE - 1) return DIGITS[d + 1].toString()
        // Start a new trailing digit at the low end so each added character buys 61 more steps.
        return a[0].toString() + (if (a.length == 1) "1" else after(a.substring(1)))
    }

    /** Valid key < b (b valid), stepping one digit at a time. */
    private fun before(b: String): String {
        val d = digit(b[0])
        if (d > 1) return DIGITS[d - 1].toString()
        if (d == 1) return if (b.length > 1) "1" else "0z"
        return "0" + before(b.substring(1)) // d == 0, so b has a nonzero tail
    }

    /** A valid key strictly between a and b (null = unbounded). Throws if a >= b or an input is invalid. */
    fun between(a: String?, b: String?): String {
        require(a == null || isValid(a)) { "invalid sort key: \"$a\"" }
        require(b == null || isValid(b)) { "invalid sort key: \"$b\"" }
        require(a == null || b == null || a < b) { "between: $a >= $b" }
        if (b == null) return after(a ?: "")
        if (a == null) return before(b)
        return midpoint(a, b)
    }

    /**
     * n strictly increasing valid keys spread evenly over the key space, each as short as n allows (at most
     * ceil(log62(n + 1)) characters). Deterministic for a given n, so two devices rebalancing the same order
     * compute the same keys. Key i is the base-62 fraction floor(i * 62^L / (n + 1)) / 62^L with L the smallest
     * length that has room for n keys; the step is at least one unit, so the keys are distinct, and trailing zeros
     * are dropped to keep them valid.
     */
    fun even(n: Int): List<String> {
        if (n <= 0) return emptyList()
        var len = 1
        var span = BASE.toLong()
        while (span < n + 1) {
            len++
            span *= BASE
        }
        return (1..n).map { i ->
            var v = i.toLong() * span / (n + 1)
            val key = CharArray(len)
            for (d in len - 1 downTo 0) {
                key[d] = DIGITS[(v % BASE).toInt()]
                v /= BASE
            }
            String(key).trimEnd('0')
        }
    }
}
