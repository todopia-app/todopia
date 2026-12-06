// A card or bar dragged beyond the calendar's edge onto another surface (the Tasks panel; the calendar-to-sidebar spec,
// Android landscape spec §4 "Calendar → panel", CalendarCrossDragTest.kt): the body move hands the task over to the zone
// under the finger and makes no calendar call; a resize never hands over; back over the grid the grid's drag goes on.
import CoreGraphics
import Testing
import TPComponents
import TPCore
import UIKit
@testable import TPCalendar

/// A zone that records what it is told.
@MainActor
private final class FakeZone: TaskDropZone {
    var dropFrame: CGRect?
    var answer: ZoneHover
    var events: [String] = []

    init(_ frame: CGRect, answer: ZoneHover = .target) {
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
        return true
    }

    var drops: [String] { events.filter { $0.hasPrefix("drop") } }
}

@MainActor
struct HandOverTests {
    let monday = weekStartDay(CalendarDemo.today, 1)
    /// The window: the calendar on the left 500 points, the other surface on the right.
    let size = CGSize(width: 852, height: 760)
    var panel: CGRect { CGRect(x: 500, y: 0, width: 352, height: 760) }

    private func grid(zone: FakeZone?) -> (UIWindow, CalendarGridView, TaskDropZones) {
        let window = UIWindow(frame: CGRect(origin: .zero, size: size))
        let g = CalendarGridView(
            snapshot: CalendarDemo.snapshot(),
            viewState: CalendarViewState(span: 3, firstDay: monday, scrollMinute: 8 * 60)
        )
        g.frame = CGRect(x: 0, y: 0, width: 500, height: size.height)
        window.addSubview(g)
        window.isHidden = false
        g.layoutIfNeeded()
        let zones = TaskDropZones()
        if let zone { zones.register(zone) }
        g.dropZones = zones
        return (window, g, zones)
    }

    /// Begins a drag of card "report" (its body, or `part`) and returns where the finger went down.
    private func lift(_ g: CalendarGridView, part: CardPart = .body) throws -> (CalendarCard, CGPoint) {
        let c = try #require(g.cardViews["report"]?.card)
        let f = g.touchFrame()
        let y0 = f.gridTop + Double(c.startMin + 10) * f.scale - f.scrollY
        let x0 = f.xOfDay(c.day) + 30
        let press = Press.card(id: c.key, part: part, at: GridPoint(day: c.day, minute: f.minuteAt(y0)))
        g.gestures.begin(DragSession(press: press, item: .card(c), x: x0, y: y0, prefs: g.snapshot.prefs), in: g)
        return (c, CGPoint(x: x0, y: y0))
    }

    @Test func aBodyMoveBeyondTheEdgeHandsTheTaskOverAndItsDropIsTheZonesAlone() throws {
        let zone = FakeZone(panel)
        let (w, g, _) = grid(zone: zone)
        defer { w.isHidden = true }
        var calls = 0
        g.actions.move = { _, _ in calls += 1 }
        g.actions.headerMove = { _, _ in calls += 1 }
        let (c, start) = try lift(g)
        #expect(g.bounds.contains(start), "the card is on screen")
        g.gestures.move(to: CGPoint(x: start.x + 20, y: start.y + 40), in: g)
        #expect(zone.events.isEmpty, "over the calendar the drag is the calendar's")
        g.gestures.move(to: CGPoint(x: 650, y: 200), in: g)
        #expect(zone.events == ["over \(c.task)"])
        #expect(g.ghostView.isHidden, "the grid's ghost goes")
        let chip = try #require(g.floatingChip)
        #expect(chip.superview === w, "the task's copy follows the finger over the window")
        #expect(chip.frame.contains(CGPoint(x: 650, y: 200)))
        #expect(g.cardViews["report"]?.layer.opacity ?? 1 < 1, "the source stays dimmed")
        g.gestures.end(drop: true, in: g)
        #expect(zone.drops == ["drop \(c.task)"])
        #expect(calls == 0, "no calendar call")
        #expect(g.session == nil)
        #expect(g.floatingChip == nil)
        #expect(g.ribbon.isScrollEnabled && g.grid.isScrollEnabled)
    }

