// The fixture account's store (the UI smoke suite, demos and screenshots): TPCalendar's `CalendarPreviewData` week
// (five coloured lists, overlapping meetings, a daily stand-up, done and won't-do tasks, a task with subtasks, all-day
// bars, a flight across midnight) on the week of today, with every id a UUID as the server's are, plus what the Tasks
// tab and search need: a card at the current hour, open Inbox tasks without a date, a tagged task, a note, a nested
// list. Rows as a bootstrap leaves them (confirmed, with the cursor), so the engine starts in step and offline.
import Foundation
import TPAuth
import TPCalendar
import TPCore
import TPModel
import TPProto
import TPSync

nonisolated enum FixtureData {
    static let userID = "01900000-0000-7000-8000-00000000f0a1"
    static let workspaceID = "01900000-0000-7000-8000-00000000f0a2"
    /// The Inbox's id (the UI tests name its "Completed (N)" row by it: `done.<id>`).
    static let inboxID = "01900000-0000-7000-8000-00000000f101"
    /// The UUIDv5 namespace of the other fixture ids (stable, so screenshots and tests see the same rows each launch).
    static let namespace = "6f3d6c1e-8a51-4c27-9a3e-2d1b6f0f7a10"

    /// The fixture's signed-in account (the token is never sent: the fixture's network does not connect).
    static let account = StoredAccount(
        token: String(repeating: "f", count: 43), userId: userID, workspaceId: workspaceID, email: "demo@todopia.app"
    )

    /// Titles the UI tests look for.
    enum Titles {
        static let now = "Plan the sprint"
        static let inbox = ["Buy groceries", "Reply to Ana", "Renew the gym membership"]
        static let note = "Gift ideas"
    }

    /// A fixture id for a preview id (`list-work`, `standup`, …).
    static func id(_ name: String) -> String {
        if name == "list-inbox" { return inboxID }
        do {
            return try Ids.uuidv5(namespace: namespace, name: "fixture:" + name)
        } catch {
            preconditionFailure("the fixture namespace is a UUID") // a constant above
        }
    }

    /// What a database would hold after a bootstrap of the fixture account at `now` in `zone`.
    static func loaded(now: Date, zone: TimeZone) -> Loaded {
        let rows = rows(now: now, zone: zone)
        return Loaded(
            meta: ["cursor:\(workspaceID)": "1", "kinds:\(workspaceID)": Kind.snapshotShape],
            rows: rows.map { StoredRow(kind: $0.kind, row: $0, rev: 1) },
            outbox: []
        )
    }

    /// Every row of the fixture account.
    static func rows(now: Date, zone: TimeZone) -> [Row] {
        let wall = wallClock(now, zone)
        let today = wall.day
        let preview = CalendarPreviewData.reader(today: today, zone: zone)
        var lists: [PbList] = preview.lists.values.map { l in
            var l = l
            l.id = id(l.id)
            l.workspaceID = workspaceID
            if !l.parentID.isEmpty { l.parentID = id(l.parentID) }
            return l
        }
        var tasks: [PbTask] = preview.tasks.values.map { t in
            var t = t
            t.id = id(t.id)
            t.workspaceID = workspaceID
            t.listID = id(t.listID)
            if !t.parentTaskID.isEmpty { t.parentTaskID = id(t.parentTaskID) }
            if t.status == .done || t.status == .wontDo { t.completedAt = Instants.timestamp(of: now) }
            return t
        }

        var order = 0
        func key() -> String {
            defer { order += 1 }
            let n = String(order)
            return "b" + String(repeating: "0", count: max(0, 3 - n.count)) + n + "V"
        }
        var side = PbList()
        side.id = id("list-side")
        side.workspaceID = workspaceID
        side.parentID = id("list-work")
        side.name = "Side project"
        side.color = "pink"
        side.kind = .custom
        side.sortKey = key()
        lists.append(side)

        func task(_ name: String, _ list: String, _ title: String, status: PbTaskStatus = .todo) -> PbTask {
            var t = PbTask()
            t.id = id(name)
            t.workspaceID = workspaceID
            t.listID = list
            t.title = title
            t.status = status
            t.sortKey = key()
            return t
        }

        // A card two hours before the current one: on screen when the calendar opens (the grid scrolls to now, a third
        // down), clear of the tab bar even late in the evening.
        let start = min(max(wall.minute / 60 * 60 - 120, 0), 22 * 60)
        var current = task("now", id("list-work"), Titles.now)
        current.priority = 2
        current.scheduleKind = .timed
        current.startAt = Instants.timestamp(of: atWallTime(today, start, zone))
        current.endAt = Instants.timestamp(of: atWallTime(today, start + 60, zone))
        current.tz = zone.identifier
        tasks.append(current)

        // The Tasks tab: open Inbox tasks without a date (scheduled tasks are on the calendar, hidden from the lists).
        var groceries = task("groceries", inboxID, Titles.inbox[0])
        groceries.descriptionMd = "- Oat milk\n- Apples\n- Coffee beans"
        tasks.append(groceries)
        tasks.append(task("reply-ana", inboxID, Titles.inbox[1]))
        var gym = task("gym-membership", inboxID, Titles.inbox[2])
        gym.priority = 1
        tasks.append(gym)
        var note = task("gift-ideas", id("list-personal"), Titles.note, status: .note)
        note.descriptionMd = "A book for Sam, a scarf for Mum."
        tasks.append(note)
        tasks.append(task("landing", side.id, "Sketch the landing page"))
        tasks.append(task("domain", side.id, "Renew the domain", status: .done))

        var errand = PbTag()
        errand.id = id("tag-errand")
        errand.workspaceID = workspaceID
        errand.name = "errand"
        errand.color = "amber"
        errand.sortKey = "a001V"
        var link = PbTaskTag()
        link.workspaceID = workspaceID
        link.taskID = groceries.id
        link.tagID = errand.id
        do {
            link.id = try linkId(link.taskID, link.tagID)
        } catch {
            preconditionFailure("fixture ids are UUIDs")
        }

        var settings = preview.settings ?? PbUserSettings()
        settings.id = id("settings")
        settings.workspaceID = workspaceID
        settings.userID = userID
        settings.timezone = zone.identifier
        // A Single theme, so a pick in Settings shows whatever the simulator's appearance is.
        settings.theme = "light"

        return lists.map(Row.list) + tasks.map(Row.task) + [.tag(errand), .taskTag(link), .userSettings(settings)]
    }
}
