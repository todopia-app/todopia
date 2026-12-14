package com.todopia.feature.account

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

private const val WAIT_MS = 5_000L

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = TALL_WINDOW)
class AccountSectionTest : AccountFixture() {
    @get:Rule
    val rule = createComposeRule()

    private lateinit var controller: AccountController

    private fun show(pendingChanges: Int = 0, queuedCaptures: Int? = 0) {
        sessions.account = storedAccount
        stores.ownerId = "u1"
        server.route("GET", "me", 200, meJson(token = null))
        server.route("POST", "signout", 204)
        server.route("POST", "signout-all", 204)
        controller = controller().also { it.start() }
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                AccountSection(
                    controller,
                    pendingChanges = { pendingChanges },
                    queuedCaptures = { queuedCaptures }
                )
            }
        }
        rule.waitUntil(WAIT_MS) { rule.onAllNodesWithText("a@b.co").fetchSemanticsNodes().isNotEmpty() }
    }

    private fun button(text: String) = rule.onNode(hasText(text) and hasClickAction())

    private fun waitForText(text: String) = rule.waitUntil(WAIT_MS) {
        rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
    }

    private fun waitSignedOut() = rule.waitUntil(WAIT_MS) { controller.state.value is AccountState.SignedOut }

    @Test
    fun showsTheEmailAndTheThreeActions() {
        show()
        rule.onNodeWithText("a@b.co").assertExists()
        button("Sign out").assertExists()
        button("Sign out everywhere").assertExists()
        button("Delete account").assertExists()
    }

    @Test
    fun drawsNothingWhenSignedOut() {
        controller = controller().also { it.start() }
        rule.setContent { DopeTheme(ThemeChoice()) { AccountSection(controller) } }
        rule.waitUntil(WAIT_MS) { controller.state.value is AccountState.SignedOut }
        rule.onAllNodesWithText("Sign out").assertCountEquals(0)
    }

    @Test
    fun signOutWithNothingToLoseSignsOutAtOnce() {
        show()
        button("Sign out").performClick()
        waitSignedOut()
        assertEquals(1, wipes)
        assertNull(sessions.account)
    }

    @Test
    fun signOutAsksFirstWhenChangesWouldBeLost() {
        show(pendingChanges = 3)
        button("Sign out").performClick()
        waitForText("3 changes haven't synced yet and will be lost. Stay online until they sync to keep them.")
        assertEquals(0, wipes)
        button("Cancel").performClick()
        button("Sign out").assertExists()
        button("Sign out").performClick()
        button("Sign out anyway").performClick()
        waitSignedOut()
        assertEquals(1, wipes)
    }

    @Test
    fun signOutAsksFirstWhenCapturesAreQueued() {
        // Billing spec §5.4: captures the drain refused (editing paused) belong to this account and go with it.
        show(queuedCaptures = 2)
        button("Sign out").performClick()
        waitForText("2 captures saved on this phone haven't been added yet and will be lost.")
        assertEquals(0, wipes)
        button("Sign out anyway").performClick()
        waitSignedOut()
        assertEquals(1, wipes)
    }

    @Test
    fun signOutAsksFirstWhenTheCaptureQueueCannotBeRead() {
        show(queuedCaptures = null)
        button("Sign out").performClick()
        waitForText("Captures saved on this phone may not have been added yet and would be lost.")
        assertEquals(0, wipes)
    }

    @Test
    fun signOutNamesBothUnsyncedChangesAndQueuedCaptures() {
        show(pendingChanges = 1, queuedCaptures = 1)
        button("Sign out").performClick()
        waitForText(
            "1 change hasn't synced yet and will be lost. Stay online until it syncs to keep it. " +
                "1 capture saved on this phone hasn't been added yet and will be lost."
        )
        assertEquals(0, wipes)
    }

    @Test
    fun signOutEverywhereAlwaysAsks() {
        show()
        button("Sign out everywhere").performClick()
        waitForText("You will be signed out on every device, and AI assistants will be disconnected.")
        assertEquals(0, server.count("signout-all"))
        button("Sign out everywhere").performClick()
        waitSignedOut()
        waitFor { server.count("signout-all") == 1 }
        assertEquals(0, server.count("signout"))
    }

    @Test
    fun signOutEverywhereNamesQueuedCaptures() {
        // As Sign out: captures the drain refused (editing paused) go with the account on this phone too.
        show(queuedCaptures = 2)
        button("Sign out everywhere").performClick()
        waitForText(
            "You will be signed out on every device, and AI assistants will be disconnected. " +
                "2 captures saved on this phone haven't been added yet and will be lost."
        )
        assertEquals(0, server.count("signout-all"))
    }

    @Test
    fun signOutEverywhereSaysWhenTheCaptureQueueCannotBeRead() {
        show(queuedCaptures = null)
        button("Sign out everywhere").performClick()
        waitForText(
            "You will be signed out on every device, and AI assistants will be disconnected. " +
                "Captures saved on this phone may not have been added yet and would be lost."
        )
    }

    private fun waitFor(condition: () -> Boolean) = rule.waitUntil(WAIT_MS, condition)

    @Test
    fun deletingConfirmsThenAsksForTheMailedCodeAndSubmitsOnlyWhenPressed() {
        server.route("POST", "delete", 204)
        server.route("POST", "delete/confirm", 204)
        show()
        button("Delete account").performClick()
        waitForText("Delete account?")
        assertEquals(0, server.count("delete"))
        button("Continue").performClick()
        waitForText(
            "This permanently deletes your account and all its tasks on every device. We sent a code to a@b.co."
        )
        assertEquals(1, server.count("delete"))
        rule.onNodeWithContentDescription("Code").performTextInput("123456")
        rule.waitForIdle()
        assertEquals(0, server.count("delete/confirm"))
        button("Delete forever").performClick()
        waitSignedOut()
        assertEquals(1, wipes)
        assertEquals(0, server.count("signout"))
    }

    @Test
    fun aWrongDeletionCodeShowsTheMessageAndKeepsTheAccount() {
        server.route("POST", "delete", 204)
        server.route("POST", "delete/confirm", 400, """{"error":"invalid_code"}""")
        show()
        button("Delete account").performClick()
        button("Continue").performClick()
        waitForText(
            "This permanently deletes your account and all its tasks on every device. We sent a code to a@b.co."
        )
        rule.onNodeWithContentDescription("Code").performTextInput("000000")
        button("Delete forever").performClick()
        waitForText("That code is not right. Check the email and try again.")
        assertEquals(0, wipes)
        assertIs<AccountState.SignedIn>(controller.state.value)
    }

    @Test
    fun aDeletionCodeThatCannotBeSentStaysOnTheConfirmation() {
        server.route("POST", "delete", 503, """{"error":"mail_failed"}""")
        show()
        button("Delete account").performClick()
        button("Continue").performClick()
        waitForText("We could not send the email. Try again in a moment.")
        button("Continue").performClick()
        waitForText("We could not send the email. Try again in a moment.")
    }
}
