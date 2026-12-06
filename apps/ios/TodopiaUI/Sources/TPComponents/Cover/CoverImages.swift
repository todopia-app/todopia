// Port of apps/android/components/src/main/kotlin/com/todopia/components/cover/CoverImages.kt
// The covers' photos on the device (no image library: URLSession with its URL cache, UIKit's decoder): one decoded image
// per rendition URL in a memory cache, shared by every row and card that shows the same photo (a list's cover on fifty
// rows is one image); a URL loading once however many ask; decoding off the main actor.
public import SwiftUI
public import UIKit
import TPCore

/// The photo loader. `fetch` returns a URL's bytes (the app's: URLSession with its disk cache). `cached` is a memory hit,
/// safe at any time; `load` waits until the photo is there (nil on a failure, which is reported: a later `load` tries
/// again). A load outlives the view that asked first: another row waiting for the same URL still gets it.
@MainActor
public final class CoverImages {
    public typealias Fetch = @Sendable (URL) async throws -> Data

    /// The fault seam's name for a photo that could not be loaded.
    public static let area = "cover.load"

    private let fetch: Fetch
    private let memory = NSCache<NSString, UIImage>()
    private var loading: [String: Task<UIImage?, Never>] = [:]

    /// `maxBytes`: the memory cache's budget of decoded pixels (a 480 px card rendition is about 0.6 MB).
    public init(fetch: @escaping Fetch = CoverImages.urlSession, maxBytes: Int = 32 * 1024 * 1024) {
        self.fetch = fetch
        memory.totalCostLimit = max(maxBytes, 1)
    }

    /// The default fetch: the shared session (its URL cache keeps the renditions on disk).
    public nonisolated static let urlSession: Fetch = { url in
        let (data, response) = try await URLSession.shared.data(from: url)
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            throw URLError(.badServerResponse)
        }
        return data
    }

    /// The decoded photo of `url` when it is in memory; never waits.
    public func cached(_ url: String) -> UIImage? { memory.object(forKey: url as NSString) }

    /// The photo of `url`, fetched and decoded once however many ask at the same time; nil when it cannot be had.
    public func load(_ url: String) async -> UIImage? {
        if let hit = cached(url) { return hit }
        if let job = loading[url] { return await job.value }
        let fetch = fetch
        let job = Task<UIImage?, Never> { [weak self] in
            defer { self?.loading[url] = nil }
            guard let address = URL(string: url) else { return nil }
            do {
                let data = try await fetch(address)
                guard let image = await Self.decode(data) else { return nil }
                self?.put(url, image)
                return image
            } catch {
                // A fetch that fails shows the cover's colour (reliability spec §B); a later load tries again. Being
                // offline is not a fault: scrolling a list of covers without a connection would flood the journal.
                if Self.isReported(error) { Faults.report(area: Self.area, error: error) }
                return nil
            }
        }
        loading[url] = job
        return await job.value
    }

    /// Whether a failed fetch is a fault worth reporting: not a cancellation, and not the network being unreachable
    /// (no connection, a lost one, a timeout, no host, data not allowed); a refused or broken response is.
    nonisolated static func isReported(_ error: any Error) -> Bool {
        if error is CancellationError { return false }
        guard let url = error as? URLError else { return true }
        switch url.code {
        case .cancelled, .notConnectedToInternet, .networkConnectionLost, .timedOut, .cannotFindHost,
             .cannotConnectToHost, .dnsLookupFailed, .dataNotAllowed, .internationalRoamingOff, .callIsActive:
            return false
        default:
            return true
        }
    }

    /// Puts a decoded photo in memory (previews and tests draw without a network).
    public func put(_ url: String, _ image: UIImage) {
        let cost = Int(image.size.width * image.scale * image.size.height * image.scale) * 4
        memory.setObject(image, forKey: url as NSString, cost: cost)
    }

    /// A rendition's bytes as an image prepared for display off the main actor; nil when they are no image.
    nonisolated static func decode(_ data: Data) async -> UIImage? {
        guard let image = UIImage(data: data) else { return nil }
        return await image.byPreparingForDisplay() ?? image
    }
}

extension EnvironmentValues {
    /// The app's photo loader; nil (previews, tests that do not care) paints each cover's colour only.
    @Entry public var coverImages: CoverImages?
}
