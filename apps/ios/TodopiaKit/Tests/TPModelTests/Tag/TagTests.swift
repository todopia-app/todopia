// Port of apps/android/model/src/test/kotlin/com/todopia/model/tag/TagTest.kt
// web/src/lib/model/tag.test.ts and the tag compositions of defs/tag.ts.
import Testing
import TPProto
@testable import TPModel

private let t1 = "01900000-0000-7000-8000-000000000001"
private let g1 = "01900000-0000-7000-8000-000000000002"
private let g2 = "01900000-0000-7000-8000-000000000003"

struct CleanTagNameTests {
    @Test func trimsDropsNulAndRejectsWhitespaceInside() {
        #expect(cleanTagName(" work ") == "work")
        #expect(cleanTagName("wo\u{0}rk") == "work")
        for bad in ["to do", "to\tdo", "", "   ", "\u{0}", "wo\u{85}rk"] { #expect(cleanTagName(bad) == nil, "\(bad)") }
        // U+0085 is space to the server (Go unicode.IsSpace) but not to JS trim() or \s.
        #expect(cleanTagName("\u{85}work\u{85}") == "work")
    }

    @Test func accepts64RunesAndRejects65NotUtf16Units() {
        #expect(tagNameMax == 64)
        #expect(cleanTagName(String(repeating: "a", count: 64)) == String(repeating: "a", count: 64))
        #expect(cleanTagName(String(repeating: "a", count: 65)) == nil)
        let smile = "🙂"
        #expect(cleanTagName(String(repeating: smile, count: 64)) == String(repeating: smile, count: 64))
        #expect(cleanTagName(String(repeating: smile, count: 65)) == nil)
    }
}

struct TagSelectorsTests {
    @Test func findTagByNameFindsALiveTagCaseInsensitivelyAndSkipsTrashedOnes() {
        let e = reader(tags: [tg("g1", name: "work", deleted: true), tg("g2", name: "work"), tg("g3", name: "home")])
        #expect(findTagByName(e, "WORK")?.id == "g2")
        #expect(findTagByName(e, "Home")?.id == "g3")
        #expect(findTagByName(e, "none") == nil)
    }

    @Test func picksTheLowestIdAmongLiveDuplicates() {
        #expect(findTagByName(reader(tags: [tg("g2", name: "Work"), tg("g1", name: "work")]), "work")?.id == "g1")
    }

    private let e = reader(
        tags: [tg("g1", name: "work"), tg("g2", name: "alpha"), tg("g3", name: "gone", deleted: true), tg("g4", name: "work")],
        links: [link("k1", "t1", "g1"), link("k2", "t1", "g2"), link("k3", "t1", "g3"), link("k4", "t1", "missing")]
    )

    @Test func liveTagsIsAlphabeticalThenByIdWithoutTrashedTags() {
        #expect(liveTags(e).map(\.id) == ["g2", "g1", "g4"])
    }

    @Test func liveTagsOfHidesLinksToTrashedOrAbsentTags() {
        #expect(liveTagsOf(e, "t1").map(\.id) == ["g2", "g1"])
        #expect(liveTagsOf(e, "t2").isEmpty)
    }

    @Test func nextTagHueStartsAtBlueAndFollowsTheNewestLiveTagsHue() {
        #expect(nextTagHue(reader()) == .blue)
        let e = reader(tags: [
            tg("g1", color: "green", created: instant(ms: 1)),
            tg("g2", color: "red", created: instant(ms: 2)),
            tg("g3", color: "neutral", deleted: true, created: instant(ms: 3)),
        ])
        #expect(nextTagHue(e) == .orange)
        #expect(nextTagHue(reader(tags: [tg("g", color: "neutral")])) == .blue)
    }

    @Test func aTagWithoutCreatedAtIsTheNewestAnUnknownColourGivesBlue() {
        let e = reader(tags: [tg("g1", color: "red", created: instant(ms: 5)), tg("g2", color: "pink")])
        #expect(nextTagHue(e) == .amber)
        #expect(nextTagHue(reader(tags: [tg("g", color: "")])) == .blue)
    }
}

struct TagBuildersTests {
    @Test func createTagBuildsACreateWithItsOwnIdOrTheGivenOne() {
        let ids = TestIds()
        let m = createTag("work", .red, "a", idGen: ids.gen)
        #expect(m.op == .create)
        #expect(m.entity == .tag)
        #expect(m.clientMutID == "")
        #expect(m.id == "id1")
        #expect(m.tag.id == m.id)
        #expect(m.tag.name == "work")
        #expect(m.tag.color == "red")
        #expect(m.tag.sortKey == "a")
        #expect(m.paths == ["name", "color", "sort_key"])
        #expect(createTag("x", .blue, "a", idGen: ids.gen, id: "g9").id == "g9")
    }

