// Port of the OkHttp client rules of apps/android/auth/src/main/kotlin/com/todopia/auth/AuthApi.kt and PhotosApi.kt
// (`CookieJar.NO_COOKIES`, no redirects followed) and of `Call.await`: the one door `AuthAPI` and `PhotosAPI` reach the
// server through.
import Foundation

/// Sends one HTTP request and answers its response, whatever its status. A thrown error means the request did not
/// complete (the APIs report it as a network failure). Tests fake it; the app uses `URLSessionTransport`.
public protocol HTTPTransport: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

/// `HTTPTransport` over a `URLSession` of its own: an ephemeral configuration (no disk cache, no credential store), no
/// cookie ever stored or sent (the session is the bearer, ADR 0044), no redirect followed (the API never redirects, and
/// a bearer must not travel to another URL: a 3xx is answered as it is), no response cache.
public final class URLSessionTransport: HTTPTransport {
    private let session: URLSession

    /// `configuration` defaults to a fresh ephemeral one; whichever is given, the transport turns its cookies and caches
    /// off. Timeouts: 30 s without data on a request, 60 s for a whole request (OkHttp's 30 s read timeout of the
    /// Android app); `waitsForConnectivity` stays off so an offline call fails at once.
    public init(configuration: URLSessionConfiguration = .ephemeral) {
        configuration.httpCookieAcceptPolicy = .never
        configuration.httpShouldSetCookies = false
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 30
        configuration.timeoutIntervalForResource = 60
        configuration.waitsForConnectivity = false
        session = URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
    }

    deinit {
        session.invalidateAndCancel()
    }

    public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        var request = request
        request.httpShouldHandleCookies = false
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        return (data, http)
    }
}

/// Answers every redirect with the redirect response itself.
private final class NoRedirects: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest
    ) async -> URLRequest? {
        nil
    }
}
