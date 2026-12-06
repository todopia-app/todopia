package com.todopia.feature.calendar.data

/**
 * A title shown in Title Case (the synced `title_case`, display only: the stored title is never rewritten), as the
 * web's CSS `text-transform: capitalize`: the first letter of every word upper-cased, the rest as typed.
 */
internal fun titleCase(s: String): String {
    val out = StringBuilder(s.length)
    var start = true
    for (c in s) {
        if (Character.isWhitespace(c)) {
            start = true
            out.append(c)
        } else if (start && Character.isLetter(c)) {
            start = false
            out.append(Character.toTitleCase(c))
        } else {
            if (Character.isLetterOrDigit(c)) start = false
            out.append(c)
        }
    }
    return out.toString()
}
