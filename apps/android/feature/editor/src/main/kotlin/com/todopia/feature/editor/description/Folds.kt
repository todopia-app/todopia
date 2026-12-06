// The fold rules of the rendered description (port of web model/heading-folds.ts): which headings fold, how a heading
// is named on the device, and which blocks a set of folds hides. Pure.
package com.todopia.feature.editor.description

/** The level a block folds at: a heading of level 1–3 (the web editor's headings), else 0. */
internal val MdBlock.foldLevel: Int get() = if (this is MdBlock.Heading && level in 1..3) level else 0

/** The text of [spans] as the web editor's `textContent` reads it: text and link text, no attachment names. */
internal fun plainText(spans: List<MdSpan>): String = buildString {
    fun add(s: MdSpan) {
        when (s) {
            is MdSpan.Text -> append(s.text)
            is MdSpan.Link -> s.children.forEach(::add)
            is MdSpan.Attachment -> Unit
        }
    }
    spans.forEach(::add)
}

/**
 * The fold key of each heading (level, text), in document order: `level|n|text`, `n` counting the earlier headings of
 * the same level and text. Text added above a folded heading keeps it folded; renaming it unfolds it.
 */
internal fun foldKeys(headings: List<Pair<Int, String>>): List<String> {
    val seen = HashMap<String, Int>()
    return headings.map { (level, text) ->
        val id = "$level|$text"
        val n = seen[id] ?: 0
        seen[id] = n + 1
        "$level|$n|$text"
    }
}

/**
 * Which blocks the folds hide: [levels] are the blocks' fold levels (0 = not a heading), [folded] whether each is a
 * folded heading. A folded heading hides what follows up to the next heading of its level or higher; a hidden heading
 * stays hidden whatever its own fold.
 */
internal fun hiddenBlocks(levels: List<Int>, folded: List<Boolean>): List<Boolean> {
    var hiding = 0
    return levels.mapIndexed { i, level ->
        if (hiding > 0 && level > 0 && level <= hiding) hiding = 0
        val hidden = hiding > 0
        if (hiding == 0 && level > 0 && folded[i]) hiding = level
        hidden
    }
}

/** The fold key of every block that is a foldable heading, null for the others. */
internal fun foldKeysOf(blocks: List<MdBlock>): List<String?> {
    val headings = blocks.filter { it.foldLevel > 0 }
    val keys = foldKeys(headings.map { it.foldLevel to plainText((it as MdBlock.Heading).spans) }).iterator()
    return blocks.map { if (it.foldLevel > 0) keys.next() else null }
}

/** Whether block [i], a heading, has something under it to fold. */
internal fun foldsSomething(blocks: List<MdBlock>, i: Int): Boolean {
    val next = blocks.getOrNull(i + 1) ?: return false
    return next.foldLevel == 0 || next.foldLevel > blocks[i].foldLevel
}
