// Port of apps/android/commands/src/main/kotlin/com/todopia/commands/Runner.kt
// web/src/lib/commands/runner.svelte.ts (spec M1c §2.3, ADRs 0004, 0005, 0008, 0011): runs commands, sends data steps
// through the sync engine and keeps the undo / redo stacks of one engine. Keys, the palette and notices are the UI's;
// this is the history.
public import Observation
public import TPCore
public import TPModel
public import TPProto
public import TPSync

/// Where a step goes: the app passes the engine's `mutate` (stamped mutations, main actor, synchronous). It throws
/// before anything applies (`Engine.mutate`'s contract), so a thrown step changed nothing.
public typealias MutationSink = @MainActor ([PbMutation]) throws(MutationError) -> Void

/// The command whose step an undo (or redo) entry holds: `id` for a localised label, `title` as the fallback.
public struct UndoLabel: Hashable, Sendable {
    public let id: String
    public let title: String
    public init(id: String, title: String) {
        self.id = id
        self.title = title
    }
}

/// A data run that became a new undo entry: its command (`label`) and the `info` its step returned.
public struct UndoStep: Hashable, Sendable {
    public let label: UndoLabel
    public let info: StepInfo?
    public init(label: UndoLabel, info: StepInfo?) {
        self.label = label
        self.info = info
    }
}

/// A run, an undo or a redo that changed nothing because its step could not be computed or the engine refused it
/// (`RunOutcome.failed`).
public struct CommandFailure: Sendable {
    public let label: UndoLabel
    public let error: any Error
}

/// The runtime of one signed-in session's history; main-actor confined like the store it writes (apps/ios invariant
/// 1). `reader` is the visible state now (read before each step: the inverse is computed from it, so it must reflect
/// every step sent so far); `rejections` subscribes to the engine's rejects (the engine's `addRejectListener`); `ids`
/// makes every `client_mut_id`, DELETE batch and new entity id. `close()` (or releasing the runner) unsubscribes. The
/// reject notice is the app's (it listens to the engine); the runner only drops the step a reject made meaningless.
///
/// `canUndo`, `canRedo` and `lastUndoLabel` are observable (SwiftUI reads them directly); the listeners are for work
/// that is not a view (the shell's Undo notice, "Couldn't do that").
@MainActor
@Observable
public final class Runner {
    /// Entries per stack.
    public static let defaultDepth = 100

    /// Whether there is a step to undo.
    public private(set) var canUndo = false
    /// Whether there is a step to redo.
    public private(set) var canRedo = false
    /// The command at the top of the undo stack ("Undo rename"), nil when there is none.
    public private(set) var lastUndoLabel: UndoLabel?

    /// A stack entry: the step that undoes (or redoes) one application, and the `client_mut_id`s of that application,
    /// whose reject makes the entry meaningless. A coalesced entry (ADR 0008) keeps the inverse of its first run and the
    /// ids of every merged run.
    private final class Entry {
        let mutations: [PbMutation]
        var sent: [String]
        let label: UndoLabel

        init(_ mutations: [PbMutation], _ sent: [String], _ label: UndoLabel) {
            self.mutations = mutations
            self.sent = sent
            self.label = label
        }
    }

    @ObservationIgnored private let sink: MutationSink
    @ObservationIgnored private let reader: () -> any PlannerReader
    @ObservationIgnored private let clock: any Clock
    @ObservationIgnored private let environment: () -> CommandEnvironment
    @ObservationIgnored private let ids: () -> String
    @ObservationIgnored private let depth: Int
    @ObservationIgnored private let report: (String, any Error) -> Void

