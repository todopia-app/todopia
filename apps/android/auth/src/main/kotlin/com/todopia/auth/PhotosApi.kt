// Port of web/src/lib/sync/photos.ts (task cover spec §7, A19-A22): the client of the server's Unsplash proxy
// (server/internal/api/coverapi) for a native client — search for the cover picker and the download trigger sent once a
// photo is chosen. The Unsplash key never leaves the server. A search is not user data: it may fail and the picker says
// why; nothing that changes a task or a list waits on either call.
package com.todopia.auth

import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import okhttp3.CookieJar
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

/** Why a photo call failed (the web's `PhotoError`). */
enum class PhotoError { NOT_CONFIGURED, UNAVAILABLE, RATE_LIMITED, UPSTREAM, UNAUTHENTICATED, NETWORK, BAD_REQUEST }

/** A photo call's outcome; never an exception (a cancelled coroutine still throws `CancellationException`). */
sealed interface PhotoResult<out T> {
    data class Ok<T>(val value: T) : PhotoResult<T>

    /** [retryAfter]: whole seconds of a 429 / 503 `Retry-After`, when the server sent one. */
    data class Failure(val error: PhotoError, val retryAfter: Int? = null) : PhotoResult<Nothing>
}

/** One search result: [raw] is the photo's `urls.raw` (what a cover stores as `ref`), [color] `#rrggbb`. */
data class Photo(
    val id: String,
    val raw: String,
    val color: String,
    val width: Int,
    val height: Int,
    val alt: String,
    val authorName: String,
    val authorUsername: String,
    val downloadLocation: String
)

/** A page of results; the server serves pages 1-3 only. */
data class PhotoPage(val photos: List<Photo>, val totalPages: Int)

/** The cover proxy, as the picker uses it (tests fake it). */
interface Photos {
    /** [query] empty = the editorial grid (the server's `nature`); [page] 1-3. */
    suspend fun search(query: String, page: Int): PhotoResult<PhotoPage>

    /** Unsplash's download trigger (A22): the server answers 202 and calls Unsplash with its key. */
    suspend fun use(photo: Photo): PhotoResult<Unit>
}

/**
 * The proxy at `<baseUrl>/api/covers/unsplash` with the session's bearer [token] (ADR 0044: a bearer request skips the
 * POST's Origin check). Like [AuthApi]: `X-TP-Client: native`, no cookies, no redirects, no `Origin`. A missing or
 * unsafe token is [PhotoError.UNAUTHENTICATED] without a request.
 */
class PhotosApi(baseUrl: String, client: OkHttpClient, private val token: () -> String?) : Photos {
    private val base: String = baseUrl.trim().trimEnd('/')

    private val http: OkHttpClient = client.newBuilder()
        .cookieJar(CookieJar.NO_COOKIES)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    init {
        "$base/".toHttpUrl() // fails fast on a malformed base URL
    }

    override suspend fun search(query: String, page: Int): PhotoResult<PhotoPage> {
        val url = "$base/api/covers/unsplash/search".toHttpUrl().newBuilder()
            .addQueryParameter("q", query)
            .addQueryParameter("page", page.toString())
            .build()
        val builder = authorized(Request.Builder().url(url).get()) ?: return unauthenticated()
        val raw = send(builder) ?: return PhotoResult.Failure(PhotoError.NETWORK)
        if (raw.status !in OK) return failure(raw)
        return try {
            val body = json.decodeFromString<PageDto>(raw.body)
            PhotoResult.Ok(PhotoPage(body.photos.map { it.photo() }, body.totalPages))
        } catch (_: SerializationException) {
            PhotoResult.Failure(PhotoError.UPSTREAM) // a 2xx the client cannot read is not a success
        } catch (_: IllegalArgumentException) {
            PhotoResult.Failure(PhotoError.UPSTREAM)
        }
    }

    override suspend fun use(photo: Photo): PhotoResult<Unit> {
        val body = buildJsonObject {
            put("photo_id", photo.id)
            put("download_location", photo.downloadLocation)
        }.toString().toRequestBody(JSON_TYPE)
        val builder = authorized(Request.Builder().url("$base/api/covers/unsplash/use".toHttpUrl()).post(body))
            ?: return unauthenticated()
        val raw = send(builder) ?: return PhotoResult.Failure(PhotoError.NETWORK)
        return if (raw.status in OK) PhotoResult.Ok(Unit) else failure(raw)
    }

    private fun unauthenticated() = PhotoResult.Failure(PhotoError.UNAUTHENTICATED)

    private fun authorized(builder: Request.Builder): Request.Builder? {
        val t = token()
        if (t.isNullOrEmpty() ||
            !t.all { it in 'A'..'Z' || it in 'a'..'z' || it in '0'..'9' || it == '-' || it == '_' }
        ) {
            return null
        }
        return builder
            .header("X-TP-Client", "native")
            .header("Accept", "application/json")
            .header("Authorization", "Bearer $t")
    }

    private suspend fun send(builder: Request.Builder): Raw? = try {
        val response = http.newCall(builder.build()).await()
        withContext(Dispatchers.IO) { response.use { Raw(it.code, it.header("Retry-After"), it.body.string()) } }
    } catch (_: IOException) {
        null
    }

    private class Raw(val status: Int, val retryAfter: String?, val body: String)

    /** The web's `failure`: 400 / 403 bad request, 401, 429, 502, 503 (`not_configured` or unavailable), else unavailable. */
    private fun failure(raw: Raw): PhotoResult.Failure {
        val retryAfter = raw.retryAfter?.trim()?.takeIf { it.isNotEmpty() && it.all { c -> c in '0'..'9' } }
            ?.toIntOrNull()
        return when (raw.status) {
            400, 403 -> PhotoResult.Failure(PhotoError.BAD_REQUEST)

            401 -> PhotoResult.Failure(PhotoError.UNAUTHENTICATED)

            429 -> PhotoResult.Failure(PhotoError.RATE_LIMITED, retryAfter)

            502 -> PhotoResult.Failure(PhotoError.UPSTREAM)

            503 -> if (errorCode(raw.body) == "not_configured") {
                PhotoResult.Failure(PhotoError.NOT_CONFIGURED)
            } else {
                PhotoResult.Failure(PhotoError.UNAVAILABLE, retryAfter)
            }

            else -> PhotoResult.Failure(PhotoError.UNAVAILABLE)
        }
    }

    private fun errorCode(body: String): String? = try {
        ((json.parseToJsonElement(body) as? JsonObject)?.get("error") as? JsonPrimitive)?.takeIf {
            it.isString
        }?.contentOrNull
    } catch (_: SerializationException) {
        null
    }

    @Serializable
    private class PhotoDto(
        val id: String,
        val raw: String,
        val color: String = "",
        val width: Int = 0,
        val height: Int = 0,
        val alt: String = "",
        @SerialName("author_name") val authorName: String = "",
        @SerialName("author_username") val authorUsername: String = "",
        @SerialName("download_location") val downloadLocation: String = ""
    ) {
        fun photo() = Photo(id, raw, color, width, height, alt, authorName, authorUsername, downloadLocation)
    }

    @Serializable
    private class PageDto(val photos: List<PhotoDto>, @SerialName("total_pages") val totalPages: Int)

    private companion object {
        val OK = 200..299
        val json = Json { ignoreUnknownKeys = true }
        val JSON_TYPE = "application/json; charset=utf-8".toMediaType()
    }
}
