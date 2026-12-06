// Port of apps/android/model/src/main/kotlin/com/todopia/model/search/IndexCore.kt
// web/src/lib/search/index-core.ts, with MiniSearch's semantics written out (the web's index library has no Swift
// counterpart either).
//
// A value type: the whole index is plain dictionaries and arrays, so `SearchIndex` is `Sendable` and is built on any
// thread. Terms compare as their UTF-16 code units (Kotlin's `String` order and `startsWith`, MiniSearch's on the web):
// a sorted array of them serves the prefix scans (Kotlin's `TreeMap.tailMap`), kept in step at the end of every
// mutating call.
import Foundation

/// A task as it crosses to the index. `description` is plain text already (`plainText` of the markdown); `tagIds` are
/// ids, named by `IndexCore.tags`; `completedAt` is milliseconds (0 when none).
struct IndexDoc: Sendable {
    let id: String
    let title: String
    let description: String
    let tagIds: [String]
    let done: Bool
    let completedAt: Int64

    init(_ id: String, _ title: String, _ description: String, _ tagIds: [String], _ done: Bool, _ completedAt: Int64) {
        self.id = id
        self.title = title
        self.description = description
        self.tagIds = tagIds
        self.done = done
        self.completedAt = completedAt
    }
}

/// A matched task. `terms` are the indexed terms the query matched (none for a tag-only query: `[]`), `inTitle` says a
/// matched term matched the title; `snippet` is about 90 UTF-16 units of the description around the first match, for a
/// hit not found in its title.
public struct SearchHit: Hashable, Sendable {
    public let id: String
    public let score: Double
    public let terms: [String]
    public let inTitle: Bool
    public let snippet: Snippet?

    public init(id: String, score: Double, terms: [String], inTitle: Bool, snippet: Snippet? = nil) {
        self.id = id
        self.score = score
        self.terms = terms
        self.inTitle = inTitle
        self.snippet = snippet
    }
}

/// Open and done hits apart, each cut at its limit; the totals count every match.
public struct SearchResult: Hashable, Sendable {
    public let open: [SearchHit]
    public let done: [SearchHit]
    public let openTotal: Int
    public let doneTotal: Int

    public init(open: [SearchHit], done: [SearchHit], openTotal: Int, doneTotal: Int) {
        self.open = open
        self.done = done
        self.openTotal = openTotal
        self.doneTotal = doneTotal
    }

    public static let empty = SearchResult(open: [], done: [], openTotal: 0, doneTotal: 0)
}

private let titleField = 0
private let descriptionField = 1
private let fieldBoost = [3.0, 1.0, 2.0]

// BM25+ as MiniSearch defaults it.
private let bm25K = 1.2
private let bm25B = 0.7
private let bm25D = 0.5
private let prefixWeight = 0.375
private let fuzzyWeight = 0.45

/// The shortest term (in UTF-16 units) that matches fuzzily (edit distance 1).
private let fuzzyFrom = 4

/// Above this many terms added or removed in one call, the sorted term array is rebuilt in one pass instead of edited
/// term by term.
private let bulkTerms = 32

/// The edit distance (insert, delete, substitute) of two terms when it is at most 1, else 2.
private func distanceUpToOne(_ a: [UInt16], _ b: [UInt16]) -> Int {
    if a == b { return 0 }
    if abs(a.count - b.count) > 1 { return 2 }
    if a.count == b.count {
        var mismatches = 0
        for i in a.indices where a[i] != b[i] {
            mismatches += 1
            if mismatches > 1 { return 2 }
        }
        return 1
    }
    let (short, long) = a.count < b.count ? (a, b) : (b, a)
    var i = 0
    while i < short.count && short[i] == long[i] { i += 1 }
    var j = i
    while j < short.count {
        if long[j + 1] != short[j] { return 2 }
        j += 1
    }
    return 1
}

@inline(__always)
private func bm25(_ tf: Int, _ matching: Int, _ total: Int, _ fieldLength: Int, _ avgFieldLength: Double) -> Double {
    let invDocFreq = log(1 + (Double(total - matching) + 0.5) / (Double(matching) + 0.5))
    let t = Double(tf)
    return invDocFreq * (bm25D + t * (bm25K + 1) / (t + bm25K * (1 - bm25B + bm25B * Double(fieldLength) / avgFieldLength)))
}

/// Code-unit order of two UTF-16 arrays.
@inline(__always)
private func unitsLess(_ a: [UInt16], _ b: [UInt16]) -> Bool { a.lexicographicallyPrecedes(b) }

