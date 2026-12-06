package com.todopia.feature.account

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.KeyboardActionHandler
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.todopia.ui.DISABLED_ALPHA
import com.todopia.ui.DopeTextField
import com.todopia.ui.GhostChip
import com.todopia.ui.Text
import com.todopia.ui.pressable
import com.todopia.ui.theme.Dope

/** Where the signed-out flow is. */
internal enum class AccountRoute { SignIn, SignUp, Reset }

/** The look of an [AccountButton]: the web's `Button` variants (primary, secondary, danger). */
internal enum class ButtonKind { Primary, Secondary, Danger }

/**
 * The signed-out screens' page: the theme's background, the system bars and the keyboard cleared (the content scrolls
 * above the IME), a centred card at most 400 dp wide. A screen's content never blocks the rest of the page.
 */
@Composable
internal fun AccountPage(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val colors = Dope.colors
    Box(
        modifier.fillMaxSize().background(colors.background).safeDrawingPadding(),
        contentAlignment = Alignment.TopCenter
    ) {
        Column(
            Modifier
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 24.dp)
                .widthIn(max = 400.dp)
                .fillMaxWidth()
                .background(colors.card, Dope.shapes.xl)
                .border(1.dp, colors.border, Dope.shapes.xl)
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
            content = content
        )
    }
}

/** The app's mark and its name. */
@Composable
internal fun Brand(modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Image(painterResource(R.drawable.account_logo), contentDescription = null, modifier = Modifier.size(36.dp))
        Text(BRAND_NAME, style = Dope.type.title)
    }
}

private const val BRAND_NAME = "todopia"

@Composable
internal fun FormTitle(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier.semantics { heading() }, style = Dope.type.title)
}

/** A line of explanation in the muted ink. */
@Composable
internal fun Hint(text: String, modifier: Modifier = Modifier, textAlign: TextAlign? = null) {
    Text(text, modifier, color = Dope.colors.mutedForeground, textAlign = textAlign)
}

/** A failure, announced when it appears; the text is an [com.todopia.auth.AuthMessages] sentence. */
@Composable
internal fun ErrorText(message: String?, modifier: Modifier = Modifier) {
    if (message == null) return
    Text(message, modifier.semantics { liveRegion = LiveRegionMode.Assertive }, color = Dope.colors.hues.red.ink)
}

/** A confirmation or progress line, announced politely. */
@Composable
internal fun StatusText(message: String?, modifier: Modifier = Modifier) {
    if (message == null) return
    Text(
        message,
        modifier.semantics { liveRegion = LiveRegionMode.Polite },
        color = Dope.colors.mutedForeground
    )
}

/** A field with its visible label above it; the label is also the field's accessible name. */
@Composable
internal fun LabeledField(
    label: String,
    state: TextFieldState,
    modifier: Modifier = Modifier,
    keyboardType: KeyboardType = KeyboardType.Text,
    imeAction: ImeAction = ImeAction.Next,
    contentType: ContentType? = null,
    password: Boolean = false,
    enabled: Boolean = true,
    onSubmit: KeyboardActionHandler? = null,
    fieldModifier: Modifier = Modifier,
    trailing: (@Composable () -> Unit)? = null
) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, style = Dope.type.small, color = Dope.colors.mutedForeground)
        DopeTextField(
            state = state,
            label = label,
            modifier = fieldModifier.autofill(contentType),
            enabled = enabled,
            password = password,
            keyboardOptions = KeyboardOptions(
                capitalization = KeyboardCapitalization.None,
                autoCorrectEnabled = false,
                keyboardType = keyboardType,
                imeAction = imeAction
            ),
            onSubmit = onSubmit,
            trailing = trailing
        )
    }
}

/** The autofill hint of a field (`autocomplete` on the web): the platform offers saved emails, passwords and codes. */
@OptIn(ExperimentalComposeUiApi::class)
private fun Modifier.autofill(type: ContentType?): Modifier =
    if (type == null) this else semantics { contentType = type }

/**
 * A password field with a Show / Hide switch. The field is swapped between its hidden and visible forms over one
 * [TextFieldState]; the swap keeps the focus the field had.
 */
