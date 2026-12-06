// No Kotlin counterpart: the Kotlin owners of the persisted view states read a JSON object into a `Map<*, *>` of plain
// values (String, Number, Boolean, List, Map) and hand it to `parseCalendarView` / `parseSidebarView`. Swift's
// `JSONSerialization` gives `NSNumber` for numbers and booleans alike (`1 as? Bool` succeeds), so the parsers take this
// typed JSON value instead: a boolean and a number stay apart, as on the JVM and the web.
public import Foundation

/// A JSON value as a persisted view state holds it (`Codable`: the owner writes `toMap()` back with a `JSONEncoder`).
public enum StoredValue: Hashable, Sendable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([StoredValue])
    case object([String: StoredValue])

    /// The object a stored JSON text holds; nil for anything else (broken JSON, another kind of value).
    public static func object(json data: Data) -> [String: StoredValue]? {
        guard case let .object(o)? = try? JSONDecoder().decode(StoredValue.self, from: data) else { return nil }
        return o
    }

    /// `object(json:)` of a string.
    public static func object(json text: String) -> [String: StoredValue]? { object(json: Data(text.utf8)) }

    var bool: Bool? {
        if case let .bool(b) = self { return b }
        return nil
    }

    var number: Double? {
        if case let .number(n) = self { return n }
        return nil
    }

    var string: String? {
        if case let .string(s) = self { return s }
        return nil
    }
}

extension StoredValue: Codable {
    public init(from decoder: any Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() {
            self = .null
        } else if let b = try? c.decode(Bool.self) {
            self = .bool(b)
        } else if let n = try? c.decode(Double.self) {
            self = .number(n)
        } else if let s = try? c.decode(String.self) {
            self = .string(s)
        } else if let a = try? c.decode([StoredValue].self) {
            self = .array(a)
        } else {
            self = .object(try c.decode([String: StoredValue].self))
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case let .bool(b): try c.encode(b)
        case let .number(n): if n.isFinite { try c.encode(n) } else { try c.encodeNil() }
        case let .string(s): try c.encode(s)
        case let .array(a): try c.encode(a)
        case let .object(o): try c.encode(o)
        }
    }
}