/// A document's match: the score and the indexed terms it matched (`names`, in the order they were found) with the
/// fields each matched in (`masks`, one bit per field).
private struct Acc {
    var score = 0.0
    var names: [String] = []
    var masks: [Int] = []

    mutating func add(_ term: String, _ field: Int, _ points: Double) {
        score += points
        if let i = names.firstIndex(of: term) {
            masks[i] |= 1 << field
        } else {
            names.append(term)
            masks.append(1 << field)
        }
    }

    /// MiniSearch's `Object.assign(match, other)`: an indexed term of `other` takes the fields it has there.
    mutating func assign(_ other: Acc) {
        for i in other.names.indices {
            if let at = names.firstIndex(of: other.names[i]) {
                masks[at] = other.masks[i]
            } else {
                names.append(other.names[i])
                masks.append(other.masks[i])
            }
        }
    }
}

/// The best `k` of `items` by `less`, without sorting all of them.
private func topK<T>(_ items: [T], _ k: Int, _ less: (T, T) -> Bool) -> [T] {
    if k <= 0 { return [] }
    if items.count <= k { return items.sorted(by: less) }
    var best: [T] = []
    best.reserveCapacity(k + 1)
    for item in items {
        if best.count == k, let last = best.last, !less(item, last) { continue }
        var lo = 0
        var hi = best.count
        while lo < hi {
            let mid = (lo + hi) / 2
            if less(item, best[mid]) { hi = mid } else { lo = mid + 1 }
        }
        best.insert(item, at: lo)
        if best.count > k { best.removeLast() }
    }
    return best
}

/// The task index's logic: documents' plain text and tag sets, so a tag rename or a link change is one small call.
/// Fields title (boost 3), tags (2), description (1); prefix on every term; fuzzy distance 1 for terms of 4+ UTF-16
/// units; every term must match (AND); terms are `normalize`d; the tokenizer splits on whitespace and punctuation
/// (`tokenize`). Scores are MiniSearch's (BM25+ with prefix weight 0.375 and fuzzy 0.45, summed over the terms and
/// multiplied by their number); equal scores keep the order the documents were (re)indexed in.
///
/// Not ported: the device archive's documents (`archived`, `dropArchived`; v1 has no archive, spec §3).
struct IndexCore: Sendable {
    private struct Doc: Sendable {
        let id: String
        /// The (re)indexing order: a replaced document is a new one for the order of equal scores.
        let seq: Int
        var title = ""
        var description = ""
        var done = false
        var completedAt: Int64 = 0
        var fieldLength = [0, 0, 0]
        var terms: [String] = []
        var indexed = false
    }

    /// One document's occurrences of a term in a field, with the document's length in that field.
    private struct Posting: Sendable {
        var tf: Int
        let length: Int
    }

    private struct Term: Sendable {
        let units: [UInt16]
        /// Per field, the postings by document `seq`.
        var postings: [[Int: Posting]] = [[:], [:], [:]]
        /// In `sorted`.
        var listed = false

        var isEmpty: Bool { postings[0].isEmpty && postings[1].isEmpty && postings[2].isEmpty }
    }

    /// Indexed documents by `seq`, and the `seq` of each id.
    private var docs: [Int: Doc] = [:]
    private var seqOf: [String: Int] = [:]
    private var nextSeq = 0
    private var terms: [String: Term] = [:]
    /// Every term in code-unit order, for the prefix scans.
    private var sorted: [(text: String, units: [UInt16])] = []
    private var unlisted: [String] = [] // removed while listed, since the last `flush`
    private var fresh: [String] = [] // created, since the last `flush`
    /// Term texts by UTF-16 length, with their units (the fuzzy candidates).
    private var byLength: [Int: [String: [UInt16]]] = [:]
    private var totalLength = [0, 0, 0]

    /// Tag ids of a task, and the tasks of a tag: kept for ids not indexed yet too, so the order of calls does not
    /// matter.
    private var docTags: [String: Set<String>] = [:]
    private var tagDocs: [String: Set<String>] = [:]

    /// The names of the live tags.
    private var tagNames: [String: String] = [:]

    var size: Int { docs.count }

    private mutating func link(_ taskId: String, _ tagId: String) {
        docTags[taskId, default: []].insert(tagId)
        tagDocs[tagId, default: []].insert(taskId)
    }

    private mutating func unlink(_ taskId: String, _ tagId: String) {
        if docTags[taskId]?.remove(tagId) != nil, docTags[taskId]?.isEmpty == true { docTags[taskId] = nil }
        if tagDocs[tagId]?.remove(taskId) != nil, tagDocs[tagId]?.isEmpty == true { tagDocs[tagId] = nil }
    }

