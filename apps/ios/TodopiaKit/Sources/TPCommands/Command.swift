// Port of apps/android/commands/src/main/kotlin/com/todopia/commands/Command.kt
// The command shapes of web/src/lib/commands/types.ts (Command, CommandResult; ADRs 0004, 0008, 0011).
public import TPProto

/// What the registry knows of a command whatever its arguments (Kotlin's `Command<*>`).
public protocol AnyCommand: Sendable {
    /// The web's id (the UI localises the title by it).
    var id: String { get }
    /// The English menu label.
    var title: String { get }
    /// Never offered in a menu or palette: the data half of a command that asks first, run after the answer, or a save
    /// the UI runs itself.
    var isInternal: Bool { get }
}

/// One user action (root invariant 2). `run` describes what the action does now and never writes anything: it returns
/// `.data` (mutations: one undo step), `.effect` (a UI-only result, e.g. a question to ask first) or nil (not applicable
/// now). `available` is the web's `when`: whether a menu offers the action with these arguments (a row may stay
/// available while running it changes nothing, e.g. the current colour); without it a command is available when `run`
/// gives a result. Both may throw (a stored sort key or id a builder cannot use): the runner's seam reports it and
/// nothing is sent (apps/ios/AGENTS.md invariant 7). Commands without arguments take `Void`.
public struct Command<Args>: AnyCommand {
    public let id: String
    public let title: String
    public let isInternal: Bool
    private let availableBody: (@Sendable (CommandContext, Args) throws -> Bool)?
    private let runBody: @Sendable (CommandContext, Args) throws -> CommandResult?

    public init(
        _ id: String,
        _ title: String,
        isInternal: Bool = false,
        available: (@Sendable (CommandContext, Args) throws -> Bool)? = nil,
        run: @escaping @Sendable (CommandContext, Args) throws -> CommandResult?
    ) {
        self.id = id
        self.title = title
        self.isInternal = isInternal
        availableBody = available
        runBody = run
    }

    /// Whether a menu offers it now: its `available`, else whether `run` gives a result.
    public func isAvailable(_ ctx: CommandContext, _ args: Args) throws -> Bool {
        if let availableBody { return try availableBody(ctx, args) }
        return try runBody(ctx, args) != nil
    }

    /// Its own `available` alone (nil without one): the runner's pre-check before `run`.
    func declaredAvailable(_ ctx: CommandContext, _ args: Args) throws -> Bool? { try availableBody?(ctx, args) }

    /// What it would do now, computed and not sent (tests and the runner).
    public func run(_ ctx: CommandContext, _ args: Args) throws -> CommandResult? { try runBody(ctx, args) }
}

public enum CommandResult: Hashable, Sendable {
    /// One undo step (ADR 0004): the runner stamps `mutations`, computes their inverse from the pre-image and sends
    /// them. `coalesce` (ADR 0008): a run with the key of the entry the previous data run opened merges into it when it
    /// only UPDATEs fields that entry's inverse restores. `undo` false (ADR 0011: a preference, Delete forever): sent,
    /// but no undo entry, redo kept and an open coalescing run left open. `info` is what the UI shows about the step (a
    /// notice, a celebration, where the selection goes).
    case data(mutations: [PbMutation], coalesce: String? = nil, undo: Bool = true, info: StepInfo? = nil)

    /// A UI-only result (no mutation, never on the undo stack): what the caller should do.
    case effect(CommandEffect)

    /// The step's mutations; nil for an effect.
    public var mutations: [PbMutation]? {
        if case let .data(m, _, _, _) = self { return m }
        return nil
    }
}

/// What `Runner.execute` did.
public enum RunOutcome: Sendable {
    /// Not available, nothing applicable, or an empty step: nothing was sent and the history is unchanged.
    case unavailable

    /// A data step was sent; the payload is its `info`.
    case ran(StepInfo?)

    /// An effect, for the caller to carry out.
    case effect(CommandEffect)

    /// The step could not be computed or the engine refused it before applying anything (reported to `Faults`):
    /// nothing changed and the history is as it was. The shell says "Couldn't do that" (`Runner.addFailureListener`).
    case failed(any Error)

    /// True for `.ran` and `.effect` (Kotlin's `Runner.run` result).
    public var didSomething: Bool {
        switch self {
        case .ran, .effect: true
        case .unavailable, .failed: false
        }
    }
}
