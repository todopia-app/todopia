// Port of apps/android/commands/src/test/kotlin/com/todopia/commands/InvertTest.kt (web/src/lib/commands/invert.test.ts)
import Foundation
import Testing
@testable import TPCommands
import TPModel
import TPProto

// UUIDv7-shaped client mutation ids (rebase stamps a DELETE with the embedded time).
private let M1 = "018f0000-0000-7000-8000-000000000001"
private let M2 = "018f0000-0000-7000-8000-000000000002"
private let M3 = "018f0000-0000-7000-8000-000000000003"

private func pre(
    _ tasks: [PbTask] = [],
    lists: [PbList] = [],
    tags: [PbTag] = [],
    links: [PbTaskTag] = [],
    settings: PbUserSettings? = nil
) -> MapPlannerReader {
    MapPlannerReader(
        lists: Dictionary(lists.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b }),
        tasks: Dictionary(tasks.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b }),
        tags: Dictionary(tags.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b }),
        taskTags: Dictionary(links.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b }),
        settings: settings
    )
}

private func mut(
    _ cmid: String,
    _ op: PbOp,
    _ id: String,
    entity: PbEntityKind = .task,
    paths: [String]? = nil,
    batch: String = "",
    task: PbTask? = nil,
    list: PbList? = nil,
    tag: PbTag? = nil,
    link: PbTaskTag? = nil,
    settings: PbUserSettings? = nil,
    attachment: PbAttachment? = nil
) -> PbMutation {
    var m = PbMutation()
    m.clientMutID = cmid
    m.op = op
    m.id = id
    m.entity = entity
    if let paths {
        var mask = Google_Protobuf_FieldMask()
        mask.paths = paths
        m.mask = mask
    }
    m.trashBatchID = batch
    if var r = task {
        r.id = id
        m.task = r
    } else if var r = list {
        r.id = id
        m.list = r
        m.entity = .list
    } else if var r = tag {
        r.id = id
        m.tag = r
        m.entity = .tag
    } else if var r = link {
        r.id = id
        m.taskTag = r
        m.entity = .taskTag
    } else if var r = settings {
        r.id = id
        m.userSettings = r
        m.entity = .userSettings
    } else if var r = attachment {
        r.id = id
        m.attachment = r
        m.entity = .attachment
    }
    return m
}

private func row(_ id: String, _ over: (inout PbTask) -> Void = { _ in }) -> PbTask {
    var t = PbTask()
    t.id = id
    t.workspaceID = "w"
    t.listID = "l1"
    t.title = id
    t.sortKey = "a"
    over(&t)
    return t
}

private func pbTask(_ fill: (inout PbTask) -> Void) -> PbTask {
    var t = PbTask()
    fill(&t)
    return t
}

private func pbList(_ fill: (inout PbList) -> Void) -> PbList {
    var l = PbList()
    fill(&l)
    return l
}

private func pbTag(_ fill: (inout PbTag) -> Void) -> PbTag {
    var g = PbTag()
    fill(&g)
    return g
}

private func pbLink(_ fill: (inout PbTaskTag) -> Void) -> PbTaskTag {
    var k = PbTaskTag()
    fill(&k)
    return k
}

private func pbSettings(_ fill: (inout PbUserSettings) -> Void) -> PbUserSettings {
    var s = PbUserSettings()
    fill(&s)
    return s
}

private func dayReminders(_ codes: (UInt32, UInt32)...) -> [PbReminder] {
    codes.map { d, m in
        var day = PbDayReminder()
        day.daysBefore = d
        day.minute = m
        var r = PbReminder()
        r.day = day
        return r
    }
}

private let taskOwned = ["id", "workspace_id", "completed_at", "created_at", "updated_at", "deleted_at", "trash_batch_id"]

private func trashed(_ batch: String) -> (inout PbTask) -> Void {
    { t in
        t.deletedAt = ts(ms: 1)
        t.trashBatchID = batch
    }
}

