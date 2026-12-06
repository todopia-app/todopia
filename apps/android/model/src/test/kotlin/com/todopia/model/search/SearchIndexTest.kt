package com.todopia.model.search

import com.todopia.model.view.mkLink
import com.todopia.model.view.mkTag
import com.todopia.model.view.mkTask
import com.todopia.model.view.reader
import com.todopia.model.view.ts
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus
import todopia.sync.v1.TaskTag

private fun task(
    id: String,
    title: String,
    description: String = "",
    status: TaskStatus = TaskStatus.TASK_STATUS_TODO
): Task = mkTask(id, status = status).copy(title = title, description_md = description)

private fun store(tasks: List<Task>, tags: List<Tag> = emptyList(), links: List<TaskTag> = emptyList()) =
    reader(tasks = tasks, tags = tags, links = links)

class SearchIndexTest {
    @Test
    fun `finds open tasks by title, markdown description and tag, trashed ones never`() {
        val r = store(
            tasks = listOf(
                task("a", "Buy groceries"),
                task("b", "Plan", "the **quarterly** budget [review](https://x.y)"),
                task("c", "Buy trashed").copy(deleted_at = ts(1)),
                task("d", "Other")
            ),
            tags = listOf(mkTag("g1", "finance")),
            links = listOf(mkLink("d", "g1"))
        )
        val index = SearchIndex.build(r)
        assertEquals(3, index.size)
        assertEquals(listOf("a"), index.query("groc", 10))
        assertEquals(listOf("b"), index.query("quarterly", 10))
        assertEquals(listOf("b"), index.query("review", 10))
        assertEquals(emptyList(), index.query("https", 10)) // the link target is not a term
        assertEquals(listOf("d"), index.query("finance", 10))
        assertEquals(emptyList(), index.query("trashed", 10))
    }

    @Test
    fun `notes are open documents, closed tasks are done documents after the open ones`() {
        val r = store(
            listOf(
                task("n", "common note", status = TaskStatus.TASK_STATUS_NOTE),
                task("t", "common todo"),
                task("d", "common done", status = TaskStatus.TASK_STATUS_DONE).copy(completed_at = ts(5)),
                task("w", "common wont", status = TaskStatus.TASK_STATUS_WONT_DO).copy(completed_at = ts(9))
            )
        )
        val index = SearchIndex.build(r)
        val result = index.search("common")
        assertEquals(listOf("n", "t"), result.open.map { it.id }.sorted())
        assertEquals(setOf("d", "w"), result.done.map { it.id }.toSet())
        assertEquals(2, result.openTotal)
        assertEquals(2, result.doneTotal)
        assertEquals(4, index.query("common", 10).size)
        assertEquals(3, index.query("common", 3).size)
        assertEquals(setOf("d", "w"), index.query("common", 10).takeLast(2).toSet())
    }

    @Test
    fun `a #tag token narrows to the tasks carrying a tag whose name starts with it`() {
        val r = store(
            tasks = listOf(task("a", "buy milk"), task("b", "buy bread"), task("c", "sell car")),
            tags = listOf(mkTag("g1", "Deep work"), mkTag("g2", "home")),
            links = listOf(mkLink("a", "g1"), mkLink("c", "g1"), mkLink("b", "g2"))
        )
        val index = SearchIndex.build(r)
        assertEquals(listOf("a"), index.query("buy #deep", 10))
        assertEquals(listOf("a", "c"), index.query("#deep", 10).sorted())
        assertEquals(emptyList(), index.query("buy #nope", 10)) // a token no live tag starts with finds nothing
        assertEquals(listOf("a", "b"), index.query("buy", 10).sorted())
        assertEquals(emptyList(), index.query("   ", 10))
        assertEquals(emptyList(), index.query("#", 10))
    }

    @Test
    fun `update indexes a changed task anew and drops a trashed or removed one`() {
        val index = SearchIndex.build(store(listOf(task("a", "alpha"), task("b", "beta"))))
        val after = store(
            listOf(task("a", "gamma"), task("b", "beta").copy(deleted_at = ts(1)), task("c", "alpha"))
        )
        index.update(after, listOf("a", "b", "c", "gone"))
        assertEquals(emptyList(), index.query("beta", 10))
        assertEquals(listOf("a"), index.query("gamma", 10))
        assertEquals(listOf("c"), index.query("alpha", 10))
        assertEquals(2, index.size)
    }

