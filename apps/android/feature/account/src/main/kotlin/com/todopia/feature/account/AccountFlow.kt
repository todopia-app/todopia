package com.todopia.feature.account

import android.content.Context
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.core.net.toUri
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.todopia.ui.theme.Dope

/**
 * The signed-out screens: Sign in, Sign up (with the code step) and Reset, over the [controller]'s state (port of
 * web/src/lib/features/auth/AuthScreens.svelte).
 *
 * The host shows it while the state is [AccountState.SignedOut] or [AccountState.SessionLost] (the sign-in then
 * prefills the email and says the session ended); in any other state it draws only the theme's background. Wrap it in
 * a `DopeTheme`. An OAuth provider's button and the privacy and terms links open their pages through [openBrowser] (a
 * Custom Tab by default); the OAuth
 * redirect comes back through [OAuthRedirectActivity] and [OAuthRedirects] to the controller.
 */
@Composable
fun AccountFlow(
    controller: AccountController,
    modifier: Modifier = Modifier,
    openBrowser: (Context, Uri) -> Boolean = ::openCustomTab
) {
    val state by controller.state.collectAsStateWithLifecycle()
    var route by rememberSaveable { mutableStateOf(AccountRoute.SignIn) }
    var notice by remember { mutableStateOf<String?>(null) }
    val context = LocalContext.current
    val noBrowser = stringResource(R.string.account_no_browser)
    val noBrowserPage = stringResource(R.string.account_no_browser_page)

    // The server's list is fetched once; if it cannot be, email sign-in still works.
    val providers by produceState(emptyList<String>(), controller) { value = controller.providers() }
    LaunchedEffect(controller) {
        controller.events.collect { event ->
            if (event is AccountEvent.Notice) notice = event.message
        }
    }

    val lostEmail = (state as? AccountState.SessionLost)?.account?.email
    if (state !is AccountState.SignedOut && state !is AccountState.SessionLost) {
        Box(modifier.fillMaxSize().background(Dope.colors.background))
        return
    }
    val onProvider: (String) -> Unit = { provider ->
        notice = null
        if (!openBrowser(context, controller.startOAuth(provider))) notice = noBrowser
    }
    val onLegal: (String) -> Unit = { url ->
        notice = null
        if (!openBrowser(context, url.toUri())) notice = noBrowserPage
    }
    val navigate: (AccountRoute) -> Unit = {
        notice = null
        route = it
    }
    when (route) {
        AccountRoute.SignIn -> SignInScreen(
            controller,
            providers,
            onProvider,
            navigate,
            notice,
            lostEmail,
            modifier,
            onLegal = onLegal
        )

        AccountRoute.SignUp -> SignUpScreen(controller, providers, onProvider, navigate, modifier, onLegal = onLegal)

        AccountRoute.Reset -> ResetScreen(controller, navigate, modifier)
    }
}
