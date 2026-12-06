package com.todopia.app.journal

import android.app.Application
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.io.File
import java.nio.file.Files
import java.time.Instant
import java.time.ZoneId
import java.util.concurrent.Executor
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertSame
import kotlin.test.assertTrue
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

private val BUILD = BuildInfo("1.2.0", 12, "release", "c169f67f", "Xiaomi 23090RA98G (garnet)", "Android 15 (API 35)")

/** Reliability spec §C: what a crash and an isolated failure leave on the device. */
@RunWith(AndroidJUnit4::class)
@Config(application = Application::class)
class JournalTest {
    private val dir: File = Files.createTempDirectory("journal").toFile()
    private var now = Instant.parse("2026-11-23T15:30:12.123Z")
    private val logged = mutableListOf<String>()
    private val journal = Journal(
        dir = { dir },
        build = { BUILD },
        clock = { now },
        zone = { ZoneId.of("Europe/Berlin") },
        log = { logged += it }
    )

    @AfterTest
    fun after() {
        dir.deleteRecursively()
    }

    private fun files() = dir.listFiles { f -> f.name.endsWith(".txt") }.orEmpty().sortedBy { it.name }

    private fun nested(): Throwable {
        val cause = IllegalArgumentException("Syntax error U_REGEX_RULE_SYNTAX near index 1")
        return RuntimeException("search index", cause).apply { addSuppressed(IllegalStateException("closing")) }
    }

    @Test
    fun theHandlerWritesTheCrashWithEveryFieldAndThenCallsThePreviousHandler() {
        val calls = mutableListOf<Pair<Thread, Throwable>>()
        val previous = Thread.UncaughtExceptionHandler { t, e -> calls += t to e }
        val handler = JournalCrashHandler(journal, previous)
        val thread = Thread(null, {}, "DefaultDispatcher-worker-3")
        val error = nested()

        handler.uncaughtException(thread, error)

        assertEquals(1, calls.size)
        assertSame(thread, calls[0].first)
        assertSame(error, calls[0].second)
        val file = files().single()
        assertEquals("20261123-153012.123-crash.txt", file.name)
        val text = file.readText()
        assertContains(text, "kind: crash")
        assertContains(text, "time: 2026-11-23T15:30:12.123Z (local 2026-11-23 16:30:12 +01:00)")
        assertContains(text, "thread: DefaultDispatcher-worker-3")
        assertContains(text, "app: 1.2.0 (12) release")
        assertContains(text, "mapping: c169f67f")
        assertContains(text, "device: Xiaomi 23090RA98G (garnet)")
        assertContains(text, "os: Android 15 (API 35)")
        assertContains(text, "java.lang.RuntimeException: search index")
        assertContains(text, "Caused by: java.lang.IllegalArgumentException: Syntax error U_REGEX_RULE_SYNTAX")
        assertContains(text, "Suppressed: java.lang.IllegalStateException: closing")
        assertContains(text, "\tat com.todopia.app.journal.JournalTest.nested(")
        assertEquals(1, logged.size)
        assertContains(logged.single(), "crash on DefaultDispatcher-worker-3: java.lang.RuntimeException: search index")
    }

    @Test
    fun aJournalThatCannotWriteStillHandsTheCrashOn() {
        val broken = Journal(dir = { File("/dev/null/journal") }, build = { BUILD }, log = {})
        var handedOn = false
        JournalCrashHandler(broken) { _, _ -> handedOn = true }.uncaughtException(Thread.currentThread(), nested())
        assertTrue(handedOn)
    }

    @Test
    fun theMappingIdComesFromR8sStampOnTheFramesWhenThereIsOne() {
        val minified = IllegalStateException("x").apply {
            stackTrace = arrayOf(StackTraceElement("a.b", "c", "r8-map-id-0123abcd", 7))
        }
        assertEquals("0123abcd", Journal.mapIdOf(RuntimeException(minified)))
        journal.recordFailure("search.index", Thread.currentThread(), minified)
        assertContains(files().single().readText(), "mapping: 0123abcd")
        assertEquals(null, Journal.mapIdOf(IllegalStateException("debug build")))
    }

