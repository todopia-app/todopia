// Port of apps/android/feature/account/src/test/kotlin/com/todopia/feature/account/AccountSectionTest.kt, on the model.
import Foundation
import TPAuth
import Testing

@testable import TPAccount

struct AccountSectionModelTests {
    private func make(pending: Int = 0, _ f: Fixture) async -> (AccountController, AccountSectionModel) {
        f.server.route("POST", "signout", 204)
        f.server.route("POST", "signout-all", 204)
        let controller = await f.signedInController()
        return (controller, AccountSectionModel(controller: controller, pendingChanges: { pending }))
    }

    @Test func signOutWithNothingToLoseSignsOutAtOnce() async {
        let f = Fixture()
        let (controller, model) = await make(f)
        await model.signOut()
        #expect(controller.state == .signedOut)
        #expect(f.wipes == 1)
        #expect(f.sessions.account == nil)
        #expect(model.panel == .none)
    }

    @Test func signOutAsksFirstWhenChangesWouldBeLost() async {
        let f = Fixture()
        let (controller, model) = await make(pending: 3, f)
        await model.signOut()
        #expect(model.panel == .confirmSignOut)
        #expect(model.unsyncedText == "3 changes haven't synced yet and will be lost. Stay online until they sync to keep them.")
        #expect(f.wipes == 0)
        model.cancel()
        #expect(model.panel == .none)
        await model.signOut()
        await model.confirmSignOut()
        #expect(controller.state == .signedOut)
        #expect(f.wipes == 1)
    }

    @Test func oneUnsyncedChangeIsSaidInTheSingular() {
        #expect(AccountStrings.unsynced(1) == "1 change hasn't synced yet and will be lost. Stay online until it syncs to keep it.")
    }

    @Test func signOutEverywhereAlwaysAsks() async {
        let f = Fixture()
        let (controller, model) = await make(f)
        model.signOutEverywhere()
        #expect(model.panel == .confirmSignOutEverywhere)
        #expect(model.signOutEverywhereMessage == "You will be signed out on every device, and AI assistants will be disconnected.")
        #expect(f.server.count("signout-all") == 0)
        await model.confirmSignOutEverywhere()
        await controller.settle()
        #expect(controller.state == .signedOut)
        #expect(f.server.count("signout-all") == 1)
        #expect(f.server.count("signout") == 0)
    }

    @Test func signOutEverywhereMentionsTheChangesThatWouldBeLost() async {
        let f = Fixture()
        let (_, model) = await make(pending: 2, f)
        model.signOutEverywhere()
        #expect(model.signOutEverywhereMessage.hasPrefix("You will be signed out on every device, and AI assistants will be disconnected. 2 changes"))
    }

