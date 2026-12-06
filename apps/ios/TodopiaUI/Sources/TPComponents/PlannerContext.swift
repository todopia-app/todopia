// What every feature of a signed-in session reads and runs (spec §4.2): the model's view of the store, the command
// runner, the store's revisions for SwiftUI, the clock and the device environment. Made once per session by the shell.
public import Foundation
public import TPCommands
public import TPCore
public import TPModel

/// One signed-in session's planner, as the features see it. Features read through `reader` (main actor, synchronous)
/// and change data only by running commands through `runner` (apps/ios/AGENTS.md invariant 2); a view that reads
/// `revisions` recomputes when the kinds it read change.
@MainActor
public final class PlannerContext {
    public let reader: any PlannerReader
    public let runner: Runner
    public let revisions: StoreRevisions
    public let clock: any Clock
    /// The device state commands read (zone, locale, the open panel, the sidebar's hide-scheduled rule).
    public let environment: () -> CommandEnvironment

    public init(
        reader: any PlannerReader,
        runner: Runner,
        revisions: StoreRevisions,
        clock: any Clock,
        environment: @escaping () -> CommandEnvironment
    ) {
        self.reader = reader
        self.runner = runner
        self.revisions = revisions
        self.clock = clock
        self.environment = environment
    }

    /// Runs one command (one undo step, or an effect for the caller to carry out).
    @discardableResult
    public func run<Args>(_ command: Command<Args>, _ args: Args) -> RunOutcome { runner.execute(command, args) }

    /// Whether a menu should offer `command` with `args` now.
    public func available<Args>(_ command: Command<Args>, _ args: Args) -> Bool { runner.available(command, args) }

    /// The device's zone for "today" and for new schedules.
    public var zone: TimeZone { environment().zone }

    /// Today's epoch day on the device's wall clock.
    public var today: EpochDay { localDay(clock.now(), zone) }
}
