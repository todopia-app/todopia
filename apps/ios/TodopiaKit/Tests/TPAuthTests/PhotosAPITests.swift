// Port of apps/android/auth/src/test/kotlin/com/todopia/auth/PhotosApiTest.kt (itself web/src/lib/sync/photos.test.ts):
// the cover proxy's client, over a real local HTTP server.
import Foundation
import Testing
@testable import TPAuth

/// The token the API reads per call; tests change it.
private final class TokenBox: @unchecked Sendable {
    private let lock = NSLock()
    private var value: String?

    init(_ value: String?) { self.value = value }

    var current: String? {
        get { lock.withLock { value } }
        set { lock.withLock { value = newValue } }
    }
}

struct PhotosAPITests {
    let server: LocalHTTPServer
    private let token = TokenBox(String(repeating: "t", count: 43))
    let api: PhotosAPI

    private let photoJSON =
        ##"{"id":"p1","raw":"https://images.unsplash.com/photo-1?ixid=x","color":"#336699","width":4000,"##
            + #""height":3000,"alt":"A lake","author_name":"Ada","author_username":"ada","#
            + #""download_location":"https://api.unsplash.com/photos/p1/download?ixid=x","extra":1}"#

    init() async throws {
        server = try await LocalHTTPServer()
        let token = token
        api = PhotosAPI(baseURL: server.url, transport: URLSessionTransport()) { token.current }
    }

    private func failure<T>(_ r: PhotoResult<T>, sourceLocation: SourceLocation = #_sourceLocation) throws -> PhotoFailure {
        try #require(r.failure, "expected failure, got \(r)", sourceLocation: sourceLocation)
    }

    @Test func searchSendsTheQueryAndPageWithTheBearerAndReadsThePage() async throws {
        server.enqueue(200, #"{"photos":[\#(photoJSON)],"total_pages":7}"#)
        let r = try await api.search(query: "blue lake", page: 2)
        let req = try #require(server.takeRequest())
        #expect(req.method == "GET")
        #expect(req.target == "/api/covers/unsplash/search?q=blue%20lake&page=2")
        #expect(req.header("Authorization") == "Bearer \(token.current ?? "")")
        #expect(req.header("X-TP-Client") == "native")
        #expect(req.header("Origin") == nil)
        #expect(req.header("Cookie") == nil)
        let page = try #require(r.value)
        #expect(page.totalPages == 7)
        #expect(page.photos == [Photo(
            id: "p1", raw: "https://images.unsplash.com/photo-1?ixid=x", color: "#336699", width: 4000, height: 3000,
            alt: "A lake", authorName: "Ada", authorUsername: "ada",
            downloadLocation: "https://api.unsplash.com/photos/p1/download?ixid=x"
        )])
    }

    @Test func aQueryWithReservedCharactersSurvives() async throws {
        server.enqueue(200, #"{"photos":[],"total_pages":0}"#)
        _ = try await api.search(query: "c++ & co=1", page: 1)
        #expect(try #require(server.takeRequest()).target == "/api/covers/unsplash/search?q=c%2B%2B%20%26%20co%3D1&page=1")
    }

    @Test func aPhotoWithOnlyItsIdAndRawDefaultsTheRest() async throws {
        server.enqueue(200, #"{"photos":[{"id":"p1","raw":"r"}],"total_pages":1}"#)
        let page = try #require(try await api.search(query: "", page: 1).value)
        #expect(page.photos == [Photo(
            id: "p1", raw: "r", color: "", width: 0, height: 0, alt: "", authorName: "", authorUsername: "",
            downloadLocation: ""
        )])
    }

    @Test func useSendsExactlyThePhotoIdAndDownloadLocation() async throws {
        server.enqueue(202)
        let photo = Photo(
            id: "p1", raw: "r", color: "#000000", width: 1, height: 1, alt: "", authorName: "Ada",
            authorUsername: "ada", downloadLocation: "https://api.unsplash.com/photos/p1/download"
        )
        let r = try await api.use(photo)
        #expect(r.failure == nil)
        let req = try #require(server.takeRequest())
        #expect(req.method == "POST")
        #expect(req.target == "/api/covers/unsplash/use")
        #expect(req.bodyText == #"{"photo_id":"p1","download_location":"https://api.unsplash.com/photos/p1/download"}"#)
        #expect(req.header("Content-Type")?.hasPrefix("application/json") == true)
        #expect(req.header("X-TP-Client") == "native")
        #expect(req.header("Authorization") == "Bearer \(token.current ?? "")")
    }

    @Test func failuresMapAsTheWebsClient() async throws {
        server.enqueue(400, #"{"error":"bad_query"}"#)
        #expect(try failure(await api.search(query: "x", page: 1)).error == .badRequest)
        server.enqueue(403, #"{"error":"forbidden_origin"}"#)
        #expect(try failure(await api.search(query: "x", page: 1)).error == .badRequest)
        server.enqueue(401, #"{"error":"unauthenticated"}"#)
        #expect(try failure(await api.search(query: "x", page: 1)).error == .unauthenticated)
        server.enqueue(429, #"{"error":"rate_limited"}"#, headers: [("Retry-After", "12")])
        #expect(try failure(await api.search(query: "x", page: 1)) == PhotoFailure(.rateLimited, retryAfter: 12))
        server.enqueue(502, #"{"error":"upstream"}"#)
        #expect(try failure(await api.search(query: "x", page: 1)).error == .upstream)
        server.enqueue(503, #"{"error":"not_configured"}"#)
        #expect(try failure(await api.search(query: "x", page: 1)) == PhotoFailure(.notConfigured))
        server.enqueue(503, #"{"error":"unavailable"}"#, headers: [("Retry-After", "60")])
        #expect(try failure(await api.search(query: "x", page: 1)) == PhotoFailure(.unavailable, retryAfter: 60))
        server.enqueue(503, "<html>")
        #expect(try failure(await api.search(query: "x", page: 1)).error == .unavailable)
        server.enqueue(500, "oops")
        #expect(try failure(await api.search(query: "x", page: 1)) == PhotoFailure(.unavailable))
        server.enqueue(200, #"{"photos":null}"#)
        #expect(try failure(await api.search(query: "x", page: 1)).error == .upstream)
        server.enqueue(500)
        #expect(try failure(await api.use(Photo(
            id: "p", raw: "r", color: "", width: 0, height: 0, alt: "", authorName: "", authorUsername: "",
            downloadLocation: ""
        ))).error == .unavailable)
    }

    @Test func noTokenSendsNothingAndADeadServerIsANetworkFailure() async throws {
        token.current = nil
        #expect(try failure(await api.search(query: "", page: 1)) == PhotoFailure(.unauthenticated))
        token.current = "bad token"
        #expect(try failure(await api.search(query: "", page: 1)) == PhotoFailure(.unauthenticated))
        #expect(server.requestCount == 0)
        token.current = String(repeating: "t", count: 43)
        server.close()
        #expect(try failure(await api.search(query: "", page: 1)) == PhotoFailure(.network))
    }

    @Test func aCancelledSearchThrowsCancellation() async throws {
        let transport = FakeTransport(.hang)
        let token = token
        let api = PhotosAPI(baseURL: server.url, transport: transport) { token.current }
        let call = Task { try await api.search(query: "x", page: 1) }
        while transport.callCount == 0 { await Task.yield() }
        call.cancel()
        await #expect(throws: CancellationError.self) { try await call.value }
    }
}
