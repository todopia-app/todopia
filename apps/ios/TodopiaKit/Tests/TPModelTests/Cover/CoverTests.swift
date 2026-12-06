// Port of apps/android/model/src/test/kotlin/com/todopia/model/cover/CoverTest.kt
// web/src/lib/model/cover.test.ts (renditions, focal clamp, equality, "ownCover / shownCover / listCoverOf") and the
// setCover cases of task.test.ts; the remove / use-list-cover rules of defs.test.ts' "list cover commands".
import Testing
import TPProto
@testable import TPModel

private let raw = "https://images.unsplash.com/photo-1?ixlib=rb-4.1.0&ixid=M3w1"

private func cover(
    source: PbCoverSource = .unsplash,
    ref: String = raw,
    color: String = "#336699",
    focusX: UInt32 = 50,
    focusY: UInt32 = 50,
    photoId: String = "p1",
    authorName: String = "Ada Lovelace",
    authorUsername: String = "ada"
) -> PbTaskCover {
    var c = PbTaskCover()
    c.source = source
    c.ref = ref
    c.color = color
    c.focusX = focusX
    c.focusY = focusY
    c.photoID = photoId
    c.authorName = authorName
    c.authorUsername = authorUsername
    return c
}

private func covered(_ t: PbTask, _ c: PbTaskCover) -> PbTask { with(t) { $0.cover = c } }

struct RenditionTests {
    @Test func keepsTheRawUrlsQueryAndAppendsTheWidthQualityAndFormat() {
        #expect(unsplashRendition(raw, 480) == "https://images.unsplash.com/photo-1?ixlib=rb-4.1.0&ixid=M3w1&w=480&q=60&auto=format")
    }

    @Test func replacesAnExistingWQAndAutoAndStartsTheQueryWhenThereIsNone() {
        #expect(
            unsplashRendition("\(raw)&w=1080&q=80&auto=compress", 200)
                == "https://images.unsplash.com/photo-1?ixlib=rb-4.1.0&ixid=M3w1&w=200&q=60&auto=format"
        )
        #expect(unsplashRendition("https://images.unsplash.com/photo-1", 200) == "https://images.unsplash.com/photo-1?w=200&q=60&auto=format")
        #expect(unsplashRendition("https://images.unsplash.com/photo-1?", 200) == "https://images.unsplash.com/photo-1?w=200&q=60&auto=format")
    }

    @Test func is480PxForACardBarOrRowAnd1080ForTheEditorsStrip() {
        #expect(coverUrl(cover(), .card)?.contains("&w=480&") == true)
        #expect(coverUrl(cover(), .editor)?.contains("&w=1080&") == true)
        #expect(unsplashRendition(raw, CoverSize.tile.width).contains("&w=200&"))
    }

    @Test func isNilForAnUploadAndForAnUnspecifiedSource() {
        #expect(coverUrl(cover(source: .upload, ref: "attachment-id"), .card) == nil)
        #expect(coverUrl(cover(source: .unspecified), .card) == nil)
    }
}

struct FocusAndEqualityTests {
    @Test func clampFocusRoundsToAWholePercentAndClampsABrokenNumberIsTheCentre() {
        #expect([clampFocus(-5.0), clampFocus(0.0), clampFocus(33.6), clampFocus(100.0), clampFocus(101.0)] == [0, 0, 34, 100, 100])
        #expect([clampFocus(Double.nan), clampFocus(Double.infinity)] == [50, 50])
        #expect([clampFocus(-3), clampFocus(250), clampFocus(40)] == [0, 100, 40])
        // Half rounds up, as JavaScript's Math.round; a huge number clamps (the web's order).
        #expect([clampFocus(40.5), clampFocus(-0.5), clampFocus(1e20)] == [41, 0, 100])
    }

    @Test func coversEqualComparesEveryFieldNoneEqualsNoneNeverACover() {
        #expect(coversEqual(nil, nil))
        #expect(!coversEqual(cover(), nil))
        #expect(!coversEqual(nil, cover()))
        #expect(coversEqual(cover(), cover()))
        for other in [
            cover(source: .upload),
            cover(ref: "\(raw)&x"),
            cover(color: "#000000"),
            cover(focusX: 40),
            cover(focusY: 40),
            cover(photoId: "p2"),
            cover(authorName: "Grace"),
            cover(authorUsername: "grace"),
        ] {
            #expect(!coversEqual(cover(), other), "\(other)")
        }
    }
}

struct SetCoverTests {
    @Test func setCoverMasksOnlyCoverAndNilRemovesIt() {
        let c = cover(photoId: "p1")
        let m = setCover(tk("t1"), c)
        #expect(m.op == .update)
        #expect(m.paths == ["cover"])
        #expect(m.task.cover == c)
        let none = setCover(covered(tk("t1"), c), nil)
        #expect(none.paths == ["cover"])
        #expect(!none.task.hasCover)
    }

