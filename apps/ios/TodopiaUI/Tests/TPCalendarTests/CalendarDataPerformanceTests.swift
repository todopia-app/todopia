// The glue's cost with a busy store: 500 tasks over a week (timed cards in cascades, all-day bars, daily series) laid
// out into the renderer's snapshot of the week, first cold and then after one task changed (the store's next revision,
// what every edit costs). As GridPerformanceTests: the timings are printed, not asserted (a shared laptop's simulator
// varies; the number to hold is a 120 Hz frame, 8.3 ms); what fails is the structure behind them: a change of one task
// rebuilds one day, and every other day comes back as the same value (the grid's diff stops at a pointer check).
import Foundation
import Testing
import TPCore
import TPModel
import TPProto
@testable import TPCalendar

@MainActor
struct CalendarDataPerformanceTests {
    private static let zone = CalendarPreviewData.zone
    private static let monday = CalendarPreviewData.today
    private static let locale = Locale(identifier: "en_US")

    /// 455 timed tasks (65 a day, cascades of up to three), 35 all-day bars and 10 daily series.
    private static func busy(revision: Int, moved: Bool = false) -> MapPlannerReader {
        var lists: [String: PbList] = [:]
        for (i, color) in ["blue", "green", "red", "orange", "purple"].enumerated() {
            var l = PbList()
            l.id = "list-\(i)"
            l.color = color
            l.kind = .custom
            l.sortKey = "a\(i)V"
            lists[l.id] = l
        }
        var tasks: [String: PbTask] = [:]
        func add(_ id: String, _ edit: (inout PbTask) -> Void) {
            var t = PbTask()
            t.id = id
            t.listID = "list-\(tasks.count % 5)"
            t.title = "Task \(id)"
            t.sortKey = "a\(String(tasks.count, radix: 36))V"
            t.priority = UInt32(tasks.count % 4)
            edit(&t)
            tasks[id] = t
        }
        func timed(_ t: inout PbTask, _ day: EpochDay, _ from: Int, _ to: Int) {
            t.scheduleKind = .timed
            t.startAt = Instants.timestamp(of: atWallTime(day, from, zone))
            t.endAt = Instants.timestamp(of: atWallTime(day, to, zone))
            t.tz = zone.identifier
        }
        for d in 0..<7 {
            for i in 0..<65 {
                let start = 6 * 60 + i * 12
                add("t\(d)-\(i)") { t in
                    // One task of Wednesday moves by an hour in the next revision.
                    let shift = moved && d == 2 && i == 10 ? 60 : 0
                    timed(&t, monday + d, start + shift, start + 30 + shift)
                    if i % 7 == 0 { t.status = .done }
                }
            }
            for i in 0..<5 {
                add("a\(d)-\(i)") { t in
                    t.scheduleKind = .allDay
                    t.startDate = isoOfEpochDay(monday + d)
                    t.endDate = isoOfEpochDay(monday + d + i % 3)
                }
            }
        }
        for i in 0..<10 {
            add("s\(i)") { t in
                timed(&t, monday, 5 * 60 + i * 5, 5 * 60 + i * 5 + 20)
                t.rrule = "FREQ=DAILY"
                t.repeatMode = .due
            }
        }
        return MapPlannerReader(lists: lists, tasks: tasks, revision: revision)
    }

    private static func ms(_ d: Duration) -> Double {
        Double(d.components.seconds) * 1000 + Double(d.components.attoseconds) / 1e15
    }

    @Test func aWeekOfFiveHundredTasksAndAnEditOfOne() throws {
        let first = Self.busy(revision: 1)
        let next = Self.busy(revision: 2, moved: true)
        #expect(first.tasks.count == 500)
        let clock = ContinuousClock()
        let runs = 5
        var cold = Duration.zero
        var warm = Duration.zero
        var last: (CalendarSnapshot, CalendarSnapshot)?
        for _ in 0..<runs {
            let feature = CalendarFeature()
            var a: CalendarSnapshot!
            var b: CalendarSnapshot!
            cold += clock.measure {
                a = feature.snapshot(first, from: Self.monday, to: Self.monday + 6, now: CalendarPreviewData.now, zone: Self.zone, locale: Self.locale)
            }
            warm += clock.measure {
                b = feature.snapshot(next, from: Self.monday, to: Self.monday + 6, now: CalendarPreviewData.now, zone: Self.zone, locale: Self.locale)
            }
            last = (a, b)
        }
        print(String(
            format: "TPCalendar perf snapshot of a 500-task week: %.3f ms cold, %.3f ms after one edit (mean of %d)",
            Self.ms(cold) / Double(runs), Self.ms(warm) / Double(runs), runs
        ))
        let (a, b) = try #require(last)
        #expect(a.days.values.reduce(0) { $0 + $1.cards.count } == 7 * 65 + 7 * 10)
        // The edited Wednesday is a new day; every other day is the last value, its cards' storage included.
        for day in Self.monday...(Self.monday + 6) {
            let before = try #require(a.days[day])
            let after = try #require(b.days[day])
            if day == Self.monday + 2 {
                #expect(before != after)
            } else {
                #expect(before == after)
                let same = before.cards.withUnsafeBufferPointer { p in
                    after.cards.withUnsafeBufferPointer { q in p.baseAddress == q.baseAddress }
                }
                #expect(same, "day \(day - Self.monday) was rebuilt")
            }
        }
        #expect(a.header == b.header)
    }
}
