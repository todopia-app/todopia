package com.todopia.feature.account

import androidx.compose.foundation.text.input.KeyboardActionHandler
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import com.todopia.auth.AuthError
import com.todopia.auth.AuthInput
import com.todopia.auth.AuthMessages
import com.todopia.auth.AuthResult
import kotlinx.coroutines.launch

/**
 * Reset the password (port of web/src/lib/features/auth/Reset.svelte): the email, then the mailed code with the new
 * password, which also signs in.
 */
@Composable
internal fun ResetScreen(
    controller: AccountController,
    onNavigate: (AccountRoute) -> Unit,
    modifier: Modifier = Modifier,
    resendAfterSeconds: Int = RESEND_AFTER_SECONDS
) {
    val email = rememberTextFieldState()
    var codeSent by rememberSaveable { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val emailFocus = remember { FocusRequester() }

    fun submit() {
        if (busy) return
        val address = AuthInput.normalizeEmail(email.text.toString())
        if (!AuthInput.isValidEmail(address)) {
            error = AuthMessages.forError(AuthError.InvalidEmail)
            return
        }
        busy = true
        error = null
        scope.launch {
            val result = controller.requestReset(address)
            busy = false
            if (result is AuthResult.Failure) error = AuthMessages.forError(result.error) else codeSent = true
        }
    }

    LaunchedEffect(Unit) { if (!codeSent) emailFocus.requestFocus() }

    AccountPage(modifier) {
        Brand()
        FormTitle(stringResource(R.string.account_reset_title))
        if (codeSent) {
            val address = AuthInput.normalizeEmail(email.text.toString())
            CodeStep(
                intro = stringResource(R.string.account_code_intro, address),
                submitLabel = stringResource(R.string.account_set_password),
                submit = { code, password -> controller.confirmReset(address, code, password) },
                resend = { controller.requestReset(address) },
                newPassword = true,
                onBack = { codeSent = false },
                resendAfterSeconds = resendAfterSeconds
            )
        } else {
            LabeledField(
                label = stringResource(R.string.account_email),
                state = email,
                keyboardType = KeyboardType.Email,
                imeAction = ImeAction.Done,
                contentType = ContentType.EmailAddress,
                fieldModifier = Modifier.focusRequester(emailFocus),
                onSubmit = KeyboardActionHandler { submit() }
            )
            ErrorText(error)
            AccountButton(stringResource(R.string.account_send_code), onClick = ::submit, busy = busy)
            TextLink(stringResource(R.string.account_back_to_sign_in), onClick = { onNavigate(AccountRoute.SignIn) })
        }
    }
}
