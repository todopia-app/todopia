// No Kotlin counterpart (Android measures its calendar on the device, `make bench-android`): the calendar's model work
// for one week of a busy account, as the screen does it per revision — one `dayItems` pass over the store, the series
// built once, their occurrences, each day's cascade, the header lanes and the day rings — and the frames that only read
// the memo. A loose budget that prints the timings and fails only on a regression by an order of magnitude.
import Foundation
import Testing
import TPCore
import TPProto
@testable import TPModel

struct CalendarBudgetTests {
    private static let berlin = zone("Europe/Berlin")
    private static let monday = day("2026-11-16")

    /// 500 tasks over the week (timed cards in overlapping clusters, all-day bars, nights across midnight, a few done)
    /// and 50 repeating series (daily and weekly, timed and all-day, some in New York), plus 2 000 tasks of other weeks.
    private static func store() -> MapPlannerReader {
        var tasks: [PbTask] = []
        func iso(_ d: Int, _ minute: Int) -> String {
            rfc3339(atWallTime(d, minute, berlin))
        }
        for i in 0..<500 {
            let d = monday + i % 7
            let id = String(format: "w%04d", i)
            switch i % 20 {
            case 0, 1, 2:
                tasks.append(allDayTask(id, isoOfEpochDay(d), isoOfEpochDay(d + i % 3)))
            case 3:
                tasks.append(timedTask(id, iso(d, 22 * 60), iso(d + 1, 90)))
            default:
                let start = 7 * 60 + (i * 37) % (12 * 60)
                tasks.append(timedTask(id, iso(d, start), iso(d, start + 30 + (i % 4) * 30), status: i % 9 == 0 ? .done : .todo))
            }
        }
        for i in 0..<2000 {
            let d = monday + 14 + i % 300
            tasks.append(timedTask(String(format: "o%04d", i), iso(d, 9 * 60), iso(d, 10 * 60)))
        }
        for i in 0..<50 {
            let id = String(format: "s%03d", i)
            let rule = i % 2 == 0 ? "FREQ=DAILY" : "FREQ=WEEKLY;BYDAY=MO,WE,FR"
            let start = monday - 30 + i % 20
            if i % 5 == 0 {
                tasks.append(repeatingAllDay(id, rule, isoOfEpochDay(start)))
            } else {
                let tz = i % 7 == 0 ? "America/New_York" : "Europe/Berlin"
                let z = zone(tz)
                let s = atWallTime(start, 8 * 60 + i * 13 % 600, z)
                tasks.append(repeatingTimed(id, rule, rfc3339(s), rfc3339(Instants.adding(1800, to: s)), tz))
            }
        }
        return views(tasks: tasks)
    }

    /// The week as the screen lays it out per revision.
    private struct Week: Equatable {
        var grid: [EpochDay: [String: ColumnPlacement]] = [:]
        var header: HeaderLayout
        var rings: [DayProgress]
    }

    private static func layOut(_ r: any PlannerReader) -> Week {
        let from = monday
        let to = monday + 6
        let tasks = dayItems(r, from: from, to: to, zone: berlin)
        let series = calendarSeries(r)
        let occurrences = occurrenceItems(series, from: from, to: to, zone: berlin) { _ in monday }
        let grid = tasks.grid + occurrences.grid
        let header = mergeHeader([tasks.header, occurrences.header])
        var byDay: [EpochDay: [GridCard]] = [:]
        for item in grid { byDay[item.day, default: []].append(item) }
        var week = Week(
            header: layoutHeader(DayRange(from, to), header),
            rings: dayProgresses(DayRange(from, to), grid: grid, header: header)
        )
        for (d, items) in byDay { week.grid[d] = layoutDay(items) }
        return week
    }

    private static func ms(_ d: Duration) -> Double {
        Double(d.components.seconds) * 1000 + Double(d.components.attoseconds) / 1e15
    }

    @Test func laysOutAWeekOf500TasksAnd50SeriesWithinTheBudget() {
        let r = Self.store()
        let clock = ContinuousClock()
        var first: Week?
        let cold = clock.measure { first = Self.layOut(r) }
        guard let first else { return }
        let cards = first.grid.values.reduce(0) { $0 + $1.count }
        #expect(cards > 400)
        #expect(first.header.lanes.count > 50)
        // The best of a few runs: the suite runs beside it.
        var warm = Duration.seconds(3600)
        for _ in 0..<10 {
            var again: Week?
            warm = min(warm, clock.measure { again = Self.layOut(r) })
            #expect(again == first)
        }
        // The frames between revisions read the memo.
        let memo = Memo<Int, Week> { _ in Self.layOut(r) }
        _ = memo.get(r.revision, 0)
        let frames = 1000
        let memoized = clock.measure { for _ in 0..<frames { _ = memo.get(r.revision, 0) } }
        print(String(
            format: "calendar budget: a week of 500 tasks + 50 series (%d cards, %d bars): cold %.2f ms, warm %.2f ms (best of 10); a memoised frame %.4f ms",
            cards, first.header.lanes.count, Self.ms(cold), Self.ms(warm), Self.ms(memoized) / Double(frames)
        ))
        #expect(warm < .milliseconds(200), "a week took \(warm)")
    }
}
