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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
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
import kotlinx.coroutines.launch

/**
 * Create an account (port of web/src/lib/features/auth/SignUp.svelte): email and password, then the 6-digit code
 * the server mails. The password stays in memory so "Send a new code" can repeat the sign-up request.
 */
@Composable
internal fun SignUpScreen(
    controller: AccountController,
    providers: List<String>,
    onProvider: (String) -> Unit,
    onNavigate: (AccountRoute) -> Unit,
    modifier: Modifier = Modifier,
    resendAfterSeconds: Int = RESEND_AFTER_SECONDS,
    onLegal: (String) -> Unit = {}
) {
    val email = rememberTextFieldState()
    val password = remember { TextFieldState() }
    var codeSent by rememberSaveable { mutableStateOf(false) }
    // The password is never saved: after process death the code step could only resend an empty one, so the form comes back.
    val onCodeStep = codeSent && password.text.isNotEmpty()
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val emailFocus = remember { FocusRequester() }

    fun submit() {
        if (busy) return
        val address = AuthInput.normalizeEmail(email.text.toString())
        val secret = password.text.toString()
        if (!AuthInput.isValidEmail(address)) {
            error = AuthMessages.forError(AuthError.InvalidEmail)
            return
        }
        if (!AuthInput.isValidPassword(secret)) {
            error = AuthMessages.forError(AuthError.WeakPassword)
            return
        }
        busy = true
        error = null
        scope.launch {
            val result = controller.signUp(address, secret)
            busy = false
            if (result is AuthResult.Failure) error = AuthMessages.forError(result.error) else codeSent = true
        }
    }

    LaunchedEffect(Unit) {
        if (codeSent && password.text.isEmpty()) codeSent = false
        if (!codeSent) emailFocus.requestFocus()
    }

    AccountPage(modifier) {
        Brand()
        FormTitle(stringResource(R.string.account_create_title))
        if (onCodeStep) {
            val address = AuthInput.normalizeEmail(email.text.toString())
            CodeStep(
                intro = stringResource(R.string.account_code_intro, address),
                submitLabel = stringResource(R.string.account_create_account),
                submit = { code, _ -> controller.verifySignUp(address, code) },
                resend = { controller.signUp(address, password.text.toString()) },
                onBack = { codeSent = false },
                resendAfterSeconds = resendAfterSeconds
            )
        } else {
            LabeledField(
                label = stringResource(R.string.account_email),
                state = email,
                keyboardType = KeyboardType.Email,
                imeAction = ImeAction.Next,
                contentType = ContentType.NewUsername,
                fieldModifier = Modifier.focusRequester(emailFocus),
                onSubmit = KeyboardActionHandler { focus.moveFocus(FocusDirection.Down) }
            )
            PasswordField(
                label = stringResource(R.string.account_password_new),
                state = password,
                new = true,
                onSubmit = KeyboardActionHandler { submit() }
            )
            ErrorText(error)
            AccountButton(stringResource(R.string.account_send_code), onClick = ::submit, busy = busy)
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Hint(stringResource(R.string.account_already))
                TextLink(stringResource(R.string.account_sign_in_link), onClick = { onNavigate(AccountRoute.SignIn) })
            }
            ProviderButtons(providers, onProvider)
        }
        LegalLinks(onLegal)
    }
}
