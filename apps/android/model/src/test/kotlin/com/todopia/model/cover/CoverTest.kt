package com.todopia.model.cover

import com.todopia.model.list.removeListCoverMutation
import com.todopia.model.list.setListCoverMutation
import com.todopia.model.lst
import com.todopia.model.mutation.paths
import com.todopia.model.reader
import com.todopia.model.tk
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.CoverSource
import todopia.sync.v1.Op
import todopia.sync.v1.TaskCover

// Port of web/src/lib/model/cover.test.ts (renditions, focal clamp, equality, "ownCover / shownCover / listCoverOf") and
// the setCover cases of task.test.ts; the remove / use-list-cover rules of defs.test.ts' "list cover commands".
private const val RAW = "https://images.unsplash.com/photo-1?ixlib=rb-4.1.0&ixid=M3w1"

private fun cover(
    source: CoverSource = CoverSource.COVER_SOURCE_UNSPLASH,
    ref: String = RAW,
    color: String = "#336699",
    focusX: Int = 50,
    focusY: Int = 50,
    photoId: String = "p1",
    authorName: String = "Ada Lovelace",
    authorUsername: String = "ada"
) = TaskCover(source, ref, color, focusX, focusY, photoId, authorName, authorUsername)

class RenditionTest {
    @Test
    fun keepsTheRawUrlsQueryAndAppendsTheWidthQualityAndFormat() {
        assertEquals(
            "https://images.unsplash.com/photo-1?ixlib=rb-4.1.0&ixid=M3w1&w=480&q=60&auto=format",
            unsplashRendition(RAW, 480)
        )
    }

    @Test
    fun replacesAnExistingWQAndAutoAndStartsTheQueryWhenThereIsNone() {
        assertEquals(
            "https://images.unsplash.com/photo-1?ixlib=rb-4.1.0&ixid=M3w1&w=200&q=60&auto=format",
            unsplashRendition("$RAW&w=1080&q=80&auto=compress", 200)
        )
        assertEquals(
            "https://images.unsplash.com/photo-1?w=200&q=60&auto=format",
            unsplashRendition("https://images.unsplash.com/photo-1", 200)
        )
        assertEquals(
            "https://images.unsplash.com/photo-1?w=200&q=60&auto=format",
            unsplashRendition("https://images.unsplash.com/photo-1?", 200)
        )
    }

    @Test
    fun is480PxForACardBarOrRowAnd1080ForTheEditorsStrip() {
        assertTrue("&w=480&" in coverUrl(cover(), CoverSize.CARD)!!)
        assertTrue("&w=1080&" in coverUrl(cover(), CoverSize.EDITOR)!!)
        assertTrue("&w=200&" in unsplashRendition(RAW, CoverSize.TILE.width))
    }

    @Test
    fun isNullForAnUploadAndForAnUnspecifiedSource() {
        assertNull(coverUrl(cover(source = CoverSource.COVER_SOURCE_UPLOAD, ref = "attachment-id"), CoverSize.CARD))
        assertNull(coverUrl(cover(source = CoverSource.COVER_SOURCE_UNSPECIFIED), CoverSize.CARD))
    }
}

class FocusAndEqualityTest {
    @Test
    fun clampFocusRoundsToAWholePercentAndClampsABrokenNumberIsTheCentre() {
        assertEquals(
            listOf(0, 0, 34, 100, 100),
            listOf(clampFocus(-5.0), clampFocus(0.0), clampFocus(33.6), clampFocus(100.0), clampFocus(101.0))
        )
        assertEquals(listOf(50, 50), listOf(clampFocus(Double.NaN), clampFocus(Double.POSITIVE_INFINITY)))
        assertEquals(listOf(0, 100, 40), listOf(clampFocus(-3), clampFocus(250), clampFocus(40)))
    }

    @Test
    fun coversEqualComparesEveryFieldNoneEqualsNoneNeverACover() {
        assertTrue(coversEqual(null, null))
        assertFalse(coversEqual(cover(), null))
        assertFalse(coversEqual(null, cover()))
        assertTrue(coversEqual(cover(), cover()))
        for (other in listOf(
            cover(source = CoverSource.COVER_SOURCE_UPLOAD),
            cover(ref = "$RAW&x"),
            cover(color = "#000000"),
            cover(focusX = 40),
            cover(focusY = 40),
            cover(photoId = "p2"),
            cover(authorName = "Grace"),
            cover(authorUsername = "grace")
        )) {
            assertFalse(coversEqual(cover(), other), other.toString())
        }
    }
}

class SetCoverTest {
    @Test
    fun setCoverMasksOnlyCoverAndNullRemovesIt() {
        val c = cover(photoId = "p1")
        val m = setCover(tk("t1"), c)
        assertEquals(Op.OP_UPDATE, m.op)
        assertEquals(listOf("cover"), m.paths)
        assertEquals(c, m.task?.cover)
        val none = setCover(tk("t1").copy(cover = c), null)
        assertEquals(listOf("cover"), none.paths)
        assertNull(none.task?.cover)
    }

