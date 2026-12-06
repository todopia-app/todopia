// Port of apps/android/feature/account/src/main/kotlin/com/todopia/feature/account/AccountSection.kt (the account
// section of web/src/lib/features/account/SettingsScreen.svelte and DeleteAccountDialog.svelte)
import Observation
import SwiftUI
import TPAuth
import TPDesign

/// What the account section is asking, in place of (or over) the action rows.
enum AccountPanel: Equatable {
    case none
    case confirmSignOut
    case confirmSignOutEverywhere
    case confirmDelete
    /// The deletion's code is being mailed.
    case requestingCode
    case deleteCode
}

/// The account section's state: the questions and the deletion's steps.
///
/// Signing out asks first only when changes would be lost (`pendingChanges() > 0`, the sync engine's unacknowledged
/// mutations); signing out everywhere always asks; deleting confirms, mails a code and asks for it.
@MainActor @Observable
final class AccountSectionModel {
    private(set) var panel = AccountPanel.none
    private(set) var error: String?
    private(set) var unsynced = 0
    /// The deletion's code step, from the moment the code was mailed.
    private(set) var codeStep: CodeStepModel?

    @ObservationIgnored private let controller: AccountController
    @ObservationIgnored private let pendingChanges: @MainActor () -> Int
    @ObservationIgnored private var work: Task<Void, Never>?

    init(controller: AccountController, pendingChanges: @escaping @MainActor () -> Int) {
        self.controller = controller
        self.pendingChanges = pendingChanges
    }

    var isRequestingCode: Bool { panel == .requestingCode }

    /// "Sign out": at once when nothing would be lost, else the question.
    func signOut() async {
        error = nil
        unsynced = pendingChanges()
        if unsynced > 0 {
            panel = .confirmSignOut
        } else {
            await controller.signOut()
        }
    }

    /// The question's "Sign out anyway". Synchronous up to the point of no return (see `dialogDismissed`): the view calls
    /// it from the button's action, and the dialog's dismissal arrives in the same tap, before any task would run.
    func beginSignOut() {
        panel = .none
        start { [controller] in await controller.signOut() }
    }

    func confirmSignOut() async {
        beginSignOut()
        await settle()
    }

    /// "Sign out everywhere": always asks.
    func signOutEverywhere() {
        error = nil
        unsynced = pendingChanges()
        panel = .confirmSignOutEverywhere
    }

    /// The question's "Sign out everywhere" (synchronous like `beginSignOut`).
    func beginSignOutEverywhere() {
        panel = .none
        start { [controller] in await controller.signOutEverywhere() }
    }

    func confirmSignOutEverywhere() async {
        beginSignOutEverywhere()
        await settle()
    }

    /// "Delete account": the question first.
    func delete() {
        error = nil
        panel = .confirmDelete
    }

    /// The question's "Continue": moves the panel on at once (`.requestingCode`) and mails the code in a task; a second
    /// call, or one after the question is gone, does nothing. The view calls this from the button's action: SwiftUI
    /// dismisses the dialog in the same tap, and its `dialogDismissed` must find the panel already moved on or it would
    /// cancel the very action the user chose.
    func beginDeleting() {
        guard panel == .confirmDelete else { return }
        panel = .requestingCode
        error = nil
        start { [self] in await requestCode() }
    }

    /// `beginDeleting()` and the wait for the code to be mailed (the step opened or the failure shown).
    func continueDeleting() async {
        beginDeleting()
        await settle()
    }

    /// The dialog went away: with a choice made the panel has already moved on and nothing happens; with none (a tap
    /// outside the sheet) it is Cancel.
    func dialogDismissed(_ dialog: AccountPanel) {
        if panel == dialog { cancel() }
    }

    /// Waits for the work the section started (tests; the views do not wait).
    func settle() async {
        await work?.value
    }

    private func start(_ body: @escaping @MainActor () async -> Void) {
        let previous = work
        work = Task {
            await previous?.value
            await body()
        }
    }

    private func requestCode() async {
        let result: AuthResult<Void>
        do {
            result = try await controller.requestDeletion()
        } catch {
            panel = .none // the screen went away mid-call
            return
        }
        switch result {
        case .success:
            codeStep = CodeStepModel(
                danger: true,
                submit: { [controller] code, _ in await controller.confirmDeletion(code: code) },
                resend: { [controller] () async throws(CancellationError) -> AuthResult<Void> in
                    try await controller.requestDeletion()
                }
            )
            panel = .deleteCode
        case .failure(let failure):
            error = AuthMessages.forError(failure)
            panel = .none
        }
    }

    /// Cancel on a question or the code step.
    func cancel() {
        error = nil
        codeStep = nil
        panel = .none
    }

