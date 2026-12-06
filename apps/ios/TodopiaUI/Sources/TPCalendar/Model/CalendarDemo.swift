// Port of apps/android/feature/calendar/src/main/kotlin/com/todopia/feature/calendar/CalendarPreviewData.kt, as placed
// items: the Kotlin builds a store and lets the model lay it out; TPModel's layout is not here yet, so the demo week is
// placed by hand (the cascade columns and the header lanes as `layoutDay` / `layoutHeader` would make them). For
// previews, screenshots and the performance tests; ids are stable strings.
import Foundation
import TPModel
public import TPCore

nonisolated public enum CalendarDemo {
    /// The default day: Monday 23 November 2026.
    public static let today = epochDayOfCivil(2026, 11, 23)

    /// A realistic week of `today` (weeks start on Monday): overlapping meetings, a daily stand-up whose later days are
    /// virtual occurrences, done and won't-do tasks, a task with subtasks, a zero-length task, a long title, one- and
    /// multi-day all-day bars (three lanes: more than the header shows), a flight across midnight, a covered card.
    public static func snapshot(
        today: EpochDay = CalendarDemo.today,
        nowMinute: Int = 10 * 60 + 40,
        prefs: CalendarPrefs = CalendarPrefs()
    ) -> CalendarSnapshot {
        let mon = weekStartDay(today, 1)
        var b = Builder(prefs: prefs)
        // Monday: overlapping meetings, a repeating stand-up, a done workout, a parent with subtasks.
        b.card("gym", mon, 7 * 60, 8 * 60, .red, "Gym", done: true)
        b.card("standup", mon, 9 * 60, 9 * 60 + 15, .blue, "Stand-up", repeats: true)
        b.card("design-review", mon, 10 * 60, 11 * 60 + 30, .blue, "Design review", priority: .high, column: 0, columns: 2)
        b.card("one-on-one", mon, 10 * 60 + 30, 11 * 60, .blue, "1:1 with Sam", priority: .medium, column: 1, columns: 2)
        b.card("budget", mon, 11 * 60, 12 * 60, .blue, "Budget sync", column: 1, columns: 2)
        b.card("lunch", mon, 12 * 60 + 30, 13 * 60 + 30, .green, "Lunch with Ana", cover: URL(string: "https://images.unsplash.com/demo-lunch"))
        b.card("plan-trip", mon, 15 * 60, 16 * 60, .green, "Plan the trip", subtasks: (1, 3))
        b.card("bank", mon, 17 * 60, 17 * 60, .amber, "Call the bank")
        b.card("planning", mon, 18 * 60, 19 * 60 + 30, .purple, "Write the quarterly planning document for the leadership offsite review")
        // Tuesday: a long block, a won't-do appointment, the stand-up's occurrence.
        let tue = mon + 1
        b.card("standup@\(tue)", mon + 1, 9 * 60, 9 * 60 + 15, .blue, "Stand-up", repeats: true, virtual: true, task: "standup")
        b.card("dentist", tue, 9 * 60 + 30, 10 * 60 + 15, .red, "Dentist", wontDo: true)
        b.card("report", tue, 14 * 60, 16 * 60, .blue, "Write the quarterly report", priority: .low)
        b.card("course", tue, 19 * 60, 20 * 60 + 30, .purple, "Swift course")
        // Wednesday and Thursday.
        let wed = mon + 2
        b.card("standup@\(wed)", wed, 9 * 60, 9 * 60 + 15, .blue, "Stand-up", repeats: true, virtual: true, task: "standup")
        b.card("retro", wed, 16 * 60, 17 * 60, .blue, "Retro")
        let thu = mon + 3
        b.card("standup@\(thu)", thu, 9 * 60, 9 * 60 + 15, .blue, "Stand-up", repeats: true, virtual: true, task: "standup")
        b.card("dinner", thu, 19 * 60, 21 * 60, .pink, "Dinner with the team")
        // Friday to Sunday.
        let fri = mon + 4
        b.card("standup@\(fri)", fri, 9 * 60, 9 * 60 + 15, .blue, "Stand-up", repeats: true, virtual: true, task: "standup")
        b.card("movie", fri, 20 * 60, 22 * 60 + 30, .green, "Movie night")
        b.card("brunch", mon + 6, 11 * 60, 12 * 60 + 30, .green, "Brunch")
        b.card("call-mum", mon + 6, 18 * 60, 18 * 60 + 30, .green, "Call Mum")
        // The header: lanes as layoutHeader packs them.
        b.bar("passport", mon, mon, lane: 0, .amber, "Renew passport", done: true)
        b.bar("visitors", tue, mon + 5, lane: 2, .orange, "Visitors in town")
        b.bar("offsite", wed, thu, lane: 0, .blue, "Team offsite")
        b.bar("parcel", wed, wed, lane: 1, .amber, "Pick up the parcel")
        b.bar("flight", thu, fri, lane: 1, .green, "Flight to Lisbon", startMin: 22 * 60, endMin: 90)
        b.bar("rent", fri, fri, lane: 0, .amber, "Pay the rent", priority: .high)
        b.bar("hike", mon + 5, mon + 5, lane: 0, .red, "Hike")
        return b.snapshot(from: mon - 7, to: mon + 13, today: today, nowMinute: nowMinute)
    }

    /// A busy calendar for the performance tests: `cardsPerDay` cards on each day of `from` ... `to`, in cascades of
    /// three overlapping cards, a few done, some with subtasks and repeats, and a header bar every other day.
    public static func busy(
        from: EpochDay,
        to: EpochDay,
        cardsPerDay: Int,
        today: EpochDay = CalendarDemo.today,
        prefs: CalendarPrefs = CalendarPrefs()
    ) -> CalendarSnapshot {
        var b = Builder(prefs: prefs)
        let hues = CalendarHue.allCases
        for day in from...to {
            for i in 0..<cardsPerDay {
                // Groups of three cards over one slot: a cascade of three columns.
                let group = i / 3
                let slot = (1440 - 60) * group / max(1, (cardsPerDay + 2) / 3)
                let start = slot / 5 * 5
                let length = 30 + 15 * (i % 4)
                b.card(
                    "busy-\(day)-\(i)", day, start, min(1440, start + length), hues[(day + i) % hues.count],
                    "Task \(i + 1) of day \(day - from + 1)",
                    priority: CalendarPriority(rawValue: i % 4) ?? .none,
                    done: i % 7 == 0, repeats: i % 11 == 0, subtasks: i % 5 == 0 ? (i % 3, 3) : nil,
                    column: i % 3, columns: min(3, cardsPerDay - group * 3)
                )
            }
            if (day - from) % 2 == 0 {
                b.bar("busy-bar-\(day)", day, min(to, day + 1), lane: (day - from) / 2 % 2, hues[day % hues.count], "All-day \(day - from + 1)")
            }
        }
        return b.snapshot(from: from, to: to, today: today, nowMinute: 10 * 60)
    }

    struct Builder {
        let prefs: CalendarPrefs
        var cards: [EpochDay: [CalendarCard]] = [:]
        var bars: [CalendarBar] = []

        mutating func card(
            _ id: String,
            _ day: EpochDay,
            _ start: Int,
            _ end: Int,
            _ hue: CalendarHue,
            _ title: String,
            priority: CalendarPriority = .none,
            done: Bool = false,
            wontDo: Bool = false,
            repeats: Bool = false,
            virtual: Bool = false,
            subtasks: (Int, Int)? = nil,
            column: Int = 0,
            columns: Int = 1,
            cover: URL? = nil,
            task: String? = nil
        ) {
            let look = TaskLook(
                title: title, hue: hue, priority: priority, repeats: repeats,
                subtasksDone: subtasks?.0 ?? 0, subtasksTotal: subtasks?.1 ?? 0, coverURL: cover
            )
            let ends = end > start ? formatTimeRange(start, end, hour12: prefs.hour12) : nil
            let startText = ends?.start ?? formatTime(start, hour12: prefs.hour12)
            let range = ends.map { "\($0.start)–\($0.end)" } ?? startText
            let label = "\(title), \(formatDay(day, .chip, prefs.locale)), \(range)"
            cards[day, default: []].append(CalendarCard(
                key: id, task: task ?? id, occ: virtual ? isoOfEpochDay(day) : nil, day: day, startMin: start, endMin: end,
                column: column, columns: columns, state: ItemState(done: done, wontDo: wontDo, virtual: virtual), look: look,
                start: startText, end: ends?.end, label: label
            ))
        }

        mutating func bar(
            _ id: String,
            _ from: EpochDay,
            _ to: EpochDay,
            lane: Int,
            _ hue: CalendarHue,
            _ title: String,
            priority: CalendarPriority = .none,
            done: Bool = false,
            startMin: Int? = nil,
            endMin: Int? = nil
        ) {
            let time = startMin.map { formatTime($0, hour12: prefs.hour12) }
            let first = formatDay(from, .chip, prefs.locale)
            let dates = to == from ? first : "\(first) – \(formatDay(to, .chip, prefs.locale))"
            bars.append(CalendarBar(
                key: id, task: id, from: from, to: to, lane: lane, startCol: from, span: to - from + 1,
                state: ItemState(done: done), look: TaskLook(title: title, hue: hue, priority: priority),
                time: time, label: "\(title), \(dates)\(time.map { ", \($0)" } ?? "")", startMin: startMin, endMin: endMin
            ))
        }

        func snapshot(from: EpochDay, to: EpochDay, today: EpochDay, nowMinute: Int) -> CalendarSnapshot {
            var days: [CalendarDay] = []
            let placed = bars.map { b -> CalendarBar in
                var p = b
                let s = max(b.from, from)
                let e = min(b.to, to)
                p.startCol = s - from
                p.span = e - s + 1
                p.clippedStart = b.from < from
                p.clippedEnd = b.to > to
                return p
            }
            for day in from...to {
                let list = (cards[day] ?? []).sorted { ($0.column, $0.startMin) < ($1.column, $1.startMin) }
                var done = 0
                var total = 0
                for c in list where !c.state.wontDo {
                    total += 1
                    if c.state.done { done += 1 }
                }
                for b in placed where b.from <= day && day <= b.to && !b.state.wontDo {
                    total += 1
                    if b.state.done { done += 1 }
                }
                if !list.isEmpty || total > 0 {
                    days.append(CalendarDay(day: day, cards: list, progress: DayProgress(done: done, total: total)))
                }
            }
            let lanes = (placed.map(\.lane).max() ?? -1) + 1
            return CalendarSnapshot(
                from: from, to: to, days: days, header: CalendarHeader(from: from, to: to, bars: placed, laneCount: lanes),
                today: today, nowMinute: nowMinute, prefs: prefs
            )
        }
    }
}
