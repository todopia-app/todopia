// A card or bar dragged off the calendar onto the Tasks panel (PanelDrop.swift; the calendar-to-sidebar spec, Android
// landscape spec §4 "Calendar → panel", TasksScreen.kt's zone tests): the row under a window point, the place it maps to,
// `task.unscheduleTo`'s arguments, the refusals, and the one command with its one undo step.
import CoreGraphics
import Testing
import TPCommands
import TPComponents
import TPModel
import TPProto
@testable import TPTasks

struct PanelDropRulesTests {
    let frames: [String: CGRect] = [
        "a": CGRect(x: 500, y: 100, width: 300, height: 44),
        "b": CGRect(x: 500, y: 144, width: 300, height: 44),
    ]

    @Test func aPointFindsTheRowUnderItAndHowFarDownItIs() throws {
        let top = try #require(rowUnder(CGPoint(x: 600, y: 111), frames))
        #expect(top.key == "a")
        #expect(top.frac == 0.25)
        let edge = try #require(rowUnder(CGPoint(x: 600, y: 144), frames))
        #expect(edge.key == "b" && edge.frac == 0) // a row's bottom edge is the next row's top
        #expect(rowUnder(CGPoint(x: 600, y: 99), frames) == nil)
        #expect(rowUnder(CGPoint(x: 600, y: 300), frames) == nil, "below the last row")
    }

    @Test func aPlaceIsTheCommandsTarget() {
        #expect(unscheduleArgs("t", .taskMove(listId: "home", parentTaskId: nil, index: 2))
            == TaskUnscheduleTo("t", to: .move(listId: "home", parentId: nil, index: 2)))
        #expect(unscheduleArgs("t", .taskMove(listId: "work", parentTaskId: "t-report", index: 0))
            == TaskUnscheduleTo("t", to: .move(listId: "work", parentId: "t-report", index: 0)))
        #expect(unscheduleArgs("t", .taskPriority(3)) == TaskUnscheduleTo("t", to: .priority(3)))
        #expect(unscheduleArgs("t", .listMove(parentId: nil, index: 0)) == nil)
        #expect(unscheduleArgs("t", .none) == nil)
    }
}

@MainActor
struct PanelDropTests {
    let rig = Rig(Seed.store())

    var model: TasksModel { rig.model }

    @Test func onAListRowItLandsAtTheEndOfItsTopLevelTasks() {
        let home = rig.index(ofList: "home")
        let result = model.offCalendarDrop("t-standup", row: home, frac: 0.5)
        #expect(result.target == .taskMove(listId: "home", parentTaskId: nil, index: 2))
        #expect(result.indicator == .inside(row: home))
    }

    @Test func betweenTwoTasksItLandsBetweenThem() {
        let bulbs = rig.index(ofTask: "t-bulbs")
        let result = model.offCalendarDrop("t-standup", row: bulbs, frac: 0.1)
        #expect(result.target == .taskMove(listId: "home", parentTaskId: nil, index: 1))
        #expect(result.indicator == .line(beforeRow: bulbs, depth: 1))
    }

    @Test func inPriorityGroupingAGroupIsItsPriority() {
        model.setGroupBy(.priority)
        let high = rig.rows.firstIndex { $0.asGroup?.group == .byPriority(3) } ?? -1
        #expect(model.offCalendarDrop("t-standup", row: high, frac: 0.5).target == .taskPriority(3))
    }

    @Test func aRepeatingTaskIsRefusedAndTheDropWritesNothing() {
        let home = rig.index(ofList: "home")
        #expect(model.offCalendarDrop("t-weekly", row: home, frac: 0.5) == .blocked)
        #expect(!model.dropOffCalendar("t-weekly", row: home, frac: 0.5))
        #expect(rig.store.mutations.isEmpty)
    }

    @Test func aNoteAClosedOrAnUnknownTaskIsNoDrop() {
        let home = rig.index(ofList: "home")
        for id in ["t-ideas", "t-invoice", "t-licence", "nope"] {
            #expect(model.offCalendarDrop(id, row: home, frac: 0.5).target == .none, "\(id)")
            #expect(!model.dropOffCalendar(id, row: home, frac: 0.5), "\(id)")
        }
        #expect(rig.store.mutations.isEmpty)
    }

    @Test func theDropIsOneUnscheduleToAndOneUndoStepPutsTheDateAndThePlaceBack() throws {
        let home = rig.index(ofList: "home")
        #expect(model.dropOffCalendar("t-standup", row: home, frac: 0.5))
        let moved = try #require(rig.store.tasks["t-standup"])
        #expect(moved.scheduleKind == PbScheduleKind.none)
        #expect(moved.listID == "home")
        #expect(rig.taskIds().contains("t-standup"), "undated, its row shows in Home")
        #expect(rig.context.runner.lastUndoLabel?.id == TaskScheduleCommands.unscheduleTo.id)
        #expect(rig.store.sent.count == 1, "one mutation set")
        #expect(rig.context.runner.undo())
        let back = try #require(rig.store.tasks["t-standup"])
        #expect(back.scheduleKind == .allDay)
        #expect(back.startDate == "2026-11-23")
        #expect(back.listID == "work")
        #expect(!rig.context.runner.canUndo, "one step")
    }

    @Test func theZoneFindsTheRowUnderTheFingerMarksItAndDropsThere() throws {
        let zone = model.dropZone
        let rows = rig.rows
        zone.onScreen = true
        zone.listFrame = CGRect(x: 500, y: 0, width: 300, height: 44 * CGFloat(rows.count))
        for (i, r) in rows.enumerated() {
            zone.frames[r.id] = CGRect(x: 500, y: 44 * CGFloat(i), width: 300, height: 44)
        }
        let zones = TaskDropZones()
        zones.register(zone)
        let home = rig.index(ofList: "home")
        let onHome = CGPoint(x: 600, y: 44 * CGFloat(home) + 22)
        #expect(zones.zone(at: onHome) === zone)
        #expect(zone.over("t-standup", at: onHome) == .target)
        #expect(zone.mark == .inside(CGRect(x: 500, y: 44 * CGFloat(home), width: 300, height: 44)))
        let weekly = zone.over("t-weekly", at: onHome)
        #expect(weekly == .blocked)
        #expect(zone.mark == nil, "a refused place draws no mark")
        zone.leave()
        #expect(zone.drop("t-standup", at: onHome))
        #expect(zone.mark == nil)
        #expect(rig.store.sent.count == 1)
        #expect(rig.store.tasks["t-standup"]?.listID == "home")
        // Off screen (the panel hidden, the backlog or the trash in view) it takes nothing.
        zone.onScreen = false
        #expect(zones.zone(at: onHome) == nil)
    }
}
