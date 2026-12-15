// Port of apps/android/feature/calendar/src/main/kotlin/com/todopia/feature/calendar/CalendarPreviewData.kt
// The renderer's `CalendarDemo` is a week placed by hand (no store); this is the same kind of week as a store, which the
// feature lays out: for previews of the glue, its tests and a demo mode.
public import Foundation
public import TPCore
public import TPModel
public import TPProto

/// A realistic week for previews, screenshots and a demo mode: five coloured lists; on the week of `today` (weeks start
/// on Monday) overlapping meetings, a daily stand-up (a repeating task: its later days are virtual occurrences), done
/// and won't-do tasks, a task with subtasks, one- and two-day all-day bars and a flight across midnight (a timed bar).
/// Ids are stable strings, so a screenshot is the same every time.
nonisolated public enum CalendarPreviewData {
    /// The default day: Monday 23 November 2026.
    public static let today: EpochDay = epochDayOfCivil(2026, 11, 23)

    public static let zone = TimeZone(identifier: "Europe/Berlin")!

    public static let work = "list-work"

    /// "Now" of the previews: 10:40 on `today` in `zone`.
    public static var now: Date { atWallTime(today, 10 * 60 + 40, zone) }

    /// The store of the week of `today` in `zone`.
    public static func reader(today: EpochDay = today, zone: TimeZone = zone, revision: Int = 1) -> MapPlannerReader {
        let monday = weekStartDay(today, 1)
        var b = Builder(zone: zone)
        b.list(inbox, "Inbox", "", .inbox)
        b.list(work, "Work", "blue")
        b.list(personal, "Personal", "green")
        b.list(health, "Health", "red")
        b.list(home, "Home", "amber")
        b.list(study, "Study", "purple")

        // Monday: overlapping meetings, a repeating stand-up, a done workout, a parent with subtasks.
        b.timed("standup", work, "Stand-up", monday, 9 * 60, 9 * 60 + 15, rrule: "FREQ=DAILY;COUNT=5")
        b.timed("design-review", work, "Design review", monday, 10 * 60, 11 * 60 + 30, priority: 3)
        b.timed("one-on-one", work, "1:1 with Sam", monday, 10 * 60 + 30, 11 * 60, priority: 2)
        b.timed("budget", work, "Budget sync", monday, 11 * 60, 12 * 60)
        b.timed("lunch", personal, "Lunch with Ana", monday, 12 * 60 + 30, 13 * 60 + 30)
        b.timed("plan-trip", personal, "Plan the trip", monday, 15 * 60, 16 * 60)
        b.child("trip-flights", "plan-trip", personal, "Book flights", .done)
        b.child("trip-hotel", "plan-trip", personal, "Book a hotel", .todo)
        b.child("trip-pack", "plan-trip", personal, "Packing list", .todo)
        b.timed("gym", health, "Gym", monday, 7 * 60, 8 * 60, status: .done)
        b.allDay("passport", home, "Renew passport", monday, monday, status: .done)

        // Tuesday: a long block, a won't-do appointment.
        let tuesday = monday + 1
        b.timed("report", work, "Write the quarterly report", tuesday, 14 * 60, 16 * 60, priority: 1)
        b.timed("dentist", health, "Dentist", tuesday, 9 * 60 + 30, 10 * 60 + 15, status: .wontDo)
        b.timed("course", study, "Kotlin course", tuesday, 19 * 60, 20 * 60 + 30)

        // Wednesday and Thursday: a two-day offsite, a parcel, a flight across midnight.
        let wednesday = monday + 2
        b.allDay("offsite", work, "Team offsite", wednesday, wednesday + 1)
        b.allDay("parcel", home, "Pick up the parcel", wednesday, wednesday)
        b.timed("retro", work, "Retro", wednesday, 16 * 60, 17 * 60)
        let thursday = monday + 3
        b.timedAcross("flight", personal, "Flight to Lisbon", thursday, 22 * 60, thursday + 1, 90)

        // Friday to Sunday.
        let friday = monday + 4
        b.allDay("rent", home, "Pay the rent", friday, friday, priority: 3)
        b.timed("movie", personal, "Movie night", friday, 20 * 60, 22 * 60 + 30)
        b.allDay("hike", health, "Hike", monday + 5, monday + 5)
        b.timed("brunch", personal, "Brunch", monday + 6, 11 * 60, 12 * 60 + 30)
        b.timed("call-mum", personal, "Call Mum", monday + 6, 18 * 60, 18 * 60 + 30)

        var settings = PbUserSettings()
        settings.id = "settings"
        settings.weekStart = 1
        settings.timeFormat = .h12 // the preview week reads 12-hour (its tests assert "9:00 AM")
        settings.defaultDurationMin = 60
        settings.highlightWeekends = true
        return MapPlannerReader(lists: b.lists, tasks: b.tasks, settings: settings, revision: revision)
    }

    private static let inbox = "list-inbox"
    private static let personal = "list-personal"
    private static let health = "list-health"
    private static let home = "list-home"
    private static let study = "list-study"

    private struct Builder {
        let zone: TimeZone
        var lists: [String: PbList] = [:]
        var tasks: [String: PbTask] = [:]
        private var order = 0

        init(zone: TimeZone) { self.zone = zone }

        /// A valid sort key (base-62 digits, never ending in 0), increasing with each call.
        private mutating func key() -> String {
            defer { order += 1 }
            let n = String(order)
            return "a" + String(repeating: "0", count: max(0, 3 - n.count)) + n + "V"
        }

        mutating func list(_ id: String, _ name: String, _ color: String, _ kind: PbListKind = .custom) {
            var l = PbList()
            l.id = id
            l.name = name
            l.color = color
            l.kind = kind
            l.sortKey = key()
            lists[id] = l
        }

        private mutating func task(_ id: String, _ list: String, _ title: String, _ status: PbTaskStatus) -> PbTask {
            var t = PbTask()
            t.id = id
            t.listID = list
            t.title = title
            t.status = status
            t.sortKey = key()
            return t
        }

        mutating func timed(
            _ id: String, _ list: String, _ title: String, _ day: EpochDay, _ from: Int, _ to: Int,
            priority: UInt32 = 0, status: PbTaskStatus = .todo, rrule: String = ""
        ) {
            timedAcross(id, list, title, day, from, day, to, priority: priority, status: status, rrule: rrule)
        }

        mutating func timedAcross(
            _ id: String, _ list: String, _ title: String, _ day: EpochDay, _ from: Int, _ endDay: EpochDay, _ to: Int,
            priority: UInt32 = 0, status: PbTaskStatus = .todo, rrule: String = ""
        ) {
            var t = task(id, list, title, status)
            t.priority = priority
            t.scheduleKind = .timed
            t.startAt = Instants.timestamp(of: atWallTime(day, from, zone))
            t.endAt = Instants.timestamp(of: atWallTime(endDay, to, zone))
            t.tz = zone.identifier
            t.rrule = rrule
            t.repeatMode = rrule.isEmpty ? .unspecified : .due
            tasks[id] = t
        }

        mutating func allDay(
            _ id: String, _ list: String, _ title: String, _ from: EpochDay, _ to: EpochDay, priority: UInt32 = 0,
            status: PbTaskStatus = .todo
        ) {
            var t = task(id, list, title, status)
            t.priority = priority
            t.scheduleKind = .allDay
            t.startDate = isoOfEpochDay(from)
            t.endDate = isoOfEpochDay(to)
            tasks[id] = t
        }

        mutating func child(_ id: String, _ parent: String, _ list: String, _ title: String, _ status: PbTaskStatus) {
            var t = task(id, list, title, status)
            t.parentTaskID = parent
            tasks[id] = t
        }
    }
}
