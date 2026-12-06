// Port of the hues of web/src/lib/model/list.ts (HUES, hueOf, nextHue)
package com.todopia.model.list

import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind

/** The Loam hues in order: a list's or a tag's `color` is the [id] of one; "" and unknown values read as [NEUTRAL]. */
enum class Hue(val id: String) {
    BLUE("blue"),
    GREEN("green"),
    RED("red"),
    ORANGE("orange"),
    PURPLE("purple"),
    PINK("pink"),
    AMBER("amber"),
    NEUTRAL("neutral");

    /** The hue after this one, round robin. */
    fun next(): Hue = entries[(ordinal + 1) % entries.size]

    companion object {
        /** The hue with this stored [id], or null. */
        fun ofId(id: String): Hue? = entries.firstOrNull { it.id == id }
    }
}

/** The hue a stored colour renders as: "" and unknown values are neutral. */
fun hueOf(color: String): Hue = Hue.ofId(color) ?: Hue.NEUTRAL

/** The next hue after a stored colour (blue for none or an unknown one). */
internal fun hueAfter(color: String?): Hue = color?.let(Hue::ofId)?.next() ?: Hue.BLUE

/**
 * The hue after the most recently created custom list's, round robin. "Newest" is `created_at`, then id (UUIDv7 is
 * time-ordered); a list without `created_at` (created here, delta not yet arrived) is the newest of all. No custom list,
 * or an unknown colour, gives blue.
 */
fun nextHue(lists: Collection<PbList>): Hue {
    val at = { l: PbList -> l.created_at?.toEpochMilli() ?: Long.MAX_VALUE }
    var newest: PbList? = null
    for (l in lists) {
        if (l.kind != ListKind.LIST_KIND_CUSTOM) continue
        val n = newest
        if (n == null || at(l) > at(n) || (at(l) == at(n) && l.id > n.id)) newest = l
    }
    return hueAfter(newest?.color)
}
