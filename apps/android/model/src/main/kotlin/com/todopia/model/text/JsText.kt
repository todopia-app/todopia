// The white space of JavaScript's `String.prototype.trim()` and regex `\s`, which the web's text cleaners use
// (cleanTitle, cleanName, cleanTagName): the ported rules keep its exact set so a title trims the same on both clients.
package com.todopia.model.text

private const val BOM = 0xFEFF
private const val LINE_SEPARATOR = 0x2028
private const val PARAGRAPH_SEPARATOR = 0x2029

/** ECMAScript WhiteSpace and LineTerminator: TAB..CR, space, NBSP, U+1680, U+2000..U+200A, U+2028/9, U+202F, U+205F, U+3000, BOM. */
internal fun isJsSpace(c: Char): Boolean = when (c.code) {
    in 0x09..0x0D, 0x20, 0xA0, 0x1680, in 0x2000..0x200A, LINE_SEPARATOR, PARAGRAPH_SEPARATOR -> true
    0x202F, 0x205F, 0x3000, BOM -> true
    else -> false
}

/** `trim()` as JavaScript does it. */
internal fun String.trimJs(): String = trim(::isJsSpace)

/** `trimEnd()` as JavaScript does it. */
internal fun String.trimEndJs(): String = trimEnd(::isJsSpace)
