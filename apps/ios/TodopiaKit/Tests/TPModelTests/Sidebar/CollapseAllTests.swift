// Port of apps/android/model/src/test/kotlin/com/todopia/model/sidebar/CollapseAllTest.kt
// "Collapse all" / "Expand all" on the Tasks screen (owner 2026-11-25): every group and every task with subtasks.
import Testing
@testable import TPModel

struct CollapseAllTests {
    private let r = views(
        lists: [inboxList, mkList("work", "b0"), mkList("sub", "a0", parentId: "work"), mkList("gone", "c0").trashed()],
        tasks: [
            todo("parent", "work", "a0"),
            todo("child", "work", "a0", parent: "parent"),
            done("closed-child", "work", "a1", 1, parent: "closed-parent"),
            done("closed-parent", "work", "a1", 1),
            todo("lonely", "work", "a2"),
            todo("trashed-child", "work", "a3", parent: "lonely").trashed(),
            todo("orphan", "work", "a4", parent: "trashed-parent"),
            todo("trashed-parent", "work", "a5").trashed(),
        ],
        tags: [mkTag("tag1", "home"), mkTag("tag0", "old").trashed()]
    )

    @Test func everyTaskWithALiveSubtaskFoldsThenEveryLiveGroupOfTheGrouping() {
        let parents = ["closed-parent", "parent"]
        #expect(groupKeys(r, .list) == parents + ["inbox", "sub", "work"])
        #expect(groupKeys(r, .priority) == parents + ["p0", "p1", "p2", "p3"])
        #expect(groupKeys(r, .tag) == parents + ["t:tag1", "t:none"])
    }

    @Test func foldingPutsEveryKeyLastInOrderAndKeepsTheOthers() {
        let keys = groupKeys(r, .list)
        let folded = foldGroups(["work", "stale", "parent"], keys, fold: true)
        #expect(folded == ["stale"] + keys)
        #expect(allGroupsCollapsed(folded, keys))
    }

    @Test func openingRemovesEveryKeyAndKeepsTheOthers() {
        let keys = groupKeys(r, .list)
        let opened = foldGroups(["inbox", "stale", "parent", "work", "p2"], keys, fold: false)
        #expect(opened == ["stale", "p2"])
        #expect(!allGroupsCollapsed(opened, keys))
    }

    @Test func oneOpenTaskMeansNotAllCollapsedAndNothingToFoldNeverIs() {
        #expect(!allGroupsCollapsed(["inbox", "sub", "work"], groupKeys(r, .list)))
        #expect(!allGroupsCollapsed(["x"], []))
    }

    @Test func theGroupsAreTheNewestKeysUnderTheCap() {
        let many = (1...maxCollapsed).map { "p\($0)-parent" }
        let keys = many + ["inbox", "work"]
        let view = SidebarView(collapsed: foldGroups([], keys, fold: true))
        guard case let .array(stored)? = view.toMap()["collapsed"] else {
            Issue.record("no collapsed array")
            return
        }
        #expect(stored.count == maxCollapsed)
        #expect(Array(stored.suffix(2)) == [.string("inbox"), .string("work")])
    }
}
