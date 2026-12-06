// Port of the logic of apps/android/feature/search/src/main/kotlin/com/todopia/feature/search/SearchScreen.kt and
// SearchRowViews.kt: the query, the answer, "Completed (N)", `#tag` narrowing and the result rows, over the index kept
// off the main actor (`SearchEngine`). The view (SearchScreen) draws what this holds.
import Foundation
public import Observation
import TPCommands
public import TPComponents
import TPCore
import TPDesign
public import TPModel
import TPPlatform
import TPProto

/// What the search screen asks of the shell besides commands.
public struct SearchSeams {
    /// A tap on a result: the editor.
    public var openTask: (_ id: String) -> Void
    /// Leave the search (the sheet's close).
    public var close: () -> Void

    public init(openTask: @escaping (_ id: String) -> Void, close: @escaping () -> Void) {
        self.openTask = openTask
        self.close = close
    }

    public static let none = SearchSeams(openTask: { _ in }, close: {})
}

/// The search screen's state. The index is built off the main actor when the screen opens (`syncIndex`) and brought up
/// to date incrementally whenever the store's tasks, tags or links change (the view calls `syncIndex` on their
/// revisions); a query runs there too, so typing never waits on it.
@MainActor
@Observable
public final class SearchModel {
    @ObservationIgnored public let context: PlannerContext
    @ObservationIgnored let seams: SearchSeams
    @ObservationIgnored public let engine: SearchEngine

    /// The field's text, `#tag` tokens included.
    public var query = ""
    /// The latest answer for the query (nil before one, or when the query asks nothing).
    public private(set) var answer: SearchResult?
    /// "Completed" is expanded.
    public var doneOpen = false
    /// How many times the index caught up with the store: a query is asked again after each.
    public private(set) var indexed = 0
    private(set) var celebrating: Set<String> = []
    @ObservationIgnored private var autoOpened: String?
    @ObservationIgnored private var asked: String?

    public init(context: PlannerContext, seams: SearchSeams = .none, engine: SearchEngine = SearchEngine()) {
        self.context = context
        self.seams = seams
        self.engine = engine
    }

    private var reader: any PlannerReader { context.reader }

    /// The revisions the index reads: the view syncs whenever this changes.
    public var indexKey: Int {
        let r = context.revisions
        return r.tasks &* 31 &+ r.tags &* 17 &+ r.taskTags
    }

    /// The query's parse.
    var parsed: ParsedQuery { parseQuery(query) }

    /// Whether the query asks anything (words or `#tag` tokens).
    public var asking: Bool {
        let p = parsed
        return !cleanTitle(p.text).isEmpty || !p.tagTokens.isEmpty
    }

    private var liveTags: [TagName] {
        _ = context.revisions.tags
        return reader.tags.values.filter { !$0.hasDeletedAt }.map { TagName($0.id, $0.name) }
    }

    /// The first `#tag` token no live tag starts with: "No tag matches #x" without asking the index.
    public var unknownTag: String? {
        let p = parsed
        let tags = liveTags
        guard matchTags(p.tagTokens, tags) == nil else { return nil }
        return p.tagTokens.first { matchTags([$0], tags) == nil }
    }

    /// The tags the query's tokens narrow to, as chips.
    public var chips: [TagName] {
        let tags = liveTags
        guard let groups = matchTags(parsed.tagTokens, tags) else { return [] }
        let ids = Set(groups.joined())
        return tags.filter { ids.contains($0.id) }.sorted { $0.name < $1.name }
    }

    /// The line under the field: the hint, an unknown tag, or "No tasks match".
    public var status: String? {
        if let unknownTag { return SearchStrings.noTag(unknownTag) }
        if !asking { return SearchStrings.hint }
        if answer != nil && rows.isEmpty { return SearchStrings.noTasks(query.trimmingCharacters(in: .whitespaces)) }
        return nil
    }

    var rows: [ResultRow] {
        guard let answer, unknownTag == nil else { return [] }
        _ = context.revisions.tasks
        let tasks = reader.tasks
        return resultRows(answer, doneOpen: doneOpen) { id in tasks[id].map { !$0.hasDeletedAt } ?? false }
    }