    @Test func backOverTheCalendarTheZoneLetsGoAndTheDropIsTheCalendarsOwn() throws {
        let zone = FakeZone(panel)
        let (w, g, _) = grid(zone: zone)
        defer { w.isHidden = true }
        var moves: [CalendarMove] = []
        g.actions.move = { _, m in moves.append(m) }
        let (_, start) = try lift(g)
        g.gestures.move(to: CGPoint(x: 650, y: 200), in: g)
        g.gestures.move(to: CGPoint(x: start.x, y: start.y + 60), in: g)
        #expect(zone.events.last == "leave")
        #expect(!g.ghostView.isHidden)
        #expect(g.floatingChip == nil)
        g.gestures.end(drop: true, in: g)
        #expect(zone.drops.isEmpty)
        #expect(moves.count == 1)
    }

    @Test func aRefusedPlaceOrNoPlaceBeyondTheEdgeDropsNothingAndTheCardStays() throws {
        for answer in [ZoneHover.blocked, .none] {
            let zone = FakeZone(panel, answer: answer)
            let (w, g, _) = grid(zone: zone)
            defer { w.isHidden = true }
            var calls = 0
            g.actions.move = { _, _ in calls += 1 }
            g.actions.headerMove = { _, _ in calls += 1 }
            let (c, _) = try lift(g)
            g.gestures.move(to: CGPoint(x: 650, y: 200), in: g)
            #expect(g.floatingChip?.alpha ?? 1 < 1, "faded where no place takes it")
            g.gestures.end(drop: true, in: g)
            #expect(zone.drops.isEmpty, "\(answer)")
            #expect(calls == 0, "\(answer)")
            #expect(g.cardViews["report"]?.card == c)
            #expect(g.session == nil && g.floatingChip == nil)
        }
    }

    @Test func aResizeNeverHandsOver() throws {
        let zone = FakeZone(panel)
        let (w, g, _) = grid(zone: zone)
        defer { w.isHidden = true }
        _ = try lift(g, part: .bottom)
        g.gestures.move(to: CGPoint(x: 650, y: 200), in: g)
        #expect(zone.events.isEmpty)
        #expect(g.floatingChip == nil)
        g.gestures.end(drop: false, in: g)
    }

    @Test func withoutZonesTheDragStaysTheCalendarsBeyondTheEdge() throws {
        let (w, g, _) = grid(zone: nil)
        defer { w.isHidden = true }
        g.dropZones = nil
        _ = try lift(g)
        g.gestures.move(to: CGPoint(x: 650, y: 200), in: g)
        #expect(g.floatingChip == nil)
        #expect(!g.ghostView.isHidden)
        g.gestures.end(drop: false, in: g)
    }

    @Test func onlyABodyMoveOfAnItemMayHandOver() {
        let day = CalendarDemo.today
        let prefs = CalendarPrefs()
        let card = CalendarDemo.snapshot().days.values.lazy.flatMap(\.cards).first
        guard let card else {
            Issue.record("no card")
            return
        }
        let at = GridPoint(day: day, minute: 600)
        #expect(DragSession(press: .card(id: card.key, part: .body, at: at), item: .card(card), x: 0, y: 0, prefs: prefs).handsOver)
        #expect(!DragSession(press: .card(id: card.key, part: .top, at: at), item: .card(card), x: 0, y: 0, prefs: prefs).handsOver)
        #expect(!DragSession(press: .slot(at), item: nil, x: 0, y: 0, prefs: prefs).handsOver)
        let carried = CarriedTask(task: "t", look: card.look, current: nil)
        #expect(!DragSession(carrying: carried, x: 0, y: 0, prefs: prefs).handsOver)
    }
}
