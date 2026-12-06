// Port of apps/android/auth/src/main/kotlin/com/todopia/auth/PhotosApi.kt (itself a port of web/src/lib/sync/photos.ts,
// task cover spec §7, A19-A22): the client of the server's Unsplash proxy (server/internal/api/coverapi) for a native
// client — search for the cover picker and the download trigger sent once a photo is chosen. The Unsplash key never
// leaves the server. A search is not user data: it may fail and the picker says why; nothing that changes a task or a
// list waits on either call.
import Foundation

/// Why a photo call failed (the web's `PhotoError`).
public enum PhotoError: Equatable, Hashable, Sendable, CaseIterable {
    case notConfigured, unavailable, rateLimited, upstream, unauthenticated, network, badRequest
}

/// A photo call's failure: `retryAfter` is the whole seconds of a 429 / 503 `Retry-After`, when the server sent one.
public struct PhotoFailure: Error, Equatable, Hashable, Sendable {
    public let error: PhotoError
    public let retryAfter: Int?

    public init(_ error: PhotoError, retryAfter: Int? = nil) {
        self.error = error
        self.retryAfter = retryAfter
    }
}

/// A photo call's outcome; never an error thrown for HTTP or the network (only `CancellationError`).
public typealias PhotoResult<T> = Result<T, PhotoFailure>

extension Result where Failure == PhotoFailure {
    /// The value of a success, nil for a failure.
    public var value: Success? {
        if case .success(let value) = self { value } else { nil }
    }

    /// The failure, nil for a success.
    public var failure: PhotoFailure? {
        if case .failure(let failure) = self { failure } else { nil }
    }
}

/// One search result: `raw` is the photo's `urls.raw` (what a cover stores as `ref`), `color` `#rrggbb`.
public struct Photo: Equatable, Hashable, Sendable {
    public var id: String
    public var raw: String
    public var color: String
    public var width: Int
    public var height: Int
    public var alt: String
    public var authorName: String
    public var authorUsername: String
    public var downloadLocation: String

    public init(
        id: String,
        raw: String,
        color: String,
        width: Int,
        height: Int,
        alt: String,
        authorName: String,
        authorUsername: String,
        downloadLocation: String
    ) {
        self.id = id
        self.raw = raw
        self.color = color
        self.width = width
        self.height = height
        self.alt = alt
        self.authorName = authorName
        self.authorUsername = authorUsername
        self.downloadLocation = downloadLocation
    }
}

/// A page of results; the server serves pages 1-3 only.
public struct PhotoPage: Equatable, Hashable, Sendable {
    public var photos: [Photo]
    public var totalPages: Int

    public init(photos: [Photo], totalPages: Int) {
        self.photos = photos
        self.totalPages = totalPages
    }
}

/// The cover proxy, as the picker uses it (tests fake it).
public protocol Photos: Sendable {
    /// `query` empty = the editorial grid (the server's `nature`); `page` 1-3.
    func search(query: String, page: Int) async throws(CancellationError) -> PhotoResult<PhotoPage>

    /// Unsplash's download trigger (A22): the server answers 202 and calls Unsplash with its key.
    func use(_ photo: Photo) async throws(CancellationError) -> PhotoResult<Void>
}

/// The proxy at `<baseURL>/api/covers/unsplash` with the session's bearer (ADR 0044: a bearer request skips the POST's
/// Origin check). Like `AuthAPI`: `X-TP-Client: native`, no cookies, no redirects, no `Origin`. A missing or unsafe
/// token is `.unauthenticated` without a request.
public struct PhotosAPI: Photos {
    private let base: String
    private let transport: any HTTPTransport
    private let token: @Sendable () async -> String?

    /// `token` is read per call (the session's current one); it is async so it can read main-actor state.
    public init(baseURL: URL, transport: any HTTPTransport, token: @escaping @Sendable () async -> String?) {
        precondition(
            ["http", "https"].contains(baseURL.scheme?.lowercased() ?? "") && !(baseURL.host() ?? "").isEmpty,
            "PhotosAPI needs an absolute http(s) base URL"
        )
        base = Wire.base(baseURL)
        self.transport = transport
        self.token = token
    }

