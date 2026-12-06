// Port of the search behaviour of web/src/lib/widgets/cover/CoverPicker.browser.test.ts: the editorial grid, the
// debounce, one character searching nothing, the pages (three at most), a stale answer dropped.
package com.todopia.feature.covers

import com.todopia.auth.Photo
import com.todopia.auth.PhotoError
import com.todopia.auth.PhotoPage
import com.todopia.auth.PhotoResult
import com.todopia.auth.Photos
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest

@OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
class PhotoSearchTest {
    @Test
    fun typingSearchesAfterTheDebounceAndOneCharacterSearchesNothing() = runTest {
        val photos = FakePhotos(mapOf("" to listOf(listOf(photo(1))), "lake" to listOf(listOf(photo(2)))))
        val s = PhotoSearch(photos, this)
        s.search("")
        runCurrent()
        assertEquals(listOf(photo(1)), s.results)
        s.typed("l")
        advanceTimeBy(DEBOUNCE_MS + 1)
        s.typed("la")
        s.typed("lake ")
        advanceTimeBy(DEBOUNCE_MS - 1)
        assertEquals(listOf("" to 1), photos.searches)
        advanceTimeBy(2)
        runCurrent()
        assertEquals(listOf("" to 1, "lake" to 1), photos.searches)
        assertEquals(listOf(photo(2)), s.results)
        assertEquals("lake", s.shown)
        s.submit("x")
        runCurrent()
        assertEquals(2, photos.searches.size)
    }

    @Test
    fun theNextPageAddsItsNewPhotosAndThereAreThreePagesAtMost() = runTest {
        val pages = (1..5).map { listOf(photo(it), photo(it + 1)) }
        val photos = FakePhotos(mapOf("" to pages))
        val s = PhotoSearch(photos, this)
        s.search("")
        runCurrent()
        assertEquals(MAX_PAGES, s.pages)
        s.more()
        runCurrent()
        assertEquals(listOf(photo(1), photo(2), photo(3)), s.results)
        s.more()
        runCurrent()
        s.more()
        runCurrent()
        assertEquals(listOf("" to 1, "" to 2, "" to 3), photos.searches)
    }

    @Test
    fun aStaleAnswerIsDroppedAndAFailureIsShown() = runTest {
        val slow = CompletableDeferred<PhotoResult<PhotoPage>>()
        val photos = object : Photos {
            override suspend fun search(query: String, page: Int): PhotoResult<PhotoPage> =
                if (query == "old") slow.await() else PhotoResult.Failure(PhotoError.RATE_LIMITED, 30)

            override suspend fun use(photo: Photo): PhotoResult<Unit> = PhotoResult.Ok(Unit)
        }
        val s = PhotoSearch(photos, this)
        s.search("old")
        runCurrent()
        s.search("new")
        runCurrent()
        assertEquals(PhotoError.RATE_LIMITED, s.error)
        slow.complete(PhotoResult.Ok(PhotoPage(listOf(photo(9)), 1)))
        runCurrent()
        assertEquals(emptyList(), s.results)
        assertEquals(PhotoError.RATE_LIMITED, s.error)
    }

    @Test
    fun theDownloadTriggerRetriesOnceAfterANetworkFailure() = runTest {
        var calls = 0
        val photos = object : Photos {
            override suspend fun search(query: String, page: Int): PhotoResult<PhotoPage> = error("no search")

            override suspend fun use(photo: Photo): PhotoResult<Unit> {
                calls++
                return PhotoResult.Failure(PhotoError.NETWORK)
            }
        }
        sendDownloadTrigger(photos, photo(1))
        runCurrent()
        assertEquals(1, calls)
        advanceTimeBy(RETRY_MS + 1)
        assertEquals(2, calls)
        advanceTimeBy(RETRY_MS * 2)
        assertEquals(2, calls)
    }
}
