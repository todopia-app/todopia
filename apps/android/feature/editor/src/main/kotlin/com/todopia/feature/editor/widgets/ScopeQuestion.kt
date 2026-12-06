// The delete question of a repeating task (web ConfirmHost, M5b A18, A20): "Only this recurrence" / "All future
// recurrences" / "All unfinished recurrences" and Cancel, a modal card over a scrim. Back, a tap on the scrim and
// Cancel answer null.
package com.todopia.feature.editor.widgets

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.todopia.ui.Text
import com.todopia.ui.theme.Dope

@Composable
internal fun <T : Any> ChoiceDialog(
    title: String,
    body: String,
    choices: List<Pair<T, String>>,
    cancelLabel: String,
    onAnswer: (T?) -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = Dope.colors
    BackHandler { onAnswer(null) }
    Box(
        modifier
            .fillMaxSize()
            .background(colors.scrim)
            .clickable(remember { MutableInteractionSource() }, indication = null) { onAnswer(null) },
        contentAlignment = Alignment.Center
    ) {
        Column(
            Modifier
                .padding(24.dp)
                .widthIn(max = 360.dp)
                .fillMaxWidth()
                // A tap on the card is not a tap on the scrim.
                .clickable(remember { MutableInteractionSource() }, indication = null) {}
                .background(colors.popover, Dope.shapes.xl)
                .border(1.dp, colors.border, Dope.shapes.xl)
                .padding(16.dp)
                .semantics { paneTitle = title }
        ) {
            Text(title, style = Dope.type.title, color = colors.popoverForeground)
            Text(body, Modifier.padding(top = 4.dp, bottom = 8.dp), color = colors.mutedForeground)
            choices.forEach { (value, text) -> TextButton(text, { onAnswer(value) }, wide = true) }
            TextButton(cancelLabel, { onAnswer(null) }, wide = true, color = colors.mutedForeground)
        }
    }
}