    @Test func renameAndSetColorMaskOneFieldEach() {
        let r = renameTag(tg("g1"), "new")
        #expect(r.op == .update)
        #expect(r.entity == .tag)
        #expect(r.id == "g1")
        #expect(r.paths == ["name"])
        #expect(r.tag.name == "new")
        let c = setTagColor(tg("g1"), .pink)
        #expect(c.paths == ["color"])
        #expect(c.tag.color == "pink")
    }

    @Test func trashIsADeleteWithTheBatchIdLeftForTheRunner() {
        let m = trashTag(tg("g1"))
        #expect(m.op == .delete)
        #expect(m.entity == .tag)
        #expect(m.id == "g1")
        #expect(m.clientMutID == "")
        #expect(m.trashBatchID == "")
    }
}

struct TagCommandsTests {
    private let ids = UuidIds()
    private let e: MapPlannerReader = {
        // The link id of a pair of UUIDs never throws.
        let k = (try? linkId(t1, g1)) ?? "k"
        return reader(
            tk(t1),
            tags: [tg(g1, name: "work", key: "a"), tg(g2, name: "home", key: "b"), tg("gone", name: "old", deleted: true)],
            links: [link(k, t1, g1)]
        )
    }()

    @Test func addByTagLinksOnlyALiveTagNotAlreadyLinked() throws {
        #expect(try addTagMutations(e, t1, g2)?.map(\.op) == [.create])
        #expect(try addTagMutations(e, t1, g1) == nil)
        #expect(try addTagMutations(e, t1, "gone") == nil)
        #expect(try addTagMutations(e, "nope", g2) == nil)
    }

    @Test func addByNameReusesALiveTagAnyCase() throws {
        let ms = try #require(try addTagByNameMutations(e, t1, "HOME", idGen: ids.gen))
        #expect(ms.count == 1)
        #expect(ms[0].entity == .taskTag)
        #expect(ms[0].taskTag.tagID == g2)
        #expect(try addTagByNameMutations(e, t1, "WORK", idGen: ids.gen) == nil)
    }

    @Test func addByNameCreatesANewTagAndItsLinkInOneStep() throws {
        let ms = try #require(try addTagByNameMutations(e, t1, " fresh ", idGen: ids.gen))
        #expect(ms.map(\.entity) == [.tag, .taskTag])
        #expect(ms[0].id == "00000000-0000-7000-8000-000000000001")
        #expect(ms[0].tag.name == "fresh")
        #expect(ms[0].tag.sortKey > "b")
        #expect(ms[1].taskTag.tagID == "00000000-0000-7000-8000-000000000001")
        #expect(try addTagByNameMutations(e, t1, "two words", idGen: ids.gen) == nil)
    }

    @Test func removePurgesTheLink() throws {
        let ms = try #require(removeTagMutations(e, t1, g1))
        #expect(ms.map(\.op) == [.purge])
        #expect(removeTagMutations(e, t1, g2) == nil)
    }

    @Test func retagMovesBetweenTagsAndHandlesNoTagsAndGoneTargets() throws {
        let moved = try #require(try retagMutations(e, t1, from: g1, to: g2))
        #expect(moved.map(\.op) == [.purge, .create])
        #expect(try retagMutations(e, t1, from: nil, to: g1) == [])
        #expect(try retagMutations(e, t1, from: nil, to: g2)?.map(\.op) == [.create])
        #expect(try retagMutations(e, t1, from: g1, to: nil)?.map(\.op) == [.purge])
        #expect(try retagMutations(e, t1, from: g1, to: "gone") == nil)
        #expect(try retagMutations(e, "nope", from: g1, to: g2) == nil)
    }

    @Test func noTagsKeepsLinksToTrashedTagsForARestore() throws {
        let e2 = reader(
            tk(t1),
            tags: [tg(g1, name: "work"), tg("gone", name: "old", deleted: true)],
            links: [link("k1", t1, g1), link("k2", t1, "gone")]
        )
        #expect(try retagMutations(e2, t1, from: nil, to: nil)?.map(\.id) == ["k1"])
    }

    @Test func renameIsUniqueAmongLiveTagsCaseInsensitively() {
        #expect(renamedTagName(e, g1, "HOME") == nil)
        #expect(renamedTagName(e, g1, "work") == nil)
        #expect(renamedTagName(e, g1, "a b") == nil)
        #expect(renamedTagName(e, g1, "old") == "old")
        #expect(renameTagMutation(e, g1, "fresh")?.tag.name == "fresh")
        #expect(renameTagMutation(e, "gone", "fresh") == nil)
    }

    @Test func setColorSkipsTheSameHueAndAGoneTag() {
        #expect(setTagColorMutation(e, g1, .pink)?.tag.color == "pink")
        #expect(setTagColorMutation(e, "gone", .pink) == nil)
    }

    @Test func taggedCountCountsLiveTasksOnly() {
        let e2 = reader(
            tk("a"),
            tk("b", deleted: true),
            tags: [tg(g1)],
            links: [link("k1", "a", g1), link("k2", "b", g1), link("k3", "zz", g1)]
        )
        #expect(taggedCount(e2, g1) == 1)
    }
}
