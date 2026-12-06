// The renderer's memory with the busy week (spec budget: ≤ 80 MB resident for the whole app with 10 000 tasks): the
// footprint one mounted grid adds at 1 point per minute, measured with the process' physical footprint and XCTest's
// memory and CPU metrics, printed per run (`TPCalendar memory …`). A test window has no scene, so no layer is rendered
// and no backing store made: the numbers are the views' and layers' own memory; the text's bitmaps on a device add about
// a byte per pixel of each shown label (printed as "card text").
import Darwin
import QuartzCore
import TPCore
import UIKit
import XCTest
@testable import TPCalendar

nonisolated final class GridMemoryTests: XCTestCase {
    /// The process' physical footprint in bytes (what the memory gauge and jetsam count).
    nonisolated static func footprint() -> Int {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
        let kr = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count) }
        }
        return kr == KERN_SUCCESS ? Int(info.phys_footprint) : 0
    }

    /// The shown labels' pixels of the mounted cards (a one-colour label's backing store is a byte a pixel).
    @MainActor
    static func textBytes(_ g: CalendarGridView) -> Int {
        var px = 0.0
        func walk(_ v: UIView) {
            for s in v.subviews where !s.isHidden {
                if let l = s as? UILabel, !(l.text ?? "").isEmpty || (l.attributedText?.length ?? 0) > 0 {
                    px += Double(l.bounds.width * l.bounds.height * l.contentScaleFactor * l.contentScaleFactor)
                }
                walk(s)
            }
        }
        for v in g.cardViews.values { walk(v) }
        return Int(px)
    }

    /// A grid at rest with its margin days mounted, laid out and committed.
    @MainActor
    private func mount(span: Int, size: CGSize) -> (UIWindow, CalendarGridView) {
        let monday = weekStartDay(CalendarDemo.today, 1)
        let snapshot = CalendarDemo.busy(from: monday - 7, to: monday + 13, cardsPerDay: 72)
        let window = UIWindow(frame: CGRect(origin: .zero, size: size))
        let g = CalendarGridView(snapshot: snapshot, viewState: CalendarViewState(span: span, scale: 1, firstDay: monday, scrollMinute: 6 * 60))
        g.frame = window.bounds
        window.addSubview(g)
        window.isHidden = false
        g.layoutIfNeeded()
        g.warm = true
        g.syncWindow(force: false)
        CATransaction.flush()
        return (window, g)
    }

    /// The landscape week and the portrait three days at 1 point per minute. Three grids stay alive so the last one's
    /// footprint is its own, not memory a freed one left to reuse.
    @MainActor
    func testTheBusyWeeksFootprint() {
        for (name, span, size) in [("week landscape", 7, CGSize(width: 852, height: 393)), ("3 days portrait", 3, CGSize(width: 393, height: 760))] {
            var alive: [(UIWindow, CalendarGridView)] = []
            var own = 0
            for _ in 0..<3 {
                let before = Self.footprint()
                alive.append(mount(span: span, size: size))
                own = Self.footprint() - before
            }
            let g = alive[alive.count - 1].1
            let cards = g.cardViews.count
            print(String(
                format: "TPCalendar memory %@: %.1f MB a grid (%.1f KB a card) for %d mounted cards over %d days; card text %.1f MB on a device",
                name, Double(own) / 1_048_576, Double(own) / 1024 / Double(max(1, cards)), cards, g.mounted?.count ?? 0,
                Double(Self.textBytes(g)) / 1_048_576
            ))
            // Structure: only cards that meet the mounted minutes are mounted.
            for v in g.cardViews.values {
                guard let c = v.card else { continue }
                XCTAssertTrue(g.minuteWindow.meets(c.startMin, max(c.endMin, c.startMin + minPackMinutes)))
            }
            for (w, _) in alive { w.isHidden = true }
        }
    }

    /// XCTest's memory and CPU metrics over a mount of the busy week.
    @MainActor
    func testMountingTheBusyWeekMetrics() {
        measure(metrics: [XCTMemoryMetric(), XCTCPUMetric()]) {
            let (window, _) = mount(span: 7, size: CGSize(width: 852, height: 393))
            window.isHidden = true
        }
    }
}
