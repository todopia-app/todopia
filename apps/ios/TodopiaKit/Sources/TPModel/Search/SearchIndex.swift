// Port of apps/android/model/src/main/kotlin/com/todopia/model/search/SearchIndex.kt
// The task search index of the app (web/src/lib/search/client.ts `docFrom` and the sidebar's `#tag` resolution of
// web/src/lib/features/sidebar/SearchResults.svelte, over an in-memory core instead of a Web Worker).
import TPProto

/// The in-memory index of the live tasks' titles, descriptions and tags. A `Sendable` value: build it off the main
/// actor (`build` over a `MapPlannerReader` snapshot, which is `Sendable`: 10 000 tasks well under 200 ms in a release
/// build), then keep it current with `update` from the changed task ids, in whatever isolation owns it (the app's
/// search actor), and hand copies to readers freely (a copy shares the storage until one of them is updated).
///
/// Trashed tasks are not indexed (a trashed task arrives as changed and is dropped; a restored one is indexed again). A
/// note is an open document; a closed task (done or won't do) is a done document, listed under "Completed" by its
/// completion time. The device archive of old closed tasks (ADR 0014) is not part of v1.
public struct SearchIndex: Sendable {
    private var core = IndexCore()
    private var liveTags: [TagName] = []
    private var knownTags: Set<String> = []

    private init() {}

    /// The number of indexed tasks.
    public var size: Int { core.size }

    private static func docFrom(_ r: any PlannerReader, _ t: PbTask) -> IndexDoc {
        IndexDoc(
            t.id,
            t.title,
            plainText(t.descriptionMd),
            // Trashed tags included: only live ones are named, so a restored tag matches again.
            r.tagsOf(t.id).map(\.tagID),
            t.isClosed,
            t.hasCompletedAt ? Instants.millis(t.completedAt) : 0
        )
    }

    private mutating func syncTags(_ r: any PlannerReader) {
        let live = r.tags.values.filter { !$0.hasDeletedAt }.map { TagName($0.id, $0.name) }.sorted { codeUnitLess($0.id, $1.id) }
        let liveIds = Set(live.map(\.id))
        core.tags(live, knownTags.filter { !liveIds.contains($0) })
        knownTags = liveIds
        liveTags = live
    }

    private mutating func load<C: Collection>(_ r: any PlannerReader, _ ids: C) where C.Element == String {
        var upserts: [IndexDoc] = []
        upserts.reserveCapacity(ids.count)
        var removals: [String] = []
        let tasks = r.tasks
        for id in ids {
            if let t = tasks[id], !t.hasDeletedAt { upserts.append(Self.docFrom(r, t)) } else { removals.append(id) }
        }
        if !removals.isEmpty { core.remove(removals) }
        if !upserts.isEmpty { core.upsert(upserts) }
    }

    /// Brings the index to `r` after tasks changed: each id of `changedTaskIds` is indexed anew, or dropped when the task
    /// is gone or trashed. A changed link or tag changes the tasks it carries, so the caller passes the link's task id
    /// (a tag rename or trash needs no ids: the live tags are read again here and the documents carrying a changed one
    /// are re-indexed).
    public mutating func update<C: Collection>(_ r: any PlannerReader, _ changedTaskIds: C) where C.Element == String {
        // Tags first: a document indexed below is named by the current tags.
        syncTags(r)
        load(r, changedTaskIds)
    }

    /// `text` with its `#tag` tokens: the words must match the title, the description or a tag name, the tokens narrow
    /// to tasks carrying a tag whose name starts with each (a token no live tag starts with finds nothing). Open hits
    /// first (best first), the closed ones apart; each list cut at its limit, the totals count every match.
    public func search(_ query: String, openLimit: Int = 100, doneLimit: Int = 100) -> SearchResult {
        let parsed = parseQuery(query)
        guard let groups = matchTags(parsed.tagTokens, liveTags) else { return .empty }
        return core.query(parsed.text, groups, openLimit, doneLimit)
    }

    /// The ids of the best `limit` matches of `text`: open tasks first, then closed ones.
    public func query(_ text: String, _ limit: Int) -> [String] {
        let r = search(text, openLimit: limit, doneLimit: limit)
        var out: [String] = []
        out.reserveCapacity(min(limit, r.open.count + r.done.count))
        for hit in r.open where out.count < limit { out.append(hit.id) }
        for hit in r.done where out.count < limit { out.append(hit.id) }
        return out
    }

    /// An index of every live task of `r`, indexed in id order (UUIDv7: creation order), so equal scores rank alike on
    /// every build (Kotlin indexes in its map's insertion order; a Swift dictionary has none).
    public static func build(_ r: any PlannerReader) -> SearchIndex {
        var index = SearchIndex()
        index.syncTags(r)
        let live = r.tasks.values.filter { !$0.hasDeletedAt }.sorted { codeUnitLess($0.id, $1.id) }
        index.core.upsert(live.map { docFrom(r, $0) })
        return index
    }
}
