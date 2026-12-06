package com.todopia.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.BasicSecureTextField
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.KeyboardActionHandler
import androidx.compose.foundation.text.input.TextFieldDecorator
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import com.todopia.ui.theme.Dope

/** The field's inset from its edge to the text. */
private val FIELD_PAD = 12.dp

/**
 * A text field (port of web/src/lib/ui/TextInput.svelte) over a [TextFieldState]: the theme's `input` surface, a 1 dp
 * `border` that takes the `ring` colour on focus, a large corner, 16 sp text (the touch input size, never smaller), at
 * least 44 dp tall. [label] is the accessible name; [placeholder] shows in the muted ink while empty. [bare] drops the
 * surface and border (an editor's title: pass a [textStyle] of the title style). [password] hides the text.
 * [onSubmit] handles the keyboard's action key. [inputTransformation] rewrites what the user types (not [state]'s own edits).
 */
@Composable
fun DopeTextField(
    state: TextFieldState,
    label: String,
    modifier: Modifier = Modifier,
    placeholder: String = "",
    enabled: Boolean = true,
    readOnly: Boolean = false,
    singleLine: Boolean = true,
    minLines: Int = 1,
    maxLines: Int = Int.MAX_VALUE,
    bare: Boolean = false,
    password: Boolean = false,
    textStyle: TextStyle = Dope.type.input,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    onSubmit: KeyboardActionHandler? = null,
    inputTransformation: InputTransformation? = null,
    leading: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
    interactionSource: MutableInteractionSource = remember { MutableInteractionSource() }
) {
    val colors = Dope.colors
    val focused by interactionSource.collectIsFocusedAsState()
    val face =
        if (bare) {
            Modifier
        } else {
            Modifier
                .background(colors.input, Dope.shapes.lg)
                .border(1.dp, if (focused) colors.ring else colors.border, Dope.shapes.lg)
        }
    val decorator =
        TextFieldDecorator { inner ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .sizeIn(minHeight = TouchTarget)
                    .then(face)
                    .alpha(if (enabled) 1f else DISABLED_ALPHA)
                    // A trailing button's own touch target is its inset: its glyph sits as far from the edge as the text
                    // does from the start (owner 2026-11-24: the × of the search field sat twice as far in).
                    .padding(
                        start = if (bare) 0.dp else FIELD_PAD,
                        end = if (bare || trailing != null) 0.dp else FIELD_PAD,
                        top = if (singleLine) 0.dp else 10.dp,
                        bottom = if (singleLine) 0.dp else 10.dp
                    ),
                verticalAlignment = Alignment.CenterVertically
            ) {
                if (leading != null) {
                    leading()
                    Spacer(Modifier.width(8.dp))
                }
                // A multi-line field's placeholder sits on its first line, where the cursor is (centred, it sat between
                // the lines of a `minLines` field; owner 2026-11-23).
                Box(
                    Modifier.weight(1f),
                    contentAlignment = if (singleLine) Alignment.CenterStart else Alignment.TopStart
                ) {
                    if (state.text.isEmpty() && placeholder.isNotEmpty()) {
                        Text(placeholder, style = textStyle, color = colors.mutedForeground, maxLines = 1)
                    }
                    inner()
                }
                if (trailing != null) trailing()
            }
        }
    val named = modifier.semantics { contentDescription = label }
    val style = textStyle.copy(color = colors.foreground)
    val cursor = SolidColor(colors.foreground)
    if (password) {
        BasicSecureTextField(
            state = state,
            modifier = named,
            enabled = enabled,
            textStyle = style,
            keyboardOptions = keyboardOptions,
            onKeyboardAction = onSubmit,
            interactionSource = interactionSource,
            cursorBrush = cursor,
            decorator = decorator
        )
    } else {
        BasicTextField(
            state = state,
            modifier = named,
            enabled = enabled,
            readOnly = readOnly,
            inputTransformation = inputTransformation,
            textStyle = style,
            keyboardOptions = keyboardOptions,
            onKeyboardAction = onSubmit,
            lineLimits =
                if (singleLine) TextFieldLineLimits.SingleLine else TextFieldLineLimits.MultiLine(minLines, maxLines),
            interactionSource = interactionSource,
            cursorBrush = cursor,
            decorator = decorator
        )
    }
}
