package com.todopia.feature.account

import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import com.todopia.auth.AuthError
import com.todopia.auth.AuthInput
import com.todopia.auth.AuthMessages
import com.todopia.auth.AuthResult
import kotlinx.coroutines.launch

/**
 * Sign in (port of web/src/lib/features/auth/SignIn.svelte): email, password, the provider buttons, and the links to
 * sign-up and reset, and the privacy and terms pages through [onLegal]. [notice] is a failed OAuth redirect; [lostSessionEmail] is set when the session ended and prefills
 * the email.
 */
@Composable
internal fun SignInScreen(
    controller: AccountController,
    providers: List<String>,
    onProvider: (String) -> Unit,
    onNavigate: (AccountRoute) -> Unit,
    notice: String?,
    lostSessionEmail: String?,
    modifier: Modifier = Modifier,
    onLegal: (String) -> Unit = {}
) {
    val email = rememberTextFieldState(lostSessionEmail.orEmpty())
    val password = remember { TextFieldState() }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val emailFocus = remember { FocusRequester() }
    val passwordFocus = remember { FocusRequester() }

    val emptyPassword = stringResource(R.string.account_enter_password)

    fun submit() {
        if (busy) return
        val address = AuthInput.normalizeEmail(email.text.toString())
        val secret = password.text.toString()
        if (!AuthInput.isValidEmail(address)) {
            error = AuthMessages.forError(AuthError.InvalidEmail)
            return
        }
        if (secret.isEmpty()) {
            error = emptyPassword
            return
        }
        busy = true
        error = null
        scope.launch {
            val result = controller.signIn(address, secret)
            busy = false
            if (result is AuthResult.Failure) error = AuthMessages.forError(result.error)
        }
    }

    LaunchedEffect(Unit) { (if (lostSessionEmail.isNullOrEmpty()) emailFocus else passwordFocus).requestFocus() }

    AccountPage(modifier) {
        Brand()
        FormTitle(stringResource(R.string.account_sign_in_title))
        ErrorText(notice)
        if (lostSessionEmail != null) Hint(stringResource(R.string.account_session_lost))
        LabeledField(
            label = stringResource(R.string.account_email),
            state = email,
            keyboardType = KeyboardType.Email,
            imeAction = ImeAction.Next,
            contentType = ContentType.EmailAddress,
            fieldModifier = Modifier.focusRequester(emailFocus),
            onSubmit = KeyboardActionHandler { focus.moveFocus(FocusDirection.Down) }
        )
        PasswordField(
            label = stringResource(R.string.account_password),
            state = password,
            focusRequester = passwordFocus,
            onSubmit = KeyboardActionHandler { submit() }
        )
        ErrorText(error)
        AccountButton(stringResource(R.string.account_sign_in), onClick = ::submit, busy = busy)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            TextLink(stringResource(R.string.account_forgot), onClick = { onNavigate(AccountRoute.Reset) })
            TextLink(stringResource(R.string.account_create_link), onClick = { onNavigate(AccountRoute.SignUp) })
        }
        ProviderButtons(providers, onProvider)
        LegalLinks(onLegal)
    }
}
