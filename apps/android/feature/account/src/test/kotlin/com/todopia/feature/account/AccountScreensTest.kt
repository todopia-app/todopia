package com.todopia.feature.account

import android.content.Context
import android.net.Uri
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import java.util.concurrent.CountDownLatch
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

private const val WAIT_MS = 5_000L

/** The signed-out screens by their semantics: fields by name, buttons by text and click action, messages by text. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = TALL_WINDOW)
class AccountScreensTest : AccountFixture() {
    @get:Rule
    val rule = createComposeRule()

    private lateinit var controller: AccountController
    private val opened = mutableListOf<Uri>()
    private var browserFound = true

    private fun show(configure: () -> Unit = {}) {
        configure()
        controller = controller().also { it.start() }
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                AccountFlow(controller, openBrowser = { _: Context, uri: Uri ->
                    opened += uri
                    browserFound
                })
            }
        }
        rule.waitUntil(WAIT_MS) { controller.state.value is AccountState.SignedOut }
    }

    private fun button(text: String) = rule.onNode(hasText(text) and hasClickAction())

    private fun field(name: String) = rule.onNodeWithContentDescription(name)

    private fun signedIn() = controller.state.value is AccountState.SignedIn

    private fun waitFor(condition: () -> Boolean) = rule.waitUntil(WAIT_MS, condition)

    private fun waitForText(text: String) = rule.waitUntil(WAIT_MS) {
        rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
    }

    private fun fillSignIn(email: String = "a@b.co", password: String = "correct horse") {
        field("Email").performTextInput(email)
        field("Password").performTextInput(password)
    }

    // --- sign in ---

    @Test
    fun signInSubmitsTheFormAndSignsIn() {
        server.route("POST", "signin", 200, meJson(token = TOKEN_B))
        show()
        rule.onNode(isHeading() and hasText("Sign in")).assertExists()
        fillSignIn()
        button("Sign in").performClick()
        waitFor(::signedIn)
        assertTrue(server.last("signin").body.contains(""""password":"correct horse""""))
        button("Sign in").assertDoesNotExist()
    }

    @Test
    fun theKeyboardsActionKeySubmitsFromThePasswordField() {
        server.route("POST", "signin", 200, meJson(token = TOKEN_B))
        show()
        fillSignIn()
        field("Password").performImeAction()
        waitFor(::signedIn)
    }

    @Test
    fun aRefusedSignInShowsTheServersMessageAndKeepsTheForm() {
        server.route("POST", "signin", 401, """{"error":"invalid_credentials"}""")
        show()
        fillSignIn(password = "wrong password")
        button("Sign in").performClick()
        waitForText("Wrong email or password.")
        button("Sign in").assertIsEnabled()
        field("Email").assertTextContains("a@b.co")
    }

    @Test
    fun anInvalidEmailIsRefusedWithoutARequest() {
        show()
        fillSignIn(email = "nope")
        button("Sign in").performClick()
        waitForText("That email address does not look right.")
        assertEquals(0, server.count("signin"))
    }

    @Test
    fun anEmptyPasswordIsRefusedWithoutARequest() {
        show()
        field("Email").performTextInput("a@b.co")
        button("Sign in").performClick()
        waitForText("Enter your password.")
        assertEquals(0, server.count("signin"))
    }

    @Test
    fun aRunningSignInDisablesOnlyItsButton() {
        val held = CountDownLatch(1)
        server.route("POST", "signin", 200, meJson(token = TOKEN_B), hold = held)
        show()
        fillSignIn()
        button("Sign in").performClick()
        waitFor { server.count("signin") == 1 }
        button("Sign in").assertIsNotEnabled()
        // Nothing else is blocked: the fields still take input and the links still work.
        field("Email").performTextInput("x")
        button("Forgot password?").assertIsEnabled()
        held.countDown()
        waitFor(::signedIn)
    }

    // --- providers and OAuth ---

    @Test
    fun theServersEnabledProvidersGetButtonsThatOpenTheBrowser() {
        server.route("GET", "providers", 200, """{"providers":["github","google"]}""")
        show()
        waitForText("Continue with Google")
        rule.onNodeWithText("Continue with GitHub").assertExists()
        button("Continue with Google").performClick()
        val uri = assertNotNull(opened.singleOrNull())
        assertEquals("/api/auth/oauth/google/start", uri.path)
        assertNotNull(stores.pendingOAuth)
    }

    @Test
    fun withoutProvidersThereAreNoProviderButtons() {
        server.route("GET", "providers", 200, """{"providers":[]}""")
        show()
        rule.waitForIdle()
        rule.onAllNodesWithText("or").assertCountEquals(0)
    }

    @Test
    fun aMissingBrowserIsSaid() {
        browserFound = false
        server.route("GET", "providers", 200, """{"providers":["google"]}""")
        show()
        waitForText("Continue with Google")
        button("Continue with Google").performClick()
        waitForText("No browser was found to open the sign-in page.")
    }

    @Test
    fun aFailedOAuthRedirectShowsItsNotice() {
        show()
        controller.startOAuth("google")
        blocking {
            controller.completeOAuth(Uri.parse("https://todopia.app/api/auth/oauth/native?error=oauth_failed"))
        }
        waitForText("Signing in with that provider failed. Try again or use another method.")
    }

    @Test
    fun signInLinksThePrivacyPolicyAndTheTerms() {
        show()
        button("Privacy").performClick()
        button("Terms").performClick()
        assertEquals(listOf("https://todopia.app/privacy", "https://todopia.app/terms"), opened.map { it.toString() })
    }

    @Test
    fun aLegalPageWithoutABrowserSaysSo() {
        browserFound = false
        show()
        button("Privacy").performClick()
        waitForText("No browser was found to open the page.")
    }

    // --- sign up ---

    private fun openSignUp() = button("Create an account").performClick()

    @Test
    fun signUpAsksForTheCodeThenAutoSubmitsOnTheSixthDigit() {
        server.route("POST", "signup", 202)
        server.route("POST", "signup/verify", 200, meJson(token = TOKEN_B))
        show()
        openSignUp()
        rule.onNode(isHeading() and hasText("Create your account")).assertExists()
        field("Email").performTextInput("a@b.co")
        field("Password (10 to 128 characters)").performTextInput("correct horse battery")
        button("Send a code").performClick()
        waitForText("We sent a 6-digit code to a@b.co. It expires in 15 minutes.")
        // A pasted "123 456" is kept to its digits and submits at once.
        field("Code").performTextInput("123 456")
        waitFor(::signedIn)
        assertTrue(server.last("signup/verify").body.contains(""""code":"123456""""))
    }

    @Test
    fun signUpLinksThePrivacyPolicyAndTheTerms() {
        show()
        openSignUp()
        button("Terms").performClick()
        assertEquals(listOf("https://todopia.app/terms"), opened.map { it.toString() })
    }

    @Test
    fun aWeakPasswordIsRefusedWithoutARequest() {
        show()
        openSignUp()
        field("Email").performTextInput("a@b.co")
        field("Password (10 to 128 characters)").performTextInput("short")
        button("Send a code").performClick()
        waitForText("Choose a password of 10 to 128 characters.")
        assertEquals(0, server.count("signup"))
    }

    @Test
    fun aWrongCodeShowsTheMessageAndAnEditedCodeSubmitsAgain() {
        server.route("POST", "signup", 202)
        server.route("POST", "signup/verify", 400, """{"error":"invalid_code"}""")
        show()
        openSignUp()
        field("Email").performTextInput("a@b.co")
        field("Password (10 to 128 characters)").performTextInput("correct horse battery")
        button("Send a code").performClick()
        waitForText("We sent a 6-digit code to a@b.co. It expires in 15 minutes.")
        field("Code").performTextInput("111111")
        waitForText("That code is not right. Check the email and try again.")
        server.route("POST", "signup/verify", 200, meJson(token = TOKEN_B))
        field("Code").performTextInput("2") // the seventh digit is dropped: the code is unchanged, nothing resubmits
        rule.waitForIdle()
        assertEquals(1, server.count("signup/verify"))
        button("Create account").performClick()
        waitFor(::signedIn)
    }

    @Test
    fun afterProcessDeathTheCodeStepComesBackAsTheFormBecauseThePasswordIsGone() {
        server.route("POST", "signup", 202)
        controller = controller().also { it.start() }
        val restoration = androidx.compose.ui.test.junit4.StateRestorationTester(rule)
        restoration.setContent {
            DopeTheme(ThemeChoice()) {
                SignUpScreen(controller, providers = emptyList(), onProvider = {}, onNavigate = {})
            }
        }
        field("Email").performTextInput("a@b.co")
        field("Password (10 to 128 characters)").performTextInput("correct horse battery")
        button("Send a code").performClick()
        waitForText("We sent a 6-digit code to a@b.co. It expires in 15 minutes.")
        assertEquals(1, server.count("signup"))

        restoration.emulateSavedInstanceStateRestore()
        rule.waitForIdle()

        field("Email").assertExists()
        button("Send a code").assertExists()
        assertEquals(1, server.count("signup"), "no sign-up request with an empty password")
    }

    @Test
    fun useADifferentEmailGoesBackToTheForm() {
        server.route("POST", "signup", 202)
        show()
        openSignUp()
        field("Email").performTextInput("a@b.co")
        field("Password (10 to 128 characters)").performTextInput("correct horse battery")
        button("Send a code").performClick()
        waitForText("Use a different email")
        button("Use a different email").performClick()
        field("Email").assertExists()
    }

    // --- reset ---

    @Test
    fun resetMailsACodeThenSetsThePasswordAndSignsIn() {
        server.route("POST", "reset", 202)
        server.route("POST", "reset/confirm", 200, meJson(token = TOKEN_B))
        show()
        button("Forgot password?").performClick()
        rule.onNode(isHeading() and hasText("Reset your password")).assertExists()
        field("Email").performTextInput("a@b.co")
        field("Email").performImeAction()
        waitForText("We sent a 6-digit code to a@b.co. It expires in 15 minutes.")
        field("Code").performTextInput("123456")
        rule.waitForIdle()
        assertEquals(0, server.count("reset/confirm"), "a new password is still to be typed")
        field("New password (10 to 128 characters)").performTextInput("a brand new password")
        button("Set password and sign in").performClick()
        waitFor(::signedIn)
        assertTrue(server.last("reset/confirm").body.contains(""""password":"a brand new password""""))
    }

    @Test
    fun backToSignInLeavesTheReset() {
        show()
        button("Forgot password?").performClick()
        button("Back to sign in").performClick()
        rule.onNode(isHeading() and hasText("Sign in")).assertExists()
    }

    // --- a lost session ---

    @Test
    fun aLostSessionPromptsForASignInAndPrefillsTheEmail() {
        sessions.account = storedAccount
        stores.ownerId = "u1"
        server.route("GET", "me", 401, """{"error":"unauthenticated"}""")
        controller = controller().also { it.start() }
        rule.setContent { DopeTheme(ThemeChoice()) { AccountFlow(controller) } }
        waitFor { controller.state.value is AccountState.SessionLost }
        waitForText("Your session ended. Sign in again to keep your changes syncing.")
        field("Email").assertTextContains("a@b.co")
    }

    // --- states with no screen ---

    @Test
    fun whileSignedInNoScreenIsDrawn() {
        sessions.account = storedAccount
        stores.ownerId = "u1"
        server.route("GET", "me", 200, meJson(token = null))
        controller = controller().also { it.start() }
        rule.setContent { DopeTheme(ThemeChoice()) { AccountFlow(controller) } }
        waitFor(::signedIn)
        rule.onNode(hasText("Sign in") and hasClickAction()).assertDoesNotExist()
        assertIs<AccountState.SignedIn>(controller.state.value)
    }
}
