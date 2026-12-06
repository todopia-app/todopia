// Port of web/src/lib/model/cover-credit.ts (task cover spec A18, Unsplash's attribution guideline): the links
// "Photo by <name> on Unsplash" names, both with the UTM parameters. Pure.
package com.todopia.model.cover

import java.net.URLEncoder

/** Unsplash's attribution parameters on every link to it (their guidelines; A18). */
const val UNSPLASH_UTM = "utm_source=todopia&utm_medium=referral"

/** The photographer's [name], their [profile] and Unsplash's home ([unsplash]), both links with the UTM parameters. */
data class CoverCredit(val name: String, val profile: String, val unsplash: String)

/** The credit of a photo by [authorName] (`@`[authorUsername] on Unsplash); `encodeURIComponent` of the username. */
fun unsplashCredit(authorName: String, authorUsername: String): CoverCredit = CoverCredit(
    name = authorName,
    profile = "https://unsplash.com/@${encodeComponent(authorUsername)}?$UNSPLASH_UTM",
    unsplash = "https://unsplash.com/?$UNSPLASH_UTM"
)

/** JS `encodeURIComponent`: what URLEncoder leaves different (a space, `!'()*~`) put back. */
private fun encodeComponent(s: String): String = URLEncoder.encode(s, Charsets.UTF_8)
    .replace("+", "%20")
    .replace("%21", "!")
    .replace("%27", "'")
    .replace("%28", "(")
    .replace("%29", ")")
    .replace("%7E", "~")