    public func search(query: String, page: Int) async throws(CancellationError) -> PhotoResult<PhotoPage> {
        let raw = "\(base)/api/covers/unsplash/search?q=\(Wire.escape(query))&page=\(page)"
        guard let url = URL(string: raw) else { preconditionFailure("unreachable: \(raw)") }
        guard let bearer = await authorized() else { return .failure(PhotoFailure(.unauthenticated)) }
        guard let (data, response) = try await send(Wire.request(url, method: "GET", bearer: bearer)) else {
            return .failure(PhotoFailure(.network))
        }
        guard (200...299).contains(response.statusCode) else { return .failure(Self.failure(response, body: data)) }
        do {
            let body = try JSONDecoder().decode(PageDTO.self, from: data)
            return .success(PhotoPage(photos: body.photos.map(\.photo), totalPages: body.totalPages))
        } catch {
            return .failure(PhotoFailure(.upstream)) // a 2xx the client cannot read is not a success
        }
    }

    public func use(_ photo: Photo) async throws(CancellationError) -> PhotoResult<Void> {
        guard let url = URL(string: "\(base)/api/covers/unsplash/use") else { preconditionFailure("unreachable") }
        guard let bearer = await authorized() else { return .failure(PhotoFailure(.unauthenticated)) }
        let body = Wire.object(["photo_id": photo.id, "download_location": photo.downloadLocation])
        guard let (data, response) = try await send(Wire.request(url, method: "POST", bearer: bearer, body: body)) else {
            return .failure(PhotoFailure(.network))
        }
        return (200...299).contains(response.statusCode) ? .success(()) : .failure(Self.failure(response, body: data))
    }

    /// The current token when it can be a session, else nil.
    private func authorized() async -> String? {
        guard let t = await token(), Wire.isHeaderSafe(t) else { return nil }
        return t
    }

    /// The response, or nil when the request did not complete.
    private func send(_ request: URLRequest) async throws(CancellationError) -> (Data, HTTPURLResponse)? {
        let answer: (Data, HTTPURLResponse)?
        do {
            answer = try await transport.send(request)
        } catch {
            answer = nil
        }
        if Task.isCancelled { throw CancellationError() }
        return answer
    }

    /// The web's `failure`: 400 / 403 bad request, 401, 429, 502, 503 (`not_configured` or unavailable), else
    /// unavailable.
    private static func failure(_ response: HTTPURLResponse, body: Data) -> PhotoFailure {
        let retryAfter = Wire.retryAfter(response)
        switch response.statusCode {
        case 400, 403: return PhotoFailure(.badRequest)
        case 401: return PhotoFailure(.unauthenticated)
        case 429: return PhotoFailure(.rateLimited, retryAfter: retryAfter)
        case 502: return PhotoFailure(.upstream)
        case 503:
            return Wire.errorCode(body) == "not_configured"
                ? PhotoFailure(.notConfigured)
                : PhotoFailure(.unavailable, retryAfter: retryAfter)
        default: return PhotoFailure(.unavailable)
        }
    }

    private struct PhotoDTO: Decodable {
        let photo: Photo

        enum CodingKeys: String, CodingKey {
            case id, raw, color, width, height, alt
            case authorName = "author_name"
            case authorUsername = "author_username"
            case downloadLocation = "download_location"
        }

        init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            photo = Photo(
                id: try c.decode(String.self, forKey: .id),
                raw: try c.decode(String.self, forKey: .raw),
                color: try c.decode(String.self, forKey: .color, default: ""),
                width: try c.decode(Int.self, forKey: .width, default: 0),
                height: try c.decode(Int.self, forKey: .height, default: 0),
                alt: try c.decode(String.self, forKey: .alt, default: ""),
                authorName: try c.decode(String.self, forKey: .authorName, default: ""),
                authorUsername: try c.decode(String.self, forKey: .authorUsername, default: ""),
                downloadLocation: try c.decode(String.self, forKey: .downloadLocation, default: "")
            )
        }
    }

    private struct PageDTO: Decodable {
        let photos: [PhotoDTO]
        let totalPages: Int

        enum CodingKeys: String, CodingKey {
            case photos
            case totalPages = "total_pages"
        }
    }
}
