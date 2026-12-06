package com.todopia.app.wiring

import java.io.File
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Cache
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request

/**
 * The covers' photo bytes (Android spec §4.2: OkHttp's disk cache, no image library): only `https://images.unsplash.com`
 * (the one host a stored cover may name, `planner/cover`), through a copy of the app's client with a 64 MB cache in
 * `cacheDir/covers` (Unsplash's renditions are long-lived, so a photo seen once is on the disk). Null on any failure;
 * on the IO thread.
 */
class CoverFetch(client: OkHttpClient, cacheDir: File) {
    private val http: OkHttpClient = client.newBuilder()
        .cache(Cache(File(cacheDir, "covers"), CACHE_BYTES))
        .build()

    suspend fun bytes(url: String): ByteArray? {
        val parsed = url.toHttpUrlOrNull() ?: return null
        if (parsed.scheme != "https" || parsed.host != HOST) return null
        return withContext(Dispatchers.IO) {
            try {
                http.newCall(Request.Builder().url(parsed).get().build()).execute().use { r ->
                    val body = r.body
                    if (!r.isSuccessful || body.contentLength() > MAX_BYTES) null else body.bytes()
                }
            } catch (_: IOException) {
                null
            }
        }
    }

    private companion object {
        const val HOST = "images.unsplash.com"
        const val CACHE_BYTES = 64L * 1024 * 1024
        const val MAX_BYTES = 8L * 1024 * 1024
    }
}