    @Test
    fun removeCoverIsNullWithoutOneAndClearsAnOwnCoverUnderAListWithout() {
        val r = reader()
        assertNull(removeCover(tk("t1"), r))
        val m = removeCover(tk("t1").copy(cover = cover()), r)
        assertEquals(listOf("cover"), m?.paths)
        assertNull(m?.task?.cover)
    }

    @Test
    fun aNoneCoverIsNeverDrawn() {
        assertNull(coverUrl(NONE_COVER, CoverSize.CARD))
        assertNull(coverUrl(NONE_COVER, CoverSize.EDITOR))
        assertEquals(TaskCover(source = CoverSource.COVER_SOURCE_NONE), NONE_COVER)
    }
}

class ShownCoverTest {
    private val own = cover(photoId = "own")
    private val listCover = cover(photoId = "list")
    private val covered = lst("l1").copy(cover = listCover)
    private val bare = lst("l2")
    private val r = reader(lists = listOf(covered, bare))

    @Test
    fun ownCoverIsTheTasksPhotoOrUploadNeverNoneOrAbsent() {
        assertEquals(own, ownCover(tk("a").copy(cover = own)))
        val upload = cover(source = CoverSource.COVER_SOURCE_UPLOAD, ref = "att")
        assertEquals(upload, ownCover(tk("a").copy(cover = upload)))
        assertNull(ownCover(tk("a").copy(cover = NONE_COVER)))
        assertNull(ownCover(tk("a")))
    }

    @Test
    fun ownWinsNoneHidesTheListsAbsentFallsBackToTheLists() {
        assertEquals(own, shownCover(tk("a").copy(cover = own), covered))
        assertNull(shownCover(tk("a").copy(cover = NONE_COVER), covered))
        assertEquals(listCover, shownCover(tk("a"), covered))
        assertNull(shownCover(tk("a"), bare))
        assertNull(shownCover(tk("a"), null as todopia.sync.v1.List?))
        assertNull(shownCover(tk("a").copy(cover = NONE_COVER), bare))
    }

    @Test
    fun noInheritanceBetweenNestedLists() {
        val child = lst("c", parent = "l1")
        val nested = reader(lists = listOf(covered, child))
        assertNull(shownCover(tk("a", list = "c"), nested))
        assertEquals(listCover, shownCover(tk("a", list = "l1"), nested))
    }

    @Test
    fun listCoverOfReadsTheTasksList() {
        assertEquals(listCover, listCoverOf(tk("a", list = "l1"), r))
        assertNull(listCoverOf(tk("a", list = "zz"), r))
    }

    @Test
    fun removeCoverUnderAListCoverWritesNoneAndIsNullWhereNothingShows() {
        val m = removeCover(tk("own").copy(cover = own), r)
        assertEquals(listOf("cover"), m?.paths)
        assertEquals(NONE_COVER, m?.task?.cover)
        assertEquals(NONE_COVER, removeCover(tk("inh"), r)?.task?.cover)
        assertNull(removeCover(tk("hid").copy(cover = NONE_COVER), r))
        assertNull(removeCover(tk("bare", list = "l2"), r))
        val cleared = removeCover(tk("own2", list = "l2").copy(cover = own), r)
        assertEquals(listOf("cover"), cleared?.paths)
        assertNull(cleared?.task?.cover)
    }

    @Test
    fun useListCoverClearsAnOwnOrNoneCoverUnderAListCover() {
        assertNull(useListCover(tk("own").copy(cover = own), r)?.task?.cover)
        assertEquals(listOf("cover"), useListCover(tk("hid").copy(cover = NONE_COVER), r)?.paths)
        assertNull(useListCover(tk("inh"), r))
        assertNull(useListCover(tk("o2", list = "l2").copy(cover = own), r))
    }

    @Test
    fun setListCoverIsOneMaskedUpdateNullForAnEqualOrNoneCoverAndRemoveNeedsOne() {
        val m = setListCoverMutation(r, "l2", listCover)
        assertEquals(Op.OP_UPDATE, m?.op)
        assertEquals(listOf("cover"), m?.paths)
        assertEquals(listCover, m?.list?.cover)
        assertNull(setListCoverMutation(r, "l2", NONE_COVER))
        assertNull(setListCoverMutation(r, "l1", listCover))
        assertNull(setListCoverMutation(r, "gone", listCover))
        assertNull(removeListCoverMutation(r, "l2"))
        val removed = removeListCoverMutation(r, "l1")
        assertEquals(listOf("cover"), removed?.paths)
        assertNull(removed?.list?.cover)
    }
}

class CoverCreditTest {
    @Test
    fun linksTheProfileAndUnsplashWithTheUtmParameters() {
        val c = unsplashCredit("Ada Lovelace", "ada")
        assertEquals("Ada Lovelace", c.name)
        assertEquals("https://unsplash.com/@ada?utm_source=todopia&utm_medium=referral", c.profile)
        assertEquals("https://unsplash.com/?utm_source=todopia&utm_medium=referral", c.unsplash)
        assertEquals("https://unsplash.com/@a%20b%2Fc?$UNSPLASH_UTM", unsplashCredit("x", "a b/c").profile)
    }
}
