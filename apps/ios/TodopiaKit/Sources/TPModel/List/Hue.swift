// Port of apps/android/model/src/main/kotlin/com/todopia/model/list/Hue.kt (the hues of web/src/lib/model/list.ts:
// HUES, hueOf, nextHue)
public import TPProto

/// The Loam hues in order: a list's or a tag's `color` is the `id` of one; "" and unknown values read as `.neutral`.
public enum Hue: String, Sendable, CaseIterable {
    case blue
    case green
    case red
    case orange
    case purple
    case pink
    case amber
    case neutral

    /// The stored id.
    public var id: String { rawValue }

    /// The hue after this one, round robin.
    public func next() -> Hue {
        let all = Hue.allCases
        // allCases contains self.
        let i = all.firstIndex(of: self) ?? 0
        return all[(i + 1) % all.count]
    }

    /// The hue with this stored `id`, or nil.
    public static func of(id: String) -> Hue? { Hue(rawValue: id) }
}

/// The hue a stored colour renders as: "" and unknown values are neutral.
public func hueOf(_ color: String) -> Hue { Hue.of(id: color) ?? .neutral }

/// The next hue after a stored colour (blue for none or an unknown one).
func hueAfter(_ color: String?) -> Hue { color.flatMap(Hue.of(id:))?.next() ?? .blue }

/// Kotlin's `created_at?.toEpochMilli() ?: Long.MAX_VALUE`: a row without `created_at` is the newest of all.
func createdMillis(_ has: Bool, _ ts: Google_Protobuf_Timestamp) -> Int64 { has ? Instants.millis(ts) : Int64.max }

/// The hue after the most recently created custom list's, round robin. "Newest" is `created_at`, then id (UUIDv7 is
/// time-ordered); a list without `created_at` (created here, delta not yet arrived) is the newest of all. No custom list,
/// or an unknown colour, gives blue.
public func nextHue<C: Collection>(_ lists: C) -> Hue where C.Element == PbList {
    var newest: PbList?
    var newestAt: Int64 = 0
    for l in lists where l.kind == .custom {
        let at = createdMillis(l.hasCreatedAt, l.createdAt)
        if let n = newest, !(at > newestAt || (at == newestAt && codeUnitLess(n.id, l.id))) { continue }
        newest = l
        newestAt = at
    }
    return hueAfter(newest?.color)
}
