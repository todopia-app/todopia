// Swift-only: the transport's own rules (the OkHttp copy of AuthApi.kt: no cookies, no redirects, no caches).
import Foundation
import Testing
@testable import TPAuth

struct URLSessionTransportTests {
    @Test func itTurnsCookiesAndCachesOffOnTheGivenConfiguration() {
        let configuration = URLSessionConfiguration.default
        _ = URLSessionTransport(configuration: configuration)
        #expect(configuration.httpCookieStorage == nil)
        #expect(configuration.httpCookieAcceptPolicy == .never)
        #expect(!configuration.httpShouldSetCookies)
        #expect(configuration.urlCache == nil)
        #expect(configuration.urlCredentialStorage == nil)
        #expect(!configuration.waitsForConnectivity)
    }

    @Test func aRedirectIsAnsweredAsItIs() async throws {
        let server = try await LocalHTTPServer()
        server.enqueue(301, "", headers: [("Location", "/elsewhere")])
        server.enqueue(200, "followed")
        let (data, response) = try await URLSessionTransport().send(URLRequest(url: server.url("/start")))
        #expect(response.statusCode == 301)
        #expect(response.value(forHTTPHeaderField: "Location") == "/elsewhere")
        #expect(data.isEmpty)
        #expect(server.requestCount == 1)
    }

    @Test func aCookieSetIsNeverSentBack() async throws {
        let server = try await LocalHTTPServer()
        server.enqueue(200, "", headers: [("Set-Cookie", "tp_session=abc; Path=/")])
        server.enqueue(200, "")
        let transport = URLSessionTransport()
        var request = URLRequest(url: server.url("/a"))
        request.httpShouldHandleCookies = true // the transport overrides it
        _ = try await transport.send(request)
        _ = try await transport.send(request)
        #expect(server.requests.map { $0.header("Cookie") } == [nil, nil])
    }

    @Test func aRefusedConnectionThrows() async throws {
        let server = try await LocalHTTPServer()
        let url = server.url("/")
        server.close()
        await #expect(throws: (any Error).self) { try await URLSessionTransport().send(URLRequest(url: url)) }
    }
}
