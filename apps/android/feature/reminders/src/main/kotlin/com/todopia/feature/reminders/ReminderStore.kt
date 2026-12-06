// No web twin: the earliest few pending fires, in a small file, so that an alarm can be delivered and re-armed without
// the store (a cold process, a boot before the app has hydrated). The web keeps the queue on the server.
package com.todopia.feature.reminders

import android.content.Context
import android.util.AtomicFile
import java.io.File
import java.io.IOException
import org.json.JSONArray
import org.json.JSONException

/**
 * The pending fires, earliest first. Main-thread confined like everything that touches reminders; a write is atomic
 * (a crash leaves the old file or the new one). A missing or unreadable file reads as empty.
 */
internal class ReminderStore(file: File) {
    constructor(context: Context) : this(File(context.noBackupFilesDir, FILE_NAME))

    private val file = AtomicFile(file)

    /** The tags of the notifications with a snooze alarm pending, so that a sign-out can cancel them. */
    private val snoozeFile = AtomicFile(File(file.parentFile, file.name + ".snoozes"))

    fun read(): List<StoredFire> {
        if (!file.baseFile.exists()) return emptyList()
        return try {
            val rows = JSONArray(String(file.readFully(), Charsets.UTF_8))
            (0 until rows.length()).mapNotNull { rows.optJSONObject(it)?.let(StoredFire::fromJson) }
        } catch (_: IOException) {
            emptyList()
        } catch (_: JSONException) {
            emptyList()
        }
    }

    fun write(fires: List<StoredFire>) {
        val rows = JSONArray()
        fires.forEach { rows.put(it.toJson()) }
        val out = file.startWrite()
        try {
            out.write(rows.toString().toByteArray(Charsets.UTF_8))
            file.finishWrite(out)
        } catch (e: IOException) {
            file.failWrite(out)
            throw e
        }
    }

    fun clear() = file.delete()

    /** The tags that have a snooze alarm pending (the latest [MAX_SNOOZES]). */
    fun snoozes(): List<String> {
        if (!snoozeFile.baseFile.exists()) return emptyList()
        return try {
            val rows = JSONArray(String(snoozeFile.readFully(), Charsets.UTF_8))
            (0 until rows.length()).mapNotNull { rows.optString(it).takeIf(String::isNotEmpty) }
        } catch (_: IOException) {
            emptyList()
        } catch (_: JSONException) {
            emptyList()
        }
    }

    fun addSnooze(tag: String) = writeSnoozes((snoozes() - tag + tag).takeLast(MAX_SNOOZES))

    fun removeSnooze(tag: String) {
        val now = snoozes()
        if (tag in now) writeSnoozes(now - tag)
    }

    fun clearSnoozes() = snoozeFile.delete()

    private fun writeSnoozes(tags: List<String>) {
        val rows = JSONArray()
        tags.forEach { rows.put(it) }
        val out = snoozeFile.startWrite()
        try {
            out.write(rows.toString().toByteArray(Charsets.UTF_8))
            snoozeFile.finishWrite(out)
        } catch (e: IOException) {
            snoozeFile.failWrite(out)
            throw e
        }
    }

    private companion object {
        const val FILE_NAME = "reminder-fires.json"

        /** A snooze does not survive a reboot, so a stale tag may linger until the next sign-out: the list is capped. */
        const val MAX_SNOOZES = 64
    }
}
