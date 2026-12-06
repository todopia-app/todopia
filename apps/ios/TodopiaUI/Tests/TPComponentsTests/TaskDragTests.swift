// The drag item a Tasks row vends and the calendar reads (TaskDrag.swift).
import Foundation
import Testing
@testable import TPComponents

struct TaskDragTests {
    @Test func aTasksDragItemCarriesItsIdReadableWithoutLoading() {
        let p = TaskDrag.provider(for: "0190-task")
        #expect(p.hasItemConformingToTypeIdentifier(TaskDrag.typeIdentifier))
        #expect(TaskDrag.taskId(of: p) == "0190-task")
    }

    @Test func anyOtherItemCarriesNoTask() {
        let text = NSItemProvider(object: "0190-task" as NSString)
        text.suggestedName = "0190-task"
        #expect(TaskDrag.taskId(of: text) == nil)
        #expect(TaskDrag.taskId(of: NSItemProvider()) == nil)
    }

    @Test func theItemsDataIsTheIdForAWholeLoad() async throws {
        let p = TaskDrag.provider(for: "0190-task")
        let data: Data = try await withCheckedThrowingContinuation { c in
            _ = p.loadDataRepresentation(forTypeIdentifier: TaskDrag.typeIdentifier) { data, error in
                if let data { c.resume(returning: data) } else { c.resume(throwing: error ?? CocoaError(.fileReadUnknown)) }
            }
        }
        #expect(String(decoding: data, as: UTF8.self) == "0190-task")
    }
}
