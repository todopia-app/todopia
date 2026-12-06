// Port of apps/android/commands/src/main/kotlin/com/todopia/commands/TagCommands.kt
// web/src/lib/commands/defs/tag.ts (M2c §6.1, ADR 0007): tagging a task (`task.addTag`, `task.removeTag`, `task.retag`,
// single form) and managing tags (`tag.*`; renaming starts in the UI). A link is only ever created or purged.
import TPModel
import TPProto

public enum TagCommands {
    /// Link a known tag, or the live tag of that name (any case), or create the named tag and its link in one step.
    public static let addTag = Command<TaskAddTag>("task.addTag", "Add tag") { ctx, a in
        switch a {
        case let .byId(id, tagId):
            return stepOf(try addTagMutations(ctx.reader, id, tagId))
        case let .byName(id, name):
            return stepOf(try addTagByNameMutations(ctx.reader, id, name, idGen: ctx.idGen))
        }
    }

    public static let removeTag = Command<TaskTagRef>("task.removeTag", "Remove tag") { ctx, a in
        stepOf(removeTagMutations(ctx.reader, a.id, a.tagId))
    }

    /// A Tag-mode drop: remove `from`, add `to` ("No tags": every tag the task shows).
    public static let retag = Command<TaskRetag>(
        "task.retag",
        "Change tag",
        available: { ctx, a in (a.to.map { liveTag(ctx.reader, $0) != nil } ?? true) && ctx.liveTask(a.id) != nil }
    ) { ctx, a in stepOf(try retagMutations(ctx.reader, a.id, from: a.from, to: a.to)) }

    /// Unique among live tags, case-insensitively.
    public static let rename = Command<TagRename>("tag.rename", "Rename tag") { ctx, a in
        stepOf(renameTagMutation(ctx.reader, a.id, a.name))
    }

    /// Available for the current hue too: the colour menu shows all eight, the current one checked.
    public static let setColor = Command<TagColor>(
        "tag.setColor",
        "Tag colour",
        available: { ctx, a in liveTag(ctx.reader, a.id) != nil }
    ) { ctx, a in stepOf(setTagColorMutation(ctx.reader, a.id, a.color)) }

    /// One DELETE of the tag (its links stay, hidden); a tag tasks carry asks first (`.confirmTagDelete`, then
    /// `tag.trash`).
    public static let delete = Command<TagRef>("tag.delete", "Delete tag") { ctx, a in
        guard let tag = liveTag(ctx.reader, a.id) else { return nil }
        let n = taggedCount(ctx.reader, tag.id)
        if n == 0 { return .data(mutations: [trashTag(tag)], info: .tagDeleted) }
        return .effect(.confirmTagDelete(id: tag.id, tasks: n))
    }

    /// `tag.delete`'s data half (internal): the DELETE, after the confirm.
    public static let trash = Command<TagRef>("tag.trash", "Delete tag", isInternal: true) { ctx, a in
        liveTag(ctx.reader, a.id).map { .data(mutations: [trashTag($0)], info: .tagDeleted) }
    }
}
