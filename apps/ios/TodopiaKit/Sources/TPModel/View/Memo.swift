// Port of apps/android/model/src/main/kotlin/com/todopia/model/view/Memo.kt

/// Recomputes a view only when the store's revision (`PlannerReader.revision`) or the key moved: the one-slot memo for a
/// value the UI reads on every frame (the header layout of the window, the sidebar rows). Not `Sendable`: it lives in
/// the isolation domain of the reader it memoises (the main actor for the store, or the actor that owns a snapshot).
public final class Memo<K: Equatable, V> {
    private let compute: (K) -> V
    private var slot: (revision: Int, key: K, value: V)?

    public init(_ compute: @escaping (K) -> V) { self.compute = compute }

    /// The value for `key` at `revision`: the last one when neither changed, else computed anew.
    public func get(_ revision: Int, _ key: K) -> V {
        if let s = slot, s.revision == revision, s.key == key { return s.value }
        let value = compute(key)
        slot = (revision, key, value)
        return value
    }
}

/// A per-key memo that forgets everything when the revision moves: the day items of the rendered days, each computed
/// once per revision however often the UI reads them. Holds at most `capacity` keys (the least recently used is
/// dropped). Not `Sendable`, like `Memo`.
public final class RevisionCache<K: Hashable, V> {
    private let capacity: Int
    private let compute: (K) -> V
    private var revision: Int?
    private var values: [K: (value: V, used: UInt64)] = [:]
    private var clock: UInt64 = 0

    public init(capacity: Int = 64, _ compute: @escaping (K) -> V) {
        precondition(capacity >= 1, "a cache of no keys")
        self.capacity = capacity
        self.compute = compute
    }

    public func get(_ revision: Int, _ key: K) -> V {
        if revision != self.revision {
            values.removeAll(keepingCapacity: true)
            self.revision = revision
        }
        clock += 1
        if let hit = values[key] {
            values[key] = (hit.value, clock)
            return hit.value
        }
        let value = compute(key)
        values[key] = (value, clock)
        if values.count > capacity, let eldest = values.min(by: { $0.value.used < $1.value.used })?.key {
            values[eldest] = nil
        }
        return value
    }
}