    @Test func deletingConfirmsThenAsksForTheMailedCodeAndSubmitsOnlyWhenPressed() async throws {
        let f = Fixture()
        f.server.route("POST", "delete", 204)
        f.server.route("POST", "delete/confirm", 204)
        let (controller, model) = await make(f)
        model.delete()
        #expect(model.panel == .confirmDelete)
        #expect(f.server.count("delete") == 0)
        await model.continueDeleting()
        #expect(model.panel == .deleteCode)
        #expect(f.server.count("delete") == 1)
        #expect(
            AccountStrings.deleteIntro("a@b.co")
                == "This permanently deletes your account and all its tasks on every device. We sent a code to a@b.co."
        )
        let step = try #require(model.codeStep)
        #expect(step.danger)
        step.codeEdited("123456")
        await step.settle()
        #expect(f.server.count("delete/confirm") == 0, "a destructive step submits only when pressed")
        await step.send()
        #expect(controller.state == .signedOut)
        #expect(f.wipes == 1)
        #expect(f.server.count("signout") == 0)
    }

    @Test func aWrongDeletionCodeShowsTheMessageAndKeepsTheAccount() async throws {
        let f = Fixture()
        f.server.route("POST", "delete", 204)
        f.server.route("POST", "delete/confirm", 400, #"{"error":"invalid_code"}"#)
        let (controller, model) = await make(f)
        model.delete()
        await model.continueDeleting()
        let step = try #require(model.codeStep)
        step.codeEdited("000000")
        await step.send()
        #expect(step.error == "That code is not right. Check the email and try again.")
        #expect(f.wipes == 0)
        #expect(controller.state.isSignedIn)
    }

    @Test func aDeletionCodeThatCannotBeSentStaysOnTheActionsWithItsSentence() async {
        let f = Fixture()
        f.server.route("POST", "delete", 503, #"{"error":"mail_failed"}"#)
        let (_, model) = await make(f)
        model.delete()
        await model.continueDeleting()
        #expect(model.error == "We could not send the email. Try again in a moment.")
        #expect(model.panel == .none)
        #expect(model.codeStep == nil)
        model.delete() // try again
        #expect(model.error == nil)
        await model.continueDeleting()
        #expect(model.error == "We could not send the email. Try again in a moment.")
    }

    @Test func cancellingTheCodeStepGoesBackToTheRows() async {
        let f = Fixture()
        f.server.route("POST", "delete", 204)
        let (_, model) = await make(f)
        model.delete()
        await model.continueDeleting()
        #expect(model.panel == .deleteCode)
        model.cancel()
        #expect(model.panel == .none)
        #expect(model.codeStep == nil)
    }

    @Test func continuingTwiceMailsOneCode() async {
        let f = Fixture()
        f.server.route("POST", "delete", 204)
        let (_, model) = await make(f)
        model.delete()
        await model.continueDeleting()
        await model.continueDeleting() // the panel is no longer the question
        #expect(f.server.count("delete") == 1)
    }

    // MARK: - the dialogs' actions and their dismissal in the same tap

    /// SwiftUI runs a confirmation dialog's button action and then the dismissal (the `isPresented` binding's setter
    /// with false) in one tap, before any task the action started has run: the view's calls, in the view's order.
    @Test func continueInTheDeleteDialogSurvivesTheDismissalOfTheSameTap() async throws {
        let f = Fixture()
        f.server.route("POST", "delete", 204)
        let (_, model) = await make(f)
        model.delete()
        model.beginDeleting() // the button's action
        model.dialogDismissed(.confirmDelete) // the sheet's dismissal, before any task runs
        #expect(model.panel == .requestingCode, "the dismissal must not cancel the chosen action")
        await model.settle()
        #expect(f.server.count("delete") == 1)
        #expect(model.panel == .deleteCode)
        #expect(model.codeStep != nil)
    }

    @Test func dismissingTheDeleteDialogWithNoChoiceIsCancel() async {
        let f = Fixture()
        f.server.route("POST", "delete", 204)
        let (_, model) = await make(f)
        model.delete()
        model.dialogDismissed(.confirmDelete) // a tap outside the sheet
        #expect(model.panel == .none)
        model.beginDeleting() // nothing to continue
        await model.settle()
        #expect(f.server.count("delete") == 0)
    }

    @Test func aDismissalOfAnotherDialogChangesNothing() async {
        let f = Fixture()
        let (_, model) = await make(f)
        model.delete()
        model.dialogDismissed(.confirmSignOut)
        #expect(model.panel == .confirmDelete)
    }

    @Test func signOutAnywaySurvivesTheDismissalOfTheSameTap() async {
        let f = Fixture()
        let (controller, model) = await make(pending: 2, f)
        await model.signOut()
        #expect(model.panel == .confirmSignOut)
        model.beginSignOut()
        model.dialogDismissed(.confirmSignOut)
        #expect(model.panel == .none)
        await model.settle()
        #expect(controller.state == .signedOut)
        #expect(f.wipes == 1)
    }

    @Test func signOutEverywhereSurvivesTheDismissalOfTheSameTap() async {
        let f = Fixture()
        let (controller, model) = await make(f)
        model.signOutEverywhere()
        model.beginSignOutEverywhere()
        model.dialogDismissed(.confirmSignOutEverywhere)
        await model.settle()
        await controller.settle()
        #expect(controller.state == .signedOut)
        #expect(f.server.count("signout-all") == 1)
    }
}
