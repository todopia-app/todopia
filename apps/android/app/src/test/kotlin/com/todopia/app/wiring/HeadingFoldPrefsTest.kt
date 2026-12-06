package com.todopia.app.wiring

import android.app.Application
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** The device's folded headings of descriptions (owner 2026-11-24): kept per task across launches, never synced. */
@RunWith(AndroidJUnit4::class)
@Config(application = Application::class)
class HeadingFoldPrefsTest {
    private val context: Context get() = ApplicationProvider.getApplicationContext()

    @Test
    fun foldsSurviveANewStoreAndAnUnfoldRemovesTheTask() {
        val a = HeadingFoldPrefs(context)
        a.set("t1", listOf("2|0|Steps"))
        a.set("t2", listOf("1|0|Plan", "3|1|Notes"))
        val b = HeadingFoldPrefs(context)
        assertEquals(listOf("2|0|Steps"), b.get("t1"))
        assertEquals(listOf("1|0|Plan", "3|1|Notes"), b.get("t2"))
        assertTrue(b.get("t3").isEmpty())
        b.set("t1", emptyList())
        assertTrue(HeadingFoldPrefs(context).get("t1").isEmpty())
    }

    @Test
    fun aMalformedValueReadsAsNoFolds() {
        for (raw in listOf(null, "", "{", "{}", "[1]", """[["t1","x"]]""", """[[1,["a"]]]""")) {
            assertTrue(HeadingFoldPrefs.parse(raw).isEmpty(), raw)
        }
        assertEquals(mapOf("t1" to listOf("a")), HeadingFoldPrefs.parse("""[["t1",["a",2]],["t2",[]]]"""))
        val m = mapOf("t1" to listOf("2|0|A \"quoted\" | title"), "t2" to listOf("x"))
        assertEquals(m, HeadingFoldPrefs.parse(HeadingFoldPrefs.serialize(m)))
    }
}