    private mutating func unlinkAll(_ taskId: String) {
        for tagId in docTags[taskId] ?? [] { unlink(taskId, tagId) }
    }

    private mutating func removeFromIndex(_ doc: Doc) {
        for text in doc.terms {
            for f in 0..<3 { terms[text]?.postings[f][doc.seq] = nil }
            guard let term = terms[text], term.isEmpty else { continue }
            terms[text] = nil
            let length = term.units.count
            byLength[length]?[text] = nil
            if byLength[length]?.isEmpty == true { byLength[length] = nil }
            if term.listed { unlisted.append(text) }
        }
        for f in 0..<3 { totalLength[f] -= doc.fieldLength[f] }
    }

    private mutating func addToIndex(_ doc: inout Doc, _ tagsText: String) {
        var indexed: [String] = []
        var seen = Set<String>()
        let texts = [doc.title, doc.description, tagsText]
        for f in 0..<3 {
            let tokens = tokenize(texts[f])
            let length = Set(tokens).count
            doc.fieldLength[f] = length
            totalLength[f] += length
            for token in tokens {
                let processed = normalize(token)
                if processed.isEmpty { continue }
                if terms[processed] == nil {
                    let units = Array(processed.utf16)
                    terms[processed] = Term(units: units)
                    byLength[units.count, default: [:]][processed] = units
                    fresh.append(processed)
                }
                terms[processed]?.postings[f][doc.seq, default: Posting(tf: 0, length: length)].tf += 1
                if seen.insert(processed).inserted { indexed.append(processed) }
            }
        }
        doc.terms = indexed
        doc.indexed = true
    }

    /// (Re)indexes the document of `id` from its entry and its live tags' names.
    private mutating func indexDoc(_ id: String) {
        guard let old = seqOf[id], var doc = docs.removeValue(forKey: old) else { return }
        if doc.indexed {
            removeFromIndex(doc)
            let was = doc
            doc = Doc(id: id, seq: nextSeq)
            nextSeq += 1
            doc.title = was.title
            doc.description = was.description
            doc.done = was.done
            doc.completedAt = was.completedAt
        }
        var names: [String] = []
        for tagId in docTags[id] ?? [] { if let name = tagNames[tagId] { names.append(name) } }
        addToIndex(&doc, names.joined(separator: " "))
        docs[doc.seq] = doc
        seqOf[id] = doc.seq
    }

    private mutating func reindexTag(_ tagId: String) {
        for id in tagDocs[tagId] ?? [] { indexDoc(id) }
    }

    /// Brings `sorted` in step with `terms`: the removed terms out, the new ones in.
    private mutating func flush() {
        if !unlisted.isEmpty {
            var gone: [String] = []
            for text in unlisted {
                // Removed while listed, then made again: it never left `sorted`.
                if terms[text] != nil { terms[text]?.listed = true } else { gone.append(text) }
            }
            unlisted.removeAll()
            if gone.count > bulkTerms {
                let set = Set(gone)
                sorted.removeAll { set.contains($0.text) }
            } else {
                for text in gone {
                    let units = Array(text.utf16)
                    let i = lowerBound(units)
                    if i < sorted.count, sorted[i].units == units { sorted.remove(at: i) }
                }
            }
        }
        if !fresh.isEmpty {
            var adds: [(text: String, units: [UInt16])] = []
            for text in fresh {
                guard let term = terms[text], !term.listed else { continue }
                terms[text]?.listed = true
                adds.append((text, term.units))
            }
            fresh.removeAll()
            if adds.count > bulkTerms {
                adds.sort { unitsLess($0.units, $1.units) }
                var merged: [(text: String, units: [UInt16])] = []
                merged.reserveCapacity(sorted.count + adds.count)
                var i = 0
                var j = 0
                while i < sorted.count || j < adds.count {
                    if j == adds.count || (i < sorted.count && unitsLess(sorted[i].units, adds[j].units)) {
                        merged.append(sorted[i])
                        i += 1
                    } else {
                        merged.append(adds[j])
                        j += 1
                    }
                }
                sorted = merged
            } else {
                for a in adds { sorted.insert(a, at: lowerBound(a.units)) }
            }
        }
    }

    /// The first index of `sorted` whose term is not before `units`.
    private func lowerBound(_ units: [UInt16]) -> Int {
        var lo = 0
        var hi = sorted.count
        while lo < hi {
            let mid = (lo + hi) / 2
            if unitsLess(sorted[mid].units, units) { lo = mid + 1 } else { hi = mid }
        }
        return lo
    }

