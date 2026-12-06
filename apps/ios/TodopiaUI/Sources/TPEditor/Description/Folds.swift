// Port of apps/android/feature/editor/src/main/kotlin/com/todopia/feature/editor/description/Folds.kt and
// HeadingFolds.kt (web model/heading-folds.ts, heading-fold-store.ts): which headings fold, how a heading is named on
// the device, which blocks a set of folds hides, and the device's folds per task. A fold is a view: no command, nothing
// synced, the Markdown unchanged. Pure, but for `DeviceHeadingFolds` (the device's defaults).
import Foundation

extension MdBlock {
    /// The level a block folds at: a heading of level 1–3 (the web editor's headings), else 0.
    nonisolated var foldLevel: Int {
        if case let .heading(level, _, _) = self, (1...3).contains(level) { return level }
        return 0
    }
}

/// The text of `spans` as the web editor's `textContent` reads it: text and link text, no attachment names.
nonisolated func spanText(_ spans: [MdSpan]) -> String {
    var out = ""
    func add(_ s: MdSpan) {
        switch s {
        case let .text(t): out += t.text
        case let .link(_, children): children.forEach(add)
        case .attachment: break
        }
    }
    spans.forEach(add)
    return out
}

/// The fold key of each heading (level, text), in document order: `level|n|text`, `n` counting the earlier headings of
/// the same level and text. Text added above a folded heading keeps it folded; renaming it unfolds it.
nonisolated func foldKeys(_ headings: [(level: Int, text: String)]) -> [String] {
    var seen: [String: Int] = [:]
    return headings.map { h in
        let id = "\(h.level)|\(h.text)"
        let n = seen[id] ?? 0
        seen[id] = n + 1
        return "\(h.level)|\(n)|\(h.text)"
    }
}

/// Which blocks the folds hide: `levels` are the blocks' fold levels (0 = not a heading), `folded` whether each is a
/// folded heading. A folded heading hides what follows up to the next heading of its level or higher; a hidden heading
/// stays hidden whatever its own fold.
nonisolated func hiddenBlocks(_ levels: [Int], _ folded: [Bool]) -> [Bool] {
    var hiding = 0
    return levels.enumerated().map { i, level in
        if hiding > 0 && level > 0 && level <= hiding { hiding = 0 }
        let hidden = hiding > 0
        if hiding == 0 && level > 0 && folded[i] { hiding = level }
        return hidden
    }
}

/// The fold key of every block that is a foldable heading, nil for the others.
nonisolated func foldKeysOf(_ blocks: [MdBlock]) -> [String?] {
    let headings: [(level: Int, text: String)] = blocks.compactMap { b in
        guard b.foldLevel > 0, case let .heading(_, spans, _) = b else { return nil }
        return (b.foldLevel, spanText(spans))
    }
    var keys = foldKeys(headings).makeIterator()
    return blocks.map { $0.foldLevel > 0 ? keys.next() : nil }
}

/// Whether block `i`, a heading, has something under it to fold.
nonisolated func foldsSomething(_ blocks: [MdBlock], _ i: Int) -> Bool {
    guard i + 1 < blocks.count else { return false }
    let next = blocks[i + 1]
    return next.foldLevel == 0 || next.foldLevel > blocks[i].foldLevel
}

/// How many tasks keep folds on the device; the least recently folded go first.
public nonisolated let maxFoldedTasks = 200

/// This device's folded headings of descriptions, per task (the fold keys of the folded headings, `foldKeys`). The
/// shell may keep them across launches; without it they last while the object does.
@MainActor
public protocol HeadingFolds: AnyObject {
    func folds(of taskId: String) -> [String]
    func setFolds(_ keys: [String], of taskId: String)
}

/// Folds kept in memory (tests, previews, a shell without storage): least recently changed first.
@MainActor
public final class MemoryHeadingFolds: HeadingFolds {
    public private(set) var all: [(taskId: String, keys: [String])] = []

    public init() {}

    public func folds(of taskId: String) -> [String] { all.first { $0.taskId == taskId }?.keys ?? [] }

    public func setFolds(_ keys: [String], of taskId: String) { all = withHeadingFolds(all, taskId, keys) }
}

/// `m` (least recently changed first) with `taskId`'s folds set to `keys` (none removes it), at most `maxFoldedTasks`.
public nonisolated func withHeadingFolds(
    _ m: [(taskId: String, keys: [String])], _ taskId: String, _ keys: [String]
) -> [(taskId: String, keys: [String])] {
    var out = m.filter { $0.taskId != taskId }
    if !keys.isEmpty { out.append((taskId, keys)) }
    if out.count > maxFoldedTasks { out.removeFirst(out.count - maxFoldedTasks) }
    return out
}

/// Folds kept in the device's defaults (the web's `heading-fold-store.ts`, a device's localStorage), least recently
/// changed first, at most `maxFoldedTasks`: what the editor uses when its host gives it no store, so a fold outlasts the
/// sheet.
@MainActor
public final class DeviceHeadingFolds: HeadingFolds {
    public static let shared = DeviceHeadingFolds(defaults: .standard)
    private let defaults: UserDefaults
    private let key = "todopia.headingFolds.v1"

    public init(defaults: UserDefaults) { self.defaults = defaults }

    private var all: [(taskId: String, keys: [String])] {
        (defaults.array(forKey: key) as? [[String]] ?? []).compactMap { row in
            row.first.map { ($0, Array(row.dropFirst())) }
        }
    }

    public func folds(of taskId: String) -> [String] { all.first { $0.taskId == taskId }?.keys ?? [] }

    public func setFolds(_ keys: [String], of taskId: String) {
        defaults.set(withHeadingFolds(all, taskId, keys).map { [$0.taskId] + $0.keys }, forKey: key)
    }
}
