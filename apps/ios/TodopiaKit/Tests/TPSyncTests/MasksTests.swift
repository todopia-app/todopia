// Port of apps/android/sync/src/test/kotlin/com/todopia/sync/MasksTest.kt: the hand-written field tables of `Masks`
// cover every field of proto/ and copy each to itself.
import Foundation
import Testing
@testable import TPSync
import TPProto

struct MasksTests {
    private func protoFields(_ message: String) throws -> [String] {
        let url = RepoRoot.url.appendingPathComponent("proto/todopia/sync/v1/entities.proto")
        let proto = try String(contentsOf: url, encoding: .utf8)
        guard let start = proto.range(of: "message \(message) {") else { return [] }
        let rest = proto[start.upperBound...]
        let body = rest.range(of: "\n}").map { rest[..<$0.lowerBound] } ?? rest
        let field = /^\s*(?:repeated\s+)?[\w.]+\s+(\w+)\s*=\s*\d+\s*;/
        return body.split(separator: "\n").compactMap { line in
            (try? field.firstMatch(in: String(line))).flatMap { $0.map { String($0.output.1) } }
        }
    }

    @Test func everyProtoFieldIsInItsTable() throws {
        #expect(try protoFields("List").sorted() == Masks.listPaths.sorted())
        #expect(try protoFields("Task").sorted() == Masks.taskPaths.sorted())
        #expect(try protoFields("Tag").sorted() == Masks.tagPaths.sorted())
        #expect(try protoFields("UserSettings").sorted() == Masks.settingsPaths.sorted())
    }

    private func allPaths(_ patch: Row, _ paths: [String], _ empty: Row) {
        var m = mut("m", .update, "x", patch)
        m.mask = Google_Protobuf_FieldMask(protoPaths: paths)
        #expect(Rebase.rebase(empty, [m]) == patch)
    }

    @Test func everyListPathCopiesItsOwnField() {
        let p = PbList.with {
            $0.id = "x"
            $0.workspaceID = "w"
            $0.parentID = "p"
            $0.name = "n"
            $0.color = "c"
            $0.emoji = "e"
            $0.sortKey = "s"
            $0.kind = .custom
            $0.createdAt = ts(1000)
            $0.updatedAt = ts(2000)
            $0.deletedAt = ts(9000)
            $0.trashBatchID = "b"
            $0.cover = PbTaskCover.with {
                $0.source = .unsplash
                $0.ref = "l"
            }
            $0.goalID = "g"
        }
        allPaths(.list(p), Masks.listPaths, .list(PbList()))
    }

    @Test func everyTaskPathCopiesItsOwnField() {
        let p = PbTask.with {
            $0.id = "x"
            $0.workspaceID = "w"
            $0.listID = "l"
            $0.parentTaskID = "p"
            $0.title = "t"
            $0.descriptionMd = "d"
            $0.status = .done
            $0.priority = 3
            $0.sortKey = "s"
            $0.completedAt = ts(1000)
            $0.scheduleKind = .timed
            $0.startDate = "2026-01-01"
            $0.endDate = "2026-01-02"
            $0.startAt = ts(2000)
            $0.endAt = ts(3000)
            $0.tz = "Europe/Berlin"
            $0.createdAt = ts(4000)
            $0.updatedAt = ts(5000)
            $0.deletedAt = ts(9000)
            $0.trashBatchID = "b"
            $0.rrule = "FREQ=DAILY"
            $0.repeatMode = .completion
            $0.exdates = ["2026-01-03"]
            $0.reminders = [PbReminder.with { $0.beforeMin = 15 }]
            $0.cover = PbTaskCover.with {
                $0.source = .unsplash
                $0.ref = "r"
            }
            $0.headerSortKey = "h"
            $0.goalID = "g"
            $0.goalSortKey = "k"
            $0.pinned = true
        }
        allPaths(.task(p), Masks.taskPaths, .task(PbTask()))
    }

    @Test func everyTagPathCopiesItsOwnField() {
        let p = PbTag.with {
            $0.id = "x"
            $0.workspaceID = "w"
            $0.name = "n"
            $0.color = "c"
            $0.sortKey = "s"
            $0.createdAt = ts(1)
            $0.updatedAt = ts(2)
            $0.deletedAt = ts(9000)
            $0.trashBatchID = "b"
        }
        allPaths(.tag(p), Masks.tagPaths, .tag(PbTag()))
    }

    @Test func everySettingsPathCopiesItsOwnField() {
        let p = PbUserSettings.with {
            $0.id = "x"
            $0.workspaceID = "w"
            $0.userID = "u"
            $0.weekStart = 1
            $0.timeFormat = .h12
            $0.defaultDurationMin = 45
            $0.createdAt = ts(1)
            $0.updatedAt = ts(2)
            $0.timezone = "Europe/Berlin"
            $0.defaultRemindersTimed = [PbReminder.with { $0.beforeMin = 5 }]
            $0.defaultRemindersAllDay = [PbReminder.with {
                $0.day = PbDayReminder.with {
                    $0.daysBefore = 1
                    $0.minute = 540
                }
            }]
            $0.titleCase = true
            $0.hideCompleted = true
            $0.completionSound = .glass
            $0.highlightWeekends = true
            $0.celebrationsOff = true
            $0.dayProgressTodayOnly = true
            $0.motto = "m"
            $0.mottoHidden = true
            $0.hideNotes = true
            $0.theme = "paper"
            $0.themeLight = "mint"
            $0.themeDark = "olive"
            $0.cursorSize = .big
            $0.sidebarCovers = .thumbnail
            $0.hideCompletedSubtasks = true
            $0.appIcon = .realistic
            $0.mascotOff = true
            $0.mascotSoundsOff = true
            $0.mascotLighting = .soft
            $0.nightHidden = true
            $0.nightStartMin = 60
            $0.nightEndMin = 420
            $0.weeklyReportOff = true
            $0.pinnedGoalID = "g"
            $0.strongerGrid = true
            $0.pinnedGoalIds = ["g", "h"]
            $0.tabNavigationOff = true
            $0.lifetimeOfferSeen = true
            $0.navHidden = true
            $0.language = "ru"
            $0.assistantsMoney = true
            $0.assistantsJournal = true
            $0.lifePages = .on
        }
        allPaths(.userSettings(p), Masks.settingsPaths, .userSettings(PbUserSettings()))
    }

    /// Swift only: an unset message field in the patch clears the row's (the Kotlin's null copy).
    @Test func anUnsetMessageFieldInThePatchClearsIt() {
        var c = task("t1")
        c.cover = PbTaskCover.with { $0.ref = "r" }
        c.completedAt = ts(5)
        let out = Rebase.rebase(.task(c), [mut("m", .update, "t1", PbTask(), ["cover", "completed_at"])])?.task
        #expect(out?.hasCover == false)
        #expect(out?.hasCompletedAt == false)
    }
}
