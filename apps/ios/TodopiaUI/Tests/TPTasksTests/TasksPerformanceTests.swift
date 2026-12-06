// The Tasks screen with 5 000 tasks (spec §11.1; an account of 5 000+ tasks must stay instant): the rows built cold, a
// rebuild after one change, and the row models of a screenful. Times are printed; the bounds are a debug build's beside
// the suite (a release build is several times faster).
import Foundation
import Testing
import TPModel
import TPProto
@testable import TPTasks

@MainActor
struct TasksPerformanceTests {
    /// 20 lists of 250 tasks: top-level tasks with a few subtasks each, every tenth on the calendar, some closed.
    func bigStore() -> ScreenStore {
        var lists = [list("inbox", "Inbox", sortKey: "a0")]
        var tasks: [PbTask] = []
        for l in 0..<20 {
            let lid = "l\(l)"
            lists.append(list(lid, "List \(l)", sortKey: "b\(String(format: "%03d", l))z", color: "blue"))
            for t in 0..<250 {
                let id = "\(lid)-t\(t)"
                let parent = t % 5 == 0 ? "" : "\(lid)-t\(t - t % 5)"
                let status: PbTaskStatus = t % 17 == 0 ? .done : .todo
                var row = task(id, lid, "Task \(t) of list \(l)", String(format: "a%04dz", t), parent: parent, status: status)
                if t % 10 == 3 { row = Seed.onTheCalendar(row) }
                tasks.append(row)
            }
        }
        return ScreenStore(lists: lists, tasks: tasks, settings: settingsRow())
    }

    func ms(_ start: ContinuousClock.Instant) -> Double {
        let d = ContinuousClock.now - start
        return Double(d.components.seconds) * 1000 + Double(d.components.attoseconds) / 1e15
    }

    @Test func rowsForFiveThousandTasks() {
        let rig = Rig(bigStore())
        let model = rig.model
        var t = ContinuousClock.now
        let rows = model.rows
        let cold = ms(t)
        #expect(rows.count > 4000)

        t = ContinuousClock.now
        _ = model.rows
        let memo = ms(t)

        t = ContinuousClock.now
        model.toggle("l3-t5")
        let after = model.rows
        let rebuild = ms(t)
        #expect(after.count < rows.count) // the completed task left the open rows

        t = ContinuousClock.now
        let visible = after.prefix(20).compactMap { $0.asTask }.compactMap { model.taskModel($0) }
        let screenful = ms(t)
        #expect(!visible.isEmpty)

        print(String(format: "TasksPerformance: rows cold %.1f ms, memo %.3f ms, after a change %.1f ms, 20 row models %.2f ms",
                     cold, memo, rebuild, screenful))
        #expect(memo < 1)
        #expect(cold < 1000)
        #expect(rebuild < 1000)
    }
}
