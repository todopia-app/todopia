// Port of web/src/lib/model/tag.ts (tag builders and selectors, M2c §5.1) and of the tag commands' compositions
// (web/src/lib/commands/defs/tag.ts: add by id / by name, remove, retag, rename, delete). Builders mirror
// server/internal/sync/entity/tag.go (mask paths `name, color, sort_key`) and leave `client_mut_id` (and, on a DELETE,
// `trash_batch_id`) empty for the command runner. The reader includes trashed tags and links to trashed or absent tags,
// so every selector filters.
package com.todopia.model.tag

import com.squareup.wire.FieldMask
import com.todopia.core.SortKeys
import com.todopia.model.list.Hue
import com.todopia.model.list.hueAfter
import com.todopia.model.mutation.deleteOf
import com.todopia.model.mutation.tagUpdate
import com.todopia.model.store.PlannerReader
import com.todopia.model.task.endSortKey
import com.todopia.model.tasktag.UuidV5
import com.todopia.model.tasktag.addTag
import com.todopia.model.tasktag.removeTag
import com.todopia.model.text.isJsSpace
import java.text.Collator
import java.util.Locale
import todopia.sync.v1.EntityKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.Tag
import todopia.sync.v1.TaskTag

/** The server's tag-name limit, in runes. */
const val TAG_NAME_MAX = 64

// Go's `unicode.IsSpace` (what the server trims and rejects) is JS `\s` plus U+0085 (NEL); JS `\s` includes U+FEFF.
private fun isSpace(c: Char): Boolean = isJsSpace(c) || c == '\u0085'

/** A valid tag name from user input, or null: trimmed, NUL dropped, 1-[TAG_NAME_MAX] runes, no whitespace (tags read as hashtags). */
fun cleanTagName(s: String): String? {
    val name = s.replace("\u0000", "").trim(::isSpace)
    if (name.isEmpty() || name.any(::isSpace) || name.codePointCount(0, name.length) > TAG_NAME_MAX) return null
    return name
}

private val NAME_ORDER: Comparator<Tag> by lazy {
    val collator = Collator.getInstance(Locale.ROOT)
    Comparator<Tag> { a, b -> collator.compare(a.name, b.name) }.thenBy { it.id }
}

/** Live tags, alphabetical, then by id. */
fun liveTags(r: PlannerReader): List<Tag> = r.tags.values.filter { it.deleted_at == null }.sortedWith(NAME_ORDER)

/** The live tag, if any. */
fun liveTag(r: PlannerReader, id: String): Tag? = r.tags[id]?.takeIf { it.deleted_at == null }

/** The live tag with this name, case-insensitively; the lowest id when an offline duplicate exists. */
fun findTagByName(r: PlannerReader, name: String): Tag? {
    val want = name.lowercase()
    var found: Tag? = null
    for (t in r.tags.values) {
        if (t.deleted_at != null || t.name.lowercase() != want) continue
        if (found == null || t.id < found.id) found = t
    }
    return found
}

/** The live tags of a task, alphabetical (links to trashed or absent tags are hidden). */
fun liveTagsOf(r: PlannerReader, taskId: String): List<Tag> =
    r.tagsOf(taskId).mapNotNull { liveTag(r, it.tag_id) }.sortedWith(NAME_ORDER)

/**
 * The hue after the most recently created live tag's, round robin (as `nextHue` for lists). "Newest" is `created_at`,
 * then id; a tag without `created_at` (created here, delta not yet arrived) is the newest of all. No tag, or an unknown
 * colour, gives blue.
 */
fun nextTagHue(r: PlannerReader): Hue {
    val at = { t: Tag -> t.created_at?.toEpochMilli() ?: Long.MAX_VALUE }
    var newest: Tag? = null
    for (t in r.tags.values) {
        if (t.deleted_at != null) continue
        val n = newest
        if (n == null || at(t) > at(n) || (at(t) == at(n) && t.id > n.id)) newest = t
    }
    return hueAfter(newest?.color)
}

/** [id] is optional so a command can create a tag and its link in one step (the link id needs it). */
fun createTag(name: String, color: Hue, sortKey: String, idGen: () -> String, id: String? = null): Mutation {
    val tagId = id ?: idGen()
    return Mutation(
        id = tagId,
        entity = EntityKind.ENTITY_KIND_TAG,
        op = Op.OP_CREATE,
        mask = FieldMask(listOf("name", "color", "sort_key")),
        tag = Tag(id = tagId, name = name, color = color.id, sort_key = sortKey)
    )
}

fun renameTag(tag: Tag, name: String): Mutation = tagUpdate(tag.id, Tag(id = tag.id, name = name), listOf("name"))

fun setTagColor(tag: Tag, color: Hue): Mutation = tagUpdate(tag.id, Tag(id = tag.id, color = color.id), listOf("color"))

