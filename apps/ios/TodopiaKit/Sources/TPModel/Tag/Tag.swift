// Port of apps/android/model/src/main/kotlin/com/todopia/model/tag/Tag.kt
// web/src/lib/model/tag.ts (tag builders and selectors, M2c §5.1) and the tag commands' compositions
// (web/src/lib/commands/defs/tag.ts: add by id / by name, remove, retag, rename, delete). Builders mirror
// server/internal/sync/entity/tag.go (mask paths `name, color, sort_key`) and leave `client_mut_id` (and, on a DELETE,
// `trash_batch_id`) empty for the command runner. The reader includes trashed tags and links to trashed or absent tags,
// so every selector filters.
import Foundation
public import TPProto
import TPCore

/// The server's tag-name limit, in runes.
public let tagNameMax = 64

/// A valid tag name from user input, or nil: trimmed, NUL dropped, 1-`tagNameMax` runes, no whitespace (tags read as
/// hashtags).
public func cleanTagName(_ s: String) -> String? {
    let name = s.trimmedScalars(dropNul: true, isGoSpace)
    if name.isEmpty || name.unicodeScalars.contains(where: isGoSpace) || name.codePointCount > tagNameMax { return nil }
    return name
}

private let rootLocale = Locale(identifier: "")

/// The root locale's collation, then id: the web's `localeCompare` then id (Kotlin's `Collator(Locale.ROOT)`).
func tagNameLess(_ a: PbTag, _ b: PbTag) -> Bool {
    switch a.name.compare(b.name, options: [], range: nil, locale: rootLocale) {
    case .orderedAscending: true
    case .orderedDescending: false
    case .orderedSame: codeUnitLess(a.id, b.id)
    }
}

/// Live tags, alphabetical, then by id.
public func liveTags(_ r: any PlannerReader) -> [PbTag] { r.tags.values.filter { !$0.hasDeletedAt }.sorted(by: tagNameLess) }

/// The live tag, if any.
public func liveTag(_ r: any PlannerReader, _ id: String) -> PbTag? {
    guard let t = r.tags[id], !t.hasDeletedAt else { return nil }
    return t
}

/// The live tag with this name, case-insensitively; the lowest id when an offline duplicate exists.
public func findTagByName(_ r: any PlannerReader, _ name: String) -> PbTag? {
    let want = name.lowercased()
    var found: PbTag?
    for t in r.tags.values where !t.hasDeletedAt && t.name.lowercased() == want {
        if let f = found, !codeUnitLess(t.id, f.id) { continue }
        found = t
    }
    return found
}

/// The live tags of a task, alphabetical (links to trashed or absent tags are hidden).
public func liveTagsOf(_ r: any PlannerReader, _ taskId: String) -> [PbTag] {
    let tags = r.tags
    return r.tagsOf(taskId).compactMap { l in tags[l.tagID].flatMap { $0.hasDeletedAt ? nil : $0 } }
        .sorted(by: tagNameLess)
}

/// The hue after the most recently created live tag's, round robin (as `nextHue` for lists). "Newest" is `created_at`,
/// then id; a tag without `created_at` (created here, delta not yet arrived) is the newest of all. No tag, or an unknown
/// colour, gives blue.
public func nextTagHue(_ r: any PlannerReader) -> Hue {
    var newest: PbTag?
    var newestAt: Int64 = 0
    for t in r.tags.values where !t.hasDeletedAt {
        let at = createdMillis(t.hasCreatedAt, t.createdAt)
        if let n = newest, !(at > newestAt || (at == newestAt && codeUnitLess(n.id, t.id))) { continue }
        newest = t
        newestAt = at
    }
    return hueAfter(newest?.color)
}

/// `id` is optional so a command can create a tag and its link in one step (the link id needs it).
public func createTag(
    _ name: String,
    _ color: Hue,
    _ sortKey: String,
    idGen: () -> String,
    id: String? = nil
) -> PbMutation {
    let tagId = id ?? idGen()
    var row = PbTag()
    row.id = tagId
    row.name = name
    row.color = color.id
    row.sortKey = sortKey
    var m = mutation(id: tagId, entity: .tag, op: .create, paths: ["name", "color", "sort_key"])
    m.tag = row
    return m
}

public func renameTag(_ tag: PbTag, _ name: String) -> PbMutation {
    var row = PbTag()
    row.id = tag.id
    row.name = name
    return tagUpdate(tag.id, row, ["name"])
}

public func setTagColor(_ tag: PbTag, _ color: Hue) -> PbMutation {
    var row = PbTag()
    row.id = tag.id
    row.color = color.id
    return tagUpdate(tag.id, row, ["color"])
}

/// Soft delete (trash); the runner fills the batch id.
public func trashTag(_ tag: PbTag) -> PbMutation { deleteOf(.tag, tag.id) }

