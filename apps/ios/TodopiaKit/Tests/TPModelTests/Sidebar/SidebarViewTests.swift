// Port of apps/android/model/src/test/kotlin/com/todopia/model/sidebar/SidebarViewTest.kt
// web/src/lib/model/sidebar-view.test.ts.
import Testing
@testable import TPModel

private let defaults = SidebarView(groupBy: .list, collapsed: [], hideScheduled: true, width: 320, hidden: false)

private func parse(_ raw: String?) -> SidebarView { parseSidebarView(jsonObject(raw)) }

private func json(_ keys: [String]) -> String { "[" + keys.map { "\"\($0)\"" }.joined(separator: ",") + "]" }

struct SidebarViewTests {
    @Test func returnsDefaultsForNilAndUnparsableInput() {
        #expect(parse(nil) == defaults)
        for raw in ["{", "null", "[]", "\"list\""] { #expect(parse(raw) == defaults, "\(raw)") }
    }

    @Test func fallsBackPerField() {
        #expect(parse(#"{"groupBy":"date"}"#) == defaults)
        #expect(parse(#"{"collapsed":"x"}"#) == defaults)
        #expect(parse(#"{"groupBy":"priority","collapsed":"x"}"#) == with(defaults) { $0.groupBy = .priority })
        #expect(parse(#"{"groupBy":"date","collapsed":["a"]}"#) == with(defaults) { $0.collapsed = ["a"] })
    }

    @Test func readsTheWidthClampedAndRoundedAndHiddenOnlyWhenItIsTrueGarbageFallsBack() {
        #expect(sidebarDefaultWidth == 320)
        #expect(parse(#"{"width":400}"#).width == 400)
        #expect(parse(#"{"width":400.6}"#).width == 401)
        #expect(parse(#"{"width":10}"#).width == sidebarMinWidth)
        #expect(parse(#"{"width":9999}"#).width == sidebarMaxWidth)
        for w in ["\"wide\"", "null", "[]", "{}", "true"] { #expect(parse(#"{"width":\#(w)}"#).width == 320, "\(w)") }
        #expect(parse(#"{"hidden":true}"#).hidden == true)
        for h in ["\"true\"", "1", "null", "false"] { #expect(parse(#"{"hidden":\#(h)}"#).hidden == false, "\(h)") }
    }

    @Test func clampSidebarWidthIsAWholeNumberInRangeTheDefaultForNaNAndInfinity() {
        #expect(clampSidebarWidth(300.4) == 300)
        #expect(clampSidebarWidth(-5.0) == 240)
        #expect(clampSidebarWidth(.infinity) == 320)
        #expect(clampSidebarWidth(.nan) == 320)
    }

    @Test func readsTheThreeGroupings() {
        for g in ["list", "priority", "tag"] { #expect(parse(#"{"groupBy":"\#(g)"}"#).groupBy.stored == g) }
    }

    @Test func keepsIdsItCannotCheckAndEveryCollapseKeyKind() {
        let collapsed = ["0190a000-0000-7000-8000-000000000001", "p3", "t:0190a000-0000-7000-8000-000000000002", "t:none"]
        let raw = #"{"groupBy":"tag","collapsed":\#(json(collapsed))}"#
        #expect(parse(raw) == with(defaults) {
            $0.groupBy = .tag
            $0.collapsed = collapsed
        })
    }

    @Test func keepsAtMost500CollapsedKeysDroppingTheOldestTheFirstStored() {
        #expect(maxCollapsed == 500)
        let many = (0..<600).map { "k\($0)" }
        let read = parse(#"{"collapsed":\#(json(many))}"#)
        #expect(read.collapsed.count == 500)
        #expect(read.collapsed.first == "k100")
        #expect(read.collapsed.last == "k599")
        #expect(with(defaults) { $0.collapsed = many }.toMap()["collapsed"] == .array(many.dropFirst(100).map(StoredValue.string)))
        #expect(with(defaults) { $0.collapsed = ["a", "b"] }.toMap()["collapsed"] == .array([.string("a"), .string("b")]))
    }

    @Test func keepsOnlyStringMembersOfCollapsedWithoutDuplicates() {
        #expect(parse(#"{"collapsed":["a",1,null,"b","a"]}"#) == with(defaults) { $0.collapsed = ["a", "b"] })
    }

    @Test func roundTrips() {
        let v = SidebarView(groupBy: .priority, collapsed: ["l1", "p2"], hideScheduled: false, width: 411, hidden: true)
        #expect(parseSidebarView(v.toMap()) == v)
    }

    @Test func hidesScheduledTasksUnlessTheStoredValueSaysFalse() {
        #expect(parse(#"{"groupBy":"tag"}"#).hideScheduled == true)
        #expect(parse(#"{"hideScheduled":false}"#).hideScheduled == false)
        #expect(parse(#"{"hideScheduled":true}"#).hideScheduled == true)
        for bad in ["\"no\"", "0", "null", "[]"] { #expect(parse(#"{"hideScheduled":\#(bad)}"#).hideScheduled == true, "\(bad)") }
    }

    @Test func buildsTheRowOptionsFromTheViewAndTheSyncedPreferences() {
        let view = SidebarView(groupBy: .tag, collapsed: ["l1", "p2"], hideScheduled: false)
        let o = view.options(hideCompleted: true, hideNotes: true, hideCompletedSubtasks: false, doneOpen: ["l1"])
        #expect(o == SidebarOptions(
            groupBy: .tag,
            collapsed: ["l1", "p2"],
            doneOpen: ["l1"],
            hideScheduled: false,
            hideCompleted: true,
            hideNotes: true,
            hideCompletedSubtasks: false
        ))
    }
}

struct PruneCollapsedTests {
    @Test func dropsUnknownIdsAndKeepsThePriorityGroups() {
        #expect(pruneCollapsed(["a", "gone", "p2", "p0", "p3", "p1"], ["a", "b"]) == ["a", "p2", "p0", "p3", "p1"])
    }

    @Test func keepsTagGroupKeysWhichAreNotListIds() {
        #expect(pruneCollapsed(["t:g1", "t:none", "gone"], []) == ["t:g1", "t:none"])
    }

    @Test func dropsLookalikesOfGroupKeys() {
        #expect(pruneCollapsed(["p4", "p", "P2"], []).isEmpty)
    }
}

struct SidebarHelpersTests {
    @Test func liveTagsAreAlphabeticalByCollationThenByIdTrashedOnesLeftOut() {
        let r = views(
            lists: [mkList("x")],
            tags: [mkTag("g1", "work"), mkTag("g2", "Home"), mkTag("g4", "alpha"), mkTag("g5", "Alpha")]
        )
        #expect(liveTags(r, locale: .init(identifier: "")).map(\.id) == ["g4", "g5", "g2", "g1"])
    }

    @Test func hueOfReadsAStoredColourEmptyAndUnknownOnesAsNeutral() {
        #expect(hueOf("amber") == .amber)
        #expect(hueOf("") == .neutral)
        #expect(hueOf("teal") == .neutral)
    }
}
