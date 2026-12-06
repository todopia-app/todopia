// The app's URLs (spec §7.2): widgets, notifications, App Intents and the icon's quick action route through them. The
// widgets build the same URLs (TPWidgetsUI `WidgetLinks`); `DeepLinkTests` parses theirs.
public import Foundation
import TPCore

/// Where a `todopia://` URL leads.
public enum DeepLink: Equatable, Sendable {
    /// The capture screen (Quick add widget, the control, the quick action).
    case capture
    /// The app as it opens, nowhere in particular (a signed-out widget's tap).
    case open
    /// A task's editor; `occurrence` is a due-mode repeating task's occurrence date (`YYYY-MM-DD`).
    case task(id: String, occurrence: String?)
    /// The calendar on a day.
    case day(EpochDay)

    public static let scheme = "todopia"

    /// The link a URL names, or nil for anything else (another scheme, an unknown path, a malformed id or date).
    public init?(url: URL) {
        guard url.scheme?.lowercased() == Self.scheme,
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        // todopia://capture, todopia://task/<id>?occ=<date>, todopia://day/<date>: the host is the first segment.
        let segments = ([components.host ?? ""] + components.path.split(separator: "/").map(String.init))
            .filter { !$0.isEmpty }
        let query = Dictionary(
            (components.queryItems ?? []).compactMap { item in item.value.map { (item.name, $0) } },
            uniquingKeysWith: { first, _ in first }
        )
        switch (segments.first, segments.count) {
        case ("capture", 1):
            self = .capture
        case ("open", 1):
            self = .open
        case ("task", 2) where Ids.isUuid(segments[1]):
            let occ = query["occ"]
            if let occ, epochDayOfIso(occ) == nil { return nil }
            self = .task(id: segments[1].lowercased(), occurrence: occ)
        case ("day", 2):
            guard let day = epochDayOfIso(segments[1]) else { return nil }
            self = .day(day)
        default:
            return nil
        }
    }

    /// The URL of this link (what widgets and notifications carry).
    public var url: URL {
        var components = URLComponents()
        components.scheme = Self.scheme
        switch self {
        case .capture:
            components.host = "capture"
        case .open:
            components.host = "open"
        case .task(let id, let occurrence):
            components.host = "task"
            components.path = "/" + id
            if let occurrence { components.queryItems = [URLQueryItem(name: "occ", value: occurrence)] }
        case .day(let day):
            components.host = "day"
            components.path = "/" + isoOfEpochDay(day)
        }
        // Every part is ASCII from a fixed grammar (a UUID, an ISO date): the URL always forms.
        return components.url ?? URL(string: "todopia://capture")!
    }
}