private func liveTask(_ r: any PlannerReader, _ id: String) -> PbTask? {
    guard let t = r.tasks[id], !t.hasDeletedAt else { return nil }
    return t
}

/// The link between a task and a tag, if there is one.
public func linkOf(_ r: any PlannerReader, _ taskId: String, _ tagId: String) -> PbTaskTag? {
    r.tagsOf(taskId).first { $0.tagID == tagId }
}

/// `task.addTag` by tag: the link CREATE, or nil when the task or tag is gone or the link exists.
public func addTagMutations(_ r: any PlannerReader, _ taskId: String, _ tagId: String) throws -> [PbMutation]? {
    guard liveTask(r, taskId) != nil, let tag = liveTag(r, tagId) else { return nil }
    return linkOf(r, taskId, tag.id) == nil ? [try addTag(taskId, tag.id)] : nil
}

/// `task.addTag` by name: link the live tag of that name (any case, so typing "work" never makes a second one), or
/// create the named tag and its link in one step (the link id needs the tag id, so it is made here). Nil when the name
/// is invalid, the task is gone or the link exists.
public func addTagByNameMutations(
    _ r: any PlannerReader,
    _ taskId: String,
    _ name: String,
    idGen: () -> String
) throws -> [PbMutation]? {
    guard liveTask(r, taskId) != nil, let clean = cleanTagName(name) else { return nil }
    if let tag = findTagByName(r, clean) {
        return linkOf(r, taskId, tag.id) == nil ? [try addTag(taskId, tag.id)] : nil
    }
    let id = idGen()
    let sorted = r.tags.values.sorted { SortKeys.less($0.sortKey, $0.id, $1.sortKey, $1.id) }
    let sortKey = try endSortKey(sorted.map(\.sortKey))
    return [createTag(clean, nextTagHue(r), sortKey, idGen: idGen, id: id), try addTag(taskId, id)]
}

/// `task.removeTag`: the link PURGE, or nil.
public func removeTagMutations(_ r: any PlannerReader, _ taskId: String, _ tagId: String) -> [PbMutation]? {
    guard liveTask(r, taskId) != nil, let link = linkOf(r, taskId, tagId) else { return nil }
    return [removeTag(link)]
}

/// `task.retag` for one task (also `task.unscheduleTo` on a Tag group): moves the task from tag `from` to tag `to`; a
/// nil `to` is "No tags" (every tag the task shows; links to trashed tags stay, hidden, for a restore); a nil `from`
/// gains `to` and loses none. Nil when unavailable (the task or the target tag gone), empty when nothing would change.
public func retagMutations(_ r: any PlannerReader, _ taskId: String, from: String?, to: String?) throws -> [PbMutation]? {
    if liveTask(r, taskId) == nil { return nil }
    if let to, liveTag(r, to) == nil { return nil }
    let links = r.tagsOf(taskId)
    var out: [PbMutation] = []
    if let to {
        let fromLink = from == nil || from == to ? nil : links.first { $0.tagID == from }
        if let fromLink { out.append(removeTag(fromLink)) }
        if !links.contains(where: { $0.tagID == to }) { out.append(try addTag(taskId, to)) }
    } else {
        for l in links where liveTag(r, l.tagID) != nil { out.append(removeTag(l)) }
    }
    return out
}

/// The cleaned new name when the tag may take it: valid, different, and not another live tag's (any case).
public func renamedTagName(_ r: any PlannerReader, _ id: String, _ name: String) -> String? {
    guard let tag = liveTag(r, id), let clean = cleanTagName(name), clean != tag.name else { return nil }
    // Every other live tag counts: offline devices can leave duplicates, and `findTagByName` sees one.
    let lower = clean.lowercased()
    for t in r.tags.values where !t.hasDeletedAt && t.id != id && t.name.lowercased() == lower { return nil }
    return clean
}

/// `tag.rename`: nil when the tag may not take the name.
public func renameTagMutation(_ r: any PlannerReader, _ id: String, _ name: String) -> PbMutation? {
    guard let tag = liveTag(r, id), let clean = renamedTagName(r, id, name) else { return nil }
    return renameTag(tag, clean)
}

/// `tag.setColor`: nil when the tag is gone or already that hue.
public func setTagColorMutation(_ r: any PlannerReader, _ id: String, _ color: Hue) -> PbMutation? {
    guard let tag = liveTag(r, id), tag.color != color.id else { return nil }
    return setTagColor(tag, color)
}

/// How many live tasks carry the tag (the delete confirm's count).
public func taggedCount(_ r: any PlannerReader, _ tagId: String) -> Int {
    let tasks = r.tasks
    return r.taggedWith(tagId).count { tasks[$0.taskID].map { !$0.hasDeletedAt } ?? false }
}