    // MARK: The index

    /// Brings the index to the store (built on the first call).
    public func syncIndex() async {
        await engine.sync(IndexInput.of(reader))
        indexed += 1
    }

    /// Asks the index for the current query (the view calls it when the query or `indexed` changes).
    public func runQuery() async {
        let q = query
        guard asking, unknownTag == nil, indexed > 0 else {
            answer = nil
            return
        }
        let r = await engine.search(q)
        guard q == query else { return } // typed on meanwhile: the next run answers
        answer = r
        // "Completed" starts expanded when nothing open matches, once per query text.
        if r.openTotal == 0 && r.doneTotal > 0 && autoOpened != q {
            autoOpened = q
            doneOpen = true
        }
    }

    // MARK: Rows

    /// The revisions a result row draws from (its task and parent, its list, the synced preferences), summed: a row's
    /// body reads it so that a rename, a new date or a Title case change redraws the row. The hit a row holds keeps its
    /// shape; what it shows is read from the store, which Observation does not see.
    var rowRevision: Int {
        let r = context.revisions
        return r.tasks &+ r.lists &+ r.settings
    }

    /// What a result row shows: the task with its matched words and its second line.
    public func rowModel(_ id: String, _ hit: SearchHit) -> TaskRowModel? {
        guard let t = reader.tasks[id], !t.hasDeletedAt else { return nil }
        let prefs = preferences(reader.settings, context.environment().locale)
        let title = displayTitle(t.title, titleCase: prefs.titleCase)
        let meta = resultMeta(t, hit, reader, context.zone, context.today)
        return TaskRowModel(
            id: id,
            title: title,
            marks: markTerms(title, hit.terms),
            done: t.isDone,
            wontDo: t.isWontDo,
            note: t.isNote,
            priority: Int(t.priority),
            celebrate: celebrating.contains(id),
            meta: TaskRowMeta(
                hue: meta.hue.listHue, backlog: meta.backlog, text: metaText(meta, prefs: prefs),
                marks: meta.snippet?.ranges ?? []
            )
        )
    }

    /// "List · date · in Parent", or the snippet: the second line's text.
    func metaText(_ meta: ResultMeta, prefs: Preferences) -> String {
        if let snippet = meta.snippet { return snippet.text }
        let locale = context.environment().locale
        var parts: [String] = []
        if let name = meta.listName { parts.append(name.isEmpty ? SearchStrings.untitledList : name) }
        if let label = meta.schedule {
            parts.append(formatSchedule(label, .localized, hour12: prefs.hour12, locale: locale))
        }
        if let c = meta.closedOn {
            let day = formatDay(c.day, .date, locale) + " " + String(civilOfEpochDay(c.day).year)
            parts.append(c.wontDo ? SearchStrings.wontDoOn(day) : SearchStrings.doneOn(day))
        }
        if let parent = meta.parentTitle {
            parts.append(SearchStrings.inParent(cleanTitle(parent).isEmpty ? SearchStrings.untitledTask : parent))
        }
        return parts.joined(separator: " · ")
    }

    // MARK: Actions

    /// A result's checkbox: `task.toggleDone` (`task.toggleWontDo` on a won't-do row). A series' box celebrates.
    public func toggle(_ id: String) {
        guard let t = reader.tasks[id], !t.hasDeletedAt, !t.isNote else { return }
        let wasOpen = !t.isClosed
        let outcome = t.isWontDo
            ? context.run(TaskCloseCommands.toggleWontDo, Subject(id))
            : context.run(TaskCloseCommands.toggleDone, Subject(id))
        guard case .ran = outcome else { return }
        if wasOpen && !t.isWontDo { Haptics.shared.completed() }
        if !t.rrule.isEmpty && Series.of(t) != nil {
            celebrating.insert(id)
            Task { [weak self] in
                try? await Task.sleep(for: .milliseconds(Checkbox.completeMilliseconds + 50))
                self?.celebrating.remove(id)
            }
        }
    }

    public func open(_ id: String) { seams.openTask(id) }

    public func close() { seams.close() }

    public func clear() {
        query = ""
        answer = nil
    }
}
