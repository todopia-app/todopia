package com.todopia.feature.capture

import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class CaptureQueueTest : CaptureTestBase() {
    private val dir: File get() = app.noBackupFilesDir

    private fun collect(taken: Boolean = true): Pair<CaptureSink, MutableList<List<CaptureEntry>>> {
        val batches = mutableListOf<List<CaptureEntry>>()
        val sink = CaptureSink { entries ->
            batches.add(entries)
            taken
        }
        return sink to batches
    }

    @Test
    fun anEntryRoundTripsWithEveryEscapedCharacter() {
        val titles = listOf(
            "Buy milk",
            "tab\there",
            "two\nlines",
            "carriage\r\nreturn",
            "back\\slash and \\n literal",
            "v1\tfake\trecord",
            "emoji 😀 and кириллица"
        )
        val queue = CaptureQueue.of(app)
        titles.forEachIndexed { i, title -> assertTrue(queue.append(entry(title, millis = 1000L + i))) }

        val (sink, batches) = collect()
        val result = queue.drain(sink)

        assertEquals(titles, batches.single().map { it.title })
        assertEquals(titles.indices.map { 1000L + it }, batches.single().map { it.capturedAtMillis })
        assertEquals(DrainResult(delivered = titles.size, skipped = 0, pending = false), result)
        assertTrue(queued().isEmpty())
        assertFalse(File(dir, CaptureQueue.QUEUE_NAME).exists())
        assertFalse(File(dir, CaptureQueue.DRAINING_NAME).exists())
    }

    @Test
    fun theFileIsOneLinePerEntryInTheDocumentedFormat() {
        CaptureQueue.of(app).append(CaptureEntry("0190a1b2-c3d4-7e5f-8a6b-0123456789ab", 42L, "a\tb\\c\nd"))
        val text = File(dir, CaptureQueue.QUEUE_NAME).readText()
        assertEquals("v1\t0190a1b2-c3d4-7e5f-8a6b-0123456789ab\t42\ta\\tb\\\\c\\nd\n", text)
    }

    @Test
    fun aDrainLeftByACrashIsDrainedBeforeTheQueue() {
        val old = entry("from the crashed drain")
        val fresh = entry("saved after")
        File(dir, CaptureQueue.DRAINING_NAME).writeText(CaptureQueue.encode(old))
        File(dir, CaptureQueue.QUEUE_NAME).writeText(CaptureQueue.encode(fresh))

        val (sink, batches) = collect()
        val result = CaptureQueue.of(app).drain(sink)

        assertEquals(listOf(listOf(old), listOf(fresh)), batches)
        assertEquals(2, result.delivered)
        assertFalse(File(dir, CaptureQueue.DRAINING_NAME).exists())
        assertFalse(File(dir, CaptureQueue.QUEUE_NAME).exists())
    }

    @Test
    fun corruptAndTornLinesAreSkippedAndCounted() {
        val good = entry("survives")
        val torn = "v1\t0190a1b2-c3d4-7e5f-8a6b-0123456789ab\t5\tno newline at the end"
        File(dir, CaptureQueue.QUEUE_NAME).writeText(
            "garbage\n" + "v2\tid\t1\tfuture\n" + "v1\t${good.id}\tnotanumber\tx\n" + CaptureQueue.encode(good) + "\n" +
                torn
        )

        val (sink, batches) = collect()
        val result = CaptureQueue.of(app).drain(sink)

        assertEquals(listOf(good), batches.single())
        assertEquals(DrainResult(delivered = 1, skipped = 4, pending = false), result)
    }

    @Test
    fun anEntryAppendedAfterATornTailIsNotLost() {
        File(dir, CaptureQueue.QUEUE_NAME).writeText("v1\tpartial-line-without-newline")
        val next = entry("after the crash")
        assertTrue(CaptureQueue.of(app).append(next))

        val (sink, batches) = collect()
        val result = CaptureQueue.of(app).drain(sink)

        assertEquals(listOf(next), batches.single())
        assertEquals(1, result.skipped)
    }

    @Test
    fun aRefusingSinkKeepsEveryEntryAndTheNextDrainDeliversThemAgainWithTheSameIds() {
        val queue = CaptureQueue.of(app)
        val a = entry("a")
        val b = entry("b")
        queue.append(a)
        queue.append(b)

        val (refusing, first) = collect(taken = false)
        val refused = queue.drain(refusing)
        assertEquals(DrainResult(delivered = 0, skipped = 0, pending = true), refused)
        assertEquals(listOf(a, b), queued())

        // An entry saved while the leftover waits goes behind it.
        val c = entry("c")
        queue.append(c)
        val (accepting, second) = collect()
        val taken = queue.drain(accepting)

        assertEquals(listOf(listOf(a, b), listOf(c)), second)
        assertEquals(first.single().map { it.id }, second.first().map { it.id })
        assertEquals(3, taken.delivered)
        assertEquals(DrainResult(delivered = 0, skipped = 0, pending = false), queue.drain { true })
    }

    @Test
    fun anEmptyQueueDrainsToNothing() {
        val (sink, batches) = collect()
        assertEquals(DrainResult(0, 0, pending = false), CaptureQueue.of(app).drain(sink))
        assertTrue(batches.isEmpty())
    }

    @Test
    fun concurrentAppendsAllLandAsWholeLines() {
        val queue = CaptureQueue.of(app)
        val threads = 8
        val perThread = 25
        val pool = Executors.newFixedThreadPool(threads)
        val start = CountDownLatch(1)
        val futures = (0 until threads).map { t ->
            pool.submit {
                start.await()
                repeat(perThread) { n -> assertTrue(queue.append(entry("t$t n$n"))) }
            }
        }
        start.countDown()
        futures.forEach { it.get() }
        pool.shutdown()

        val (sink, batches) = collect()
        val result = queue.drain(sink)

        assertEquals(0, result.skipped)
        val titles = batches.single().map { it.title }.toSet()
        assertEquals(threads * perThread, titles.size)
        assertEquals(threads * perThread, batches.single().map { it.id }.toSet().size)
    }

    @Test
    fun aDrainInsideASinkDoesNotNest() {
        val queue = CaptureQueue.of(app)
        queue.append(entry("x"))
        var inner: DrainResult? = null
        queue.drain { _ ->
            inner = queue.drain { true }
            true
        }
        assertEquals(true, inner?.pending)
    }

    @Test
    fun decodeRejectsWhatIsNotAV1Record() {
        assertNull(CaptureQueue.decode(""))
        assertNull(CaptureQueue.decode("v1\tid\t1\ttitle"))
        assertNull(CaptureQueue.decode("v1\t0190a1b2-c3d4-7e5f-8a6b-0123456789ab\t1\tbad \\q escape"))
        assertNull(CaptureQueue.decode("v1\t0190a1b2-c3d4-7e5f-8a6b-0123456789ab\t1\t   "))
        assertNull(CaptureQueue.decode("v1\t0190a1b2-c3d4-7e5f-8a6b-0123456789ab\t1\tdangling \\"))
    }
}
