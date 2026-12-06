// A Tasks row shows what the store holds now. A row's value (`SidebarRow`) carries the tree's shape only (key, depth,
// flags); its title, priority, date, cover and list name are read from the store's reader, which Observation does not
// see. So each row's body reads the revisions its content comes from, and Observation calls it again when they move even
// though the row value is unchanged. (A window-hosted check of the drawn text was tried: SwiftUI's accessibility nodes,
// the only text a test can read from a hosted SwiftUI view, are not vended reliably to an in-process test.)
import Observation
import SwiftUI
import Testing
import TPCommands
import TPModel
@testable import TPTasks

/// A row's body reads what its content depends on, so Observation calls it again when the store changes under an
/// unchanged row value.
@MainActor
struct RowObservationTests {
    /// Whether running `body` once and then `change` makes Observation report a change to what `body` read.
    private func invalidates(_ body: () -> Void, by change: () -> Void) -> Bool {
        let fired = Flag()
        withObservationTracking(body) { fired.set() }
        change()
        return fired.value
    }

    @Test func aTaskRowsBodyDependsOnTheTasks() throws {
        let rig = Rig(Seed.store())
        let row = try #require(rig.rows.first { $0.asTask?.id == "t-milk" })
        #expect(invalidates({ _ = RowContent(model: rig.model, row: row).body }, by: {
            rig.context.run(TaskEditCommands.rename, TaskRename("t-milk", "Buy oat milk"))
        }))
        // The row value itself did not change: only the body's reads can tell.
        #expect(rig.rows.first { $0.asTask?.id == "t-milk" } == row)
    }

    @Test func aListRowsBodyDependsOnTheLists() throws {
        let rig = Rig(Seed.store())
        let row = try #require(rig.rows.first { $0.asList?.id == "home" })
        #expect(invalidates({ _ = RowContent(model: rig.model, row: row).body }, by: {
            rig.context.run(ListCommands.rename, ListRename("home", "House"))
        }))
    }

    @Test func aBacklogRowsBodyDependsOnTheTasks() throws {
        let rig = Rig(Seed.store())
        rig.model.toggleBacklog("t-kitchen")
        let row = try #require(rig.model.backlogRows.first { $0.asTask?.id == "t-kitchen" })
        #expect(invalidates({ _ = BacklogRow(model: rig.model, row: row).body }, by: {
            rig.context.run(TaskEditCommands.rename, TaskRename("t-kitchen", "Clean the oven"))
        }))
    }
}

@MainActor
final class Flag {
    private(set) var value = false
    nonisolated func set() { MainActor.assumeIsolated { value = true } }
}