/** Soft delete (trash); the runner fills the batch id. */
fun trashTag(tag: Tag): Mutation = deleteOf(EntityKind.ENTITY_KIND_TAG, tag.id)

private fun liveTask(r: PlannerReader, id: String) = r.tasks[id]?.takeIf { it.deleted_at == null }

/** The link between a task and a tag, if there is one. */
fun linkOf(r: PlannerReader, taskId: String, tagId: String): TaskTag? = r.tagsOf(taskId).firstOrNull {
    it.tag_id ==
        tagId
}

/** `task.addTag` by tag: the link CREATE, or null when the task or tag is gone or the link exists. */
fun addTagMutations(r: PlannerReader, taskId: String, tagId: String, uuidv5: UuidV5): List<Mutation>? {
    if (liveTask(r, taskId) == null) return null
    val tag = liveTag(r, tagId) ?: return null
    return if (linkOf(r, taskId, tag.id) == null) listOf(addTag(taskId, tag.id, uuidv5)) else null
}

/**
 * `task.addTag` by name: link the live tag of that name (any case, so typing "work" never makes a second one), or
 * create the named tag and its link in one step (the link id needs the tag id, so it is made here). Null when the name
 * is invalid, the task is gone or the link exists.
 */
fun addTagByNameMutations(
    r: PlannerReader,
    taskId: String,
    name: String,
    idGen: () -> String,
    uuidv5: UuidV5
): List<Mutation>? {
    if (liveTask(r, taskId) == null) return null
    val clean = cleanTagName(name) ?: return null
    val tag = findTagByName(r, clean)
    if (tag != null) return if (linkOf(r, taskId, tag.id) == null) listOf(addTag(taskId, tag.id, uuidv5)) else null
    val id = idGen()
    val sorted = r.tags.values.sortedWith { a, b -> SortKeys.compare(a.sort_key, a.id, b.sort_key, b.id) }
    val sortKey = endSortKey(sorted.map { it.sort_key })
    return listOf(createTag(clean, nextTagHue(r), sortKey, idGen, id = id), addTag(taskId, id, uuidv5))
}

/** `task.removeTag`: the link PURGE, or null. */
fun removeTagMutations(r: PlannerReader, taskId: String, tagId: String): List<Mutation>? {
    if (liveTask(r, taskId) == null) return null
    return linkOf(r, taskId, tagId)?.let { listOf(removeTag(it)) }
}

/**
 * `task.retag` for one task (also `task.unscheduleTo` on a Tag group): moves the task from tag [from] to tag [to]; a
 * null [to] is "No tags" (every tag the task shows; links to trashed tags stay, hidden, for a restore); a null [from]
 * gains [to] and loses none. Null when unavailable (the task or the target tag gone), empty when nothing would change.
 */
fun retagMutations(r: PlannerReader, taskId: String, from: String?, to: String?, uuidv5: UuidV5): List<Mutation>? {
    if (liveTask(r, taskId) == null || (to != null && liveTag(r, to) == null)) return null
    val links = r.tagsOf(taskId)
    val out = ArrayList<Mutation>()
    if (to == null) {
        for (l in links) if (liveTag(r, l.tag_id) != null) out.add(removeTag(l))
    } else {
        val fromLink = if (from == null || from == to) null else links.firstOrNull { it.tag_id == from }
        if (fromLink != null) out.add(removeTag(fromLink))
        if (links.none { it.tag_id == to }) out.add(addTag(taskId, to, uuidv5))
    }
    return out
}

/** The cleaned new name when the tag may take it: valid, different, and not another live tag's (any case). */
fun renamedTagName(r: PlannerReader, id: String, name: String): String? {
    val tag = liveTag(r, id)
    val clean = cleanTagName(name)
    if (tag == null || clean == null || clean == tag.name) return null
    // Every other live tag counts: offline devices can leave duplicates, and `findTagByName` sees one.
    val lower = clean.lowercase()
    for (t in r.tags.values) if (t.deleted_at == null && t.id != id && t.name.lowercase() == lower) return null
    return clean
}

/** `tag.rename`: null when the tag may not take the name. */
fun renameTagMutation(r: PlannerReader, id: String, name: String): Mutation? {
    val tag = liveTag(r, id) ?: return null
    return renamedTagName(r, id, name)?.let { renameTag(tag, it) }
}

/** `tag.setColor`: null when the tag is gone or already that hue. */
fun setTagColorMutation(r: PlannerReader, id: String, color: Hue): Mutation? {
    val tag = liveTag(r, id) ?: return null
    return if (tag.color == color.id) null else setTagColor(tag, color)
}

/** How many live tasks carry the tag (the delete confirm's count). */
fun taggedCount(r: PlannerReader, tagId: String): Int = r.taggedWith(tagId).count { liveTask(r, it.task_id) != null }
