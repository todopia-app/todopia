// Port of web/src/lib/sync/photos.test.ts: the cover proxy's client, over a mock server.
package com.todopia.auth

import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Before
import org.junit.Test

class PhotosApiTest {
    private val server = MockWebServer()
    private var token: String? = "t".repeat(43)
    private lateinit var api: PhotosApi

    private val photoJson =
        """{"id":"p1","raw":"https://images.unsplash.com/photo-1?ixid=x","color":"#336699","width":4000,""" +
            """"height":3000,"alt":"A lake","author_name":"Ada","author_username":"ada",""" +
            """"download_location":"https://api.unsplash.com/photos/p1/download?ixid=x","extra":1}"""

    @Before
    fun setUp() {
        server.start()
        api = PhotosApi(server.url("/").toString(), OkHttpClient()) { token }
    }

    @After
    fun tearDown() {
        server.close()
    }

    private fun reply(status: Int, body: String = "", vararg headers: Pair<String, String>) {
        val builder = MockResponse.Builder().code(status).body(body)
        for ((name, value) in headers) builder.addHeader(name, value)
        server.enqueue(builder.build())
    }

    @Test
    fun searchSendsTheQueryAndPageWithTheBearerAndReadsThePage() = runBlocking {
        reply(200, """{"photos":[$photoJson],"total_pages":7}""")
        val r = api.search("blue lake", 2)
        val req = server.takeRequest()
        assertEquals("/api/covers/unsplash/search?q=blue%20lake&page=2", req.target)
        assertEquals("Bearer ${token!!}", req.headers["Authorization"])
        assertEquals("native", req.headers["X-TP-Client"])
        assertNull(req.headers["Origin"])
        val page = assertIs<PhotoResult.Ok<PhotoPage>>(r).value
        assertEquals(7, page.totalPages)
        assertEquals(
            Photo(
                "p1", "https://images.unsplash.com/photo-1?ixid=x", "#336699", 4000, 3000, "A lake", "Ada", "ada",
                "https://api.unsplash.com/photos/p1/download?ixid=x"
            ),
            page.photos.single()
        )
    }

    @Test
    fun useSendsExactlyThePhotoIdAndDownloadLocation() = runBlocking {
        reply(202)
        val photo = Photo("p1", "r", "#000000", 1, 1, "", "Ada", "ada", "https://api.unsplash.com/photos/p1/download")
        assertEquals(PhotoResult.Ok(Unit), api.use(photo))
        val req = server.takeRequest()
        assertEquals("POST", req.method)
        assertEquals("/api/covers/unsplash/use", req.target)
        assertEquals(
            """{"photo_id":"p1","download_location":"https://api.unsplash.com/photos/p1/download"}""",
            req.body?.utf8()
        )
    }

    @Test
    fun failuresMapAsTheWebsClient() = runBlocking {
        fun failure(r: PhotoResult<*>) = assertIs<PhotoResult.Failure>(r)
        reply(400, """{"error":"bad_query"}""")
        assertEquals(PhotoError.BAD_REQUEST, failure(api.search("x", 1)).error)
        reply(401, """{"error":"unauthenticated"}""")
        assertEquals(PhotoError.UNAUTHENTICATED, failure(api.search("x", 1)).error)
        reply(429, """{"error":"rate_limited"}""", "Retry-After" to "12")
        assertEquals(PhotoResult.Failure(PhotoError.RATE_LIMITED, 12), failure(api.search("x", 1)))
        reply(502, """{"error":"upstream"}""")
        assertEquals(PhotoError.UPSTREAM, failure(api.search("x", 1)).error)
        reply(503, """{"error":"not_configured"}""")
        assertEquals(PhotoError.NOT_CONFIGURED, failure(api.search("x", 1)).error)
        reply(503, """{"error":"unavailable"}""", "Retry-After" to "60")
        assertEquals(PhotoResult.Failure(PhotoError.UNAVAILABLE, 60), failure(api.search("x", 1)))
        reply(503, "<html>")
        assertEquals(PhotoError.UNAVAILABLE, failure(api.search("x", 1)).error)
        reply(200, """{"photos":null}""")
        assertEquals(PhotoError.UPSTREAM, failure(api.search("x", 1)).error)
    }

    @Test
    fun noTokenSendsNothingAndADeadServerIsANetworkFailure() = runBlocking {
        token = null
        assertEquals(PhotoResult.Failure(PhotoError.UNAUTHENTICATED), api.search("", 1))
        assertEquals(0, server.requestCount)
        token = "t".repeat(43)
        server.close()
        assertEquals(PhotoResult.Failure(PhotoError.NETWORK), api.search("", 1))
    }
}
