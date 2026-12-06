// Port of apps/android/model/src/main/kotlin/com/todopia/model/task/TaskStatus.kt
// The status predicates of web/src/lib/model/task.ts (isOpenTask, isClosed, isWontDo, isNote) and the live-sibling
// helpers. The one place these rules live in the iOS model.
public import TPProto

extension PbTask {
    /// Not in the trash.
    @inlinable public var isLive: Bool { !hasDeletedAt }

    /// Open: it has a row in the lists — to do, or a note (a backlog task has no row there).
    @inlinable public var isOpen: Bool { status == .todo || status == .note }

    /// Closed: done or won't do (ADR 0035); `completed_at` is the closing time of both.
    @inlinable public var isClosed: Bool { isClosedStatus(status) }

    @inlinable public var isDone: Bool { status == .done }

    @inlinable public var isWontDo: Bool { status == .wontDo }

    /// A note (ADR 0030): a row that is never done, scheduled, counted nor a backlog root.
    @inlinable public var isNote: Bool { status == .note }

    @inlinable public var isBacklog: Bool { status == .backlog }

    /// A to-do: what counts as work (a note never counts).
    @inlinable public var isTodo: Bool { status == .todo }

    @inlinable public var isSubtask: Bool { !parentTaskID.isEmpty }
}

@inlinable
public func isClosedStatus(_ status: PbTaskStatus) -> Bool { status == .done || status == .wontDo }

/// Live top-level tasks of a list's index, order kept: the set a sort-key rebalance rewrites.
public func liveTopLevel(_ tasks: [PbTask]) -> [PbTask] { tasks.filter { $0.isLive && !$0.isSubtask } }
