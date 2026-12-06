// The widgets' kinds and the deep links their taps open (spec §8–9; the shell routes `todopia://`).
public import Foundation
import TPCore

/// The `kind` of every widget and control: WidgetKit's key for timelines, reloads and the paging state.
public nonisolated enum WidgetKinds {
    public static let calendar = "com.todopia.widget.calendar"
    public static let agenda = "com.todopia.widget.agenda"
    public static let quickAdd = "com.todopia.widget.quickadd"
    public static let newTaskControl = "com.todopia.control.newtask"

    /// The kinds whose content is the snapshot's (reloaded after a widget action or a page).
    public static let dataKinds = [calendar, agenda]
}

/// The URLs a widget opens in the app.
public nonisolated enum WidgetLinks {
    static let scheme = "todopia"

    /// The capture screen.
    public static let capture = make(host: "capture")

    /// The app as it opens (a signed-out widget's tap).
    public static let app = make(host: "open")

    /// A task in the editor; `occurrence` (`YYYY-MM-DD`) names one occurrence of a repeating task.
    public static func task(_ id: String, occurrence: String? = nil) -> URL {
        make(host: "task", path: id, query: occurrence.map { [URLQueryItem(name: "occ", value: $0)] } ?? [])
    }

    /// The calendar on a day.
    public static func day(_ epochDay: Int) -> URL {
        make(host: "day", path: isoOfEpochDay(epochDay))
    }

    private static func make(host: String, path: String? = nil, query: [URLQueryItem] = []) -> URL {
        var components = URLComponents()
        components.scheme = scheme
        components.host = host
        if let path { components.path = "/" + path }
        if !query.isEmpty { components.queryItems = query }
        // Ids are UUIDs and dates ISO digits; URLComponents percent-encodes anything else, so this cannot fail.
        guard let url = components.url else { preconditionFailure("unbuildable widget link: \(components)") }
        return url
    }
}