    @ObservationIgnored private var undoStack: [Entry] = []
    @ObservationIgnored private var redoStack: [Entry] = []
    /// Forward `client_mut_id` -> the entry holding its inverse (on either stack).
    @ObservationIgnored private var owner: [String: Entry] = [:]
    @ObservationIgnored private var historyListeners = Listeners<Void>()
    @ObservationIgnored private var stepListeners = Listeners<UndoStep>()
    @ObservationIgnored private var failureListeners = Listeners<CommandFailure>()
    @ObservationIgnored private var running = 0
    /// The entry the last data run pushed or merged into, and its key, while the next run may merge into it.
    @ObservationIgnored private var open: (entry: Entry, key: String)?
    @ObservationIgnored private var offReject: ListenerToken?

    public init(
        sink: @escaping MutationSink,
        reader: @escaping () -> any PlannerReader,
        rejections: (@escaping @MainActor (Rejection) -> Void) -> ListenerToken,
        clock: any Clock,
        environment: @escaping () -> CommandEnvironment,
        ids: @escaping () -> String = { Ids.uuidv7() },
        depth: Int = Runner.defaultDepth,
        report: @escaping (_ area: String, _ error: any Error) -> Void = { Faults.report(area: $0, error: $1) }
    ) {
        precondition(depth > 0, "an undo depth of at least one")
        self.sink = sink
        self.reader = reader
        self.clock = clock
        self.environment = environment
        self.ids = ids
        self.depth = depth
        self.report = report
        offReject = rejections { [weak self] r in self?.onReject(r) }
    }

    /// Unsubscribes from the engine's rejects (releasing the runner does it too).
    public func close() {
        offReject?.cancel()
        offReject = nil
    }

    /// Runs `command` with `args`; true when a data step was sent or an effect returned.
    @discardableResult
    public func run<A>(_ command: Command<A>, _ args: A) -> Bool { execute(command, args).didSomething }

    /// Runs a command without arguments.
    @discardableResult
    public func run(_ command: Command<Void>) -> Bool { run(command, ()) }

    /// Whether `command` is offered with `args` now (its `available`, else whether it has a result). One that throws is
    /// reported and not offered (a menu row of a command that cannot be computed would only fail).
    public func available<A>(_ command: Command<A>, _ args: A) -> Bool {
        do {
            return try command.isAvailable(context(), args)
        } catch {
            report("command:\(command.id)", error)
            return false
        }
    }

    /// Whether a command without arguments is offered now.
    public func available(_ command: Command<Void>) -> Bool { available(command, ()) }

    /// Runs `command` with `args` and says what happened (an effect or a step's info for the caller).
    ///
    /// **Failures** (Android reliability spec §B, apps/ios invariant 7): a command's mutations are computed — its
    /// `available` and `run`, the stamping, the inverse — before anything reaches the sink, and the sink (the engine)
    /// throws only before it applies anything, so every error here changed nothing: it is reported (`Faults`, area
    /// `command:<id>`), the failure listeners hear of it and the outcome is `.failed`. A run (or an undo / redo) inside
    /// a running command is a broken contract (ADR 0005) and traps.
    @discardableResult
    public func execute<A>(_ command: Command<A>, _ args: A) -> RunOutcome {
        // ADR 0005: no nested steps (a store listener running a command inside the sink).
        precondition(running == 0, "commands: run inside a running command")
        running += 1
        defer { running -= 1 }
        do {
            return try compute(command, args)
        } catch {
            fail(UndoLabel(id: command.id, title: command.title), error)
            return .failed(error)
        }
    }

    /// Runs a command without arguments.
    @discardableResult
    public func execute(_ command: Command<Void>) -> RunOutcome { execute(command, ()) }

    /// Undoes the top step (recomputing its forward step for redo from the visible state); false when there is none or
    /// it could not be done (reported like a failed run: nothing sent, the entry kept).
    @discardableResult
    public func undo() -> Bool { step(fromUndo: true) }

    /// Redoes the top undone step; false when there is none or it could not be done (as `undo`).
    @discardableResult
    public func redo() -> Bool { step(fromUndo: false) }

