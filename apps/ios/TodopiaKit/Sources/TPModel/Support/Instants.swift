// No Kotlin counterpart: Wire maps a proto Timestamp to `java.time.Instant` (exact nanoseconds); Swift has `Date` (a
// Double of seconds). These helpers are the one place the two meet, so a schedule read from a row and written back is
// the same Timestamp, and "the instant just before" (`Instant.minusMillis(1)` / `minusNanos(1)`) floors as on the JVM.
public import Foundation
public import TPProto

/// Instants between the wire (`Google_Protobuf_Timestamp`) and the model (`Date`).
///
/// A `Date` near 2026 resolves about a quarter of a microsecond, so a Timestamp of whole microseconds (what Postgres
/// stores, and finer than any client writes) survives a round trip exactly: `timestamp(of:)` rounds to the microsecond.
/// Every instant the model makes is `micros / 1e6` (whole seconds included: `atWallTime`'s are), so two instants of the
/// same microsecond are equal `Date`s whichever way they were computed (`Schedule` equality, keep-due fire matching).
public enum Instants {
    /// The instant of a Timestamp, to the microsecond (a sub-microsecond rest, which no client writes, rounds).
    @inlinable
    public static func date(_ ts: Google_Protobuf_Timestamp) -> Date {
        date(micros: ts.seconds * 1_000_000 + (Int64(ts.nanos) + 500) / 1000)
    }

    /// The Timestamp of an instant, rounded to the microsecond (see the type's note).
    public static func timestamp(of date: Date) -> Google_Protobuf_Timestamp {
        let us = micros(date)
        var seconds = us / 1_000_000
        var rest = us % 1_000_000
        if rest < 0 {
            seconds -= 1
            rest += 1_000_000
        }
        var ts = Google_Protobuf_Timestamp()
        ts.seconds = seconds
        ts.nanos = Int32(rest * 1000)
        return ts
    }

    /// Unix microseconds of an instant, rounded to the nearest.
    @inlinable
    public static func micros(_ date: Date) -> Int64 { Int64((date.timeIntervalSince1970 * 1_000_000).rounded()) }

    /// The instant of Unix microseconds.
    @inlinable
    public static func date(micros: Int64) -> Date { Date(timeIntervalSince1970: TimeInterval(micros) / 1_000_000) }

    /// `date` moved by `interval` seconds, exactly to the microsecond (`Instant.plus(Duration)`).
    @inlinable
    public static func adding(_ interval: TimeInterval, to date: Date) -> Date {
        Self.date(micros: micros(date) + Int64((interval * 1_000_000).rounded()))
    }

    /// The seconds from `a` to `b`, exactly to the microsecond (`Duration.between(a, b)`).
    @inlinable
    public static func between(_ a: Date, _ b: Date) -> TimeInterval {
        TimeInterval(micros(b) - micros(a)) / 1_000_000
    }

    /// Unix milliseconds of a Timestamp, floored (Kotlin's `Instant.toEpochMilli()`).
    @inlinable
    public static func millis(_ ts: Google_Protobuf_Timestamp) -> Int64 {
        let ms = ts.seconds * 1000
        let n = Int64(ts.nanos)
        return ms + (n >= 0 ? n / 1_000_000 : -((-n + 999_999) / 1_000_000))
    }

    /// Unix milliseconds of an instant, floored (`Instant.toEpochMilli()`), read from its microseconds.
    @inlinable
    public static func millis(_ date: Date) -> Int64 {
        let us = micros(date)
        return us >= 0 ? us / 1000 : -((-us + 999) / 1000)
    }

    /// The instant one millisecond before `date` (`Instant.minusMillis(1)`): the wall day of an end at a local
    /// midnight is the day before.
    @inlinable
    public static func milliBefore(_ date: Date) -> Date { Self.date(micros: micros(date) - 1000) }

    /// The instant just before `date` (`Instant.minusNanos(1)`): one microsecond, the model's resolution, floors to the
    /// same second as one nanosecond would.
    @inlinable
    public static func justBefore(_ date: Date) -> Date { Self.date(micros: micros(date) - 1) }
}

extension PbTask {
    /// `start_at` as an instant; nil when unset.
    @inlinable
    public var startInstant: Date? { hasStartAt ? Instants.date(startAt) : nil }

    /// `end_at` as an instant; nil when unset.
    @inlinable
    public var endInstant: Date? { hasEndAt ? Instants.date(endAt) : nil }

    /// Whether the row is in the trash (`deleted_at` set).
    @inlinable
    public var isTrashed: Bool { hasDeletedAt }

    /// `cover` when set (Kotlin's nullable `cover`).
    @inlinable
    public var coverOrNil: PbTaskCover? { hasCover ? cover : nil }
}

extension PbList {
    /// Whether the row is in the trash (`deleted_at` set).
    @inlinable
    public var isTrashed: Bool { hasDeletedAt }

    /// `cover` when set (Kotlin's nullable `cover`).
    @inlinable
    public var coverOrNil: PbTaskCover? { hasCover ? cover : nil }
}

extension PbTag {
    /// Whether the row is in the trash (`deleted_at` set).
    @inlinable
    public var isTrashed: Bool { hasDeletedAt }
}
