// Port of apps/android/feature/account/src/main/kotlin/com/todopia/feature/account/SettingsDevice.kt: the device sections
// of the settings screen (spec §8.3, §10) and About. iOS lets only the user add a widget or a control (no API adds one),
// so the Widgets and lock screen group is how-to text; the capture's own switches are the system's.
import SwiftUI
import TPDesign

/// Widgets and lock screen: what is there and the steps to add it.
struct WidgetsSection: View {
    var body: some View {
        SettingsGroup(SettingsStrings.widgets, footer: SettingsStrings.widgetsFootnote) {
            SettingsRow(SettingsStrings.calendarWidget, hint: SettingsStrings.calendarWidgetHow)
            RowDivider()
            SettingsRow(SettingsStrings.agendaWidget, hint: SettingsStrings.agendaWidgetHow)
            RowDivider()
            SettingsRow(SettingsStrings.quickAddWidget, hint: SettingsStrings.quickAddWidgetHow)
            RowDivider()
            SettingsRow(SettingsStrings.controlCenter, hint: SettingsStrings.controlCenterHow)
            RowDivider()
            SettingsRow(SettingsStrings.siri, hint: SettingsStrings.siriHow)
        }
        .accessibilityElement(children: .contain)
    }
}

/// About: the version, the error journal, and the privacy policy and the terms where the shell configured them.
struct AboutSection: View {
    @Environment(\.openURL) private var openURL
    let about: SettingsAbout
    let openJournal: () -> Void

    var body: some View {
        SettingsGroup(SettingsStrings.about) {
            SettingsRow(SettingsStrings.version) {
                Text(verbatim: about.versionText).dopeText(\.body).dopeInk(\.mutedForeground)
            }
            .accessibilityElement(children: .combine)
            RowDivider()
            Button(action: openJournal) {
                ActionRowLabel(title: SettingsStrings.errorJournal, accessory: .chevronRight)
            }
            .buttonStyle(.pressFeedback)
            if let url = about.aiAssistants {
                RowDivider()
                linkRow(SettingsStrings.aiAssistants, url)
            }
            if let url = about.privacyPolicy {
                RowDivider()
                linkRow(SettingsStrings.privacyPolicy, url)
            }
            if let url = about.termsOfService {
                RowDivider()
                linkRow(SettingsStrings.terms, url)
            }
        }
    }

    private func linkRow(_ title: String, _ url: URL) -> some View {
        Button { openURL(url) } label: { ActionRowLabel(title: title, accessory: nil) }
            .buttonStyle(.pressFeedback)
            .accessibilityAddTraits(.isLink)
    }
}
