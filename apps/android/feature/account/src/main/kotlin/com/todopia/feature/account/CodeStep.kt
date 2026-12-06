package com.todopia.feature.account
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.input.KeyboardActionHandler
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.todopia.auth.AuthError
import com.todopia.auth.AuthInput
import com.todopia.auth.AuthMessages
import com.todopia.auth.AuthResult
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Seconds after a code was sent before "Send a new code" is enabled (the server mails one a minute per address). */
internal const val RESEND_AFTER_SECONDS = 60

/**
 * The 6-digit code step of sign-up, password reset and account deletion (port of web/src/lib/widgets/CodeStep.svelte).
 *
 * The code field takes digits only: a pasted `123 456` becomes `123456`. Unless the step also asks for a new password
 * ([newPassword]) or is destructive ([danger]), the sixth digit submits at once. "Send a new code" is enabled after
 * [resendAfterSeconds], and again after a resend or a rate limit's `Retry-After`.
 *
 * [submit] and [resend] return the server's result; a failure shows its sentence here, a success is the caller's to
 * act on (the account state changes, so the screen goes away).
 */
@Composable
internal fun CodeStep(
    intro: String,
    submitLabel: String,
    submit: suspend (code: String, password: String) -> AuthResult<Unit>,
    resend: suspend () -> AuthResult<Unit>,
    modifier: Modifier = Modifier,
    newPassword: Boolean = false,
    danger: Boolean = false,
    backLabel: String = stringResource(R.string.account_use_different_email),
    onBack: (() -> Unit)? = null,
    resendAfterSeconds: Int = RESEND_AFTER_SECONDS
) {
    val code = rememberTextFieldState()
    val password = remember { TextFieldState() }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var info by remember { mutableStateOf<String?>(null) }
    var secondsLeft by remember { mutableIntStateOf(resendAfterSeconds) }
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val codeFocus = remember { FocusRequester() }
    val autoSubmit = !newPassword && !danger
    val resentText = stringResource(R.string.account_code_resent)

    fun failed(result: AuthResult.Failure) {
        error = AuthMessages.forError(result.error)
        (result.error as? AuthError.RateLimited)?.retryAfterSeconds?.let { secondsLeft = maxOf(secondsLeft, it) }
    }

    fun send() {
        if (busy) return
        val digits = AuthInput.normalizeCode(code.text.toString())
        if (!AuthInput.isCompleteCode(digits)) {
            error = AuthMessages.forError(AuthError.InvalidCode)
            return
        }
        val pass = password.text.toString()
        if (newPassword && !AuthInput.isValidPassword(pass)) {
            error = AuthMessages.forError(AuthError.WeakPassword)
            return
        }
        busy = true
        error = null
        info = null
        scope.launch {
            val result = submit(digits, pass)
            busy = false
            if (result is AuthResult.Failure) failed(result)
        }
    }

    fun sendNew() {
        if (busy || secondsLeft > 0) return
        busy = true
        error = null
        info = null
        scope.launch {
            val result = resend()
            busy = false
            if (result is AuthResult.Failure) {
                failed(result)
            } else {
                info = resentText
                secondsLeft = resendAfterSeconds
            }
        }
    }

    val latestSend = rememberUpdatedState { send() }

    // A typed or pasted code is kept to its digits; the sixth one submits, once per code (a seventh digit changes nothing).
    LaunchedEffect(code) {
        var submittedCode: String? = null
        snapshotFlow { code.text.toString() }.collect { raw ->
            val digits = AuthInput.normalizeCode(raw)
            if (digits != raw) code.edit { replace(0, length, digits) }
            when {
                !AuthInput.isCompleteCode(digits) -> submittedCode = null

                autoSubmit && digits != submittedCode -> {
                    submittedCode = digits
                    latestSend.value()
                }
            }
        }
    }
    LaunchedEffect(secondsLeft) {
        if (secondsLeft > 0) {
            delay(1000)
            secondsLeft -= 1
        }
    }
    LaunchedEffect(Unit) { codeFocus.requestFocus() }

    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Hint(intro)
        LabeledField(
            label = stringResource(R.string.account_code),
            state = code,
            keyboardType = KeyboardType.Number,
            imeAction = if (newPassword) ImeAction.Next else ImeAction.Done,
            contentType = ContentType.SmsOtpCode,
            fieldModifier = Modifier.focusRequester(codeFocus),
            onSubmit = KeyboardActionHandler {
                if (newPassword) focus.moveFocus(FocusDirection.Down) else send()
            }
        )
        if (newPassword) {
            PasswordField(
                label = stringResource(R.string.account_password_new_reset),
                state = password,
                new = true,
                onSubmit = KeyboardActionHandler { send() }
            )
        }
        ErrorText(error)
        StatusText(info)
        AccountButton(
            text = submitLabel,
            onClick = ::send,
            kind = if (danger) ButtonKind.Danger else ButtonKind.Primary,
            busy = busy
        )
        // Stacked: on a phone the two links do not fit one line in every language.
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            TextLink(
                text = if (secondsLeft > 0) {
                    stringResource(R.string.account_resend_in, secondsLeft)
                } else {
                    stringResource(R.string.account_resend)
                },
                onClick = ::sendNew,
                enabled = !busy && secondsLeft == 0
            )
            if (onBack != null) TextLink(text = backLabel, onClick = onBack)
        }
    }
}
