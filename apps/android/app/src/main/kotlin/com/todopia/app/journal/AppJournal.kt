// No web twin: the journal of this install (reliability spec §C).
package com.todopia.app.journal

import android.content.Context
import android.os.Build
import com.todopia.app.BuildConfig
import java.io.File

/** Where the entries live: `Android/data/<package>/files/journal` (`adb pull` reads it on a release build). */
private const val DIR = "journal"

/**
 * The app's journal: the external files dir when there is one (else the private files dir: the journal screen still
 * shows it), the build's identity and the device. Making it touches no disk.
 */
fun appJournal(context: Context): Journal {
    val app = context.applicationContext
    return Journal(dir = { app.getExternalFilesDir(DIR) ?: File(app.filesDir, DIR) }, build = { buildInfo })
}

/** Read once, when the first entry is written. The mapping id is R8's stamp on this very frame (null in debug). */
private val buildInfo: BuildInfo by lazy {
    BuildInfo(
        versionName = BuildConfig.VERSION_NAME,
        versionCode = BuildConfig.VERSION_CODE,
        buildType = BuildConfig.BUILD_TYPE,
        mapId = Journal.mapIdOf(Throwable()),
        device = "${Build.MANUFACTURER} ${Build.MODEL} (${Build.DEVICE})",
        os = "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})"
    )
}
