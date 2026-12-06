// Port of apps/android/commands/src/main/kotlin/com/todopia/commands/ListCommands.kt
// web/src/lib/commands/defs/list.ts (M2b §5.1; list covers spec §4.4): the data commands over `model/list` (creating
// a list's draft, renaming in place, the parent picker and the cover picker start in the UI). The tree rules mirror the
// server's, which stays the authority.
import TPModel
import TPProto

public enum ListCommands {
    /// At the end of its siblings, in the hue after the newest list's.
    public static let create = Command<ListCreate>("list.create", "Create list") { ctx, a in
        stepOf(try createListMutation(ctx.reader, a.name, parentId: a.parentId, idGen: ctx.idGen))
    }

    /// Not the Inbox.
    public static let rename = Command<ListRename>("list.rename", "Rename list") { ctx, a in
        stepOf(renameListMutation(ctx.reader, a.id, a.name))
    }

    /// Allowed on the Inbox; available for the current hue too (the colour menu shows all eight, one checked).
    public static let setColor = Command<ListColor>(
        "list.setColor",
        "List colour",
        available: { ctx, a in liveList(ctx.reader, a.id) != nil }
    ) { ctx, a in stepOf(setListColorMutation(ctx.reader, a.id, a.color)) }

    /// The picker's photo as the list's cover (internal: the picker runs it); a `NONE` or equal cover is no step.
    public static let setCover = Command<ListCoverSet>(
        "list.setCover",
        "Set cover",
        isInternal: true,
        available: { ctx, a in liveList(ctx.reader, a.id) != nil && a.cover.source != .none }
    ) { ctx, a in stepOf(setListCoverMutation(ctx.reader, a.id, a.cover)) }

    /// Allowed on the Inbox, like the colour; available while the list has a cover.
    public static let removeCover = Command<ListRef>(
        "list.removeCover",
        "Remove cover",
        available: { ctx, a in liveList(ctx.reader, a.id)?.hasCover == true }
    ) { ctx, a in stepOf(removeListCoverMutation(ctx.reader, a.id)) }

    /// R3: under a parent at an index among its live lists (a rebalance rewrites the changed siblings, ADR 0006).
    public static let move = Command<ListMove>(
        "list.move",
        "Move list",
        available: { ctx, a in a.index >= 0 && canMoveList(ctx.reader, a.id, parentId: a.parentId) }
    ) { ctx, a in stepOf(try moveListMutations(ctx.reader, a.id, parentId: a.parentId, index: a.index)) }

    /// One DELETE of the list (the server cascades to its lists and tasks under one batch). A list that holds anything
    /// asks first (`.confirmListDelete`, then `list.trash`); nothing to lose: deleted at once.
    public static let delete = Command<ListRef>("list.delete", "Delete list") { ctx, a in
        guard let l = customList(ctx.reader, a.id) else { return nil }
        let c = trashCounts(ctx.reader, l.id)
        if c.lists == 0 && c.tasks == 0 { return .data(mutations: [trashList(l)], info: .listDeleted) }
        return .effect(.confirmListDelete(id: l.id, lists: c.lists, tasks: c.tasks))
    }

    /// `list.delete`'s data half (internal): the DELETE, after the confirm.
    public static let trash = Command<ListRef>("list.trash", "Delete list", isInternal: true) { ctx, a in
        customList(ctx.reader, a.id).map { .data(mutations: [trashList($0)], info: .listDeleted) }
    }
}
