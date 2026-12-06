package com.todopia.appponents.cover

import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.core.Faults
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.runBlocking
import org.junit.runner.RunWith

/** Reliability spec §B: a photo that cannot be loaded is a cover in its colour, never a crash. */
@RunWith(AndroidJUnit4::class)
class CoverImagesFailureTest {
    private val reported = CopyOnWriteArrayList<Pair<String, Throwable>>()

    @AfterTest
    fun after() = Faults.reset()

    @Test
    fun aFetchThatThrowsIsReportedAndGivesNoImageAndALaterLoadTriesAgain() = runBlocking {
        Faults.install { area, e -> reported += area to e }
        val calls = AtomicInteger(0)
        val images = CoverImages(fetch = {
            calls.incrementAndGet()
            throw IllegalArgumentException("unexpected url")
        })
        assertNull(images.load("https://images.unsplash.com/a"))
        assertEquals(CoverImages.AREA, reported.single().first)
        assertNull(images.load("https://images.unsplash.com/a"))
        assertEquals(2, calls.get(), "a failed load is not remembered")
    }

    @Test
    fun aVmErrorIsNotIsolated() {
        Faults.install { area, e -> reported += area to e }
        val images = CoverImages(fetch = { throw OutOfMemoryError("decode") })
        assertFailsWith<OutOfMemoryError> { runBlocking { images.load("https://images.unsplash.com/b") } }
        assertTrue(reported.isEmpty())
    }
}
