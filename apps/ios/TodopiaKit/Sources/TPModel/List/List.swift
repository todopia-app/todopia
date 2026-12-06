// Port of apps/android/model/src/main/kotlin/com/todopia/model/list/List.kt
// web/src/lib/model/list.ts (list builders and tree rules, M2b §4.2) and the list commands' compositions
// (web/src/lib/commands/defs/list.ts: create, move). Builders mirror server/internal/sync/entity/list.go: they send only
// client-settable fields and leave `client_mut_id` (and, on a DELETE, `trash_batch_id`) empty for the command runner.
// The tree rules mirror `planner.CheckAncestry` so the UI can grey out moves the server would reject; the server stays
// the authority.
public import TPProto

/// The server's list-name limit, in runes.
public let maxListName = 200

/// Trim and drop NUL (PostgreSQL text cannot hold U+0000); trims as JS `trim()` does.
public func cleanName(_ s: String) -> String { s.trimmedScalars(dropNul: true, isJsSpace) }

/// Whether the name is over the server's limit (counted in runes).
public func isListNameTooLong(_ name: String) -> Bool { name.codePointCount > maxListName }

/// The CREATE of a custom list under `parentId` (nil = top level).
public func createList(
    _ name: String,
    parentId: String?,
    color: Hue,
    sortKey: String,
    idGen: () -> String
) -> PbMutation {
    let id = idGen()
    var row = PbList()
    row.id = id
    row.parentID = parentId ?? ""
    row.name = name
    row.color = color.id
    row.emoji = ""
    row.sortKey = sortKey
    row.kind = .custom
    var m = mutation(
        id: id,
        entity: .list,
        op: .create,
        paths: ["name", "parent_id", "color", "emoji", "sort_key", "kind"]
    )
    m.list = row
    return m
}

private func listRow(_ id: String, _ edit: (inout PbList) -> Void) -> PbList {
    var row = PbList()
    row.id = id
    edit(&row)
    return row
}

public func renameList(_ list: PbList, _ name: String) -> PbMutation {
    listUpdate(list.id, listRow(list.id) { $0.name = name }, ["name"])
}

/// Colour of any list, the Inbox included.
public func setListColor(_ list: PbList, _ color: Hue) -> PbMutation {
    listUpdate(list.id, listRow(list.id) { $0.color = color.id }, ["color"])
}

/// The list's cover as a whole (one mask path, `cover`); nil removes it. A list never stores a `NONE` cover.
public func setListCover(_ list: PbList, _ cover: PbTaskCover?) -> PbMutation {
    listUpdate(list.id, listRow(list.id) { if let cover { $0.cover = cover } }, ["cover"])
}

/// Re-parent and reposition; within the same parent only `sort_key` is sent.
public func moveList(_ list: PbList, parentId: String?, sortKey: String) -> PbMutation {
    let parent = parentId ?? ""
    if parent == list.parentID {
        return listUpdate(list.id, listRow(list.id) { $0.sortKey = sortKey }, ["sort_key"])
    }
    return listUpdate(
        list.id,
        listRow(list.id) {
            $0.parentID = parent
            $0.sortKey = sortKey
        },
        ["parent_id", "sort_key"]
    )
}

/// Soft delete (trash); the runner fills the batch id.
public func trashList(_ list: PbList) -> PbMutation { deleteOf(.list, list.id) }

/// Depth of a list, 1 = top level. A missing ancestor ends the walk.
public func listDepth(_ r: any PlannerReader, _ id: String) -> Int {
    let lists = r.lists
    var depth = 1
    var cur = lists[id]
    // `depth <= maxDepth * 10` only guards against a cycle in corrupt data.
    while let c = cur, !c.parentID.isEmpty, depth <= maxDepth * 10 {
        cur = lists[c.parentID]
        if cur != nil { depth += 1 }
    }
    return depth
}

/// Height of the live subtree rooted at a list, 1 = a leaf. A `seen` set keeps a transient cycle in the optimistic view
/// from recursing forever.
public func subtreeHeight(_ r: any PlannerReader, _ id: String) -> Int {
    var seen = Set<String>()
    return subtreeHeight(r, id, &seen)
}

private func subtreeHeight(_ r: any PlannerReader, _ id: String, _ seen: inout Set<String>) -> Int {
    seen.insert(id)
    var deepest = 0
    for child in r.listsIn(id) where !child.hasDeletedAt && !seen.contains(child.id) {
        deepest = max(deepest, subtreeHeight(r, child.id, &seen))
    }
    return deepest + 1
}

/// Whether the list may be placed under `parentId` (nil = top level): the client mirror of the server's list rules.
public func canMoveList(_ r: any PlannerReader, _ id: String, parentId: String?) -> Bool {
    let lists = r.lists
    guard let l = lists[id], l.kind != .inbox, !l.hasDeletedAt else { return false }
    guard let parentId else { return subtreeHeight(r, id) <= maxDepth }
    if parentId == id { return false }
    guard let p = lists[parentId], !p.hasDeletedAt, p.kind != .inbox else { return false }
    var cur: PbList? = p
    var n = 0
    while let c = cur, !c.parentID.isEmpty, n <= maxDepth * 10 {
        if c.parentID == id { return false }
        cur = lists[c.parentID]
        n += 1
    }
    return listDepth(r, parentId) + subtreeHeight(r, id) <= maxDepth
}

/// What deleting a list takes with it: live descendant lists and live tasks (subtasks included).
public struct TrashCounts: Hashable, Sendable {
    public let lists: Int
    public let tasks: Int

