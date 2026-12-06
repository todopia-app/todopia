// The picker's search (port of the script of web/src/lib/widgets/cover/CoverPicker.svelte, task cover spec §5.1,
// A16-A22): the editorial grid (the server answers the empty query) at once; typing searches 400 ms after the last
// change with 2+ characters, or at once on the keyboard's Search; a newer search drops an older one's answer; the next
// page loads when the grid's end comes into view, three pages at most. Not user data: a failure is shown, never
// retried by itself. Main thread.
package com.todopia.feature.covers

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.todopia.auth.Photo
import com.todopia.auth.PhotoError
import com.todopia.auth.PhotoResult
import com.todopia.auth.Photos
import com.todopia.core.Faults
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Typing searches this long after the last change (A21: the hourly quota). */
internal const val DEBOUNCE_MS = 400L

/** The server serves pages 1-3 only. */
internal const val MAX_PAGES = 3

/** The fault seam's name for a search that threw (reliability spec §B). */
internal const val SEARCH_AREA = "cover.search"

@Stable
internal class PhotoSearch(private val photos: Photos, private val scope: CoroutineScope) {
    /** The photos the grid shows (every loaded page, each photo once). */
    var results: List<Photo> by mutableStateOf(emptyList())
        private set

    /** The query the grid shows (trimmed). */
    var shown: String by mutableStateOf("")
        private set
    var loading: Boolean by mutableStateOf(false)
        private set
    var error: PhotoError? by mutableStateOf(null)
        private set
    var page: Int by mutableIntStateOf(0)
        private set
    var pages: Int by mutableIntStateOf(0)
        private set

    private var job: Job? = null
    private var typing: Job? = null
    private var seq = 0

    /** Searches [query] (trimmed) from [page]: a page 1 replaces the grid, a later page adds to it. */
    fun search(query: String, page: Int = 1) {
        if (page == 1) typing?.cancel() // a page load leaves a typed search pending
        job?.cancel()
        val n = ++seq
        loading = true
        if (page == 1) error = null
        job = scope.launch {
            // An answer that cannot be read (a client bug, not the network) is reported and shown as a failed search.
            val r = Faults.guard(SEARCH_AREA, {
                PhotoResult.Failure(PhotoError.UPSTREAM)
            }) { photos.search(query, page) }
            if (n != seq) return@launch // a newer search (or page) answered for this one
            loading = false
            when (r) {
                is PhotoResult.Failure -> {
                    error = r.error
                    if (page == 1) results = emptyList()
                }

                is PhotoResult.Ok -> {
                    if (page == 1) {
                        results = r.value.photos
                    } else {
                        val have = results.mapTo(HashSet()) { it.id }
                        results = results + r.value.photos.filter { it.id !in have }
                    }
                    shown = query
                    this@PhotoSearch.page = page
                    pages = minOf(r.value.totalPages, MAX_PAGES)
                }
            }
        }
    }

    /** A search worth sending: the editorial (empty) or 2+ characters, and not the grid's own unless it failed. */
    private fun wanted(q: String) = q.length != 1 && (q != shown || error != null)

    /** The field changed: search after [DEBOUNCE_MS]; back to the grid's own query drops one on its way. */
    fun typed(text: String) {
        typing?.cancel()
        val q = text.trim()
        if (wanted(q)) {
            typing = scope.launch {
                delay(DEBOUNCE_MS)
                search(q)
            }
        } else if (q == shown && loading) {
            job?.cancel()
            seq++
            loading = false
        }
    }

    /** The keyboard's Search: at once (one character searches nothing). */
    fun submit(text: String) {
        val q = text.trim()
        if (q.length != 1) search(q)
    }

    /** The grid's end came into view: the next page, while there is one and nothing is loading or failed. */
    fun more() {
        if (!loading && error == null && page in 1 until pages) search(shown, page + 1)
    }
}
