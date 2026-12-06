package com.todopia.ui.theme

import android.database.ContentObserver
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext

val LocalColors = staticCompositionLocalOf { ThemeId.Light.tokens.colors }
val LocalShapes = staticCompositionLocalOf { ThemeId.Light.tokens.shapes }
val LocalType = staticCompositionLocalOf { typographyOf(ThemeId.Light) }
val LocalMotion = staticCompositionLocalOf { DopeMotion() }
val LocalThemeId = staticCompositionLocalOf { ThemeId.Light }

/** The colour of text and icons that name none: the theme's foreground, or the ink of the surface they sit on. */
val LocalContentColor = compositionLocalOf { Color.Unspecified }

/** The accessors of the current theme's tokens: `Dope.colors.brand`, `Dope.shapes.control`, `Dope.type.body`. */
object Dope {
    val colors: DopeColors
        @Composable @ReadOnlyComposable
        get() = LocalColors.current
    val shapes: DopeShapes
        @Composable @ReadOnlyComposable
        get() = LocalShapes.current
    val type: DopeTypography
        @Composable @ReadOnlyComposable
        get() = LocalType.current
    val motion: DopeMotion
        @Composable @ReadOnlyComposable
        get() = LocalMotion.current
    val theme: ThemeId
        @Composable @ReadOnlyComposable
        get() = LocalThemeId.current

    /** The ink of the surrounding content: [LocalContentColor] when a surface set it, else the foreground. */
    val contentColor: Color
        @Composable @ReadOnlyComposable
        get() = LocalContentColor.current.takeIf { it != Color.Unspecified } ?: LocalColors.current.foreground
}

/** The theme on screen for a synced choice (Single / Match system) and the OS's scheme. */
@Composable
fun DopeTheme(choice: ThemeChoice, systemDark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    DopeTheme(resolveTheme(choice, systemDark), content)
}

/** Provides one theme's tokens, type and motion to [content]. */
@Composable
fun DopeTheme(theme: ThemeId, content: @Composable () -> Unit) {
    val tokens = theme.tokens
    val type = remember(theme) { typographyOf(theme) }
    val animations = rememberAnimationsEnabled()
    val motion = remember(animations) { DopeMotion(animations) }
    CompositionLocalProvider(
        LocalThemeId provides theme,
        LocalColors provides tokens.colors,
        LocalShapes provides tokens.shapes,
        LocalType provides type,
        LocalMotion provides motion,
        LocalContentColor provides tokens.colors.foreground,
        content = content
    )
}

/** False while the system's animator duration scale is 0 ("remove animations"); follows a change live. */
@Composable
private fun rememberAnimationsEnabled(): Boolean {
    val resolver = LocalContext.current.contentResolver
    var enabled by remember { mutableStateOf(readAnimatorScale(resolver) != 0f) }
    DisposableEffect(resolver) {
        val observer =
            object : ContentObserver(Handler(Looper.getMainLooper())) {
                override fun onChange(selfChange: Boolean) {
                    enabled = readAnimatorScale(resolver) != 0f
                }
            }
        resolver.registerContentObserver(
            Settings.Global.getUriFor(Settings.Global.ANIMATOR_DURATION_SCALE),
            false,
            observer
        )
        onDispose { resolver.unregisterContentObserver(observer) }
    }
    return enabled
}

private fun readAnimatorScale(resolver: android.content.ContentResolver): Float =
    Settings.Global.getFloat(resolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f)

/** [theme]'s type scale: its font, and its weight for the calendar's titles. */
internal fun typographyOf(theme: ThemeId): DopeTypography =
    DopeTypography(ThemeFonts.family(theme), theme.tokens.titleWeight)