struct InvertTests {
    @Test func theCreateFieldListsMirrorTheServersClientSettableCreateFields() {
        #expect(
            taskCreateFields == [
                "list_id", "parent_task_id", "title", "description_md", "status", "priority", "sort_key",
                "schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz", "rrule", "repeat_mode",
                "exdates", "reminders", "header_sort_key", "cover",
            ]
        )
        #expect(listCreateFields == ["parent_id", "name", "color", "emoji", "sort_key", "kind"])
        #expect(tagCreateFields == ["name", "color", "sort_key"])
        #expect(taskTagCreateFields == ["task_id", "tag_id"])
    }

    @Test func createInvertsToPurgeOfTheSameId() {
        let inv = invertStep([mut(M1, .create, "t1", paths: ["title"], task: PbTask())], pre())
        #expect(inv.count == 1)
        #expect(inv.first?.op == .purge)
        #expect(inv.first?.id == "t1")
        #expect(inv.first?.entity == .task)
        #expect(inv.first?.clientMutID == "")
        #expect(inv.first?.patch == nil)
    }

    @Test func purgeOfADoneTaskInvertsToACreateOfEveryClientSettableFieldAndNoServerOwnedOne() throws {
        let p = row("t1") {
            $0.parentTaskID = "t0"
            $0.title = "Done thing"
            $0.descriptionMd = "notes"
            $0.status = .done
            $0.priority = 2
            $0.sortKey = "b"
            $0.scheduleKind = .timed
            $0.startAt = ts(ms: 1_000)
            $0.endAt = ts(ms: 2_000)
            $0.tz = "Europe/Sofia"
            $0.completedAt = ts(ms: 3_000)
            $0.createdAt = ts(ms: 500)
            $0.updatedAt = ts(ms: 3_000)
        }
        let inv = invertStep([mut(M1, .purge, "t1")], pre([p]))
        try #require(inv.count == 1)
        let c = inv[0]
        #expect(c.op == .create)
        #expect(c.clientMutID == "")
        #expect(c.mask.paths == taskCreateFields)
        for owned in taskOwned { #expect(!c.mask.paths.contains(owned)) }
        let expected = pbTask {
            $0.id = "t1"
            $0.listID = "l1"
            $0.parentTaskID = "t0"
            $0.title = "Done thing"
            $0.descriptionMd = "notes"
            $0.status = .done
            $0.priority = 2
            $0.sortKey = "b"
            $0.scheduleKind = .timed
            $0.startAt = ts(ms: 1_000)
            $0.endAt = ts(ms: 2_000)
            $0.tz = "Europe/Sofia"
        }
        #expect(c.task == expected)
    }

    @Test func aCreateCarryingTheRepeatFieldsInvertsToPurgeAndThatPurgeBackToACreateOfThem() throws {
        let fields = pbTask {
            $0.listID = "l1"
            $0.title = "Stand-up"
            $0.status = .todo
            $0.sortKey = "b"
            $0.scheduleKind = .allDay
            $0.startDate = "2026-11-16"
            $0.endDate = "2026-11-16"
            $0.rrule = "FREQ=WEEKLY;BYDAY=MO"
            $0.repeatMode = .completion
            $0.exdates = ["2026-11-23"]
        }
        let created = mut(M1, .create, "t1", paths: taskCreateFields, task: fields)
        #expect(invertStep([created], pre()).map(\.op) == [.purge])
        var stored = fields
        stored.id = "t1"
        let inv = invertStep([mut(M2, .purge, "t1")], pre([stored]))
        try #require(inv.count == 1)
        #expect(inv[0].mask.paths == taskCreateFields)
        #expect(inv[0].task.rrule == "FREQ=WEEKLY;BYDAY=MO")
        #expect(inv[0].task.repeatMode == .completion)
        #expect(inv[0].task.exdates == ["2026-11-23"])
    }

    @Test func purgeOfACoveredTaskCarriesTheCoverAndACoverChangeInvertsToThePreviousOneOrNone() throws {
        func cover(_ photo: String) -> PbTaskCover {
            var c = PbTaskCover()
            c.source = .unsplash
            c.ref = "/fixtures/cover.jpg"
            c.photoID = photo
            return c
        }
        let before = row("t1") { $0.cover = cover("old") }
        let purged = invertStep([mut(M1, .purge, "t1")], pre([before]))
        try #require(purged.count == 1)
        #expect(purged[0].mask.paths.contains("cover"))
        #expect(purged[0].task.cover == before.cover)
        let set = mut(M1, .update, "t1", paths: ["cover"], task: pbTask { $0.cover = cover("new") })
        let back = invertStep([set], pre([before]))
        try #require(back.count == 1)
        #expect(back[0].mask.paths == ["cover"])
        #expect(back[0].task.cover.photoID == "old")
        let none = invertStep([set], pre([row("t1")]))
        try #require(none.count == 1)
        #expect(none[0].mask.paths == ["cover"])
        #expect(!none[0].task.hasCover)
    }

    @Test func aCreateCarryingRemindersInvertsToPurgeAndThatPurgeBackToACreateOfThem() throws {
        let fields = pbTask {
            $0.listID = "l1"
            $0.title = "Stand-up"
            $0.status = .todo
            $0.sortKey = "b"
            $0.scheduleKind = .allDay
            $0.startDate = "2026-11-16"
            $0.endDate = "2026-11-16"
            $0.reminders = dayReminders((1, 540), (0, 540))
        }
        let created = mut(M1, .create, "t1", paths: taskCreateFields, task: fields)
        #expect(invertStep([created], pre()).map(\.op) == [.purge])
        var stored = fields
        stored.id = "t1"
        let inv = invertStep([mut(M2, .purge, "t1")], pre([stored]))
        try #require(inv.count == 1)
        #expect(inv[0].mask.paths.contains("reminders"))
        #expect(inv[0].task.reminders == dayReminders((1, 540), (0, 540)))
    }

    @Test func purgeOfATaskMadeOnThisDeviceMasksTheUnsetRepeatMode() throws {
        let inv = invertStep([mut(M1, .purge, "t1")], pre([row("t1") { $0.repeatMode = .unspecified }]))
        try #require(inv.count == 1)
        #expect(inv[0].mask.paths.contains("repeat_mode"))
        #expect(inv[0].task.repeatMode == .unspecified)
    }

    @Test func purgeOfAListInvertsToACreateWithEveryClientSettableListField() throws {
        let p = pbList {
            $0.id = "l2"
            $0.workspaceID = "w"
            $0.parentID = "l1"
            $0.name = "Work"
            $0.color = "#f00"
            $0.emoji = "x"
            $0.sortKey = "c"
            $0.kind = .custom
            $0.createdAt = ts(ms: 1)
        }
        let inv = invertStep([mut(M1, .purge, "l2", list: PbList())], pre(lists: [p]))
        try #require(inv.count == 1)
        let c = inv[0]
        #expect(c.op == .create)
        #expect(c.entity == .list)
        #expect(c.mask.paths == listCreateFields)
        #expect(c.list == pbList {
            $0.id = "l2"
            $0.parentID = "l1"
            $0.name = "Work"
            $0.color = "#f00"
            $0.emoji = "x"
            $0.sortKey = "c"
            $0.kind = .custom
        })
    }

    @Test func anUpdateInvertsToAnUpdateWithTheOldValue() throws {
        let inv = invertStep(
            [mut(M1, .update, "t1", paths: ["title"], task: pbTask { $0.title = "New" })],
            pre([row("t1") {
                $0.title = "Old"
                $0.descriptionMd = "keep"
            }])
        )
        try #require(inv.count == 1)
        #expect(inv[0].op == .update)
        #expect(inv[0].mask.paths == ["title"])
        #expect(inv[0].task == pbTask {
            $0.id = "t1"
            $0.title = "Old"
        })
    }

    @Test func anUpdateOfAFieldThePreImageDoesNotHaveClearsIt() throws {
        let inv = invertStep(
            [mut(M1, .update, "t1", paths: ["description_md"], task: pbTask { $0.descriptionMd = "added" })],
            pre([row("t1")])
        )
        try #require(inv.count == 1)
        #expect(inv[0].mask.paths == ["description_md"])
        #expect(inv[0].task.descriptionMd == "")
    }

    @Test func deleteInvertsToRestoreOfItsBatchAndRestoreToDelete() throws {
        let del = invertStep([mut(M1, .delete, "t1", batch: "b")], pre([row("t1")]))
        try #require(del.count == 1)
        #expect(del[0].op == .restore)
        #expect(del[0].trashBatchID == "b")
        let res = invertStep([mut(M1, .restore, "t1", batch: "b")], pre([row("t1", trashed("b"))]))
        try #require(res.count == 1)
        #expect(res[0].op == .delete)
        #expect(res[0].trashBatchID == "b")
    }

    @Test func aRestoreBringsItsBatchBackSoALaterUpdateOfAnotherRowOfTheBatchIsInverted() {
        let inv = invertStep(
            [
                mut(M1, .restore, "root", batch: "b"),
                mut(M2, .update, "child", paths: ["status"], task: pbTask { $0.status = .backlog }),
                // Another batch stays trashed: no inverse.
                mut(M3, .update, "other", paths: ["status"], task: pbTask { $0.status = .backlog }),
            ],
            pre([
                row("root", trashed("b")),
                row("child") {
                    $0.parentTaskID = "root"
                    $0.status = .todo
                    trashed("b")(&$0)
                },
                row("other") {
                    $0.status = .todo
                    trashed("x")(&$0)
                },
            ])
        )
        #expect(inv.map(\.op) == [.update, .delete])
        #expect(inv.map(\.id) == ["child", "root"])
        #expect(inv.first?.task.status == .todo)
        // A RESTORE without a batch id brings no batch back.
        #expect(
            invertStep(
                [
                    mut(M1, .restore, "root", batch: ""),
                    mut(M2, .update, "child", paths: ["title"], task: pbTask { $0.title = "t" }),
                ],
                pre([row("root") { $0.deletedAt = ts(ms: 1) }, row("child") { $0.deletedAt = ts(ms: 1) }])
            ).map(\.op) == [.delete]
        )
        // A RESTORE that has no inverse (another batch) restores nothing.
        #expect(
            invertStep(
                [
                    mut(M1, .restore, "root", batch: "x"),
                    mut(M2, .update, "child", paths: ["title"], task: pbTask { $0.title = "t" }),
                ],
                pre([row("root", trashed("b")), row("child", trashed("x"))])
            ).isEmpty
        )
    }

    @Test func noInverseForAMissingTarget() {
        #expect(invertStep([mut(M1, .update, "nope", paths: ["title"], task: pbTask { $0.title = "x" })], pre()).isEmpty)
        #expect(invertStep([mut(M1, .delete, "nope", batch: "b")], pre()).isEmpty)
        #expect(invertStep([mut(M1, .purge, "nope")], pre()).isEmpty)
        #expect(invertStep([mut(M1, .restore, "nope", batch: "b")], pre()).isEmpty)
    }

    @Test func noInverseForUpdateOrDeleteOfATrashedTaskOrRestoreOfALiveOne() {
        let trashedPre = pre([row("t1", trashed("b"))])
        #expect(
            invertStep([mut(M1, .update, "t1", paths: ["title"], task: pbTask { $0.title = "x" })], trashedPre).isEmpty
        )
        #expect(invertStep([mut(M1, .delete, "t1", batch: "c")], trashedPre).isEmpty)
        #expect(invertStep([mut(M1, .restore, "t1", batch: "b")], pre([row("t1")])).isEmpty)
        // Trashed in another batch.
        #expect(invertStep([mut(M1, .restore, "t1", batch: "x")], trashedPre).isEmpty)
    }

    @Test func twoUpdatesOfOneTaskInvertInReverseOrderOverTheRunningOverlay() {
        let inv = invertStep(
            [
                mut(M1, .update, "t1", paths: ["title"], task: pbTask { $0.title = "B" }),
                mut(M2, .update, "t1", paths: ["title"], task: pbTask { $0.title = "C" }),
            ],
            pre([row("t1") { $0.title = "A" }])
        )
        #expect(inv.map(\.task.title) == ["B", "A"])
    }

    @Test func createThenUpdateInOneStepSeesTheCreatedEntity() {
        let inv = invertStep(
            [
                mut(M1, .create, "t9", paths: ["title"], task: pbTask { $0.title = "first" }),
                mut(M2, .update, "t9", paths: ["title"], task: pbTask { $0.title = "second" }),
            ],
            pre()
        )
        #expect(inv.map(\.op) == [.update, .purge])
        #expect(inv.first?.task.title == "first")
    }

    @Test func anUpdateAfterADeleteOfTheSameTaskInOneStepHasNoInverse() {
        let inv = invertStep(
            [
                mut(M1, .delete, "t1", batch: "b"),
                mut(M2, .update, "t1", paths: ["title"], task: pbTask { $0.title = "x" }),
            ],
            pre([row("t1")])
        )
        #expect(inv.map(\.op) == [.restore])
    }

    @Test func tasksAndListsWithTheSameIdDoNotShareAnOverlayEntry() throws {
        let inv = invertStep(
            [mut(M1, .update, "x", paths: ["name"], list: pbList { $0.name = "N" })],
            pre([row("x")], lists: [pbList {
                $0.id = "x"
                $0.name = "Old"
            }])
        )
        try #require(inv.count == 1)
        #expect(inv[0].entity == .list)
        #expect(inv[0].list.name == "Old")
    }

    @Test func aLinkPurgeInvertsToACreateWithTaskIdAndTagIdOnly() throws {
        let p = pbLink {
            $0.id = "t1:g1"
            $0.workspaceID = "w"
            $0.taskID = "t1"
            $0.tagID = "g1"
            $0.createdAt = ts(ms: 1)
            $0.updatedAt = ts(ms: 2)
        }
        let inv = invertStep([mut(M1, .purge, p.id, entity: .taskTag)], pre(links: [p]))
        try #require(inv.count == 1)
        let c = inv[0]
        #expect(c.op == .create)
        #expect(c.entity == .taskTag)
        #expect(c.mask.paths == ["task_id", "tag_id"])
        #expect(c.taskTag == pbLink {
            $0.id = "t1:g1"
            $0.taskID = "t1"
            $0.tagID = "g1"
        })
    }

    @Test func aLinkCreateInvertsToAPurgeOfTheLink() throws {
        let inv = invertStep(
            [mut(M1, .create, "t1:g1", paths: ["task_id", "tag_id"], link: pbLink {
                $0.taskID = "t1"
                $0.tagID = "g1"
            })],
            pre()
        )
        try #require(inv.count == 1)
        #expect(inv[0].op == .purge)
        #expect(inv[0].entity == .taskTag)
        #expect(inv[0].patch == nil)
    }

    @Test func noInverseForACreateOfALinkThePreImageAlreadyHas() {
        let create = mut(M1, .create, "t1:g1", paths: ["task_id", "tag_id"], link: pbLink {
            $0.taskID = "t1"
            $0.tagID = "g1"
        })
        let existing = pbLink {
            $0.id = "t1:g1"
            $0.taskID = "t1"
            $0.tagID = "g1"
        }
        #expect(invertStep([create], pre(links: [existing])).isEmpty)
    }

    @Test func noInverseForAnUpdateDeleteOrRestoreOfALink() {
        let links = pre(links: [pbLink {
            $0.id = "t1:g1"
            $0.taskID = "t1"
            $0.tagID = "g1"
        }])
        #expect(invertStep([mut(M1, .update, "t1:g1", paths: ["tag_id"], link: pbLink { $0.tagID = "g2" })], links)
            .isEmpty)
        #expect(invertStep([mut(M1, .delete, "t1:g1", entity: .taskTag, batch: "b")], links).isEmpty)
        #expect(invertStep([mut(M1, .restore, "t1:g1", entity: .taskTag, batch: "b")], links).isEmpty)
    }

    @Test func aTagUpdateInvertsToTheOldName() throws {
        let inv = invertStep(
            [mut(M1, .update, "g1", paths: ["name"], tag: pbTag { $0.name = "home" })],
            pre(tags: [pbTag {
                $0.id = "g1"
                $0.name = "work"
                $0.color = "blue"
            }])
        )
        try #require(inv.count == 1)
        #expect(inv[0].entity == .tag)
        #expect(inv[0].mask.paths == ["name"])
        #expect(inv[0].tag == pbTag {
            $0.id = "g1"
            $0.name = "work"
        })
    }

    @Test func aTagDeleteInvertsToRestoreAndARestoreToDelete() throws {
        let del = invertStep([mut(M1, .delete, "g1", entity: .tag, batch: "b")], pre(tags: [pbTag { $0.id = "g1" }]))
        try #require(del.count == 1)
        #expect(del[0].op == .restore && del[0].trashBatchID == "b")
        #expect(del[0].entity == .tag)
        let res = invertStep(
            [mut(M1, .restore, "g1", entity: .tag, batch: "b")],
            pre(tags: [pbTag {
                $0.id = "g1"
                $0.deletedAt = ts(ms: 1)
                $0.trashBatchID = "b"
            }])
        )
        try #require(res.count == 1)
        #expect(res[0].op == .delete && res[0].trashBatchID == "b")
    }

    @Test func noInverseForUpdateOrDeleteOfATrashedTag() {
        let trashedPre = pre(tags: [pbTag {
            $0.id = "g1"
            $0.deletedAt = ts(ms: 1)
            $0.trashBatchID = "b"
        }])
        #expect(invertStep([mut(M1, .update, "g1", paths: ["name"], tag: pbTag { $0.name = "x" })], trashedPre).isEmpty)
        #expect(invertStep([mut(M1, .delete, "g1", entity: .tag, batch: "c")], trashedPre).isEmpty)
    }

    @Test func aTagPurgeInvertsToACreateOfNameColorAndSortKey() throws {
        let p = pbTag {
            $0.id = "g1"
            $0.workspaceID = "w"
            $0.name = "work"
            $0.color = "green"
            $0.sortKey = "c"
            $0.createdAt = ts(ms: 1)
        }
        let inv = invertStep([mut(M1, .purge, "g1", entity: .tag)], pre(tags: [p]))
        try #require(inv.count == 1)
        #expect(inv[0].op == .create)
        #expect(inv[0].mask.paths == ["name", "color", "sort_key"])
        #expect(inv[0].tag == pbTag {
            $0.id = "g1"
            $0.name = "work"
            $0.color = "green"
            $0.sortKey = "c"
        })
    }

    @Test func aTagCreateAndItsLinkCreateInOneStepInvertToLinkPurgeThenTagPurge() {
        let inv = invertStep(
            [
                mut(M1, .create, "g9", paths: ["name", "color", "sort_key"], tag: pbTag { $0.name = "new" }),
                mut(M2, .create, "t1:g9", paths: ["task_id", "tag_id"], link: pbLink {
                    $0.taskID = "t1"
                    $0.tagID = "g9"
                }),
            ],
            pre([row("t1")])
        )
        #expect(inv.map(\.op) == [.purge, .purge])
        #expect(inv.map(\.entity) == [.taskTag, .tag])
        #expect(inv.map(\.id) == ["t1:g9", "g9"])
    }

    @Test func aTagAndATaskWithTheSameIdDoNotShareAnOverlayEntry() throws {
        let inv = invertStep(
            [mut(M1, .update, "x", paths: ["name"], tag: pbTag { $0.name = "N" })],
            pre([row("x") { $0.title = "task" }], tags: [pbTag {
                $0.id = "x"
                $0.name = "Old"
            }])
        )
        try #require(inv.count == 1)
        #expect(inv[0].entity == .tag)
        #expect(inv[0].tag.name == "Old")
    }

    @Test func aSettingsUpdateInvertsToTheOldMaskedValue() throws {
        let row = pbSettings {
            $0.id = "s1"
            $0.userID = "u1"
            $0.weekStart = 1
            $0.defaultDurationMin = 30
        }
        let inv = invertStep(
            [mut(M1, .update, "s1", paths: ["week_start"], settings: pbSettings { $0.weekStart = 7 })],
            pre(settings: row)
        )
        try #require(inv.count == 1)
        #expect(inv[0].op == .update)
        #expect(inv[0].mask.paths == ["week_start"])
        #expect(inv[0].userSettings == pbSettings {
            $0.id = "s1"
            $0.weekStart = 1
        })
    }

    @Test func anUpdateOfTheReminderSettingsRestoresTheOldZoneAndDefaults() throws {
        var before15 = PbReminder()
        before15.beforeMin = 15
        let timed = [before15]
        let row = pbSettings {
            $0.id = "s1"
            $0.userID = "u1"
            $0.timezone = "Europe/Berlin"
            $0.defaultRemindersTimed = timed
        }
        let inv = invertStep(
            [
                mut(M1, .update, "s1", paths: ["timezone"], settings: pbSettings { $0.timezone = "Asia/Tokyo" }),
                mut(
                    M2,
                    .update,
                    "s1",
                    paths: ["default_reminders_timed", "default_reminders_all_day"],
                    settings: pbSettings { $0.defaultRemindersAllDay = dayReminders((0, 540)) }
                ),
            ],
            pre(settings: row)
        )
        #expect(inv.map(\.mask.paths) == [["default_reminders_timed", "default_reminders_all_day"], ["timezone"]])
        try #require(inv.count == 2)
        #expect(inv[0].userSettings.defaultRemindersTimed == timed)
        #expect(inv[0].userSettings.defaultRemindersAllDay.isEmpty)
        #expect(inv[1].userSettings.timezone == "Europe/Berlin")
    }

    @Test func aMissingSettingsRowHasNoInverse() {
        let m = mut(M1, .update, "s1", paths: ["week_start"], settings: pbSettings { $0.weekStart = 7 })
        #expect(invertStep([m], pre()).isEmpty)
        // Another user's row id is not the signed-in user's row.
        #expect(invertStep([m], pre(settings: pbSettings { $0.id = "s2" })).isEmpty)
    }

    @Test func anAttachmentCreateHasNoInverseAndAStepHoldingOneInvertsOnlyTheRest() throws {
        var a = PbAttachment()
        a.taskID = "t1"
        a.name = "a.pdf"
        let create = mut(M1, .create, "a1", paths: ["task_id", "name"], attachment: a)
        #expect(invertStep([create], pre([row("t1")])).isEmpty)
        let rename = mut(M2, .update, "t1", paths: ["title"], task: pbTask { $0.title = "new" })
        let inv = invertStep([create, rename], pre([row("t1") { $0.title = "old" }]))
        try #require(inv.count == 1)
        #expect(inv[0].entity == .task)
    }
}
