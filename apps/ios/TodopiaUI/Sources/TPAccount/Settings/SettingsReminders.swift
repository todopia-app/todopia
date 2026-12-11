// Port of apps/android/feature/account/src/main/kotlin/com/todopia/feature/account/SettingsReminders.kt
// (web/src/lib/features/account/RemindersSettings.svelte, M5c spec §8.2, A4, A5, A23) with the phone's permission: whether
// notifications are allowed (iOS asks once, then only the system's settings can change it; there are no exact alarms
// to allow), the two default lists (the date panel's reminder editor, as a list with "Add") and the zone all-day
// reminders fire on. Defaults and the zone are synced settings (`undo: false`, ADR 0011).
import SwiftUI
import TPDesign
import TPModel

struct RemindersSection: View {
    @Environment(\.openURL) private var openURL
    let model: SettingsModel

    var body: some View {
        SettingsGroup(SettingsStrings.reminders) {
            notificationsRow
        }
        SettingsGroup(SettingsStrings.defaultReminders) {
            DefaultsEditor(model: model, kind: .timed)
            RowDivider()
            DefaultsEditor(model: model, kind: .allDay)
            RowDivider()
            zoneRow
        }
        SettingsGroup(SettingsStrings.email) {
            SwitchRow(
                SettingsStrings.weeklyReport, isOn: model.preferences.weeklyReport,
                hint: SettingsStrings.weeklyReportHint, set: model.setWeeklyReport
            )
        }
    }

    private var notificationsRow: some View {
        SettingsRow(
            SettingsStrings.notifications,
            hint: model.notificationsDenied ? SettingsStrings.notificationsDeniedHint : SettingsStrings.notificationsHint
        ) {
            switch model.notificationRow {
            case .allowed:
                Text(verbatim: SettingsStrings.allowed).dopeText(\.body).dopeInk(\.mutedForeground)
            case .off:
                Text(verbatim: SettingsStrings.off).dopeText(\.body).dopeInk(\.mutedForeground)
            case .allow:
                Chip(action: { Task { await model.allowNotifications() } }) {
                    Text(verbatim: SettingsStrings.allow)
                }
                .accessibilityLabel(Text(verbatim: SettingsStrings.allowNotificationsLabel))
            case let .openSettings(url):
                Chip(action: { openURL(url) }) { Text(verbatim: SettingsStrings.openSettings) }
                    .accessibilityLabel(Text(verbatim: SettingsStrings.openNotificationSettingsLabel))
            }
        }
    }

    private var zoneRow: some View {
        SettingsRow(
            SettingsStrings.zone,
            hint: model.storedZone.isEmpty ? SettingsStrings.zoneUnset : model.storedZone
        ) {
            if model.canUseDeviceZone {
                Chip(action: model.useDeviceZone) { Text(verbatim: SettingsStrings.zoneUse(model.deviceZone)) }
            }
        }
    }
}

/// One kind's default reminders: a row with the kind and "Add" (a menu of the presets not yet in the list), then a row
/// for each reminder with its remove button. The add button is named by the kind's full title ("Add reminder to …").
private struct DefaultsEditor: View {
    @Environment(\.dope) private var dope
    @Environment(\.isEnabled) private var isEnabled
    let model: SettingsModel
    let kind: ReminderKind

    var body: some View {
        let list = model.defaultReminders(kind)
        let timed = kind == .timed
        let title = timed ? SettingsStrings.remindersTimed : SettingsStrings.remindersAllDay
        let short = timed ? SettingsStrings.remindersTimedShort : SettingsStrings.remindersAllDayShort
        let addable = model.addableReminders(kind)
        VStack(alignment: .leading, spacing: 0) {
            SettingsRow(short, hint: list.isEmpty ? SettingsStrings.reminderNone : nil) {
                if !addable.isEmpty {
                    Menu {
                        ForEach(addable, id: \.code) { preset in
                            Button(model.reminderLabel(preset)) {
                                Task { await model.addDefaultReminder(kind, preset) }
                            }
                        }
                    } label: {
                        HStack(spacing: 6) {
                            Icon(.plus, size: DopeMetrics.inlineIconSize)
                            Text(verbatim: SettingsStrings.add).dopeText(\.body)
                        }
                        .foregroundStyle(dope.colors.foreground.color)
                        .padding(.horizontal, 12)
                        .frame(minHeight: 32)
                        .background(dope.colors.muted.color, in: dope.shapes.control)
                        .frame(minWidth: DopeMetrics.touchTarget, minHeight: DopeMetrics.touchTarget)
                        .contentShape(Rectangle())
                    }
                    .accessibilityLabel(Text(verbatim: SettingsStrings.reminderAddTo(title)))
                }
            }
            ForEach(list, id: \.code) { reminder in
                let label = model.reminderLabel(reminder)
                HStack(spacing: 10) {
                    Icon(.bell, size: DopeMetrics.inlineIconSize).dopeInk(\.mutedForeground)
                    Text(verbatim: label).dopeText(\.body)
                    Spacer(minLength: 8)
                    IconButton(.x, label: SettingsStrings.reminderRemove(label)) {
                        model.removeDefaultReminder(kind, reminder)
                    }
                }
                .padding(.leading, 16)
                .padding(.trailing, 4)
                .frame(minHeight: DopeMetrics.touchTarget)
                .opacity(isEnabled ? 1 : DopeMetrics.disabledOpacity)
            }
            if !list.isEmpty { Spacer().frame(height: 4) }
        }
    }
}