    @Test
    fun aFailureIsAnEntryWithItsAreaAndArmsNoNotice() {
        journal.recordFailure("cover.load", Thread.currentThread(), IllegalStateException("decode"))
        val entry = journal.entries().single()
        assertFalse(entry.crash)
        assertEquals("cover.load", entry.area)
        assertEquals(now, entry.at)
        assertEquals("java.lang.IllegalStateException: decode", entry.summary)
        assertFalse(journal.hasCrashNotice())
    }

    @Test
    fun aCrashArmsTheNextStartsNoticeOnce() {
        assertFalse(journal.hasCrashNotice())
        journal.recordCrash(Thread.currentThread(), nested())
        assertTrue(journal.hasCrashNotice())
        journal.consumeCrashNotice()
        assertFalse(journal.hasCrashNotice())
        assertEquals(1, journal.entries().size, "the entry stays")
    }

    @Test
    fun entriesAreNewestFirstAndClearDeletesThem() {
        journal.recordFailure("a", Thread.currentThread(), IllegalStateException("first"))
        now = now.plusSeconds(1)
        journal.recordCrash(Thread.currentThread(), IllegalStateException("second"))
        now = now.plusSeconds(1)
        journal.recordFailure("b", Thread.currentThread(), IllegalStateException("third"))
        assertEquals(listOf("third", "second", "first"), journal.entries().map { it.summary.substringAfter(": ") })
        journal.clear()
        assertTrue(journal.entries().isEmpty())
        assertFalse(journal.hasCrashNotice())
    }

    @Test
    fun twoEntriesInOneMillisecondKeepBoth() {
        journal.recordFailure("a", Thread.currentThread(), IllegalStateException("one"))
        journal.recordFailure("a", Thread.currentThread(), IllegalStateException("two"))
        assertEquals(2, files().size)
    }

    @Test
    fun rotationKeepsTheNewestFiftyEntries() {
        repeat(Journal.MAX_ENTRIES + 10) { i ->
            now = now.plusMillis(1)
            journal.recordFailure("area", Thread.currentThread(), IllegalStateException("n$i"))
        }
        val kept = journal.entries()
        assertEquals(Journal.MAX_ENTRIES, kept.size)
        assertEquals("java.lang.IllegalStateException: n59", kept.first().summary)
        assertEquals("java.lang.IllegalStateException: n10", kept.last().summary)
    }

    @Test
    fun rotationKeepsTheJournalWithinItsBytesAndTheNewestEntryAlways() {
        val big = "x".repeat(Journal.MAX_STACK_CHARS)
        repeat(40) { i ->
            now = now.plusMillis(1)
            journal.recordFailure("area", Thread.currentThread(), IllegalStateException("$i $big"))
        }
        assertTrue(files().sumOf { it.length() } <= Journal.MAX_BYTES)
        assertTrue(files().size < 40)
        assertContains(journal.entries().first().summary, "39 ")
    }

    @Test
    fun theReporterWritesOffTheCallersThreadAndOnceAMinuteForTheSameFailure() {
        val queued = mutableListOf<Runnable>()
        var clock = 0L
        val reporter = JournalReporter(journal, now = { clock }, executor = Executor { queued += it })
        val e = IllegalStateException("same")
        reporter.report("sync.link", e)
        reporter.report("sync.link", e)
        assertEquals(1, queued.size, "the repeat within a minute is dropped")
        assertTrue(files().isEmpty(), "nothing written on the caller's thread")
        queued.forEach(Runnable::run)
        assertEquals("sync.link", journal.entries().single().area)
        clock += JournalReporter.QUIET_MS
        reporter.report("sync.link", e)
        reporter.report("search.index", e)
        assertEquals(3, queued.size)
    }
}