    /// Add the documents; one whose id is already indexed is replaced, and its tag ids with it.
    mutating func upsert(_ batch: [IndexDoc]) {
        for d in batch {
            let seq: Int
            if let s = seqOf[d.id] {
                seq = s
            } else {
                seq = nextSeq
                nextSeq += 1
                seqOf[d.id] = seq
                docs[seq] = Doc(id: d.id, seq: seq)
            }
            docs[seq]?.title = d.title
            docs[seq]?.description = d.description
            docs[seq]?.done = d.done
            docs[seq]?.completedAt = d.completedAt
            let keep = Set(d.tagIds)
            for tagId in docTags[d.id] ?? [] where !keep.contains(tagId) { unlink(d.id, tagId) }
            for tagId in d.tagIds { link(d.id, tagId) }
            indexDoc(d.id)
        }
        flush()
    }

    /// Drop the documents and their tag sets; an unknown id is ignored.
    mutating func remove<C: Collection>(_ ids: C) where C.Element == String {
        for id in ids {
            unlinkAll(id)
            if let seq = seqOf.removeValue(forKey: id), let doc = docs.removeValue(forKey: seq) { removeFromIndex(doc) }
        }
        flush()
    }

    /// Name the live tags (`set`) and drop the names of `remove`; the documents carrying a changed tag are re-indexed.
    mutating func tags<C: Collection>(_ set: [TagName], _ remove: C) where C.Element == String {
        for t in set where tagNames[t.id] != t.name {
            tagNames[t.id] = t.name
            reindexTag(t.id)
        }
        for id in remove where tagNames.removeValue(forKey: id) != nil { reindexTag(id) }
        flush()
    }

    /// Add and remove task-tag links (task id, tag id); the documents present are re-indexed. A link of a document not
    /// indexed yet waits for it.
    mutating func links(_ on: [(String, String)], _ off: [(String, String)]) {
        var touched: [String] = []
        var seen = Set<String>()
        for (taskId, tagId) in on {
            link(taskId, tagId)
            if seen.insert(taskId).inserted { touched.append(taskId) }
        }
        for (taskId, tagId) in off {
            unlink(taskId, tagId)
            if seen.insert(taskId).inserted { touched.append(taskId) }
        }
        for id in touched { indexDoc(id) }
        flush()
    }

    private func carries(_ id: String, _ groups: [[String]]) -> Bool {
        guard let tags = docTags[id] else { return false }
        return groups.allSatisfy { group in group.contains { tags.contains($0) } }
    }

    private func hitOf(_ doc: Doc, _ score: Double, _ acc: Acc) -> SearchHit {
        var inTitle = false
        var inDescription = false
        for mask in acc.masks {
            if mask & (1 << titleField) != 0 { inTitle = true }
            if mask & (1 << descriptionField) != 0 { inDescription = true }
        }
        let s = !inTitle && inDescription ? snippet(doc.description, acc.names) : nil
        return SearchHit(id: doc.id, score: score, terms: acc.names, inTitle: inTitle, snippet: s)
    }

    /// One query term's matches: exact, prefix (weight by length) and, from `fuzzyFrom` units, edit distance 1.
    private func termResults(_ term: String) -> [Int: Acc] {
        var results: [Int: Acc] = [:]
        let n = docs.count
        let avg = (0..<3).map { n == 0 ? 0.0 : Double(totalLength[$0]) / Double(n) }

        func collect(_ text: String, _ derived: Term, _ weight: Double) {
            for f in 0..<3 {
                let posting = derived.postings[f]
                if posting.isEmpty { continue }
                let boost = weight * fieldBoost[f]
                for (seq, p) in posting {
                    let raw = bm25(p.tf, posting.count, n, p.length, avg[f])
                    results[seq, default: Acc()].add(text, f, boost * raw)
                }
            }
        }
        if let exact = terms[term] { collect(term, exact, 1.0) }
        let units = Array(term.utf16)
        var prefixed = Set<String>()
        var i = lowerBound(units)
        while i < sorted.count, sorted[i].units.starts(with: units) {
            let (text, derivedUnits) = sorted[i]
            i += 1
            let distance = derivedUnits.count - units.count
            if distance == 0 { continue }
            guard let derived = terms[text] else { continue }
            prefixed.insert(text)
            let length = Double(derivedUnits.count)
            collect(text, derived, prefixWeight * length / (length + 0.3 * Double(distance)))
        }
        if units.count >= fuzzyFrom {
            var fuzzy: [(text: String, units: [UInt16])] = []
            for length in (units.count - 1)...(units.count + 1) {
                for (text, candidate) in byLength[length] ?? [:] where !prefixed.contains(text) {
                    if distanceUpToOne(units, candidate) == 1 { fuzzy.append((text, candidate)) }
                }
            }
            // A dictionary's order is not stable: the sum of float scores must not depend on it.
            fuzzy.sort { unitsLess($0.units, $1.units) }
            for (text, candidate) in fuzzy {
                guard let derived = terms[text] else { continue }
                let length = Double(candidate.count)
                collect(text, derived, fuzzyWeight * length / (length + 1))
            }
        }
        return results
    }

