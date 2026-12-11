// Port of apps/android/commands/src/test/kotlin/com/todopia/commands/SettingsCommandsTest.kt (`CommandsRegistryTest`)
// The "registry" cases of web/src/lib/commands/defs/defs.test.ts, plus the typed lookup this client adds.
import Foundation
import Testing
@testable import TPCommands
import TPModel

struct CommandsTests {
    @Test func everyIdIsUniqueAndLooksUpItsCommand() {
        #expect(Commands.all.count == Set(Commands.all.map(\.id)).count)
        for c in Commands.all {
            #expect(Commands[c.id]?.id == c.id)
            #expect(Commands[c.id]?.title == c.title)
        }
        #expect(Commands["nope"] == nil)
        #expect(Commands.all.allSatisfy { !$0.title.trimmingCharacters(in: .whitespaces).isEmpty })
    }

    @Test func theRegistryHoldsTheWebsIdsInTheWebsOrder() {
        let expected = [
            "task.create", "task.rename", "task.toggleDone", "task.toggleWontDo", "task.delete", "task.deleteRepeat",
            "task.move", "task.pickList", "task.setCover", "task.removeCover", "task.useListCover",
            "task.toggleBacklog",
            "task.toNote", "task.toTask",
            "task.setPriority", "task.setDescription", "task.setSchedule", "task.headerMove", "task.unscheduleTo",
            "task.schedulePreset",
            "task.setRepeat", "task.setReminders", "task.skipOccurrence", "task.detachOccurrence", "task.indent",
            "task.outdent", "task.moveUp", "task.moveDown", "task.addTag", "task.removeTag", "task.retag", "tag.rename",
            "tag.setColor", "tag.delete", "tag.trash", "list.create", "list.rename", "list.setColor", "list.setCover",
            "list.removeCover", "list.move",
            "list.delete", "list.trash", "trash.restore", "trash.purge", "trash.purgeNow", "trash.empty",
            "trash.emptyNow", "sidebar.toggleCompleted", "sidebar.toggleNotes", "sidebar.toggleCompletedSubtasks",
            "calendar.dayProgressDays",
            "calendar.toggleWeekends", "calendar.toggleNight", "calendar.nightHours", "calendar.toggleNightOpen",
            "settings.weekStart", "settings.timeFormat", "settings.defaultDuration",
            "settings.defaultReminders", "settings.timeZone", "settings.titleCase", "settings.completionSound",
            "settings.cursorSize", "settings.appIcon", "settings.sidebarCovers", "settings.celebrations",
            "settings.moveDoneToToday", "settings.weeklyReport", "settings.motto",
            "settings.showMotto", "settings.theme",
            "settings.themeMatchSystem", "settings.themeLight", "settings.themeDark",
        ]
        #expect(Commands.all.map(\.id) == expected)
        #expect(Commands["task.create"] != nil)
    }

    @Test func theDataHalvesOfTheQuestionsAreInternal() {
        let internalIds = [
            "task.deleteRepeat",
            "task.setCover",
            "tag.trash",
            "list.setCover",
            "list.trash",
            "trash.purgeNow",
            "trash.emptyNow",
            "settings.motto",
        ]
        #expect(Commands.all.filter(\.isInternal).map(\.id) == internalIds)
    }

    @Test func aTypedLookupReturnsTheCommandOnlyForItsArgumentType() {
        #expect(Commands.command("task.create", TaskCreate.self)?.id == "task.create")
        #expect(Commands.command("trash.empty", Void.self)?.id == "trash.empty")
        #expect(Commands.command("settings.weekStart", Int.self)?.id == "settings.weekStart")
        #expect(Commands.command("trash.restore", TrashRoot.self)?.id == "trash.restore")
        #expect(Commands.command("task.create", TaskRef.self) == nil)
        #expect(Commands.command("nope", TaskRef.self) == nil)
    }
}
