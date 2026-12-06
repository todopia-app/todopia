// Port of apps/android/feature/tasks/src/test/kotlin/com/todopia/feature/tasks/TrashEntriesTest.kt
// (web/src/lib/features/trash/entries.test.ts, M5a spec §7.1, A19, A20, A35): the entries are a pure function of the
// store and a clock.
import Testing
import TPModel
import TPProto
@testable import TPTasks

@MainActor
struct TrashEntriesTests {
    let now = Instants.millis(NOW)
    let inbox = list("inbox", "Inbox")

    func reader(lists: [PbList] = [], tasks: [PbTask] = [], tags: [PbTag] = []) -> MapPlannerReader {
        MapPlannerReader(
            lists: Dictionary(uniqueKeysWithValues: ([inbox] + lists).map { ($0.id, $0) }),
            tasks: Dictionary(uniqueKeysWithValues: tasks.map { ($0.id, $0) }),
            tags: Dictionary(uniqueKeysWithValues: tags.map { ($0.id, $0) })
        )
    }

    func entries(_ r: MapPlannerReader) -> [String: TrashEntry] {
        Dictionary(uniqueKeysWithValues: trashEntries(r, now).map { ($0.root.batch, $0) })
    }

    func t(_ id: String, _ title: String, _ listId: String = "inbox", parent: String = "", status: PbTaskStatus = .todo) -> PbTask {
        task(id, listId, title, id, parent: parent, status: status)
    }

    func left(_ days: Int, _ extra: Int64 = 0) -> Int { daysLeft(now - Int64(days) * DAY_MS - extra, now) }

    @Test func daysLeftCountsWholeDaysUpToTheBoundary() {
        #expect(trashDays == 30)
        #expect(left(0) == 30)
        #expect(left(0, 1000) == 30)
        #expect(left(1) == 29)
        #expect(left(1, 1000) == 29)
        #expect(left(29) == 1)
        #expect(left(29, DAY_MS / 2) == 1)
    }

    @Test func daysLeftIsZeroFromTheThirtiethDayOnAndNeverNegative() {
        #expect(left(30) == 0)
        #expect(left(31) == 0)
        #expect(left(400) == 0)
    }

    @Test func daysLeftNeverExceedsThirtyWhenTheClockIsBehindTheDeletion() {
        #expect(daysLeft(now + 5 * DAY_MS, now) == 30)
    }

    @Test func aListNamesItsSublistsAndTasks() {
        let e = entries(reader(
            lists: [
                gone(list("a", "Alone"), "ba", days: 1),
                gone(list("b", "Busy"), "bb", days: 2),
                gone(list("c", "Parent"), "bc", days: 3),
                gone(list("c1", "Child", parent: "c"), "bc", days: 3),
                gone(list("d", "Both"), "bd", days: 4),
                gone(list("d1", "D1", parent: "d"), "bd", days: 4),
                gone(list("d2", "D2", parent: "d"), "bd", days: 4),
            ],
            tasks: [
                gone(t("b1", "x", "b"), "bb", days: 2),
                gone(t("b2", "x", "b"), "bb", days: 2),
                gone(t("d-t1", "x", "d"), "bd", days: 4),
                gone(t("d-t2", "x", "d1"), "bd", days: 4),
                gone(t("d-t3", "x", "d2"), "bd", days: 4),
            ]
        ))
        func counts(_ b: String) -> String { e[b].map { "\($0.name) \($0.subLists) \($0.subTasks)" } ?? "-" }
        #expect(counts("ba") == "Alone 0 0")
        #expect(counts("bb") == "Busy 0 2")
        #expect(counts("bc") == "Parent 1 0")
        #expect(counts("bd") == "Both 2 3")
        #expect(e.values.allSatisfy { $0.root.kind == .list })
    }

    @Test func aTaskCountsItsWholeSubtree() {
        let e = entries(reader(tasks: [
            gone(t("m", "Buy milk"), "bm", days: 1),
            gone(t("p", "Plan"), "bp", days: 2),
            gone(t("p1", "x", parent: "p"), "bp", days: 2),
            gone(t("p2", "x", parent: "p"), "bp", days: 2),
            gone(t("p2a", "x", parent: "p2"), "bp", days: 2),
            gone(t("q", "Solo"), "bq", days: 3),
            gone(t("q1", "x", parent: "q"), "bq", days: 3),
        ]))
        #expect(e["bm"]?.subTasks == 0)
        #expect(e["bp"]?.subTasks == 3)
        #expect(e["bq"]?.subTasks == 1)
        #expect(e["bp"]?.name == "Plan")
    }

    @Test func aTagHasItsNameAndNothingWithIt() {
        let entry = entries(reader(tags: [gone(tagRow("u", "urgent"), "bu", days: 1)]))["bu"]
        #expect(entry?.root.kind == .tag)
        #expect(entry?.root.id == "u")
        #expect(entry?.name == "urgent")
        #expect((entry?.subTasks ?? -1) + (entry?.subLists ?? -1) == 0)
    }

    @Test func anEmptyNameIsEmptyForTheScreenToCallUntitled() {
        let e = entries(reader(
            lists: [gone(list("l", ""), "bl", days: 1)],
            tasks: [gone(t("t", ""), "bt", days: 2), gone(t("t1", "", parent: "t"), "bt", days: 2)],
            tags: [gone(tagRow("g", ""), "bg", days: 3)]
        ))
        #expect(e["bl"]?.name == "")
        #expect(e["bt"]?.name == "")
        #expect(e["bt"]?.subTasks == 1)
        #expect(e["bg"]?.name == "")
        #expect(e["bt"].map(entryTitle) == "Untitled task and 1 subtask")
    }

