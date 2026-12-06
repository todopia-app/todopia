package com.todopia.feature.account

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.auth.AuthError
import com.todopia.auth.AuthResult
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = TALL_WINDOW)
class CodeStepTest {
    @get:Rule
    val rule = createComposeRule()

    private val submitted = mutableListOf<Pair<String, String>>()
    private var resends = 0
    private var resendResult: AuthResult<Unit> = AuthResult.Ok(Unit)

    private fun show(newPassword: Boolean = false, danger: Boolean = false, resendAfter: Int = 3) {
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                CodeStep(
                    intro = "We sent a code",
                    submitLabel = "Go",
                    submit = { code, password ->
                        submitted += code to password
                        AuthResult.Failure(AuthError.InvalidCode)
                    },
                    resend = {
                        resends++
                        resendResult
                    },
                    newPassword = newPassword,
                    danger = danger,
                    resendAfterSeconds = resendAfter
                )
            }
        }
    }

    /** One second at a time: each tick restarts the countdown's effect on the recomposition the previous one caused. */
    private fun cooldown(seconds: Int) = repeat(seconds) { rule.mainClock.advanceTimeBy(1_000) }

    private fun resend() = rule.onNode(hasClickAction() and hasText("Send a new code", substring = true))

    @Test
    fun resendIsDisabledUntilTheCooldownPasses() {
        show()
        resend().assertIsNotEnabled()
        rule.onNodeWithText("Send a new code in 3 s").assertExists()
        cooldown(2)
        rule.onNodeWithText("Send a new code in 1 s").assertExists()
        cooldown(1)
        rule.onNodeWithText("Send a new code").assertExists()
        resend().assertIsEnabled()
    }

    @Test
    fun aResendRestartsTheCooldownAndSaysSo() {
        show()
        cooldown(3)
        resend().performClick()
        rule.waitForIdle()
        assertEquals(1, resends)
        rule.onNodeWithText("A new code was sent.").assertExists()
        resend().assertIsNotEnabled()
    }

    @Test
    fun aRateLimitedResendWaitsForTheServersRetryAfter() {
        resendResult = AuthResult.Failure(AuthError.RateLimited(30))
        show()
        cooldown(3)
        resend().performClick()
        rule.waitForIdle()
        rule.onNodeWithText("Too many attempts. Try again in 30 seconds.").assertExists()
        rule.onNodeWithText("Send a new code in 30 s").assertExists()
    }

    @Test
    fun aDangerousStepDoesNotSubmitOnTheSixthDigit() {
        show(danger = true)
        rule.onNodeWithContentDescription("Code").performTextInput("123456")
        rule.waitForIdle()
        assertEquals(emptyList(), submitted)
        rule.onNode(hasClickAction() and hasText("Go")).performClick()
        rule.waitForIdle()
        assertEquals(listOf("123456" to ""), submitted)
    }

    @Test
    fun anIncompleteCodeIsRefusedWithoutASubmit() {
        show(danger = true)
        rule.onNodeWithContentDescription("Code").performTextInput("12")
        rule.onNode(hasClickAction() and hasText("Go")).performClick()
        rule.onNodeWithText("That code is not right. Check the email and try again.").assertExists()
        assertEquals(emptyList(), submitted)
    }

    @Test
    fun aNewPasswordIsCheckedBeforeSubmitting() {
        show(newPassword = true)
        rule.onNodeWithContentDescription("Code").performTextInput("123456")
        rule.onNodeWithContentDescription("New password (10 to 128 characters)").performTextInput("short")
        rule.onNode(hasClickAction() and hasText("Go")).performClick()
        rule.onNodeWithText("Choose a password of 10 to 128 characters.").assertExists()
        assertEquals(emptyList(), submitted)
    }

    @Test
    fun showHideSwitchesThePasswordsVisibility() {
        show(newPassword = true)
        rule.onNodeWithContentDescription("Show password").performClick()
        rule.onNodeWithContentDescription("Hide password").assertExists()
    }
}