    @Test func removeCoverIsNilWithoutOneAndClearsAnOwnCoverUnderAListWithout() throws {
        let r = reader()
        #expect(removeCover(tk("t1"), r) == nil)
        let m = try #require(removeCover(covered(tk("t1"), cover()), r))
        #expect(m.paths == ["cover"])
        #expect(!m.task.hasCover)
    }

    @Test func aNoneCoverIsNeverDrawn() {
        #expect(coverUrl(noneCover, .card) == nil)
        #expect(coverUrl(noneCover, .editor) == nil)
        var none = PbTaskCover()
        none.source = .none
        #expect(noneCover == none)
    }
}

struct ShownCoverTests {
    private let own = cover(photoId: "own")
    private let listCover = cover(photoId: "list")
    private var coveredList: PbList { with(lst("l1")) { $0.cover = listCover } }
    private let bare = lst("l2")
    private var r: MapPlannerReader { reader(lists: [coveredList, bare]) }

    @Test func ownCoverIsTheTasksPhotoOrUploadNeverNoneOrAbsent() {
        #expect(ownCover(covered(tk("a"), own)) == own)
        let upload = cover(source: .upload, ref: "att")
        #expect(ownCover(covered(tk("a"), upload)) == upload)
        #expect(ownCover(covered(tk("a"), noneCover)) == nil)
        #expect(ownCover(tk("a")) == nil)
    }

    @Test func ownWinsNoneHidesTheListsAbsentFallsBackToTheLists() {
        #expect(shownCover(covered(tk("a"), own), coveredList) == own)
        #expect(shownCover(covered(tk("a"), noneCover), coveredList) == nil)
        #expect(shownCover(tk("a"), coveredList) == listCover)
        #expect(shownCover(tk("a"), bare) == nil)
        #expect(shownCover(tk("a"), nil as PbList?) == nil)
        #expect(shownCover(covered(tk("a"), noneCover), bare) == nil)
    }

    @Test func noInheritanceBetweenNestedLists() {
        let child = lst("c", parent: "l1")
        let nested = reader(lists: [coveredList, child])
        #expect(shownCover(tk("a", list: "c"), nested) == nil)
        #expect(shownCover(tk("a", list: "l1"), nested) == listCover)
    }

    @Test func listCoverOfReadsTheTasksList() {
        #expect(listCoverOf(tk("a", list: "l1"), r) == listCover)
        #expect(listCoverOf(tk("a", list: "zz"), r) == nil)
    }

    @Test func removeCoverUnderAListCoverWritesNoneAndIsNilWhereNothingShows() throws {
        let m = try #require(removeCover(covered(tk("own"), own), r))
        #expect(m.paths == ["cover"])
        #expect(m.task.cover == noneCover)
        #expect(removeCover(tk("inh"), r)?.task.cover == noneCover)
        #expect(removeCover(covered(tk("hid"), noneCover), r) == nil)
        #expect(removeCover(tk("bare", list: "l2"), r) == nil)
        let cleared = try #require(removeCover(covered(tk("own2", list: "l2"), own), r))
        #expect(cleared.paths == ["cover"])
        #expect(!cleared.task.hasCover)
    }

    @Test func useListCoverClearsAnOwnOrNoneCoverUnderAListCover() throws {
        #expect(!(try #require(useListCover(covered(tk("own"), own), r))).task.hasCover)
        #expect(useListCover(covered(tk("hid"), noneCover), r)?.paths == ["cover"])
        #expect(useListCover(tk("inh"), r) == nil)
        #expect(useListCover(covered(tk("o2", list: "l2"), own), r) == nil)
    }

    @Test func setListCoverIsOneMaskedUpdateNilForAnEqualOrNoneCoverAndRemoveNeedsOne() throws {
        let m = try #require(setListCoverMutation(r, "l2", listCover))
        #expect(m.op == .update)
        #expect(m.paths == ["cover"])
        #expect(m.list.cover == listCover)
        #expect(setListCoverMutation(r, "l2", noneCover) == nil)
        #expect(setListCoverMutation(r, "l1", listCover) == nil)
        #expect(setListCoverMutation(r, "gone", listCover) == nil)
        #expect(removeListCoverMutation(r, "l2") == nil)
        let removed = try #require(removeListCoverMutation(r, "l1"))
        #expect(removed.paths == ["cover"])
        #expect(!removed.list.hasCover)
    }
}

struct CoverCreditTests {
    @Test func linksTheProfileAndUnsplashWithTheUtmParameters() {
        let c = unsplashCredit("Ada Lovelace", "ada")
        #expect(c.name == "Ada Lovelace")
        #expect(c.profile == "https://unsplash.com/@ada?utm_source=todopia&utm_medium=referral")
        #expect(c.unsplash == "https://unsplash.com/?utm_source=todopia&utm_medium=referral")
        #expect(unsplashCredit("x", "a b/c").profile == "https://unsplash.com/@a%20b%2Fc?\(unsplashUtm)")
        // encodeURIComponent leaves -_.!~*'() alone and percent-encodes UTF-8.
        #expect(encodeComponent("a-_.!~*'()é") == "a-_.!~*'()%C3%A9")
    }
}
