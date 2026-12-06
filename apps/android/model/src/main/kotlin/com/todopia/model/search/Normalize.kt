// Port of web/src/lib/search/normalize.ts
package com.todopia.model.search

import java.text.Normalizer
import java.util.Locale

private fun isAscii(s: String): Boolean {
    for (c in s) if (c.code >= 0x80) return false
    return true
}

private fun isMark(cp: Int): Boolean = when (Character.getType(cp).toByte()) {
    Character.NON_SPACING_MARK, Character.COMBINING_SPACING_MARK, Character.ENCLOSING_MARK -> true
    else -> false
}

/**
 * Lower case, NFD, combining marks removed (`ё` = `е`, `й` = `и`, `é` = `e`). One normalization for everything the
 * index and the `#tag` matcher compare, so a term means the same on both sides. An ASCII string skips the NFD pass
 * (it has no marks to remove).
 */
fun normalize(s: String): String {
    if (isAscii(s)) return s.lowercase(Locale.ROOT)
    val decomposed = Normalizer.normalize(s.lowercase(Locale.ROOT), Normalizer.Form.NFD)
    val out = StringBuilder(decomposed.length)
    var i = 0
    while (i < decomposed.length) {
        val cp = decomposed.codePointAt(i)
        if (!isMark(cp)) out.appendCodePoint(cp)
        i += Character.charCount(cp)
    }
    return out.toString()
}
