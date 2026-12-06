// Port of web/src/lib/model/attachment.ts (attachmentRefs, parseRefTarget) and server/internal/planner/attachment Refs
package com.todopia.model.attachments

private const val PREFIX = "att:"
private const val UUID_LEN = 36

/** The smallest and largest `?w=` of a sized image, in per cent of the text column. */
private const val WIDTH_MIN = 20
private const val WIDTH_MAX = 100

private fun isCanonicalUuid(s: String): Boolean {
    if (s.length != UUID_LEN) return false
    for (i in s.indices) {
        val c = s[i]
        val ok =
            if (i == 8 || i == 13 || i == 18 || i == 23) c == '-' else (c in '0'..'9' || c in 'a'..'f')
        if (!ok) return false
    }
    return true
}

/**
 * The attachments a description refers to: every `att:` followed by a canonical lowercase UUID, wherever it stands
 * (code spans and fences included: over-counting only keeps a file alive), unique, in order of first occurrence.
 * What follows the UUID (`?w=50`, `)`) is not part of it; upper case is not a reference. Shares
 * `proto/testdata/attachments/refs.json` with the server's `attachment.Refs`.
 */
fun attachmentRefs(md: String): List<String> {
    val out = LinkedHashSet<String>()
    var i = 0
    while (true) {
        val j = md.indexOf(PREFIX, i)
        if (j < 0) return out.toList()
        val start = j + PREFIX.length
        i = start
        val id = md.substring(start, minOf(md.length, start + UUID_LEN))
        if (!isCanonicalUuid(id)) continue
        out.add(id)
        i = start + UUID_LEN
    }
}

/** The target of a reference: the attachment id and, on an image, its width in per cent. */
data class AttRef(val id: String, val width: Int? = null)

/**
 * Reads the target of a link or image, `att:<uuid>[?w=n]`; null for anything else (an ordinary URL, upper case, a
 * short or braced id). A width outside 20-100, or anything else after the id, is ignored: the target is still a
 * reference, shown at its default size.
 */
fun parseRefTarget(href: String): AttRef? {
    if (!href.startsWith(PREFIX)) return null
    val id = href.substring(PREFIX.length, minOf(href.length, PREFIX.length + UUID_LEN))
    if (!isCanonicalUuid(id)) return null
    val rest = href.substring(PREFIX.length + UUID_LEN)
    if (!rest.startsWith("?w=")) return AttRef(id)
    val digits = rest.substring(3)
    val valid = digits.length in 1..3 && digits[0] in '1'..'9' && digits.all { it in '0'..'9' }
    val width = if (valid) digits.toInt() else -1
    return if (width in WIDTH_MIN..WIDTH_MAX) AttRef(id, width) else AttRef(id)
}
