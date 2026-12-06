package com.todopia.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.todopia.ui.theme.Dope
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull

/** One snackbar: a short [text], optionally one action ("Undo"), shown for [durationMs]. */
@Stable
class SnackbarMessage(val text: String, val actionLabel: String? = null, val durationMs: Long = DEFAULT_DURATION_MS) {
    companion object {
        const val DEFAULT_DURATION_MS = 5000L
    }
}

enum class SnackbarResult { Action, Dismissed }

/**
 * The snackbar queue's state (the web's toast host): [show] suspends until the message's action was pressed or it timed
 * out or was dismissed. A new message replaces the one on screen, which then returns [SnackbarResult.Dismissed].
 */
@Stable
class SnackbarState {
    /** The message on screen, or null. */
    var current: SnackbarMessage? by mutableStateOf(null)
        private set
    private val mutex = Mutex()
    private var pending: CompletableDeferred<SnackbarResult>? = null

    suspend fun show(message: SnackbarMessage): SnackbarResult {
        dismiss()
        return mutex.withLock {
            val result = CompletableDeferred<SnackbarResult>()
            pending = result
            current = message
            try {
                withTimeoutOrNull(message.durationMs) { result.await() } ?: SnackbarResult.Dismissed
            } finally {
                current = null
                pending = null
            }
        }
    }

    /** The action was pressed. */
    fun performAction() {
        pending?.complete(SnackbarResult.Action)
    }

    /** Takes the message off the screen. */
    fun dismiss() {
        pending?.complete(SnackbarResult.Dismissed)
    }
}

/**
 * Shows [state]'s message as a card at the host's bottom centre: the theme's `popover` surface, a 1 dp `border`, 15 sp text
 * and an action chip; announced politely to screen readers. The host fills its parent's width: place it at the bottom of
 * the screen and above the insets it should clear.
 */
@Composable
fun SnackbarHost(state: SnackbarState, modifier: Modifier = Modifier) {
    val colors = Dope.colors
    val motion = Dope.motion
    val current = state.current
    var last by remember { mutableStateOf(current) }
    if (current != null) last = current
    Box(modifier.fillMaxWidth().padding(horizontal = 16.dp), contentAlignment = Alignment.BottomCenter) {
        AnimatedVisibility(
            visible = current != null,
            enter = fadeIn(motion.fast()) + slideInVertically(motion.fast()) { it / 2 },
            exit = fadeOut(motion.fast()) + slideOutVertically(motion.fast()) { it / 2 }
        ) {
            val message = last
            if (message != null) SnackbarCard(message, state::performAction)
        }
    }
}

/** From the action chip's face to the card's end: the gap its touch target leaves above and below the face. */
private val ACTION_INSET = 4.dp + (TouchTarget - 32.dp) / 2

/** The snackbar's card: the message and its action chip. */
@Composable
internal fun SnackbarCard(message: SnackbarMessage, onAction: () -> Unit, modifier: Modifier = Modifier) {
    val colors = Dope.colors
    Row(
        modifier
            .widthIn(max = 512.dp)
            .shadow(8.dp, Dope.shapes.lg)
            .background(colors.popover, Dope.shapes.lg)
            .border(1.dp, colors.border, Dope.shapes.lg)
            .semantics { liveRegion = LiveRegionMode.Polite }
            // The chip's face is 32 dp in a 44 dp target: 4 dp here and the target's 6 dp make 10 dp above and
            // below its face, so its end gets the same 10 dp (owner 2026-11-24: the padding was uneven).
            .padding(start = 16.dp, end = ACTION_INSET, top = 4.dp, bottom = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(message.text, Modifier.weight(1f, fill = false), color = colors.popoverForeground)
        if (message.actionLabel != null) {
            // A filled chip in medium weight: the action reads as a button, not as more of the message (owner
            // 2026-11-23: "Reopened Undo" looked like one line of text).
            Chip(onClick = onAction) {
                Text(message.actionLabel, style = Dope.type.bodyMedium, color = colors.foreground)
            }
        }
    }
}
