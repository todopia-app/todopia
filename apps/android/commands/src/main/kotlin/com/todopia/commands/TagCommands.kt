// Port of web/src/lib/commands/defs/tag.ts (M2c §6.1, ADR 0007): tagging a task (`task.addTag`, `task.removeTag`,
// `task.retag`, single form) and managing tags (`tag.*`; renaming starts in the UI). A link is only ever created or
// purged.
package com.todopia.appmands

import com.todopia.model.tag.addTagByNameMutations
import com.todopia.model.tag.addTagMutations
import com.todopia.model.tag.liveTag
import com.todopia.model.tag.removeTagMutations
import com.todopia.model.tag.renameTagMutation
import com.todopia.model.tag.retagMutations
import com.todopia.model.tag.setTagColorMutation
import com.todopia.model.tag.taggedCount
import com.todopia.model.tag.trashTag

object TagCommands {
    /** Link a known tag, or the live tag of that name (any case), or create the named tag and its link in one step. */
    val addTag = Command<TaskAddTag>("task.addTag", "Add tag") { ctx, a ->
        stepOf(
            when (a) {
                is TaskAddTag.ById -> addTagMutations(ctx.reader, a.id, a.tagId, ctx.uuidv5)
                is TaskAddTag.ByName -> addTagByNameMutations(ctx.reader, a.id, a.name, ctx.idGen, ctx.uuidv5)
            }
        )
    }

    val removeTag = Command<TaskTagRef>("task.removeTag", "Remove tag") { ctx, a ->
        stepOf(removeTagMutations(ctx.reader, a.id, a.tagId))
    }

    /** A Tag-mode drop: remove `from`, add `to` ("No tags": every tag the task shows). */
    val retag = Command<TaskRetag>(
        id = "task.retag",
        title = "Change tag",
        available = { ctx, a ->
            (a.to == null || liveTag(ctx.reader, a.to) != null) && ctx.liveTask(a.id) != null
        }
    ) { ctx, a -> stepOf(retagMutations(ctx.reader, a.id, a.from, a.to, ctx.uuidv5)) }

    /** Unique among live tags, case-insensitively. */
    val rename = Command<TagRename>("tag.rename", "Rename tag") { ctx, a ->
        stepOf(renameTagMutation(ctx.reader, a.id, a.name))
    }

    /** Available for the current hue too: the colour menu shows all eight, the current one checked. */
    val setColor = Command<TagColor>(
        id = "tag.setColor",
        title = "Tag colour",
        available = { ctx, a -> liveTag(ctx.reader, a.id) != null }
    ) { ctx, a -> stepOf(setTagColorMutation(ctx.reader, a.id, a.color)) }

    /** One DELETE of the tag (its links stay, hidden); a tag tasks carry asks first ([ConfirmTagDelete], then `tag.trash`). */
    val delete = Command<TagRef>("tag.delete", "Delete tag") { ctx, a ->
        liveTag(ctx.reader, a.id)?.let { tag ->
            val n = taggedCount(ctx.reader, tag.id)
            if (n == 0) {
                CommandResult.Data(listOf(trashTag(tag)), info = TagDeleted)
            } else {
                CommandResult.Effect(ConfirmTagDelete(tag.id, n))
            }
        }
    }

    /** `tag.delete`'s data half (internal): the DELETE, after the confirm. */
    val trash = Command<TagRef>("tag.trash", "Delete tag", internal = true) { ctx, a ->
        liveTag(ctx.reader, a.id)?.let { CommandResult.Data(listOf(trashTag(it)), info = TagDeleted) }
    }
}
