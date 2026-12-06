package com.todopia.feature.capture

import android.content.Context
import android.util.Log
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile

/**
 * The capture queue: a small append-only file that outlives the process. A save appends one line and `fsync`s, so a
 * note written on the lock screen survives the app being killed or the phone dying a moment later; the app drains
 * the file into its store when it is ready.
 *
 * Line format (v1): `v1 TAB id TAB epoch-millis TAB title`, the title with `\`, TAB, LF and CR escaped as `\\`, `\t`,
 * `\n` and `\r`. A drain renames `capture.queue` to `capture.queue.draining` (atomic), hands the entries to the sink
 * and deletes the file only after the sink took them; a `.draining` file left by a crash is drained first. A corrupt
 * or torn line is skipped and counted, never thrown.
 *
 * Thread safety: one process-wide lock around file access. The sink is called outside the lock, so a slow sink never
 * blocks a save.
 */
internal class CaptureQueue(directory: File) {
    private val queueFile = File(directory, QUEUE_NAME)
    private val drainingFile = File(directory, DRAINING_NAME)

    /** Appends one entry and syncs it to disk. False when the disk refused (the caller keeps the text). */
    fun append(entry: CaptureEntry): Boolean {
        val bytes = encode(entry).toByteArray(Charsets.UTF_8)
        synchronized(LOCK) {
            return try {
                RandomAccessFile(queueFile, "rw").use { file ->
                    val length = file.length()
                    // A torn last line (a crash mid-write) must not swallow this entry: start on a fresh line.
                    val tornTail = length > 0 && run {
                        file.seek(length - 1)
                        file.read() != '\n'.code
                    }
                    file.seek(length)
                    if (tornTail) file.write('\n'.code)
                    file.write(bytes)
                    file.fd.sync()
                }
                true
            } catch (e: IOException) {
                Log.w(TAG, "capture queue append failed", e)
                false
            }
        }
    }

    /** Every queued entry, oldest first, without taking any (tests and diagnostics). */
    internal fun peek(): List<CaptureEntry> = synchronized(LOCK) {
        listOf(drainingFile, queueFile).filter { it.exists() }.flatMap { parse(it.readText(Charsets.UTF_8)).entries }
    }

    /** Deletes the queue and any leftover `.draining` file (a sign-out: the entries belong to the account that left). */
    fun clear() {
        synchronized(LOCK) {
            queueFile.delete()
            drainingFile.delete()
        }
    }

    /** True when a save or an interrupted drain left entries behind. */
    fun hasPending(): Boolean = synchronized(LOCK) { queueFile.length() > 0 || drainingFile.length() > 0 }

    /** Hands everything queued to [sink], oldest first, in at most two batches (a leftover `.draining`, then the file). */
    fun drain(sink: CaptureSink): DrainResult {
        if (!tryBegin()) return DrainResult(delivered = 0, skipped = 0, pending = true)
        try {
            var delivered = 0
            var skipped = 0
            repeat(2) {
                val batch =
                    synchronized(LOCK) { takeBatch() } ?: return DrainResult(delivered, skipped, pending = hasPending())
                skipped += batch.skipped
                if (batch.entries.isNotEmpty()) {
                    val taken = sink.accept(batch.entries)
                    if (!taken) return DrainResult(delivered, skipped, pending = true)
                    delivered += batch.entries.size
                }
                synchronized(LOCK) { drainingFile.delete() }
            }
            return DrainResult(delivered, skipped, pending = hasPending())
        } finally {
            end()
        }
    }

    private class Batch(val entries: List<CaptureEntry>, val skipped: Int)

    /** The next batch: the leftover `.draining` file, else the queue renamed to it; null when nothing is queued. */
    private fun takeBatch(): Batch? {
        if (!drainingFile.exists()) {
            if (!queueFile.exists()) return null
            if (!queueFile.renameTo(drainingFile)) {
                Log.w(TAG, "capture queue rename failed")
                return null
            }
        }
        val text = try {
            drainingFile.readText(Charsets.UTF_8)
        } catch (e: IOException) {
            Log.w(TAG, "capture queue read failed", e)
            return null
        }
        return parse(text)
    }

    private fun parse(text: String): Batch {
        val entries = ArrayList<CaptureEntry>()
        var skipped = 0
        var start = 0
        while (start < text.length) {
            val end = text.indexOf('\n', start).let { if (it < 0) text.length else it }
            val terminated = end < text.length
            if (end > start) {
                val entry = if (terminated) decode(text.substring(start, end)) else null
                if (entry != null) {
                    entries.add(entry)
                } else {
                    skipped++
                    Log.w(TAG, "capture queue: skipped a corrupt line")
                }
            }
            start = end + 1
        }
        return Batch(entries, skipped)
    }

    companion object {
        const val QUEUE_NAME = "capture.queue"
        const val DRAINING_NAME = "capture.queue.draining"
        private const val TAG = "CaptureQueue"
        private const val VERSION = "v1"
        private const val ID_LENGTH = 36
        private val LOCK = Any()
        private var draining = false

        /** The queue of this app: `noBackupFilesDir`, so it never rides a cloud backup or a device transfer. */
        fun of(context: Context): CaptureQueue = CaptureQueue(context.applicationContext.noBackupFilesDir)

        private fun tryBegin(): Boolean = synchronized(LOCK) {
            if (draining) {
                false
            } else {
                draining = true
                true
            }
        }

        private fun end() = synchronized(LOCK) { draining = false }

        fun encode(entry: CaptureEntry): String {
            val out = StringBuilder(entry.title.length + 64)
            out.append(VERSION).append('\t').append(entry.id).append('\t').append(entry.capturedAtMillis).append('\t')
            for (c in entry.title) {
                when (c) {
                    '\\' -> out.append("\\\\")
                    '\t' -> out.append("\\t")
                    '\n' -> out.append("\\n")
                    '\r' -> out.append("\\r")
                    else -> out.append(c)
                }
            }
            return out.append('\n').toString()
        }

        /** The entry of one line (without its newline), or null when the line is not a valid v1 record. */
        fun decode(line: String): CaptureEntry? {
            val first = line.indexOf('\t')
            val second = line.indexOf('\t', first + 1)
            val third = line.indexOf('\t', second + 1)
            if (first < 0 || second < 0 || third < 0 || line.substring(0, first) != VERSION) return null
            val id = line.substring(first + 1, second)
            val millis = line.substring(second + 1, third).toLongOrNull() ?: return null
            val title = unescape(line, third + 1) ?: return null
            if (id.length != ID_LENGTH || id.any { it.isWhitespace() } || title.isBlank()) return null
            return CaptureEntry(id, millis, title)
        }

        private fun unescape(line: String, from: Int): String? {
            val out = StringBuilder(line.length - from)
            var i = from
            while (i < line.length) {
                val c = line[i++]
                if (c != '\\') {
                    out.append(c)
                    continue
                }
                if (i >= line.length) return null
                when (line[i++]) {
                    '\\' -> out.append('\\')
                    't' -> out.append('\t')
                    'n' -> out.append('\n')
                    'r' -> out.append('\r')
                    else -> return null
                }
            }
            return out.toString()
        }
    }
}