    @Test
    fun `update follows tag renames, trashed tags and link changes`() {
        val tasks = listOf(task("a", "x"), task("b", "y"))
        val first = store(tasks, listOf(mkTag("g1", "errands")), listOf(mkLink("a", "g1")))
        val index = SearchIndex.build(first)
        assertEquals(listOf("a"), index.query("errands", 10))
        // a rename needs no task ids
        val renamed = store(tasks, listOf(mkTag("g1", "chores")), listOf(mkLink("a", "g1")))
        index.update(renamed, emptyList())
        assertEquals(emptyList(), index.query("errands", 10))
        assertEquals(listOf("a"), index.query("chores", 10))
        assertEquals(listOf("a"), index.query("#chores", 10))
        // a link added to b: its task id is passed
        val links = listOf(mkLink("a", "g1"), mkLink("b", "g1"))
        val linked = store(tasks, listOf(mkTag("g1", "chores")), links)
        index.update(linked, listOf("b"))
        assertEquals(listOf("a", "b"), index.query("chores", 10).sorted())
        // the tag is trashed: it names nothing and no #token finds it
        val trashed = store(tasks, listOf(mkTag("g1", "chores").copy(deleted_at = ts(1))), links)
        index.update(trashed, emptyList())
        assertEquals(emptyList(), index.query("chores", 10))
        assertEquals(emptyList(), index.query("#chores", 10))
        // and restored: matches again
        index.update(linked, emptyList())
        assertEquals(listOf("a", "b"), index.query("chores", 10).sorted())
    }

    @Test
    fun `a task's description entities and attachments never become terms`() {
        val description = "R&amp;D ![shot.png](att:01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d)"
        val index = SearchIndex.build(store(listOf(task("a", "Plan", description))))
        assertEquals(listOf("a"), index.query("shot", 10))
        assertEquals(emptyList(), index.query("amp", 10))
        assertEquals(emptyList(), index.query("att", 10))
    }
}

class SearchBudgetTest {
    // The budget of spec §14: building 10 000 tasks < 200 ms and a query < 10 ms on the JVM; the test allows 5 times
    // that (a loaded machine, a cold JIT) and prints what it measured.
    private val words = (0 until 2000).map { i -> "w" + Integer.toString(i * 7919, 36) }

    private fun tasks(n: Int): List<Task> = List(n) { i ->
        fun w(k: Int) = words[(i * 31 + k * 97) % words.size]
        val title = (1..4).joinToString(" ") { w(it) }
        val description = (5..12).joinToString(" ") { w(it) }
        val status = if (i % 5 == 0) TaskStatus.TASK_STATUS_DONE else TaskStatus.TASK_STATUS_TODO
        task("t$i", title, description, status)
    }

    @Test
    fun `builds 10 000 tasks and queries them within the budget`() {
        val r = store(tasks(10_000))
        // warm the JIT as the app's first build would not, then measure a fresh build
        SearchIndex.build(store(tasks(1000)))
        val buildStart = System.nanoTime()
        val index = SearchIndex.build(r)
        val buildMs = (System.nanoTime() - buildStart) / 1_000_000.0
        println("search build 10000 tasks: %.1f ms".format(buildMs))
        assertEquals(10_000, index.size)

        val queries = listOf("w1", words[5], "${words[1]} ${words[2]}", words[7].dropLast(1) + "x", "zzzzzz")
        for (q in queries) index.search(q) // warm
        var worst = 0.0
        for (q in queries) {
            val start = System.nanoTime()
            repeat(5) { index.search(q) }
            val ms = (System.nanoTime() - start) / 1_000_000.0 / 5
            println("search query '$q': %.2f ms".format(ms))
            worst = maxOf(worst, ms)
        }
        assertTrue(buildMs < 1000, "build took $buildMs ms")
        assertTrue(worst < 50, "a query took $worst ms")
    }
}
