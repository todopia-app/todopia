// Port of the pure parts of apps/android/feature/editor/src/main/kotlin/com/todopia/feature/editor/footer/EditorFooter.kt
// (web TaskEditor.svelte's `.foot`, TagField.svelte): the list picker's rows and the add-tag field's suggestions.
import TPModel
import TPProto

/// Every live list in tree order with its depth: the Inbox first, then the custom lists under their parents.
func flattenLists(_ r: any PlannerReader) -> [(list: PbList, depth: Int)] {
    var out: [(list: PbList, depth: Int)] = []
    if let inbox = r.lists.values.first(where: { $0.kind == .inbox && !$0.hasDeletedAt }) { out.append((inbox, 0)) }
    func walk(_ parent: String?, _ depth: Int) {
        for l in liveLists(r, parent) {
            out.append((l, depth))
            walk(l.id, depth + 1)
        }
    }
    walk(nil, 0)
    return out
}

/// What the add-tag field offers for `text`: an error, the live tags the task does not carry that match (an exact name
/// first), and the name a new tag would take.
struct TagQuery {
    let error: String?
    let matches: [PbTag]
    let create: String?
}

func tagQuery(_ r: any PlannerReader, taskId: String, text: String) -> TagQuery {
    let units = U16(text)
    let error: String? =
        if units.units.contains(where: { isWs($0) || $0 == 0x85 }) { EditorStrings.tagSpaces }
        else if !text.isEmpty && cleanTagName(text) == nil { EditorStrings.tagTooLong }
        else { nil }
    let on = Set(liveTagsOf(r, taskId).map(\.id))
    let q = text.lowercased()
    var matches: [PbTag] = []
    if error == nil {
        let found = liveTags(r).filter { !on.contains($0.id) && (q.isEmpty || $0.name.lowercased().contains(q)) }
        // An exact name first, the rest in their order (a stable partition).
        matches = found.filter { $0.name.lowercased() == q } + found.filter { $0.name.lowercased() != q }
    }
    let create = error == nil ? cleanTagName(text).flatMap { findTagByName(r, $0) == nil ? $0 : nil } : nil
    return TagQuery(error: error, matches: matches, create: create)
}
