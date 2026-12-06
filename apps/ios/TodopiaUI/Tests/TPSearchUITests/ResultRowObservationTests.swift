// A search result row shows what the store holds now. The hit a row holds (id, matched terms) does not change when its
// task or list is renamed; the row's body reads the revisions it draws from, so Observation calls it again.
import Observation
import SwiftUI
import Testing
import TPCommands
import TPModel
@testable import TPSearchUI

/// A result row's body is invalidated by a change to its task or its list.
@MainActor
struct ResultRowObservationTests {
    @Test func aResultRowsBodyDependsOnTheTasksAndTheLists() {
        for change in [
            { (rig: SearchRig) in rig.context.run(TaskEditCommands.rename, TaskRename("t-report", "Write the summary")) },
            { (rig: SearchRig) in rig.context.run(ListCommands.rename, ListRename("work", "Office")) },
        ] {
            let rig = SearchRig(Seed.store())
            let row = ResultRow.hit(key: "o:t-report", id: "t-report", hit: SearchHit(id: "t-report", score: 1, terms: [], inTitle: true))
            let fired = Flag()
            withObservationTracking({ _ = ResultRowView(model: rig.model, row: row).body }) { fired.set() }
            _ = change(rig)
            #expect(fired.value)
        }
    }
}

@MainActor
final class Flag {
    private(set) var value = false
    nonisolated func set() { MainActor.assumeIsolated { value = true } }
}
