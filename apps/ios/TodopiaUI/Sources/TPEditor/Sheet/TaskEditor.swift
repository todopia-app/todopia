// Port of apps/android/feature/editor/src/main/kotlin/com/todopia/feature/editor/TaskEditorSheet.kt
// The task editor (web widgets/TaskEditor.svelte): the content of a sheet with a medium and a large detent (the compact
// form ↔ full), the date panel a second sheet over it, the delete question of a repeating task a confirmation dialog.
// Every control runs a command; nothing is written until the user changes something, and a draft becomes a task on its
// first non-empty title.
public import SwiftUI
public import TPCommands
public import TPComponents

/// The editor for `target`, as the content of the host's sheet:
///
/// ```swift
/// .sheet(item: $editing) { target in
///     TaskEditor(context: planner, target: target, onClose: { editing = nil }, requestReminderPermission: ask)
/// }
/// ```
///
/// It sets its own detents (medium, large) and drag indicator. Reads `context.reader` and writes only through
/// `context.run`. A new `target` re-targets it (the sheet stays; the old target's typing is saved first). What was typed
/// is saved when the sheet goes away (a drag down included) and when the app leaves the foreground.
public struct TaskEditor: View {
    private let context: PlannerContext
    private let target: EditorTarget
    private let actions: EditorActions
    private let folds: (any HeadingFolds)?
    @State private var holder = ModelHolder()
    /// The sheet's size, kept across re-targets (the content starts afresh).
    @State private var detent: PresentationDetent = .medium

    public init(context: PlannerContext, target: EditorTarget, actions: EditorActions, folds: (any HeadingFolds)? = nil) {
        self.context = context
        self.target = target
        self.actions = actions
        self.folds = folds
    }

    /// The common case: `onClose` dismisses the sheet, `requestReminderPermission` runs when a first reminder is set;
    /// the rest of `EditorActions` defaults to nothing.
    public init(
        context: PlannerContext,
        target: EditorTarget,
        onClose: @escaping @MainActor () -> Void,
        requestReminderPermission: @escaping @MainActor () -> Void,
        openTask: @escaping @MainActor (_ taskId: String, _ occurrence: String?) -> Void = { _, _ in },
        reported: @escaping @MainActor (StepInfo) -> Void = { _ in }
    ) {
        self.init(
            context: context,
            target: target,
            actions: EditorActions(
                close: onClose, openTask: openTask, reported: reported,
                requestReminderPermission: requestReminderPermission
            )
        )
    }

    public var body: some View {
        let model = holder.model(for: target, context: context, actions: actions, folds: folds)
        EditorSheet(model: model, detent: $detent)
            .id(ObjectIdentifier(model))
            .presentationDetents([.medium, .large], selection: $detent)
            .presentationDragIndicator(.visible)
    }
}

/// Keeps one model per target across the host's updates (not observed: a new target is a new input of the view).
@MainActor
private final class ModelHolder {
    private var current: (target: EditorTarget, model: EditorModel)?

    func model(
        for target: EditorTarget, context: PlannerContext, actions: EditorActions, folds: (any HeadingFolds)?
    ) -> EditorModel {
        if let current, current.target == target {
            // The host's latest actions (it may make new closures on every update).
            current.model.actions = actions
            return current.model
        }
        let old = current?.model
        let model = EditorModel(context: context, target: target, actions: actions, folds: folds ?? DeviceHeadingFolds.shared)
        current = (target, model)
        if let old {
            // The old target's typing is saved, after this update (a command must not run inside a view update).
            Task { @MainActor in old.flushAll() }
        }
        return model
    }
}