@Composable
internal fun PasswordField(
    label: String,
    state: TextFieldState,
    modifier: Modifier = Modifier,
    new: Boolean = false,
    imeAction: ImeAction = ImeAction.Done,
    onSubmit: KeyboardActionHandler? = null,
    focusRequester: FocusRequester = remember { FocusRequester() }
) {
    var visible by remember { mutableStateOf(false) }
    var focused by remember { mutableStateOf(false) }
    var refocus by remember { mutableStateOf(false) }
    LaunchedEffect(visible) {
        if (refocus) {
            refocus = false
            focusRequester.requestFocus()
        }
    }
    val switchLabel = stringResource(if (visible) R.string.account_hide_password else R.string.account_show_password)
    LabeledField(
        label = label,
        state = state,
        modifier = modifier,
        keyboardType = if (visible) KeyboardType.Text else KeyboardType.Password,
        imeAction = imeAction,
        contentType = if (new) ContentType.NewPassword else ContentType.Password,
        password = !visible,
        onSubmit = onSubmit,
        fieldModifier = Modifier.focusRequester(focusRequester).onFocusChanged { focused = it.isFocused },
        trailing = {
            GhostChip(
                onClick = {
                    refocus = focused
                    visible = !visible
                },
                modifier = Modifier.semantics { contentDescription = switchLabel }
            ) {
                Text(stringResource(if (visible) R.string.account_hide else R.string.account_show))
            }
        }
    )
}

/**
 * A full-width button: [busy] shows a spinner and refuses another press (the page stays usable); [kind] picks the
 * primary, secondary or danger look. Built from `:ui`'s `pressable` and the theme's tokens.
 */
@Composable
internal fun AccountButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    kind: ButtonKind = ButtonKind.Primary,
    busy: Boolean = false,
    enabled: Boolean = true
) {
    val colors = Dope.colors
    val (fill, ink, edge) = when (kind) {
        ButtonKind.Primary -> Triple(colors.primary, colors.primaryForeground, Color.Transparent)
        ButtonKind.Secondary -> Triple(colors.secondary, colors.secondaryForeground, Color.Transparent)
        ButtonKind.Danger -> Triple(colors.hues.red.surface, colors.hues.red.ink, colors.hues.red.border)
    }
    val working = stringResource(R.string.account_working)
    Row(
        modifier
            .fillMaxWidth()
            .alpha(if (enabled) 1f else DISABLED_ALPHA)
            .background(fill, Dope.shapes.control)
            .border(1.dp, edge, Dope.shapes.control)
            .pressable(onClick = onClick, enabled = enabled && !busy, role = Role.Button)
            .semantics { if (busy) stateDescription = working }
            .padding(horizontal = 16.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (busy) {
            Spinner(ink, Modifier.padding(end = 8.dp))
        }
        Text(text, style = Dope.type.body.copy(fontWeight = FontWeight.SemiBold), color = ink, maxLines = 1)
    }
}

/** A 16 dp arc turning at one revolution a second; still when the system's animations are off. */
@Composable
private fun Spinner(color: Color, modifier: Modifier = Modifier) {
    val turn = if (Dope.motion.enabled) {
        rememberInfiniteTransition(label = "spinner").animateFloat(
            initialValue = 0f,
            targetValue = FULL_TURN,
            animationSpec = infiniteRepeatable(tween(SPIN_MS, easing = LinearEasing), RepeatMode.Restart),
            label = "turn"
        ).value
    } else {
        0f
    }
    Canvas(modifier.size(16.dp)) {
        val stroke = 2.dp.toPx()
        drawArc(
            color = color,
            startAngle = turn,
            sweepAngle = ARC_SWEEP,
            useCenter = false,
            topLeft = Offset(stroke / 2, stroke / 2),
            size = Size(size.width - stroke, size.height - stroke),
            style = Stroke(stroke, cap = StrokeCap.Round)
        )
    }
}

private const val FULL_TURN = 360f
private const val ARC_SWEEP = 260f
private const val SPIN_MS = 900

/** An underlined text link (a 44 dp touch target). */
@Composable
internal fun TextLink(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    color: Color = Dope.colors.foreground
) {
    Box(
        modifier.pressable(
            onClick = onClick,
            enabled = enabled,
            role = Role.Button
        ).alpha(if (enabled) 1f else DISABLED_ALPHA),
        contentAlignment = Alignment.CenterStart
    ) {
        Text(
            text,
            style = Dope.type.body.copy(
                textDecoration = if (enabled) TextDecoration.Underline else TextDecoration.None
            ),
            color = color,
            textAlign = TextAlign.Start
        )
    }
}
