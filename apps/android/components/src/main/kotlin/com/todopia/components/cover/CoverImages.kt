// The covers' photos on the device (Android spec §4.2: no image library; OkHttp's cache and BitmapFactory): one decoded
// bitmap per rendition URL in a memory LRU, shared by every card, bar, row and strip that shows the same photo (a
// list's cover on fifty cards is one bitmap); a URL loading once however many ask; decoding off the main thread.
package com.todopia.appponents.cover

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import com.todopia.core.Faults
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.withContext

/**
 * The photo loader. [fetch] returns a URL's bytes (the app's: OkHttp with a disk cache, on its own thread) or null on
 * any failure; [decodeContext] decodes them. [cached] is a memory hit, safe on the main thread at any time; [load]
 * suspends until the photo is there (null on a failure, a thrown one reported: a later [load] tries again). A load outlives the composable
 * that asked first: another card waiting for the same URL still gets it.
 */
class CoverImages(
    private val fetch: suspend (String) -> ByteArray?,
    maxBytes: Int = defaultMaxBytes(),
    private val decodeContext: CoroutineContext = Dispatchers.Default
) {
    private val memory = object : LruCache<String, ImageBitmap>(maxBytes.coerceAtLeast(1)) {
        override fun sizeOf(key: String, value: ImageBitmap): Int = value.width * value.height * BYTES_PER_PIXEL
    }
    private val loading = ConcurrentHashMap<String, Deferred<ImageBitmap?>>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    /** The decoded photo of [url] when it is in memory; never waits. */
    fun cached(url: String): ImageBitmap? = memory.get(url)

    /** The photo of [url], fetched and decoded once however many ask at the same time; null when it cannot be had. */
    suspend fun load(url: String): ImageBitmap? {
        memory.get(url)?.let { return it }
        val job = loading.computeIfAbsent(url) { key ->
            scope.async {
                try {
                    // A fetch or decode that throws (bytes the platform's decoder refuses, a stripped class) is
                    // reported and the cover shows its colour (reliability spec §B); a later load tries again.
                    Faults.guard(AREA, { null }) {
                        val bytes = fetch(key) ?: return@async null
                        withContext(decodeContext) { decode(bytes) }?.also { memory.put(key, it) }
                    }
                } finally {
                    loading.remove(key)
                }
            }
        }
        return job.await()
    }

    /** Puts a decoded photo in memory (previews and tests draw without a network). */
    fun put(url: String, image: ImageBitmap) {
        memory.put(url, image)
    }

    companion object {
        /** The fault seam's name for a photo that could not be loaded. */
        const val AREA = "cover.load"
        private const val BYTES_PER_PIXEL = 4
        private const val HEAP_SHARE = 8
        private const val MAX_BYTES = 32 * 1024 * 1024

        /** An eighth of the heap, at most 32 MB (a 480 px card rendition is about 0.6 MB). */
        fun defaultMaxBytes(): Int = minOf(MAX_BYTES.toLong(), Runtime.getRuntime().maxMemory() / HEAP_SHARE).toInt()

        /** A rendition's bytes as a bitmap, uploaded to the GPU ahead of its first draw; null when they are no image. */
        fun decode(bytes: ByteArray): ImageBitmap? {
            val options = BitmapFactory.Options().apply { inPreferredConfig = Bitmap.Config.ARGB_8888 }
            val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options) ?: return null
            bitmap.prepareToDraw()
            return bitmap.asImageBitmap()
        }
    }
}

/** The app's photo loader; null (previews, tests that do not care) paints each cover's colour only. */
val LocalCoverImages = staticCompositionLocalOf<CoverImages?> { null }
