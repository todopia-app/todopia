// No web twin: the crash journal on the device (docs/specs/2026-11-23-android-reliability-design.md §C). Every crash and
// every isolated failure (§B) is one text file in the app's external files dir (`adb pull`-able on a release build),
// rotated, and one line in logcat under the tag `tp-journal`.
package com.todopia.app.journal

import android.util.Log
import java.io.File
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

/** What every entry says about the build and the device. [mapId] is R8's mapping id (null on a build R8 did not map). */
data class BuildInfo(
    val versionName: String,
    val versionCode: Int,
    val buildType: String,
    val mapId: String?,
    val device: String,
    val os: String
)

/** An entry as read back: [name] is its file's, [text] the whole file. */
data class StoredEntry(
    val name: String,
    val crash: Boolean,
    val area: String?,
    val at: Instant?,
    val summary: String,
    val text: String
)

/**
 * The journal. [dir] is where the entries live (resolved on first use, on the thread that writes or reads: the app's
 * `getExternalFilesDir("journal")`); [build] is read when an entry is written; [log] takes each entry's logcat line.
 * Writes and reads touch the disk: never on the main thread, except a crash's, which is the crashing thread's last act.
 * Thread-safe (one lock).
 */
class Journal(
    dir: () -> File,
    private val build: () -> BuildInfo,
    private val clock: () -> Instant = Instant::now,
    private val zone: () -> ZoneId = ZoneId::systemDefault,
    private val log: (String) -> Unit = { Log.e(TAG, it) }
) {
    private val dir: File by lazy { dir().also { it.mkdirs() } }
    private val lock = Any()

    /** The uncaught [error] that is ending the process, on [thread]: written, and the next start's notice armed. */
    fun recordCrash(thread: Thread, error: Throwable) = synchronized(lock) {
        write(KIND_CRASH, null, thread, error)
        File(dir, NOTICE).writeText(clock().toString())
    }

    /** An isolated failure of [area] (a feature degraded, the app goes on). */
    fun recordFailure(area: String, thread: Thread, error: Throwable) = synchronized(lock) {
        write(KIND_FAILURE, area, thread, error)
    }

    /** Every entry, newest first. */
    fun entries(): List<StoredEntry> = synchronized(lock) {
        files().mapNotNull { f -> runCatchingIo { parse(f.name, f.readText()) } }
    }

    /** Deletes every entry (the notice too). */
    fun clear() = synchronized(lock) {
        files().forEach { it.delete() }
        File(dir, NOTICE).delete()
    }

    /** Whether the last process ended in a crash that no notice has told about yet. */
    fun hasCrashNotice(): Boolean = synchronized(lock) { File(dir, NOTICE).exists() }

    /** The notice was shown: it is not shown again. */
    fun consumeCrashNotice() = synchronized(lock) {
        File(dir, NOTICE).delete()
        Unit
    }

    private fun files(): List<File> =
        dir.listFiles { f -> f.isFile && f.name.endsWith(SUFFIX) }.orEmpty().sortedByDescending { it.name }

    private fun write(kind: String, area: String?, thread: Thread, error: Throwable) {
        val at = clock()
        val info = build()
        val stack = error.stackTraceToString().let {
            if (it.length > MAX_STACK_CHARS) it.take(MAX_STACK_CHARS) + "\n\t… (truncated)\n" else it
        }
        val text = buildString {
            append(HEADER).append('\n')
            append("kind: ").append(kind).append('\n')
            if (area != null) append("area: ").append(area).append('\n')
            append("time: ").append(at).append(" (local ")
                .append(LOCAL.format(at.atZone(zone()))).append(")\n")
            append("thread: ").append(thread.name).append('\n')
            append("app: ").append(info.versionName).append(" (").append(info.versionCode).append(") ")
                .append(info.buildType).append('\n')
            append("mapping: ").append(mapIdOf(error) ?: info.mapId ?: NO_MAPPING).append('\n')
            append("device: ").append(info.device).append('\n')
            append("os: ").append(info.os).append('\n')
            append('\n')
            append(stack)
        }
        val name = freeName(at, kind)
        File(dir, name).writeText(text)
        log("$kind${area?.let { " $it" } ?: ""} on ${thread.name}: ${summaryOf(error)} [$name]")
        rotate()
    }

    /** `20261123-153012.123-crash.txt` (UTC: names sort by time), with a counter when two share a millisecond. */
    private fun freeName(at: Instant, kind: String): String {
        val base = NAME.format(at.atOffset(ZoneOffset.UTC))
        var name = "$base-$kind$SUFFIX"
        var n = 2
        while (File(dir, name).exists()) name = "$base-$kind-${n++}$SUFFIX"
        return name
    }

    /** Keeps the newest [MAX_ENTRIES] entries within [MAX_BYTES]; the newest one always stays. */
    private fun rotate() {
        var bytes = 0L
        files().forEachIndexed { i, f ->
            bytes += f.length()
            if (i > 0 && (i >= MAX_ENTRIES || bytes > MAX_BYTES)) f.delete()
        }
    }

    companion object {
        const val TAG = "tp-journal"
        const val MAX_ENTRIES = 50
        const val MAX_BYTES = 1L shl 20

        /** A StackOverflowError's thousands of frames are cut here (the top and the cause chain's start stay). */
        const val MAX_STACK_CHARS = 48 * 1024
        const val KIND_CRASH = "crash"
        const val KIND_FAILURE = "failure"
        internal const val HEADER = "todopia error journal"
        internal const val NO_MAPPING = "none"
        private const val SUFFIX = ".txt"
        private const val NOTICE = "crash.notice"
        private val NAME = DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss.SSS")
        private val LOCAL = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss xxx")
        private val MAP_ID = Regex("r8-map-id-([0-9a-f]+)")

        /** R8 names every frame's file `r8-map-id-<id>` (no `SourceFile` attribute kept): the id of the mapping. */
        fun mapIdOf(error: Throwable): String? {
            var e: Throwable? = error
            while (e != null) {
                for (frame in e.stackTrace) {
                    val file = frame.fileName ?: continue
                    MAP_ID.matchEntire(file)?.let { return it.groupValues[1] }
                }
                e = e.cause
            }
            return null
        }

        /** The exception's first line (class and message). */
        fun summaryOf(error: Throwable): String = error.toString().lineSequence().first()

        internal fun parse(name: String, text: String): StoredEntry {
            val head = text.substringBefore("\n\n")
            val body = text.substringAfter("\n\n", "")
            val fields = head.lineSequence().mapNotNull { line ->
                val i = line.indexOf(": ")
                if (i < 0) null else line.substring(0, i) to line.substring(i + 2)
            }.toMap()
            val at = fields["time"]?.substringBefore(' ')?.let { runCatchingIo { Instant.parse(it) } }
            return StoredEntry(
                name = name,
                crash = fields["kind"] == KIND_CRASH,
                area = fields["area"],
                at = at,
                summary = body.lineSequence().firstOrNull { it.isNotBlank() }.orEmpty(),
                text = text
            )
        }

        /** A read that fails (a file deleted meanwhile, a time that does not parse) gives nothing. */
        private inline fun <T> runCatchingIo(block: () -> T): T? = try {
            block()
        } catch (_: java.io.IOException) {
            null
        } catch (_: java.time.format.DateTimeParseException) {
            null
        }
    }
}
