// The zones a task dragged off its surface crosses to (TaskDropZones.swift; Android's DropZonesTest).
import CoreGraphics
import Testing
@testable import TPComponents

@MainActor
private final class FakeZone: TaskDropZone {
    var dropFrame: CGRect?
    var answer: ZoneHover
    var runs = true
    var events: [String] = []

    init(_ frame: CGRect?, answer: ZoneHover = .target) {
        dropFrame = frame
        self.answer = answer
    }

    func over(_ task: String, at point: CGPoint) -> ZoneHover {
        events.append("over \(task)")
        return answer
    }

    func leave() { events.append("leave") }

    func drop(_ task: String, at point: CGPoint) -> Bool {
        events.append("drop \(task)")
        return runs
    }
}

@MainActor
struct TaskDropZonesTests {
    let right = CGRect(x: 500, y: 0, width: 300, height: 400)

    @Test func aPointFindsTheZoneOnScreenUnderItTheLastRegisteredFirst() {
        let zones = TaskDropZones()
        let panel = FakeZone(right)
        let over = FakeZone(CGRect(x: 600, y: 0, width: 50, height: 50))
        zones.register(panel)
        zones.register(over)
        #expect(zones.zone(at: CGPoint(x: 610, y: 10)) === over)
        #expect(zones.zone(at: CGPoint(x: 610, y: 100)) === panel)
        #expect(zones.zone(at: CGPoint(x: 100, y: 100)) == nil)
        zones.unregister(over)
        #expect(zones.zone(at: CGPoint(x: 610, y: 10)) === panel)
    }

    @Test func aZoneOffScreenIsNoTarget() {
        let zones = TaskDropZones()
        let panel = FakeZone(nil)
        zones.register(panel)
        #expect(zones.zone(at: CGPoint(x: 600, y: 100)) == nil)
    }

    @Test func aCrossDragTellsTheZoneItIsOverAndTheOneItLeft() {
        let zones = TaskDropZones()
        let panel = FakeZone(right)
        zones.register(panel)
        let drag = CrossDrag(task: "t", zones: zones)
        #expect(drag.move(to: CGPoint(x: 600, y: 100)) == .target)
        #expect(drag.move(to: CGPoint(x: 100, y: 100)) == .none)
        #expect(panel.events == ["over t", "leave"])
        drag.move(to: CGPoint(x: 600, y: 100))
        drag.leave()
        #expect(panel.events.suffix(2) == ["over t", "leave"])
    }

    @Test func theReleaseOverAPlaceRunsTheZonesDropOnce() {
        let zones = TaskDropZones()
        let panel = FakeZone(right)
        zones.register(panel)
        let drag = CrossDrag(task: "t", zones: zones)
        drag.move(to: CGPoint(x: 600, y: 100))
        #expect(drag.drop(at: CGPoint(x: 610, y: 120)) == .target)
        #expect(panel.events.filter { $0.hasPrefix("drop") } == ["drop t"])
        #expect(panel.events.last == "leave")
    }

    @Test func aRefusedPlaceOrNoZoneDropsNothing() {
        let zones = TaskDropZones()
        let panel = FakeZone(right, answer: .blocked)
        zones.register(panel)
        let drag = CrossDrag(task: "t", zones: zones)
        #expect(drag.drop(at: CGPoint(x: 600, y: 100)) == .blocked)
        #expect(drag.drop(at: CGPoint(x: 100, y: 100)) == .none)
        #expect(!panel.events.contains { $0.hasPrefix("drop") })
    }
}
