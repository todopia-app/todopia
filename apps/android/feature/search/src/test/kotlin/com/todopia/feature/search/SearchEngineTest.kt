package com.todopia.feature.search

import kotlin.system.measureNanoTime
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import todopia.sync.v1.Task
import todopia.sync.v1.TaskTag

class SearchEngineTest {
    private fun input(tasks: List<Task> = Seed.tasks, links: List<TaskTag> = Seed.links) =
        IndexInput(tasks.associateBy { it.id }, Seed.tags.associateBy { it.id }, links.associateBy { it.id })

    private fun ids(r: com.todopia.model.search.SearchResult) = (r.open + r.done).map { it.id }.sorted()

    // changedTasks.

    @Test
    fun aReplacedAddedOrRemovedTaskIsChanged() {
        val before = input()
        val renamed = Seed.tasks.map { if (it.id == "t-milk") it.copy(title = "Buy oat milk") else it }
        assertEquals(setOf("t-milk"), changedTasks(before, input(renamed)))
        val added = input(Seed.tasks + Seed.task("t-new", "New"))
        assertEquals(setOf("t-new"), changedTasks(before, added))
        assertEquals(setOf("t-new"), changedTasks(added, before))
    }

    @Test
    fun theTaskOfAChangedLinkIsChangedAndNothingElseIs() {
        val before = input()
        val unlinked = input(links = Seed.links.filter { it.id != "t-milk+g-home" })
        assertEquals(setOf("t-milk"), changedTasks(before, unlinked))
        val linked =
            input(links = Seed.links + TaskTag(id = "t-report+g-home", task_id = "t-report", tag_id = "g-home"))
        assertEquals(setOf("t-report"), changedTasks(before, linked))
        assertEquals(emptySet(), changedTasks(before, input()))
    }

    // The engine.

    @Test
    fun beforeTheFirstSyncAnswersAreEmpty() = runBlocking {
        val engine = SearchEngine(Dispatchers.Unconfined)
        assertEquals(emptyList(), ids(engine.search("milk")))
    }

    @Test
    fun syncBuildsThenUpdatesIncrementally() = runBlocking {
        val engine = SearchEngine(Dispatchers.Unconfined)
        engine.sync(input())
        assertEquals(listOf("t-bills", "t-cow", "t-groceries", "t-milk"), ids(engine.search("milk")))
        val next = Seed.tasks.map { if (it.id == "t-report") it.copy(title = "Milk report") else it }
        engine.sync(input(next))
        assertEquals(listOf("t-bills", "t-cow", "t-groceries", "t-milk", "t-report"), ids(engine.search("milk")))
        // A tag link added is found by its tag.
        engine.sync(input(next, Seed.links + TaskTag(id = "t-report+g-home", task_id = "t-report", tag_id = "g-home")))
        assertEquals(listOf("t-cow", "t-groceries", "t-milk", "t-report"), ids(engine.search("#home")))
    }

    @Test
    fun aTrashedTaskLeavesTheIndex() = runBlocking {
        val engine = SearchEngine(Dispatchers.Unconfined)
        engine.sync(input())
        val next = Seed.tasks.map { if (it.id == "t-milk") it.copy(deleted_at = NOW) else it }
        engine.sync(input(next))
        assertTrue("t-milk" !in ids(engine.search("milk")))
    }

    @Test
    fun aQueryOverTenThousandTasksTakesUnderTenMilliseconds() = runBlocking {
        val words = listOf("report", "milk", "invoice", "design", "review", "plan", "call", "buy", "send", "write")
        val tasks = (0 until 10_000).map {
            Seed.task(
                "t$it",
                "${words[it % 10]} ${words[(it / 10) % 10]} number $it",
                description = "${words[(it / 100) % 10]} notes for item $it"
            )
        }
        val engine = SearchEngine(Dispatchers.Unconfined)
        engine.sync(input(tasks, emptyList()))
        repeat(10) { engine.search("rep desi") }
        val times = (0 until 20).map { measureNanoTime { runBlocking { engine.search("rep desi") } } / 1_000_000.0 }
        val median = times.sorted()[times.size / 2]
        assertTrue(median < 10.0, "median query time was $median ms")
    }
}
