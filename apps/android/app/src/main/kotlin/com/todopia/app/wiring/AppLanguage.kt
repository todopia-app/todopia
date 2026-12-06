package com.todopia.app.wiring

import android.app.LocaleManager
import android.content.Context
import android.os.Build
import android.os.LocaleList
import androidx.annotation.RequiresApi

/**
 * The app's own language on this device (Settings → Language, owner 2026-11-25), Android's per-app language (13+):
 * the system keeps the choice, applies it to every part of the app (screens, widgets, notifications) and shows it in
 * its own App languages; a change re-creates the activity in the new language. Below 13 the app follows the system's.
 */
internal object AppLanguage {
    /**
     * The languages the app ships, English first (its unqualified resources). `res/xml/locales_config.xml` lists the
     * same tags for the system (`AppLanguageTest` holds the three together with the modules' `values-*` folders).
     */
    val TAGS: List<String> = listOf("en", "ru")

    val available: Boolean get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU

    /** The chosen language's tag, `""` for the system's (and below Android 13). */
    fun current(context: Context): String = if (available) Api33.current(context) else ""

    /** Chooses [tag] (one of [TAGS]), or the system's language for `""`. */
    fun set(context: Context, tag: String) {
        if (available) Api33.set(context, tag)
    }

    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private object Api33 {
        fun current(context: Context): String {
            val locales = context.getSystemService(LocaleManager::class.java).applicationLocales
            return if (locales.isEmpty) "" else locales[0].toLanguageTag()
        }

        fun set(context: Context, tag: String) {
            val manager = context.getSystemService(LocaleManager::class.java)
            manager.applicationLocales =
                if (tag.isEmpty()) LocaleList.getEmptyLocaleList() else LocaleList.forLanguageTags(tag)
        }
    }
}