    /// `listener` runs before the history changes: a command runs, an undo or redo executes, or a reject drops an
    /// entry (a notice's "Undo" must not outlive its step). Cancel the token to unsubscribe.
    public func addHistoryListener(_ listener: @escaping @MainActor () -> Void) -> ListenerToken {
        let key = historyListeners.add { _ in listener() }
        return ListenerToken { [weak self] in self?.historyListeners.remove(key) }
    }

    /// `listener` runs after a data run pushed a new undo entry (the phone's "Completed · Undo" notice): not for a run
    /// merged into an open entry (ADR 0008), a run with `undo: false` (ADR 0011), an undo or a redo. It runs inside the
    /// run, so it must not run a command (ADR 0005). Cancel the token to unsubscribe.
    public func addStepListener(_ listener: @escaping @MainActor (UndoStep) -> Void) -> ListenerToken {
        let key = stepListeners.add(listener)
        return ListenerToken { [weak self] in self?.stepListeners.remove(key) }
    }

    /// `listener` runs when a run, an undo or a redo changed nothing because it failed (`.failed`): the phone's
    /// "Couldn't do that". It runs inside the run, so it must not run a command (ADR 0005). Cancel the token to
    /// unsubscribe.
    public func addFailureListener(_ listener: @escaping @MainActor (CommandFailure) -> Void) -> ListenerToken {
        let key = failureListeners.add(listener)
        return ListenerToken { [weak self] in self?.failureListeners.remove(key) }
    }

    // MARK: - Running

    private func context() -> CommandContext {
        CommandContext(reader: reader(), clock: clock, env: environment(), idGen: ids)
    }

    private func compute<A>(_ command: Command<A>, _ args: A) throws -> RunOutcome {
        let ctx = context()
        if try command.declaredAvailable(ctx, args) == false { return .unavailable }
        notifyHistory()
        switch try command.run(ctx, args) {
        case nil:
            return .unavailable
        case let .effect(e):
            return .effect(e)
        case let .data(mutations, coalesce, undo, info):
            if mutations.isEmpty { return .unavailable }
            try data(command, mutations, coalesce: coalesce, undo: undo, info: info)
            return .ran(info)
        }
    }

    private func data<A>(
        _ command: Command<A>,
        _ mutations: [PbMutation],
        coalesce: String?,
        undo: Bool,
        info: StepInfo?
    ) throws(MutationError) {
        if !undo {
            // ADR 0011: sent like any step, but the history stays as it is: no entry, redo kept, and an open coalescing
            // run stays open. A reject has no entry to drop (`owner` has no record of these ids).
            try sink(stamp(mutations))
            return
        }
        // ADR 0008: only a run straight after the one that opened the entry, with the same key and within its
        // footprint.
        var pushed: Entry?
        if let coalesce, let o = open, o.key == coalesce, let top = undoStack.last, o.entry === top,
           covers(top, mutations) {
            try merge(top, mutations)
        } else {
            pushed = try apply(mutations, UndoLabel(id: command.id, title: command.title))
            if let pushed { push(&undoStack, pushed) }
            if let pushed, let coalesce { open = (entry: pushed, key: coalesce) } else { open = nil }
        }
        clear(&redoStack)
        refresh()
        if let pushed {
            let l = stepListeners
            l.call(UndoStep(label: pushed.label, info: info))
        }
    }

    /// Each mutation with a fresh `client_mut_id` and, on a DELETE, a fresh `trash_batch_id`.
    private func stamp(_ muts: [PbMutation]) -> [PbMutation] {
        muts.map { m in
            var s = m
            s.clientMutID = ids()
            if s.op == .delete { s.trashBatchID = ids() }
            return s
        }
    }

    /// Spec §2.3 "Applying a step": fresh identity, inverse from the pre-image, sent. Nil when nothing inverts.
    private func apply(_ muts: [PbMutation], _ label: UndoLabel) throws(MutationError) -> Entry? {
        let fresh = stamp(muts)
        let inverse = invertStep(fresh, reader())
        try sink(fresh)
        return inverse.isEmpty ? nil : Entry(inverse, fresh.map(\.clientMutID), label)
    }

