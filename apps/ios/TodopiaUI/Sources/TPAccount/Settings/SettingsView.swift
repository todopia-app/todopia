// Port of apps/android/feature/account/src/main/kotlin/com/todopia/feature/account/SettingsScreen.kt
// (web/src/lib/features/account/SettingsScreen.svelte as a phone screen, spec §8.3): one scrolling page of titled groups
// — Appearance, Calendar, Tasks, Reminders, Completion, Widgets and lock screen, Account, About. Every preference control
// runs its settings command through the runner (a synced preference: no undo step); what only the platform can do (the
// notification permission) goes through `SettingsNotifications`.
import SwiftUI
import TPCommands
import TPComponents
import TPDesign
import TPModel

/// The settings screen. It lives inside a `NavigationStack` of the shell (it pushes the error journal and takes the
/// stack's title and back button) and under `.dopeTheme(_:)`.
///
/// - Parameters:
///   - context: the signed-in session's planner: the settings row is read through it and every change is a command.
///   - account: the account controller; the Account group (the email, Sign out, Delete account) shows while signed in.
///   - pendingChanges: the sync engine's unacknowledged mutations; Sign out asks first when it is above zero.
///   - notifications: the notification permission (the shell adapts `Reminders`, see `SettingsNotifications`).
///   - journal: the error journal (`TPPlatform.Journal`).
///   - about: the build and the policy links.
///   - systemIsDark: whether the system's appearance is dark now (the window's trait collection).
///   - previewSound: plays the voice of a completion sound just chosen (the shown theme's own for Theme); the default
///     plays nothing.
public struct SettingsView: View {
    @Environment(\.dope) private var dope
    @Environment(\.scenePhase) private var scenePhase
    let account: AccountController
    let pendingChanges: @MainActor () -> Int
    let about: SettingsAbout
    @State private var model: SettingsModel
    @State private var journal: JournalModel
    @State private var showJournal = false

    public init(
        context: PlannerContext,
        account: AccountController,
        pendingChanges: @escaping @MainActor () -> Int = { 0 },
        notifications: any SettingsNotifications,
        journal: any SettingsJournal,
        about: SettingsAbout = SettingsAbout(),
        systemIsDark: @escaping @MainActor () -> Bool,
        previewSound: @escaping @MainActor (Voice) -> Void = { _ in }
    ) {
        self.init(
            model: SettingsModel(
                context: context, notifications: notifications, systemIsDark: systemIsDark, previewSound: previewSound
            ),
            journal: JournalModel(journal: journal),
            account: account,
            pendingChanges: pendingChanges,
            about: about
        )
    }

    init(
        model: SettingsModel,
        journal: JournalModel,
        account: AccountController,
        pendingChanges: @escaping @MainActor () -> Int,
        about: SettingsAbout
    ) {
        self.account = account
        self.pendingChanges = pendingChanges
        self.about = about
        _model = State(initialValue: model)
        _journal = State(initialValue: journal)
    }

    public var body: some View {
        let loaded = model.isLoaded
        ScrollView {
            VStack(spacing: 24) {
                if !loaded {
                    Text(verbatim: SettingsStrings.loading)
                        .dopeText(\.body)
                        .dopeInk(\.mutedForeground)
                        .padding(.horizontal, 16)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                Group {
                    AppearanceSection(model: model)
                    CalendarSection(model: model)
                    TasksSection(model: model)
                    RemindersSection(model: model)
                    CompletionSection(model: model)
                }
                .disabled(!loaded)
                WidgetsSection()
                if account.state.signedInAccount != nil {
                    SettingsGroup(SettingsStrings.account) {
                        AccountSection(controller: account, pendingChanges: pendingChanges)
                    }
                }
                AboutSection(about: about) { showJournal = true }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 32)
            .frame(maxWidth: 640)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(dope.colors.background.color.ignoresSafeArea())
        .navigationTitle(SettingsStrings.title)
        .navigationDestination(isPresented: $showJournal) { ErrorJournalView(model: journal) }
        .task { await model.refreshNotifications() }
        // The user may have changed the permission in the system's settings and come back.
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await model.refreshNotifications() } }
        }
    }
}
