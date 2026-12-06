// The download trigger (task cover spec A22, Unsplash's API guidelines): fire and forget once a photo was set, with one
// retry after 30 s on a failure that may pass (the network, the upstream). In the caller's scope: the app's, which
// outlives the picker's sheet.
package com.todopia.feature.covers

import com.todopia.auth.Photo
import com.todopia.auth.PhotoError
import com.todopia.auth.PhotoResult
import com.todopia.auth.Photos
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** The one retry's wait. */
internal const val RETRY_MS = 30_000L

/** Sends Unsplash's download trigger for [photo]; nothing waits on it. */
fun CoroutineScope.sendDownloadTrigger(photos: Photos, photo: Photo): Job = launch {
    val first = photos.use(photo)
    if (first is PhotoResult.Failure && (first.error == PhotoError.NETWORK || first.error == PhotoError.UPSTREAM)) {
        delay(RETRY_MS)
        photos.use(photo)
    }
}
