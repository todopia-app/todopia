// The inline field of a sidebar row: web/src/lib/widgets/TaskRow.svelte `.edit`, features/sidebar/{TaskDraft,ListDraft}.svelte.
package com.todopia.appponents

import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.KeyboardActionHandler
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import com.todopia.ui.DopeTextField

/**
 * The text field a row turns into while its title is renamed or a new task or list is typed: it takes focus when it
 * appears, the keyboard's action key calls [onDone] (and keeps the keyboard, so Enter can keep adding), and losing focus
 * after having had it calls [onBlur]. The owner decides what each means (commit, create, cancel).
 */
@Composable
@OptIn(ExperimentalLayoutApi::class)
fun RowField(
    state: TextFieldState,
    label: String,
    onDone: () -> Unit,
    onBlur: () -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String = ""
) {
    val focus = remember { FocusRequester() }
    var focused by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { focus.requestFocus() }
    // Back on a phone first hides the keyboard: treat that as leaving the field, as the web's Esc / blur.
    val focusManager = LocalFocusManager.current
    val imeVisible = WindowInsets.isImeVisible
    var imeSeen by remember { mutableStateOf(false) }
    LaunchedEffect(imeVisible) {
        if (imeVisible) {
            imeSeen = true
        } else if (imeSeen && focused) {
            imeSeen = false
            focusManager.clearFocus()
        }
    }
    DopeTextField(
        state = state,
        label = label,
        modifier = modifier
            .focusRequester(focus)
            .onFocusChanged {
                if (it.isFocused) {
                    focused = true
                } else if (focused) {
                    focused = false
                    onBlur()
                }
            },
        placeholder = placeholder,
        keyboardOptions = KeyboardOptions(
            capitalization = KeyboardCapitalization.Sentences,
            imeAction = ImeAction.Done
        ),
        onSubmit = KeyboardActionHandler { onDone() }
    )
}
