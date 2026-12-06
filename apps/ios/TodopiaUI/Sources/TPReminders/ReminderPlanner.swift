// Port of the reminder hook of apps/android/app/src/main/kotlin/com/todopia/app/wiring/AppGraph.kt (`computeFires`:
// `ReminderFires.next` over every task in the device's zone) and of `ReminderEngine`'s choice of the earliest fires,
// with the one difference iOS forces: Android arms one alarm for the next fire and recomputes when it rings; iOS
// delivers a local notification without running any code of ours, so the plan holds the earliest `limit` fires of every
// reminder — the occurrences of a repeating task included — and is recomputed whenever the app runs.
public import Foundation
public import TPModel
public import TPProto
import TPCore

/// What the plan needs from the device besides the data: the zone the fires are read in (the device's; an all-day
/// reminder fires on it, ADR 0018), the locale and clock style the "when" is written in, and the words.
public nonisolated struct ReminderFormat: Sendable {
    public let zone: TimeZone
    public let locale: Locale
    public let hour12: Bool
    public let words: ReminderWords

    public init(zone: TimeZone, locale: Locale, hour12: Bool, words: ReminderWords) {
        self.zone = zone
        self.locale = locale
        self.hour12 = hour12
        self.words = words
    }
}

public nonisolated enum ReminderPlanner {
    /// iOS keeps the soonest 64 pending requests of an app; the plan leaves room for snoozes.
    public static let limit = 60

    /// The earliest `limit` fires after `now` of every reminder of every live to-do task with a schedule, earliest first
    /// (ties by task id, then reminder code): a plain task's own fires, a series' fires occurrence by occurrence
    /// (`ReminderFires.nextFire` with the server's semantics). A closed, trashed, backlog or note task, a task without
    /// a readable schedule and a reminder of the other kind than its schedule have none.
    public static func plan(
        tasks: [String: PbTask],
        lists: [String: PbList],
        now: Date,
        limit: Int = limit,
        format: ReminderFormat
    ) -> [ReminderRequest] {
        guard limit > 0 else { return [] }
        // One stream per (task, reminder): its next fire after the last one taken. The pool keeps the streams' heads
        // sorted descending, so the earliest is the last element and a successor is a binary-search insert.
        var pool: [Head] = []
        for task in tasks.values where !task.reminders.isEmpty {
            // The fires' own rule: a task with a series takes them occurrence by occurrence.
            let series = Series.of(task) != nil
            for reminder in remindersOf(task.reminders) {
                guard let fire = ReminderFires.nextFire(task, reminder, userZone: format.zone, after: now) else {
                    continue
                }
                pool.append(Head(fire: fire, task: task, reminder: reminder, series: series))
            }
        }
        pool.sort { $0.sortsAfter($1) }

        var out: [ReminderRequest] = []
        var seen = Set<String>()
        // Every pop either adds a request or is a duplicate id (two reminders of one task that fire at the same instant
        // after a DST gap resolved both to it); a stream that never ends is cut by the limit, so the loop is bounded.
        var pops = 0
        while out.count < limit, pops < limit * 4, let head = pool.popLast() {
            pops += 1
            let request = request(head, lists: lists, format: format)
            if seen.insert(request.id).inserted { out.append(request) }
            if let next = ReminderFires.nextFire(head.task, head.reminder, userZone: format.zone, after: head.fire.fireAt) {
                let successor = Head(fire: next, task: head.task, reminder: head.reminder, series: head.series)
                let at = pool.partitioningIndex { !$0.sortsAfter(successor) }
                pool.insert(successor, at: at)
            }
        }
        return out
    }

    /// The plan over a reader's rows.
    public static func plan(reader: any PlannerReader, now: Date, limit: Int = limit, format: ReminderFormat) -> [ReminderRequest] {
        plan(tasks: reader.tasks, lists: reader.lists, now: now, limit: limit, format: format)
    }

    /// A fire more than an hour late is not delivered (`ReminderFires.lateWindow`).
    public static func isTooLate(fireAt: Date, now: Date) -> Bool {
        now > fireAt.addingTimeInterval(ReminderFires.lateWindow)
    }

    private struct Head {
        let fire: Fire
        let task: PbTask
        let reminder: Reminder
        /// The task is a series: its fires carry their occurrence's day as the target's anchor.
        let series: Bool

        /// Whether this head fires after `other` (the pool's descending order).
        func sortsAfter(_ other: Head) -> Bool {
            if fire.fireAt != other.fire.fireAt { return fire.fireAt > other.fire.fireAt }
            if task.id != other.task.id { return task.id > other.task.id }
            return reminder.code > other.reminder.code
        }
    }

    /// The notification of a fire. The "when" is read as of the fire's own instant: a reminder a day ahead says
    /// "Tomorrow 9:00 AM" when it shows, not when it is planned.
    private static func request(_ head: Head, lists: [String: PbList], format: ReminderFormat) -> ReminderRequest {
        let fire = head.fire
        let fireAt = ReminderIds.wholeSeconds(fire.fireAt)
        let whenLabel = ReminderText.whenLabel(
            fire.start,
            now: fireAt,
            zone: format.zone,
            hour12: format.hour12,
            locale: format.locale,
            words: format.words
        )
        let list = lists[head.task.listID]?.name
        return ReminderRequest(
            id: ReminderIds.planned(taskId: fire.taskId, occurrence: fire.occurrence, fireAt: fireAt),
            kind: .planned,
            fireAt: fireAt,
            title: ReminderText.title(head.task.title, whenLabel: whenLabel, words: format.words),
            subtitle: list.flatMap { $0.isEmpty ? nil : $0 },
            target: ReminderTarget(
                taskId: fire.taskId,
                occurrence: fire.dueSeries ? isoOfEpochDay(fire.occurrence) : nil,
                anchor: head.series ? isoOfEpochDay(fire.occurrence) : nil
            )
        )
    }
}

extension Array {
    /// The index of the first element for which `isPastPoint` is true, in an array partitioned by it (`endIndex` if none).
    nonisolated fileprivate func partitioningIndex(where isPastPoint: (Element) -> Bool) -> Int {
        var low = 0
        var high = count
        while low < high {
            let mid = (low + high) / 2
            if isPastPoint(self[mid]) { high = mid } else { low = mid + 1 }
        }
        return low
    }
}
