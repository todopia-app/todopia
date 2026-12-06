package com.todopia.feature.account

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.todopia.auth.AuthMessages
import com.todopia.auth.AuthResult
import com.todopia.ui.Text
import com.todopia.ui.theme.Dope
import kotlinx.coroutines.launch

/** What the Account section is asking, in place of the buttons. */
private enum class Panel { None, ConfirmSignOut, ConfirmSignOutAll, ConfirmDelete, DeleteCode }

/**
 * The Account section of the settings screen (port of the account section of
 * web/src/lib/features/account/SettingsScreen.svelte): the email, Sign out, Sign out everywhere and Delete account, as
 * rows of the settings screen's Account group; a question or the code step takes the action rows' place.
 *
 * Signing out asks first only when something would be lost: [pendingChanges] > 0 (the sync engine's unacknowledged
 * mutations) or [queuedCaptures] > 0 (lock-screen captures not yet in the store, e.g. held while editing is paused,
 * billing spec §5.4; read off the main thread; null, a queue that could not be read, asks too); signing out everywhere always asks; deleting confirms, mails a code and
 * asks for it. Shows nothing unless signed in.
 */
@Composable
fun AccountSection(
    controller: AccountController,
    modifier: Modifier = Modifier,
    pendingChanges: () -> Int = { 0 },
    queuedCaptures: suspend () -> Int? = { 0 }
) {
    val state by controller.state.collectAsStateWithLifecycle()
    val account = (state as? AccountState.SignedIn)?.account ?: return
    var panel by remember { mutableStateOf(Panel.None) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var unsynced by remember { mutableStateOf(0) }
    var captures by remember { mutableStateOf<Int?>(0) }
    val scope = rememberCoroutineScope()

    fun open(next: Panel) {
        error = null
        panel = next
    }

    Column(modifier.fillMaxWidth()) {
        SettingsRow(stringResource(R.string.account_section_email)) {
            Text(account.email, color = Dope.colors.mutedForeground, maxLines = 1)
        }
        RowDivider()
        when (panel) {
            Panel.ConfirmSignOut -> ConfirmCard(
                title = stringResource(R.string.account_sign_out_title),
                body = listOfNotNull(
                    unsynced.takeIf { it > 0 }?.let { pluralStringResource(R.plurals.account_unsynced, it, it) },
                    when (val n = captures) {
                        null -> stringResource(R.string.account_captures_unknown)
                        0 -> null
                        else -> pluralStringResource(R.plurals.account_captures_lost, n, n)
                    }
                ).joinToString(" "),
                confirmLabel = stringResource(R.string.account_sign_out_anyway),
                onConfirm = { scope.launch { controller.signOut() } },
                onCancel = { open(Panel.None) }
            )

            Panel.ConfirmSignOutAll -> ConfirmCard(
                title = stringResource(R.string.account_sign_out_all_title),
                // As Sign out's: what this phone loses with the account (unsynced changes, queued captures).
                body = listOfNotNull(
                    stringResource(R.string.account_sign_out_all_body),
                    unsynced.takeIf { it > 0 }?.let { pluralStringResource(R.plurals.account_unsynced, it, it) },
                    when (val n = captures) {
                        null -> stringResource(R.string.account_captures_unknown)
                        0 -> null
                        else -> pluralStringResource(R.plurals.account_captures_lost, n, n)
                    }
                ).joinToString(" "),
                confirmLabel = stringResource(R.string.account_sign_out_everywhere),
                onConfirm = { scope.launch { controller.signOutEverywhere() } },
                onCancel = { open(Panel.None) }
            )

            Panel.ConfirmDelete -> Column(
                Modifier.padding(PanelPadding),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                ConfirmCard(
                    title = stringResource(R.string.account_delete_title),
                    body = stringResource(R.string.account_delete_body),
                    confirmLabel = stringResource(R.string.account_delete_continue),
                    busy = busy,
                    onConfirm = {
                        busy = true
                        error = null
                        scope.launch {
                            val result = controller.requestDeletion()
                            busy = false
                            if (result is AuthResult.Failure) {
                                error = AuthMessages.forError(result.error)
                            } else {
                                panel = Panel.DeleteCode
                            }
                        }
                    },
                    onCancel = { open(Panel.None) },
                    modifier = Modifier
                )
                ErrorText(error)
            }

            Panel.DeleteCode -> CodeStep(
                intro = stringResource(R.string.account_delete_intro, account.email),
                submitLabel = stringResource(R.string.account_delete_forever),
                submit = { code, _ -> controller.confirmDeletion(code) },
                resend = { controller.requestDeletion() },
                danger = true,
                backLabel = stringResource(R.string.account_cancel),
                onBack = { open(Panel.None) },
                modifier = Modifier.padding(PanelPadding)
            )

            Panel.None -> {
                ActionRow(
                    stringResource(R.string.account_sign_out),
                    onClick = {
                        unsynced = pendingChanges()
                        scope.launch {
                            captures = queuedCaptures()
                            if (unsynced > 0 || captures != 0) open(Panel.ConfirmSignOut) else controller.signOut()
                        }
                    }
                )
                RowDivider()
                ActionRow(
                    stringResource(R.string.account_sign_out_everywhere),
                    onClick = {
                        unsynced = pendingChanges()
                        scope.launch {
                            captures = queuedCaptures()
                            open(Panel.ConfirmSignOutAll)
                        }
                    }
                )
                RowDivider()
                ActionRow(
                    stringResource(R.string.account_delete),
                    onClick = { open(Panel.ConfirmDelete) },
                    danger = true
                )
            }
        }
    }
}

private val PanelPadding = 16.dp

/** A question in place of the buttons: what will happen, then Cancel and the confirming action. */
@Composable
private fun ConfirmCard(
    title: String,
    body: String,
    confirmLabel: String,
    onConfirm: () -> Unit,
    onCancel: () -> Unit,
    modifier: Modifier = Modifier,
    busy: Boolean = false
) {
    val colors = Dope.colors
    Column(
        modifier
            .padding(PanelPadding)
            .fillMaxWidth()
            .background(colors.muted, Dope.shapes.lg)
            .border(1.dp, colors.border, Dope.shapes.lg)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(title, Modifier.semantics { heading() }, style = Dope.type.bodyMedium)
        Text(body, color = colors.mutedForeground)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            AccountButton(
                stringResource(R.string.account_cancel),
                onClick = onCancel,
                kind = ButtonKind.Secondary,
                modifier = Modifier.weight(1f)
            )
            AccountButton(
                confirmLabel,
                onClick = onConfirm,
                kind = ButtonKind.Danger,
                busy = busy,
                modifier = Modifier.weight(1f)
            )
        }
    }
}
