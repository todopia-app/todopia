// Port of apps/android/commands/src/main/kotlin/com/todopia/commands/TrashCommands.kt
// web/src/lib/commands/defs/trash.ts (M5a §5.1, A21-A23, ADR 0016): Restore is an ordinary undoable step; Delete
// forever and Empty trash ask first (`.confirmPurge`, `.confirmEmpty`) and then run their data half with `undo: false`
// (no undo entry, redo kept: "forever" is not undone). They act on a batch's root (`model/trash`).
import TPModel
import TPProto

public enum TrashCommands {
    /// The batch RESTORE (and an open task's reopen of a closed parent chain); unavailable for a nested entry.
    public static let restore = Command<TrashRoot>("trash.restore", "Restore") { ctx, a in
        stepOf(restoreStep(ctx.reader, a), info: .restored(a.kind))
    }

    /// A nested entry may go (only its restore waits for its container, A20); a non-root may not.
    public static let purge = Command<TrashRoot>("trash.purge", "Delete forever") { ctx, a in
        isBatchRoot(ctx.reader, a) ? .effect(.confirmPurge(root: a, nested: hasNested(ctx.reader, a.batch))) : nil
    }

    /// One batch PURGE (the server takes the nested older batches too); no undo entry (ADR 0016).
    public static let purgeNow = Command<TrashRoot>("trash.purgeNow", "Delete forever", isInternal: true) { ctx, a in
        isBatchRoot(ctx.reader, a) ? stepOf(purgeBatch(a), undo: false) : nil
    }

    public static let empty = Command<Void>("trash.empty", "Empty trash") { ctx, _ in
        let roots = topRoots(ctx.reader)
        return roots.isEmpty ? nil : .effect(.confirmEmpty(entries: roots.count))
    }

    /// One batch PURGE per entry that is not nested (the nested ones go with their container, A23), no undo entry.
    public static let emptyNow = Command<Void>("trash.emptyNow", "Empty trash", isInternal: true) { ctx, _ in
        let roots = topRoots(ctx.reader)
        return roots.isEmpty ? nil : .data(mutations: roots.map(purgeBatch), undo: false)
    }
}