    /// The sentence of the question about unsynced changes.
    var unsyncedText: String { AccountStrings.unsynced(unsynced) }

    var signOutEverywhereMessage: String {
        unsynced > 0 ? AccountStrings.signOutAllBody + " " + unsyncedText : AccountStrings.signOutAllBody
    }
}

/// The Account section of the settings screen: the email, Sign out, Sign out everywhere and Delete account, as rows; a
/// confirmation sheet or the code step takes the action rows' place. Shows nothing unless signed in.
///
/// `pendingChanges` is the sync engine's count of mutations the server has not acknowledged (read when a row is tapped).
public struct AccountSection: View {
    let controller: AccountController
    @State private var model: AccountSectionModel
    @Environment(\.dope) private var dope

    public init(controller: AccountController, pendingChanges: @escaping @MainActor () -> Int = { 0 }) {
        self.controller = controller
        _model = State(initialValue: AccountSectionModel(controller: controller, pendingChanges: pendingChanges))
    }

    public var body: some View {
        if let account = controller.state.signedInAccount {
            content(account.email)
        }
    }

    @ViewBuilder private func content(_ email: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 16) {
                Text(verbatim: AccountStrings.sectionEmail).dopeText(\.body)
                Spacer(minLength: 8)
                Text(verbatim: email)
                    .dopeText(\.body)
                    .dopeInk(\.mutedForeground)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
            .frame(minHeight: DopeMetrics.touchTarget)
            .padding(.horizontal, 16)
            .accessibilityElement(children: .combine)
            DopeDivider()
            if model.panel == .deleteCode, let codeStep = model.codeStep {
                CodeStep(
                    intro: AccountStrings.deleteIntro(email),
                    submitTitle: AccountStrings.deleteForever,
                    model: codeStep,
                    backTitle: AccountStrings.cancel,
                    onBack: { model.cancel() }
                )
                .padding(16)
            } else {
                rows
            }
        }
        .confirmationDialog(
            AccountStrings.signOutTitle, isPresented: presenting(.confirmSignOut), titleVisibility: .visible
        ) {
            Button(AccountStrings.signOutAnyway, role: .destructive) { model.beginSignOut() }
            Button(AccountStrings.cancel, role: .cancel) {}
        } message: {
            Text(verbatim: model.unsyncedText)
        }
        .confirmationDialog(
            AccountStrings.signOutAllTitle, isPresented: presenting(.confirmSignOutEverywhere),
            titleVisibility: .visible
        ) {
            Button(AccountStrings.signOutEverywhere, role: .destructive) { model.beginSignOutEverywhere() }
            Button(AccountStrings.cancel, role: .cancel) {}
        } message: {
            Text(verbatim: model.signOutEverywhereMessage)
        }
        .confirmationDialog(
            AccountStrings.deleteTitle, isPresented: presenting(.confirmDelete), titleVisibility: .visible
        ) {
            // The panel moves on inside the action: the dismissal reaches `presenting`'s setter in the same tap.
            Button(AccountStrings.deleteContinue, role: .destructive) { model.beginDeleting() }
            Button(AccountStrings.cancel, role: .cancel) {}
        } message: {
            Text(verbatim: AccountStrings.deleteBody)
        }
    }

    @ViewBuilder private var rows: some View {
        ErrorText(model.error).padding(16)
        ActionRow(title: AccountStrings.signOut) { Task { await model.signOut() } }
        DopeDivider()
        ActionRow(title: AccountStrings.signOutEverywhere) { model.signOutEverywhere() }
        DopeDivider()
        ActionRow(title: AccountStrings.delete, danger: true, busy: model.isRequestingCode) { model.delete() }
    }

    /// Whether `panel` is showing; dismissing the sheet with no choice made (a tap outside) is Cancel.
    private func presenting(_ panel: AccountPanel) -> Binding<Bool> {
        Binding(
            get: { model.panel == panel },
            set: { shown in
                if !shown { model.dialogDismissed(panel) }
            }
        )
    }
}

/// A full-width row button of the section.
private struct ActionRow: View {
    @Environment(\.dope) private var dope
    let title: String
    var danger = false
    var busy = false
    let action: () -> Void

    var body: some View {
        Button {
            if !busy { action() }
        } label: {
            HStack(spacing: 8) {
                Text(verbatim: title).dopeText(\.body)
                if busy { ProgressView().controlSize(.small) }
                Spacer(minLength: 0)
            }
            .foregroundStyle((danger ? dope.colors.hues.red.ink : dope.colors.foreground).color)
            .frame(minHeight: DopeMetrics.touchTarget)
            .padding(.horizontal, 16)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressFeedback)
        .accessibilityValue(busy ? Text(verbatim: AccountStrings.working) : Text(verbatim: ""))
    }
}
