// The seam a task crosses from the Tasks panel onto the calendar in the wide layout (the web's drop zones, M3b §6;
// Android's components/drag/DropZones.kt `DragTask`): features never import each other, so the dragged item's shape
// lives here. The Tasks screen's rows vend it as the drag item of the native reorder (SwiftUI's `itemProvider`, whose
// drag is a system drag session that can leave the list); the calendar's drop interaction reads the task's id from it,
// synchronously, while the session hovers (`taskId(in:)`). The item never leaves the app (`.ownProcess`, and only a
// local session is read).
public import UIKit

public enum TaskDrag {
    /// The type of a dragged todopia task (its data is the task's id in UTF-8).
    public static let typeIdentifier = "app.todopia.task"

    /// The drag item of task `id`: its id as the item's data and its suggested name (the name a drop can read without
    /// loading: an in-process session hands the same provider over).
    public static func provider(for id: String) -> NSItemProvider {
        let provider = NSItemProvider()
        let data = Data(id.utf8)
        provider.registerDataRepresentation(forTypeIdentifier: typeIdentifier, visibility: .ownProcess) { done in
            done(data, nil)
            return nil
        }
        provider.suggestedName = id
        return provider
    }

    /// The task a provider made by `provider(for:)` carries; nil for any other provider.
    public static func taskId(of provider: NSItemProvider) -> String? {
        guard provider.hasItemConformingToTypeIdentifier(typeIdentifier),
              let id = provider.suggestedName, !id.isEmpty else { return nil }
        return id
    }

    /// The task a drag session from this app carries (its first task item); nil for a session from elsewhere or one
    /// without a task.
    @MainActor
    public static func taskId(in session: any UIDropSession) -> String? {
        guard session.localDragSession != nil else { return nil }
        for item in session.items {
            if let id = taskId(of: item.itemProvider) { return id }
        }
        return nil
    }
}
