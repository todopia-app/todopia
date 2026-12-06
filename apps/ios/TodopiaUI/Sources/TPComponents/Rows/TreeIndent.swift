// Port of the indent half of apps/android/components/src/main/kotlin/com/todopia/components/ListRow.kt
// (web/src/lib/widgets/tree-indent.ts): where a list row's chevron and a task row's checkbox start at a tree depth.
import CoreGraphics

/// The tree's indent rules, in points (Android's dp one to one).
public nonisolated enum TreeIndent {
    /// Points per tree level (lists, subtasks) for the first `wideLevels` levels below the top.
    public static let step: CGFloat = 34
    /// Levels below the top that take the full `step`; deeper ones take `deepStep`.
    public static let wideLevels = 3
    public static let deepStep: CGFloat = 16
    /// On a touch screen the indent stops growing after this model depth (owner 2026-11-23): a list ten levels deep did
    /// not leave its "+" and "⋯" on a phone. Deeper rows sit at this depth's indent.
    public static let coarseLevels = 6

    static let gutter: CGFloat = 4
    static let topTaskIndent: CGFloat = 8
    /// A list row's chevron and its colour dot with the gaps around it.
    public static let chevronWidth: CGFloat = 24
    static let dotGapBefore: CGFloat = 8
    public static let dotSize: CGFloat = 10
    static let dotGapAfter: CGFloat = 10
    /// A checkbox's 44 pt target holds its box centred: the box starts this far in.
    static let checkboxOffset: CGFloat = 13

    /// The indent of `levels` steps below the top: `step` each for the first `wideLevels`, then `deepStep`.
    public static func offset(levels: Int) -> CGFloat {
        let n = max(levels, 0)
        return CGFloat(min(n, wideLevels)) * step + CGFloat(max(n - wideLevels, 0)) * deepStep
    }

    /// The tree offset of a row at model `depth` (1 = top level), capped at `coarseLevels`.
    static func depthOffset(_ depth: Int) -> CGFloat { offset(levels: min(depth, coarseLevels) - 1) }

    /// A list or group row's leading padding at `depth` (1 = top level): where its chevron starts.
    public static func list(_ depth: Int) -> CGFloat { gutter + depthOffset(depth) }

    /// Where a list row's name starts at `depth`.
    static func listNameStart(_ depth: Int) -> CGFloat {
        list(depth) + chevronWidth + dotGapBefore + dotSize + dotGapAfter
    }

    /// A task row's box start at `depth` (1 = top level; a list's own tasks are its depth + 1). At depth 2 and deeper
    /// the box starts where the name of the list one level up starts, so a list's tasks read as its children.
    public static func task(_ depth: Int) -> CGFloat {
        depth <= 1 ? topTaskIndent : listNameStart(1) + depthOffset(depth - 1)
    }

    /// A task row's leading space before its 44 pt checkbox target at `depth`.
    public static func taskLead(_ depth: Int) -> CGFloat { max(task(depth) - checkboxOffset, 0) }

    /// From a task row's chevron's centre to its checkbox's box: a list's task's chevron sits under its list's dot.
    public static let chevronToBox: CGFloat = dotSize / 2 + dotGapAfter
}
