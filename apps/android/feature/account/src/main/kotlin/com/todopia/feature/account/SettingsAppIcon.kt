// Port of the web's Appearance "App icon" row (docs/specs/2026-11-29-app-icons-design.md §4, §5 "Android"): three tiles,
// the chosen theme's icon in Plastic and Realistic and the Standard brand mark, over the launcher icon's device choice
// (not the synced `app_icon`, which serves the web and iOS). A tile that would change the launcher entry asks first: some
// launchers remove the app from the home screen when its icon changes, so the question says where to find it again. The
// app applies the choice when it goes to the background (`:app`'s `AppIconSwitcher`).
package com.todopia.feature.account

import android.graphics.drawable.Drawable
import androidx.annotation.DrawableRes
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.core.content.res.ResourcesCompat
import com.todopia.model.settings.AppIconChoice
import com.todopia.model.settings.Preferences
import com.todopia.model.settings.appIconName
import com.todopia.ui.Chip
import com.todopia.ui.DISABLED_ALPHA
import com.todopia.ui.Icon
import com.todopia.ui.Text
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.theme.Dope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * The launcher icons' art: the drawable of an icon name (`appIconName`'s), 0 when there is none. The mipmaps are the
 * app's resources, so the app passes them in ([SettingsDevice.appIcons]); [None] draws empty tiles (tests, previews).
 */
@Immutable
fun interface AppIconArt {
    @DrawableRes
    fun drawableOf(name: String): Int

    companion object {
        val None = AppIconArt { 0 }
    }
}

/**
 * The launcher icon on this device, read by the app: the chosen [style] (Standard until the user picks one here) and the
 * icon of the launcher entry enabled now ([applied], null when it cannot be told).
 */
@Immutable
data class LauncherIconState(val style: AppIconChoice = AppIconChoice.STANDARD, val applied: String? = null)

/**
 * Whether choosing a style whose icon is [wanted] asks first (app icons spec §5 "Android"): whenever it is not the icon
 * of the launcher entry [applied] now, since some launchers remove the app from the home screen when the entry changes.
 */
fun asksBeforeIconChange(wanted: String, applied: String?): Boolean = wanted != applied

private val IconSize = 56.dp
private val IconPad = 6.dp

/**
 * The App icon row: its label and hint, then the three styles side by side, the device's choice marked. A choice runs
 * [choose], after "Change the app icon?" when [asksBeforeIconChange] says so.
 */
@Composable
internal fun AppIconRow(
    prefs: Preferences,
    launcher: LauncherIconState,
    art: AppIconArt,
    enabled: Boolean,
    choose: (AppIconChoice) -> Unit
) {
    val styles = listOf(
        AppIconChoice.PLASTIC to stringResource(R.string.settings_app_icon_plastic),
        AppIconChoice.REALISTIC to stringResource(R.string.settings_app_icon_realistic),
        AppIconChoice.STANDARD to stringResource(R.string.settings_app_icon_standard)
    )
    var asking by remember { mutableStateOf<AppIconChoice?>(null) }
    Column(
        Modifier
            .fillMaxWidth()
            .alpha(if (enabled) 1f else DISABLED_ALPHA)
            .padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Column {
            Text(stringResource(R.string.settings_app_icon))
            Text(
                stringResource(R.string.settings_app_icon_hint),
                Modifier.padding(top = 2.dp),
                style = hintStyle,
                color = Dope.colors.mutedForeground
            )
        }
        Row(Modifier.fillMaxWidth().selectableGroup(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            for ((style, label) in styles) {
                val name = appIconName(style, prefs.theme.theme, prefs.theme.light)
                AppIconTile(
                    label,
                    art.drawableOf(name),
                    selected = launcher.style == style,
                    enabled = enabled,
                    modifier = Modifier.weight(1f)
                ) {
                    if (style != launcher.style) {
                        if (asksBeforeIconChange(name, launcher.applied)) asking = style else choose(style)
                    }
                }
            }
        }
    }
    asking?.let { style ->
        ChangeIconDialog(
            onChange = {
                asking = null
                choose(style)
            },
            onDismiss = { asking = null }
        )
    }
}

/** "Change the app icon?": the launcher warning and where to find the app again; Cancel and Change. Outside or back cancels. */
@Composable
private fun ChangeIconDialog(onChange: () -> Unit, onDismiss: () -> Unit) {
    val colors = Dope.colors
    Dialog(onDismissRequest = onDismiss) {
        Column(
            Modifier
                .fillMaxWidth()
                .background(colors.popover, Dope.shapes.xl)
                .border(1.dp, colors.border, Dope.shapes.xl)
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text(
                stringResource(R.string.settings_app_icon_question),
                style = Dope.type.title,
                color = colors.popoverForeground
            )
            Text(stringResource(R.string.settings_app_icon_question_body), color = colors.mutedForeground)
            Row(
                Modifier.fillMaxWidth().padding(top = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)
            ) {
                Chip(onClick = onDismiss) { Text(stringResource(R.string.settings_app_icon_cancel)) }
                Chip(onClick = onChange, selected = true) { Text(stringResource(R.string.settings_app_icon_change)) }
            }
        }
    }
}

/**
 * One style: the icon as the launcher draws it (the adaptive icon in the device's own mask) on the theme's page colour,
 * the chosen one in the theme tiles' ring (brand, a hairline of the ground inside) with a check by its name; announced as
 * a radio button named by the style.
 */
@Composable
private fun AppIconTile(
    label: String,
    @DrawableRes icon: Int,
    selected: Boolean,
    enabled: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit
) {
    val colors = Dope.colors
    val frame = Dope.shapes.lg
    Column(
        modifier.selectable(selected = selected, enabled = enabled, role = Role.RadioButton, onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Box(
            Modifier
                .background(colors.background, frame)
                .then(
                    if (selected) {
                        Modifier.border(2.dp, colors.brand, frame).border(3.dp, colors.background, frame)
                    } else {
                        Modifier.border(1.dp, colors.border, frame)
                    }
                )
                .padding(IconPad)
        ) {
            LauncherIcon(icon, Modifier.size(IconSize))
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                label,
                Modifier.weight(1f, fill = false),
                style = hintStyle.copy(fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal),
                color = if (selected) colors.foreground else colors.mutedForeground,
                maxLines = 1
            )
            if (selected) Icon(DopeIcons.Check, Modifier.padding(start = 4.dp), tint = colors.brand, size = 14.dp)
        }
    }
}

/**
 * A mipmap drawn as the platform draws it (an adaptive icon clips itself to the device's mask; Compose's
 * `painterResource` cannot load one). Decoded off the main thread: the tile is empty for the frame before it arrives.
 */
@Composable
private fun LauncherIcon(@DrawableRes icon: Int, modifier: Modifier) {
    val resources = LocalResources.current
    val drawable by produceState<Drawable?>(null, icon, resources) {
        value = if (icon == 0) {
            null
        } else {
            withContext(Dispatchers.IO) { ResourcesCompat.getDrawable(resources, icon, null) }
        }
    }
    Canvas(modifier) {
        val d = drawable ?: return@Canvas
        d.setBounds(0, 0, size.width.toInt(), size.height.toInt())
        drawIntoCanvas { d.draw(it.nativeCanvas) }
    }
}