    private func textQuery(_ text: String, _ groups: [[String]], _ open: Int, _ done: Int) -> SearchResult {
        var queryTerms: [String] = []
        var seen = Set<String>()
        for token in tokenize(text) {
            let t = normalize(token)
            if !t.isEmpty, seen.insert(t).inserted { queryTerms.append(t) }
        }
        var combined: [Int: Acc]?
        for term in queryTerms {
            let results = termResults(term)
            guard let prev = combined else {
                combined = results
                continue
            }
            var next: [Int: Acc] = [:]
            for (seq, b) in results {
                guard var a = prev[seq] else { continue }
                a.assign(b)
                a.score += b.score
                next[seq] = a
            }
            combined = next
        }
        var openRanked: [(seq: Int, acc: Acc)] = []
        var doneRanked: [(seq: Int, acc: Acc)] = []
        for (seq, acc) in combined ?? [:] {
            guard let doc = docs[seq] else { continue }
            if !groups.isEmpty && !carries(doc.id, groups) { continue }
            if doc.done { doneRanked.append((seq, acc)) } else { openRanked.append((seq, acc)) }
        }
        // By score, equal scores in indexing order. Every hit matched every distinct query term, so MiniSearch's factor
        // (the number of query terms matched) is the same for all and does not change the order.
        func better(_ a: (seq: Int, acc: Acc), _ b: (seq: Int, acc: Acc)) -> Bool {
            if a.acc.score != b.acc.score { return a.acc.score > b.acc.score }
            return a.seq < b.seq
        }
        let quality = Double(max(queryTerms.count, 1))
        func hits(_ ranked: [(seq: Int, acc: Acc)], _ limit: Int) -> [SearchHit] {
            topK(ranked, limit, better).compactMap { r in docs[r.seq].map { hitOf($0, r.acc.score * quality, r.acc) } }
        }
        return SearchResult(
            open: hits(openRanked, open),
            done: hits(doneRanked, done),
            openTotal: openRanked.count,
            doneTotal: doneRanked.count
        )
    }

    private func tagQuery(_ groups: [[String]], _ open: Int, _ done: Int) -> SearchResult {
        var first = Set<String>()
        for tagId in groups[0] { first.formUnion(tagDocs[tagId] ?? []) }
        var openIds: [String] = []
        var doneIds: [(id: String, at: Int64)] = []
        for id in first {
            guard let seq = seqOf[id], let d = docs[seq], carries(id, groups) else { continue }
            if d.done { doneIds.append((id, d.completedAt)) } else { openIds.append(id) }
        }
        func hit(_ id: String) -> SearchHit { SearchHit(id: id, score: 0, terms: [], inTitle: false) }
        // Open ones by id descending (UUIDv7: newest created first), done ones by completion descending.
        let openHits = topK(openIds, open) { codeUnitLess($1, $0) }.map(hit)
        let doneHits = topK(doneIds, done) { a, b in a.at != b.at ? a.at > b.at : codeUnitLess(b.id, a.id) }.map { hit($0.id) }
        return SearchResult(open: openHits, done: doneHits, openTotal: openIds.count, doneTotal: doneIds.count)
    }

    /// `text` (prefix on every term, fuzzy distance 1 from 4 units, every term must match, normalized) within the
    /// documents that carry, for every inner list of `tags`, at least one of its tag ids. Empty text with tags lists the
    /// documents carrying them: open ones by id descending, done ones by completion descending. Neither: empty. Text
    /// that tokenizes to no terms (`-`, `...`) counts as empty text.
    func query(_ text: String, _ tags: [[String]], _ open: Int, _ done: Int) -> SearchResult {
        if !hasTerms(text) { return tags.isEmpty ? .empty : tagQuery(tags, open, done) }
        return textQuery(text, tags, open, done)
    }
}