    @Test func aPendingDeleteHoldsOnlyItsRootSoNoCountIsClaimed() {
        let e = entries(reader(lists: [gone(list("w", "Work"), "bw", days: 0)], tasks: [t("w1", "x", "w")]))
        #expect(e["bw"]?.subTasks == 0)
    }

    @Test func aNoteRootAndAWontDoRootAreMarkedAndNothingElseIs() {
        let e = entries(reader(
            lists: [gone(list("l", "Work"), "bl", days: 4)],
            tasks: [
                gone(t("n", "A thought", status: .note), "bn", days: 1),
                gone(t("m", "Buy milk"), "bm", days: 2),
                gone(t("w", "Skipped", status: .wontDo), "bw", days: 3),
                gone(t("d", "Done", status: .done), "bd", days: 5),
            ],
            tags: [gone(tagRow("u", "urgent"), "bu", days: 3)]
        ))
        #expect(Set(e.values.filter(\.note).map(\.root.batch)) == ["bn"])
        #expect(Set(e.values.filter(\.wontDo).map(\.root.batch)) == ["bw"])
    }

    func tagEntry(_ days: Int, _ extra: Int64 = 0) -> TrashEntry? {
        entries(reader(tags: [gone(tagRow("g", "x"), "b", days: days, extraMs: extra)]))["b"]
    }

    @Test func daysAgoAndDaysLeftAreWholeDays() {
        #expect(tagEntry(0, 3_600_000).map { [$0.daysAgo, $0.daysLeft] } == [0, 30])
        #expect(tagEntry(1, 3_600_000).map { [$0.daysAgo, $0.daysLeft] } == [1, 29])
        #expect(tagEntry(3).map { [$0.daysAgo, $0.daysLeft] } == [3, 27])
        #expect(tagEntry(29, 3_600_000).map { [$0.daysAgo, $0.daysLeft] } == [29, 1])
    }

    @Test func anOldEntryHasNoDaysLeft() {
        #expect(tagEntry(30).map { [$0.daysAgo, $0.daysLeft] } == [30, 0])
        #expect(tagEntry(33).map { [$0.daysAgo, $0.daysLeft] } == [33, 0])
    }

    var tree: MapPlannerReader {
        reader(
            lists: [
                gone(list("work", "Work"), "bl", days: 5),
                gone(list("sub", "Sub", parent: "work"), "bl", days: 5),
                gone(list("nameless", ""), "bn", days: 6),
                list("live", "Live"),
            ],
            tasks: [
                gone(t("w1", "x", "work"), "bl", days: 5),
                gone(t("old", "Old", "sub"), "bt", days: 9),
                gone(t("old2", "Older", "nameless"), "bt2", days: 12),
                gone(t("orphan", "Orphan", "vanished"), "bx", days: 1),
                gone(t("r1", "x", "live"), "b2", days: 2),
                gone(t("r2", "x", "live"), "b2", days: 2),
                gone(t("fresh", "Fresh", "live"), "bf", days: 0, extraMs: 1000),
            ]
        )
    }

    @Test func aNestedEntryIsListedAndBlockedByItsContainer() {
        let e = entries(tree)
        #expect(e["bt"]?.blockedBy == BlockedBy(isList: true, name: "Sub"))
        #expect(e["bt2"]?.blockedBy == BlockedBy(isList: true, name: ""))
        #expect(e["bl"]?.blockedBy == nil)
    }

    @Test func aTaskInATrashedParentTaskNamesTheTask() {
        let r = reader(
            lists: [list("l", "L")],
            tasks: [gone(t("parent", "Plan", "l"), "bp", days: 2), gone(t("child", "Step", "l", parent: "parent"), "bc", days: 6)]
        )
        #expect(entries(r)["bc"]?.blockedBy == BlockedBy(isList: false, name: "Plan"))
    }

    @Test func anEntryWhoseContainerIsMissingAndABatchWithTwoRootsAreSkipped() {
        let e = entries(tree)
        #expect(e["bx"] == nil)
        #expect(e["b2"] == nil)
    }

    @Test func newestDeletionFirstWithItsTime() {
        let list = trashEntries(tree, now)
        #expect(list.map(\.root.batch) == ["bf", "bl", "bn", "bt", "bt2"])
        #expect(list.first?.deletedAt == now - 1000)
    }

    @Test func entriesOfEqualTimeSortByBatchNewestFirst() {
        let r = reader(tags: [gone(tagRow("g1", "a"), "b-1", days: 2), gone(tagRow("g2", "b"), "b-2", days: 2)])
        #expect(trashEntries(r, now).map(\.root.batch) == ["b-2", "b-1"])
    }

    @Test func theTextsNameWhatWentAndWhen() {
        let e = entries(tree)
        #expect(e["bl"].map(entryTitle) == "List “Work”, 1 list and 1 task")
        #expect(e["bt"].map(entryMeta) == "Deleted 9 days ago · In “Sub”, which is in the trash")
        #expect(e["bf"].map(entryMeta) == "Deleted today · 30 days left")
    }
}
