// Port of apps/android/model/src/main/kotlin/com/todopia/model/cover/Cover.kt
// web/src/lib/model/cover.ts (renditions, focal clamp, equality, `ownCover`, `shownCover`, `listCoverOf`) and the cover
// builders of web/src/lib/model/task.ts (setCover): a task's cover on the client (task cover spec §6.3, R6; list covers
// spec §4.3). The CSS custom properties the web paints from (`coverStyle`) are the UI's. Pure: no store.
public import TPProto

/// The surface a rendition is for: cards, bars and rows share the 480 px one.
public enum CoverSize: Sendable, CaseIterable {
    case card
    case editor
    case tile

    public var width: Int {
        switch self {
        case .card: 480
        case .editor: 1080
        case .tile: 200
        }
    }
}

private let ownParams = ["w=", "q=", "auto="]

/// `raw` (a photo's `urls.raw`) at `width` px: its own query (`ixid`, ...) is kept, `w`, `q=60` and `auto=format` are
/// set (an existing `w`, `q` or `auto` is replaced).
public func unsplashRendition(_ raw: String, _ width: Int) -> String {
    let at = raw.firstIndex(of: "?")
    let base = at.map { String(raw[..<$0]) } ?? raw
    var kept: [String] = []
    if let at {
        for p in raw[raw.index(after: at)...].split(separator: "&", omittingEmptySubsequences: false)
        where !p.isEmpty && !ownParams.contains(where: { p.hasPrefix($0) }) {
            kept.append(String(p))
        }
    }
    return base + "?" + (kept + ["w=\(width)", "q=60", "auto=format"]).joined(separator: "&")
}

/// The cover's image for a surface; nil where there is none to show (an upload, until M5d; a `NONE` cover).
public func coverUrl(_ cover: PbTaskCover, _ size: CoverSize) -> String? {
    cover.source == .unsplash ? unsplashRendition(cover.ref, size.width) : nil
}

private let centre = 50
private let full = 100

/// A focal-point coordinate as a whole percent, 0...100.
public func clampFocus(_ n: Int) -> Int { min(max(n, 0), full) }

/// A focal-point coordinate from a gesture as a whole percent, 0...100 (a broken number is the centre). Rounds half up
/// as JavaScript's `Math.round` and clamps before converting (the web's order: Kotlin's `Math.round(n).toInt()` wraps
/// past `Int.MAX_VALUE` before the clamp, which the web never does).
public func clampFocus(_ n: Double) -> Int {
    guard n.isFinite else { return centre }
    return Int(min(max((n + 0.5).rounded(.down), 0), Double(full)))
}

/// Whether two covers are the same (every field; none equals none): setting an equal cover is a no-op.
public func coversEqual(_ a: PbTaskCover?, _ b: PbTaskCover?) -> Bool { a == b }

/// The cover as a whole (one mask path, `cover`); nil removes it.
public func setCover(_ task: PbTask, _ cover: PbTaskCover?) -> PbMutation {
    updateTask(task) { p in
        p.set("cover") { row in
            if let cover { row.cover = cover } else { row.clearCover() }
        }
    }
}

/// A task's explicit "no cover" (list covers spec §4.1): it hides its list's cover; it carries no other field.
public let noneCover: PbTaskCover = {
    var c = PbTaskCover()
    c.source = .none
    return c
}()

/// The task's own photo or upload; a `NONE` cover (it hides its list's) and no cover are both nil.
public func ownCover(_ task: PbTask) -> PbTaskCover? {
    guard task.hasCover, task.cover.source == .unsplash || task.cover.source == .upload else { return nil }
    return task.cover
}

/// The cover a task shows (list covers spec §4.3): its own, else none when it hides its list's (`NONE`), else its
/// `list`'s. No inheritance between nested lists: only the task's own list counts.
public func shownCover(_ task: PbTask, _ list: PbList?) -> PbTaskCover? {
    if let own = ownCover(task) { return own }
    if task.hasCover && task.cover.source == .none { return nil }
    return list?.coverOrNil
}

/// The cover of the task's list (the commands that remove or fall back on it).
public func listCoverOf(_ task: PbTask, _ r: any PlannerReader) -> PbTaskCover? { r.lists[task.listID]?.coverOrNil }

/// `shownCover` of `task` in the store `r`.
public func shownCover(_ task: PbTask, _ r: any PlannerReader) -> PbTaskCover? { shownCover(task, r.lists[task.listID]) }

/// `task.removeCover`: nil when the task shows none. Under a list cover it writes `noneCover` (it hides the list's),
/// else it clears the field: a `NONE` under a list without a cover would hide one the user adds later.
public func removeCover(_ task: PbTask, _ r: any PlannerReader) -> PbMutation? {
    if shownCover(task, r) == nil { return nil }
    return setCover(task, listCoverOf(task, r) != nil ? noneCover : nil)
}

/// `task.useListCover`: clears the task's field (own or `NONE`) when its list has a cover to fall back on.
public func useListCover(_ task: PbTask, _ r: any PlannerReader) -> PbMutation? {
    !task.hasCover || listCoverOf(task, r) == nil ? nil : setCover(task, nil)
}
