// Port of web/src/lib/commands/defs/list.ts (M2b §5.1; list covers spec §4.4): the data commands over `model/list`
// (creating a list's draft, renaming in place, the parent picker and the cover picker start in the UI). The tree rules mirror the server's, which stays the
// authority.
package com.todopia.appmands

import com.todopia.model.list.canMoveList
import com.todopia.model.list.createListMutation
import com.todopia.model.list.customList
import com.todopia.model.list.liveList
import com.todopia.model.list.moveListMutations
import com.todopia.model.list.removeListCoverMutation
import com.todopia.model.list.renameListMutation
import com.todopia.model.list.setListColorMutation
import com.todopia.model.list.setListCoverMutation
import com.todopia.model.list.trashCounts
import com.todopia.model.list.trashList

object ListCommands {
    /** At the end of its siblings, in the hue after the newest list's. */
    val create = Command<ListCreate>("list.create", "Create list") { ctx, a ->
        stepOf(createListMutation(ctx.reader, a.name, a.parentId, ctx.idGen))
    }

    /** Not the Inbox. */
    val rename = Command<ListRename>("list.rename", "Rename list") { ctx, a ->
        stepOf(renameListMutation(ctx.reader, a.id, a.name))
    }

    /** Allowed on the Inbox; available for the current hue too (the colour menu shows all eight, one checked). */
    val setColor = Command<ListColor>(
        id = "list.setColor",
        title = "List colour",
        available = { ctx, a -> liveList(ctx.reader, a.id) != null }
    ) { ctx, a -> stepOf(setListColorMutation(ctx.reader, a.id, a.color)) }

    /** The picker's photo as the list's cover (internal: the picker runs it); a `NONE` or equal cover is no step. */
    val setCover = Command<ListCoverSet>(
        id = "list.setCover",
        title = "Set cover",
        internal = true,
        available = { ctx, a ->
            liveList(ctx.reader, a.id) != null && a.cover.source != todopia.sync.v1.CoverSource.COVER_SOURCE_NONE
        }
    ) { ctx, a -> stepOf(setListCoverMutation(ctx.reader, a.id, a.cover)) }

    /** Allowed on the Inbox, like the colour; available while the list has a cover. */
    val removeCover = Command<ListRef>(
        id = "list.removeCover",
        title = "Remove cover",
        available = { ctx, a -> liveList(ctx.reader, a.id)?.cover != null }
    ) { ctx, a -> stepOf(removeListCoverMutation(ctx.reader, a.id)) }

    /** R3: under a parent at an index among its live lists (a rebalance rewrites the changed siblings, ADR 0006). */
    val move = Command<ListMove>(
        id = "list.move",
        title = "Move list",
        available = { ctx, a -> a.index >= 0 && canMoveList(ctx.reader, a.id, a.parentId) }
    ) { ctx, a -> stepOf(moveListMutations(ctx.reader, a.id, a.parentId, a.index)) }

    /**
     * One DELETE of the list (the server cascades to its lists and tasks under one batch). A list that holds anything
     * asks first ([ConfirmListDelete], then `list.trash`); nothing to lose: deleted at once.
     */
    val delete = Command<ListRef>("list.delete", "Delete list") { ctx, a ->
        customList(ctx.reader, a.id)?.let { l ->
            val c = trashCounts(ctx.reader, l.id)
            if (c.lists == 0 && c.tasks == 0) {
                CommandResult.Data(listOf(trashList(l)), info = ListDeleted)
            } else {
                CommandResult.Effect(ConfirmListDelete(l.id, c.lists, c.tasks))
            }
        }
    }

    /** `list.delete`'s data half (internal): the DELETE, after the confirm. */
    val trash = Command<ListRef>("list.trash", "Delete list", internal = true) { ctx, a ->
        customList(ctx.reader, a.id)?.let { CommandResult.Data(listOf(trashList(it)), info = ListDeleted) }
    }
}
