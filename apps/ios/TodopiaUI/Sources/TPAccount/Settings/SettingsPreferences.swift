// Port of apps/android/feature/account/src/main/kotlin/com/todopia/feature/account/SettingsPreferences.kt (the Calendar,
// Tasks and Completion groups; web/src/lib/features/account CalendarSection, TasksSection): every control runs its
// settings command (a synced preference: ADR 0011, no undo step). While the settings row has not arrived the controls
// show their defaults, disabled (the page disables them).
import SwiftUI
import TPDesign

struct CalendarSection: View {
    let model: SettingsModel

    var body: some View {
        let prefs = model.preferences
        SettingsGroup(SettingsStrings.calendar) {
            SettingsRow(SettingsStrings.weekStart) {
                ChoiceMenu(
                    label: SettingsStrings.weekStart,
                    options: model.weekStartOptions,
                    selection: model.weekStart,
                    select: model.setWeekStart
                )
            }
            RowDivider()
            SettingsRow(SettingsStrings.timeFormat, fill: true) {
                SegmentedChoice(
                    label: SettingsStrings.timeFormat,
                    options: model.timeFormatOptions,
                    selection: prefs.timeFormat,
                    select: model.setTimeFormat
                )
            }
            RowDivider()
            SettingsRow(SettingsStrings.defaultDuration, hint: SettingsStrings.defaultDurationHint) {
                ChoiceMenu(
                    label: SettingsStrings.defaultDuration,
                    options: model.durationOptions,
                    selection: prefs.defaultDurationMin,
                    select: model.setDefaultDuration
                )
            }
            RowDivider()
            SwitchRow(SettingsStrings.highlightWeekends, isOn: prefs.highlightWeekends, set: model.setHighlightWeekends)
            RowDivider()
            // Hide the night (spec 2026-11-30 §7): the switch and, under it, the range in quarter hours.
            SwitchRow(SettingsStrings.hideNight, isOn: prefs.night.hidden, hint: SettingsStrings.hideNightHint, set: model.setNightHidden)
            RowDivider()
            SettingsRow(SettingsStrings.nightFrom, hint: model.nightRefused ? SettingsStrings.nightRule : nil) {
                ChoiceMenu(
                    label: SettingsStrings.nightFrom,
                    options: model.nightTimeOptions,
                    selection: prefs.night.start,
                    select: model.setNightStart
                )
            }
            RowDivider()
            SettingsRow(SettingsStrings.nightTo) {
                ChoiceMenu(
                    label: SettingsStrings.nightTo,
                    options: model.nightTimeOptions,
                    selection: prefs.night.end,
                    select: model.setNightEnd
                )
            }
            RowDivider()
            SettingsRow(SettingsStrings.dayProgress, hint: SettingsStrings.dayProgressHint, fill: true) {
                SegmentedChoice(
                    label: SettingsStrings.dayProgress,
                    options: model.dayProgressOptions,
                    selection: prefs.dayProgressTodayOnly,
                    select: model.setDayProgressTodayOnly
                )
            }
        }
    }
}

struct TasksSection: View {
    let model: SettingsModel

    var body: some View {
        let prefs = model.preferences
        SettingsGroup(SettingsStrings.tasks) {
            SwitchRow(
                SettingsStrings.hideCompleted, isOn: prefs.hideCompleted, hint: SettingsStrings.hideCompletedHint,
                set: model.setHideCompleted
            )
            RowDivider()
            SwitchRow(
                SettingsStrings.hideCompletedSubtasks, isOn: prefs.hideCompletedSubtasks,
                hint: SettingsStrings.hideCompletedSubtasksHint, set: model.setHideCompletedSubtasks
            )
            RowDivider()
            SwitchRow(
                SettingsStrings.hideNotes, isOn: prefs.hideNotes, hint: SettingsStrings.hideNotesHint,
                set: model.setHideNotes
            )
            RowDivider()
            SwitchRow(
                SettingsStrings.titleCase, isOn: prefs.titleCase, hint: SettingsStrings.titleCaseHint,
                set: model.setTitleCase
            )
            RowDivider()
            // List covers spec §4.5: the web's "Sidebar covers" (the Tasks screen is the sidebar's port).
            SettingsRow(SettingsStrings.sidebarCovers, hint: SettingsStrings.sidebarCoversHint) {
                ChoiceMenu(
                    label: SettingsStrings.sidebarCovers,
                    options: model.sidebarCoversOptions,
                    selection: prefs.sidebarCovers,
                    select: model.setSidebarCovers
                )
            }
        }
    }
}

/// Completion: the sound (choosing one plays it, even the current one; Theme and Off under a theme with its own voice),
/// the celebrations switch and Move completed tasks to today (owner 2026-12-11). The web's "Delete tasks with" (the
/// delete key) has no row here: iOS binds no bare key to delete a task (only the editor's ⌘⌫, where ⌫ edits
/// text).
struct CompletionSection: View {
    let model: SettingsModel

    var body: some View {
        let prefs = model.preferences
        SettingsGroup(SettingsStrings.completion) {
            SettingsRow(SettingsStrings.sound, hint: model.soundHint, fill: true) {
                SegmentedChoice(
                    label: SettingsStrings.sound,
                    options: model.soundOptions,
                    selection: prefs.completionSound,
                    select: model.setCompletionSound
                )
            }
            RowDivider()
            SwitchRow(
                SettingsStrings.celebrations, isOn: prefs.celebrations, hint: SettingsStrings.celebrationsHint,
                set: model.setCelebrations
            )
            RowDivider()
            SwitchRow(
                SettingsStrings.moveDone, isOn: prefs.moveDoneToToday, hint: SettingsStrings.moveDoneHint,
                set: model.setMoveDoneToToday
            )
        }
    }
}
