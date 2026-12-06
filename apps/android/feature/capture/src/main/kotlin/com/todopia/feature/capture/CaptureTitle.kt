package com.todopia.feature.capture

/** The longest title a capture keeps, in Unicode code points. */
internal const val MAX_TITLE_CODE_POINTS = 500

/**
 * A title as the web cleans it (`cleanTitle` in `web/src/lib/model/task.ts`: trim, drop NUL), then capped at
 * [MAX_TITLE_CODE_POINTS] code points so a pasted wall of text cannot become one task title.
 */
internal fun cleanTitle(raw: String): String {
    val trimmed = raw.replace("\u0000", "").trim()
    if (trimmed.codePointCount(0, trimmed.length) <= MAX_TITLE_CODE_POINTS) return trimmed
    return trimmed.substring(0, trimmed.offsetByCodePoints(0, MAX_TITLE_CODE_POINTS)).trimEnd()
}