    public init(lists: Int, tasks: Int) {
        self.lists = lists
        self.tasks = tasks
    }
}

/// Live descendant lists, and live tasks (subtasks included) of the list and its live descendants. Cycle-safe.
public func trashCounts(_ r: any PlannerReader, _ id: String) -> TrashCounts {
    var seen = Set<String>()
    return trashCounts(r, id, &seen)
}

private func trashCounts(_ r: any PlannerReader, _ id: String, _ seen: inout Set<String>) -> TrashCounts {
    seen.insert(id)
    var lists = 0
    var tasks = r.tasksIn(id).count { !$0.hasDeletedAt }
    for child in r.listsIn(id) where !child.hasDeletedAt && !seen.contains(child.id) {
        let sub = trashCounts(r, child.id, &seen)
        lists += 1 + sub.lists
        tasks += sub.tasks
    }
    return TrashCounts(lists: lists, tasks: tasks)
}

/// Live lists under a parent in order; the top level excludes the Inbox.
public func liveLists(_ r: any PlannerReader, _ parentId: String?) -> [PbList] {
    r.listsIn(parentId ?? "").filter { !$0.hasDeletedAt && $0.kind != .inbox }
}

/// The live list, if any.
public func liveList(_ r: any PlannerReader, _ id: String) -> PbList? {
    guard let l = r.lists[id], !l.hasDeletedAt else { return nil }
    return l
}

/// A live list other than the Inbox (which cannot be renamed, moved or deleted).
public func customList(_ r: any PlannerReader, _ id: String) -> PbList? {
    guard let l = liveList(r, id), l.kind != .inbox else { return nil }
    return l
}

/// Whether a new list fits under the parent (nil = top level): a live, non-Inbox parent above depth 10.
public func canNestUnder(_ r: any PlannerReader, _ parentId: String?) -> Bool {
    guard let parentId else { return true }
    return customList(r, parentId) != nil && listDepth(r, parentId) < maxDepth
}

/// `list.create`: a list named `name` under `parentId` at the end of its siblings, in the hue after the newest list's.
/// The key is taken from the whole index (trashed rows and, at the top level, the Inbox included): a key taken from the
/// live lists only could repeat the key of a trashed last row. Nil for an empty or too long name or a parent that cannot
/// hold it.
public func createListMutation(
    _ r: any PlannerReader,
    _ name: String,
    parentId: String?,
    idGen: () -> String
) throws -> PbMutation? {
    let clean = cleanName(name)
    if clean.isEmpty || isListNameTooLong(clean) || !canNestUnder(r, parentId) { return nil }
    let sortKey = try endSortKey(r.listsIn(parentId ?? "").map(\.sortKey))
    return createList(clean, parentId: parentId, color: nextHue(r.lists.values), sortKey: sortKey, idGen: idGen)
}

/// `list.rename`: nil for the Inbox, an empty or too long or unchanged name.
public func renameListMutation(_ r: any PlannerReader, _ id: String, _ name: String) -> PbMutation? {
    guard let l = customList(r, id) else { return nil }
    let clean = cleanName(name)
    if clean.isEmpty || isListNameTooLong(clean) || clean == l.name { return nil }
    return renameList(l, clean)
}

/// `list.setColor`: nil when the list is gone or already that hue (the Inbox is allowed).
public func setListColorMutation(_ r: any PlannerReader, _ id: String, _ color: Hue) -> PbMutation? {
    guard let l = liveList(r, id), l.color != color.id else { return nil }
    return setListColor(l, color)
}

/// `list.setCover`: nil when the list is gone, the cover is `NONE` (refused on a list) or equal to the list's.
public func setListCoverMutation(_ r: any PlannerReader, _ id: String, _ cover: PbTaskCover) -> PbMutation? {
    guard let l = liveList(r, id), cover.source != .none, l.coverOrNil != cover else { return nil }
    return setListCover(l, cover)
}

/// `list.removeCover`: nil when the list is gone or has no cover (the Inbox is allowed).
public func removeListCoverMutation(_ r: any PlannerReader, _ id: String) -> PbMutation? {
    guard let l = liveList(r, id), l.hasCover else { return nil }
    return setListCover(l, nil)
}

/// `list.move`: `id` under `parentId` (nil = top level) at `index`, which counts the new parent's live lists without
/// the Inbox and the moved list (ADR 0006: a rebalance rewrites the changed siblings in the same step). Nil when the
/// move is not allowed, or the list is already there (same parent, same neighbours).
public func moveListMutations(
    _ r: any PlannerReader,
    _ id: String,
    parentId: String?,
    index: Int
) throws -> [PbMutation]? {
    guard let l = customList(r, id), index >= 0, canMoveList(r, id, parentId: parentId) else { return nil }
    let siblings = liveLists(r, parentId)
    let at = min(index, siblings.count - (siblings.contains { $0.id == l.id } ? 1 : 0))
    if (l.parentID.isEmpty ? nil : l.parentID) == parentId && siblings.firstIndex(where: { $0.id == l.id }) == at {
        return nil
    }
    let drop = try keyForDrop(siblings.map { Keyed($0.id, $0.sortKey) }, movedId: id, index: index)
    var out = [moveList(l, parentId: parentId, sortKey: drop.sortKey)]
    if case let .rebalance(_, changed) = drop {
        let byId = Dictionary(siblings.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        for c in changed {
            guard let s = byId[c.id] else { continue }
            out.append(moveList(s, parentId: s.parentID.isEmpty ? nil : s.parentID, sortKey: c.sortKey))
        }
    }
    return out
}
