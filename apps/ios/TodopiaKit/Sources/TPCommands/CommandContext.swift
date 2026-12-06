// Port of apps/android/commands/src/main/kotlin/com/todopia/commands/CommandContext.kt
// web/src/lib/commands/types.ts `CommandContext`: what a command reads. The web's context also carries the UI ports
// (selection, editor, notices); here a command returns what the UI should do instead (`Info.swift`).
public import Foundation
public import TPCore
public import TPModel
import TPProto

/// The side panel in view (the web's `ui.panel()`): a reopen in the backlog panel keeps an undated task there.
public enum Panel: Hashable, Sendable {
    case lists
    case backlog
    case trash
}

/// The device and UI state commands read, which the store does not hold: the device `zone` and `locale` (a preference
/// the row leaves unset follows it), the `panel` in view, the Tasks screen's "hide scheduled" view state, and the theme
/// catalogue (`themeScheme`: the scheme of a catalogue id, nil for an unknown one; the catalogue is TPDesign's).
public struct CommandEnvironment: Sendable {
    public var zone: TimeZone
    public var locale: Locale
    public var themeScheme: @Sendable (String) -> ThemeScheme?
    public var panel: Panel
    public var hideScheduled: Bool

    public init(
        zone: TimeZone,
        locale: Locale,
        themeScheme: @escaping @Sendable (String) -> ThemeScheme?,
        panel: Panel = .lists,
        hideScheduled: Bool = true
    ) {
        self.zone = zone
        self.locale = locale
        self.themeScheme = themeScheme
        self.panel = panel
        self.hideScheduled = hideScheduled
    }
}

/// One run's view of the world, built by the `Runner` per run: the visible state `reader` (never written: a command
/// returns mutations), the clock and device zone, the user's `prefs` (locale defaults where the row is silent), the id
/// source (`idGen`, a fresh UUIDv7; link ids are TPModel's UUIDv5) and the device's `today`.
public final class CommandContext {
    public let reader: any PlannerReader
    public let clock: any Clock
    public let env: CommandEnvironment
    public let idGen: () -> String

    /// The run's instant (read once: every rule of one run sees the same now).
    public let now: Date

    /// The device's date (epoch day).
    public let today: EpochDay

    public init(reader: any PlannerReader, clock: any Clock, env: CommandEnvironment, idGen: @escaping () -> String) {
        self.reader = reader
        self.clock = clock
        self.env = env
        self.idGen = idGen
        now = clock.now()
        today = localDay(now, env.zone)
    }

    public var zone: TimeZone { env.zone }

    /// The user's preferences, locale defaults where the row is silent.
    public private(set) lazy var prefs: Preferences = preferences(reader.settings, env.locale)

    /// The user's default reminders (M5c A3): what a create or a first date writes.
    public private(set) lazy var defaults: ReminderDefaults = reminderDefaults(reader.settings)

    /// The transitions' context (the date panel's quick buttons).
    public var scheduleCtx: ScheduleCtx {
        ScheduleCtx(zone: env.zone, now: now, defaultDurationMin: prefs.defaultDurationMin, weekStart: prefs.weekStart)
    }

    /// The live Inbox, where a task without a target goes; nil before the bootstrap delivered it.
    public private(set) lazy var inboxId: String? = reader.lists.values
        .first { $0.kind == .inbox && !$0.hasDeletedAt }?.id
}