    /// ADR 0008: sends `muts` as part of `e`; no inverse is computed (it keeps its first run's), the new ids join it.
    private func merge(_ e: Entry, _ muts: [PbMutation]) throws(MutationError) {
        let fresh = stamp(muts)
        try sink(fresh)
        for m in fresh {
            e.sent.append(m.clientMutID)
            owner[m.clientMutID] = e
        }
    }

    /// A merged run may only UPDATE fields the entry's (first) inverse restores, or undo would leave part of it applied.
    private func covers(_ e: Entry, _ muts: [PbMutation]) -> Bool {
        muts.allSatisfy { m in
            m.op == .update && m.hasMask && e.mutations.contains { i in
                i.op == .update && i.entity == m.entity && i.id == m.id && i.hasMask
                    && Set(i.mask.paths).isSuperset(of: m.mask.paths)
            }
        }
    }

    private func step(fromUndo: Bool) -> Bool {
        guard let e = (fromUndo ? undoStack : redoStack).last else { return false }
        // ADR 0005, and a store listener may not undo inside a run either (the web's `app.undo` is the UI's here).
        precondition(running == 0, "commands: undo / redo inside a running command")
        running += 1
        defer { running -= 1 }
        notifyHistory()
        open = nil
        let back: Entry?
        do {
            back = try apply(e.mutations, e.label)
        } catch {
            // As `execute`: the step's inverse is computed before it is sent, and the engine refuses before it applies.
            fail(e.label, error)
            return false
        }
        if fromUndo { undoStack.removeLast() } else { redoStack.removeLast() }
        forget(e)
        if let back {
            if fromUndo { push(&redoStack, back) } else { push(&undoStack, back) }
        }
        refresh()
        return true
    }

    /// A listener may add or remove listeners: each call iterates a copy.
    private func notifyHistory() {
        let l = historyListeners
        l.call(())
    }

    private func fail(_ label: UndoLabel, _ error: any Error) {
        report("command:\(label.id)", error)
        let l = failureListeners
        l.call(CommandFailure(label: label, error: error))
    }

    // MARK: - History

    private func refresh() {
        let u = !undoStack.isEmpty
        let r = !redoStack.isEmpty
        let l = undoStack.last?.label
        // Observation notifies on every set: only a change is written.
        if canUndo != u { canUndo = u }
        if canRedo != r { canRedo = r }
        if lastUndoLabel != l { lastUndoLabel = l }
    }

    private func forget(_ e: Entry) {
        for id in e.sent { owner[id] = nil }
    }

    private func push(_ stack: inout [Entry], _ e: Entry) {
        stack.append(e)
        for id in e.sent { owner[id] = e }
        if stack.count > depth { forget(stack.removeFirst()) }
    }

    private func clear(_ stack: inout [Entry]) {
        for e in stack { forget(e) }
        stack.removeAll()
    }

    private func onReject(_ r: Rejection) {
        guard let e = owner[r.mutation.clientMutID] else { return }
        notifyHistory()
        forget(e)
        undoStack.removeAll { $0 === e }
        redoStack.removeAll { $0 === e }
        if open?.entry === e { open = nil }
        refresh()
    }
}

/// Listeners in registration order; a call iterates a snapshot, so a listener may remove itself.
@MainActor
private struct Listeners<T> {
    private var byKey: [Int: @MainActor (T) -> Void] = [:]
    private var next = 0

    mutating func add(_ listener: @escaping @MainActor (T) -> Void) -> Int {
        let key = next
        next += 1
        byKey[key] = listener
        return key
    }

    mutating func remove(_ key: Int) { byKey[key] = nil }

    func call(_ value: T) {
        for key in byKey.keys.sorted() { byKey[key]?(value) }
    }
}
