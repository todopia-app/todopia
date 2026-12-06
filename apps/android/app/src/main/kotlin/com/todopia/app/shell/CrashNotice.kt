// No web twin: the quiet notice after a crash (docs/specs/2026-11-23-android-reliability-design.md §C).
package com.todopia.app.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.res.stringResource
import com.todopia.app.R
import com.todopia.ui.SnackbarMessage
import com.todopia.ui.SnackbarState
import kotlinx.coroutines.launch

/**
 * "The app closed after an error — the report is saved", once: while [pending] (the journal holds a crash nobody was
 * told about), the shell's [snackbar] says it and [onShown] marks it told, so the next start stays quiet.
 */
@Composable
internal fun CrashNotice(pending: Boolean, snackbar: SnackbarState, onShown: () -> Unit) {
    val text = stringResource(R.string.crash_notice)
    // Not in the effect itself: [onShown] turns [pending] off, which cancels the effect.
    val scope = rememberCoroutineScope()
    LaunchedEffect(pending) {
        if (!pending) return@LaunchedEffect
        onShown()
        scope.launch { snackbar.show(SnackbarMessage(text)) }
    }
}
