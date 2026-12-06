package com.todopia.model.list

import com.todopia.model.Ids
import com.todopia.model.lst
import com.todopia.model.mutation.paths
import com.todopia.model.reader
import com.todopia.model.tk
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.EntityKind
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.Op
import todopia.sync.v1.TaskStatus

// Port of web/src/lib/model/list.test.ts and the list.create / list.move compositions of defs/list.ts
private fun custom(
    id: String,
    parent: String = "",
    key: String = "a",
    color: String = "",
    created: Long? = null,
    deleted: Boolean = false
) = lst(id, parent, key, color = color, created = created?.let(Instant::ofEpochMilli), deleted = deleted)

private fun chain(n: Int): List<PbList> = List(n) { i -> custom("l${i + 1}", parent = if (i == 0) "" else "l$i") }

class HueTest {
    @Test
    fun listsTheLoamHuesInOrder() {
        assertEquals(
            listOf("blue", "green", "red", "orange", "purple", "pink", "amber", "neutral"),
            Hue.entries.map {
                it.id
            }
        )
    }

    @Test
    fun hueOfMapsEmptyAndUnknownColoursToNeutral() {
        assertEquals(Hue.NEUTRAL, hueOf(""))
        assertEquals(Hue.NEUTRAL, hueOf("teal"))
        assertEquals(Hue.RED, hueOf("red"))
    }

    @Test
    fun nextHueIsRoundRobinAfterTheNewestCustomList() {
        fun l(id: String, color: String, ms: Long, kind: ListKind = ListKind.LIST_KIND_CUSTOM) =
            lst(id, color = color, kind = kind, created = Instant.ofEpochMilli(ms))
        assertEquals(Hue.BLUE, nextHue(emptyList()))
        assertEquals(Hue.GREEN, nextHue(listOf(l("a", "blue", 1))))
        assertEquals(Hue.BLUE, nextHue(listOf(l("a", "neutral", 1))))
        assertEquals(Hue.BLUE, nextHue(listOf(l("a", "teal", 1))))
        assertEquals(Hue.BLUE, nextHue(listOf(l("a", "", 1))))
        // newest by created_at, not by iteration order; the Inbox does not count
        assertEquals(
            Hue.ORANGE,
            nextHue(listOf(l("b", "red", 3), l("a", "blue", 1), l("i", "pink", 9, ListKind.LIST_KIND_INBOX)))
        )
        // equal created_at: the greater id wins
        assertEquals(Hue.ORANGE, nextHue(listOf(l("a", "blue", 1), l("b", "red", 1))))
        // a list without created_at (created here, delta not yet arrived) is the newest
        assertEquals(Hue.RED, nextHue(listOf(l("a", "blue", 5), lst("z", color = "green"))))
    }
}

class ListBuildersTest {
    @Test
    fun cleanNameTrimsAndStripsNul() {
        assertEquals("Work", cleanName("  Work\u0000 "))
        assertEquals(200, MAX_LIST_NAME)
        assertFalse(isListNameTooLong("a".repeat(200)))
        assertTrue(isListNameTooLong("a".repeat(201)))
    }

    @Test
    fun createListBuildsACustomListCreate() {
        val m = createList("Work", "p", Hue.GREEN, "a", Ids().gen)
        assertEquals(Op.OP_CREATE, m.op)
        assertEquals(EntityKind.ENTITY_KIND_LIST, m.entity)
        assertEquals("", m.client_mut_id)
        assertEquals("id1", m.id)
        val l = assertNotNull(m.list)
        assertEquals(m.id, l.id)
        assertEquals("Work", l.name)
        assertEquals("p", l.parent_id)
        assertEquals("green", l.color)
        assertEquals("", l.emoji)
        assertEquals("a", l.sort_key)
        assertEquals(ListKind.LIST_KIND_CUSTOM, l.kind)
        assertEquals(listOf("name", "parent_id", "color", "emoji", "sort_key", "kind"), m.paths)
        assertEquals("", createList("x", null, Hue.BLUE, "a", Ids().gen).list?.parent_id)
    }

    @Test
    fun renameAndColorMaskOneField() {
        val r = renameList(lst("l1"), "New")
        assertEquals(Op.OP_UPDATE, r.op)
        assertEquals(EntityKind.ENTITY_KIND_LIST, r.entity)
        assertEquals("l1", r.id)
        assertEquals("", r.client_mut_id)
        assertEquals(listOf("name"), r.paths)
        assertEquals("New", r.list?.name)
        val c = setListColor(lst("l1"), Hue.PINK)
        assertEquals(listOf("color"), c.paths)
        assertEquals("pink", c.list?.color)
    }

    @Test
    fun moveMasksParentAndSortKeyOrSortKeyAloneWithinTheSameParent() {
        val m = moveList(lst("l1", parent = "p"), "q", "b")
        assertEquals(listOf("parent_id", "sort_key"), m.paths)
        assertEquals("q", m.list?.parent_id)
        assertEquals("b", m.list?.sort_key)
        val top = moveList(lst("l1", parent = "p"), null, "b")
        assertEquals(listOf("parent_id", "sort_key"), top.paths)
        assertEquals("", top.list?.parent_id)
        assertEquals(listOf("sort_key"), moveList(lst("l1", parent = "p"), "p", "c").paths)
        assertEquals(listOf("sort_key"), moveList(lst("l1"), null, "c").paths)
    }

    @Test
    fun trashIsADeleteWithAnEmptyBatchId() {
        val m = trashList(lst("l1"))
        assertEquals(Op.OP_DELETE, m.op)
        assertEquals(EntityKind.ENTITY_KIND_LIST, m.entity)
        assertEquals("l1", m.id)
        assertEquals("", m.client_mut_id)
        assertEquals("", m.trash_batch_id)
    }
}

class ListTreeTest {
    @Test
    fun listDepthAndSubtreeHeight() {
        val e = reader(lists = chain(3))
        assertEquals(1, listDepth(e, "l1"))
        assertEquals(3, listDepth(e, "l3"))
        assertEquals(3, subtreeHeight(e, "l1"))
        assertEquals(1, subtreeHeight(e, "l3"))
    }

    @Test
    fun subtreeHeightIgnoresTrashedLists() {
        val ls = chain(3).toMutableList()
        ls[2] = custom("l3", parent = "l2", deleted = true)
        assertEquals(2, subtreeHeight(reader(lists = ls), "l1"))
    }

    @Test
    fun canMoveListRejectsTheInboxItselfADescendantAndATrashedListOrParent() {
        val e = reader(
            lists =
                listOf(lst("inbox", kind = ListKind.LIST_KIND_INBOX)) + chain(3) +
                    listOf(custom("x"), custom("gone", deleted = true))
        )
        assertFalse(canMoveList(e, "inbox", null))
        assertFalse(canMoveList(e, "inbox", "x"))
        assertFalse(canMoveList(e, "l1", "l1"))
        assertFalse(canMoveList(e, "l1", "l3"))
        assertFalse(canMoveList(e, "l1", "l2"))
        assertFalse(canMoveList(e, "gone", null))
        assertFalse(canMoveList(e, "x", "gone"))
        assertFalse(canMoveList(e, "x", "inbox"))
        assertTrue(canMoveList(e, "x", "l3"))
        assertTrue(canMoveList(e, "l3", null))
        assertTrue(canMoveList(e, "l3", "l1"))
    }

    @Test
    fun canMoveListRejectsAMissingListOrParent() {
        val e = reader(lists = listOf(custom("x")))
        assertFalse(canMoveList(e, "nope", null))
        assertFalse(canMoveList(e, "x", "nope"))
    }

    @Test
    fun canMoveListEnforcesDepth10() {
        val e = reader(
            lists =
                chain(10) +
                    listOf(custom("leaf"), custom("s1"), custom("s2", parent = "s1"), custom("s3", parent = "s2"))
        )
        assertTrue(canMoveList(e, "leaf", "l9"))
        assertFalse(canMoveList(e, "leaf", "l10"))
        assertTrue(canMoveList(e, "s1", "l7"))
        assertFalse(canMoveList(e, "s1", "l8"))
        assertFalse(canMoveList(reader(lists = chain(11)), "l1", null))
        assertTrue(canMoveList(reader(lists = chain(10)), "l1", null))
    }

    @Test
    fun trashCountsCountsLiveDescendantsAndLiveTasksOnly() {
        val e = reader(
            tk("t1", list = "a"),
            tk("t2", list = "a", deleted = true),
            tk("t3", TaskStatus.TASK_STATUS_DONE, list = "b"),
            tk("t4", list = "c", parent = "t3"),
            tk("t5", list = "e"),
            tk("t6", list = "other"),
            lists = listOf(
                custom("a"),
                custom("b", parent = "a"),
                custom("c", parent = "b"),
                custom("d", parent = "a", deleted = true),
                custom("e", parent = "d")
            )
        )
        assertEquals(TrashCounts(2, 3), trashCounts(e, "a"))
        assertEquals(TrashCounts(0, 1), trashCounts(e, "c"))
    }

    @Test
    fun staysFiniteOverATransientCycle() {
        val e = reader(
            tk("t1", list = "a"),
            tk("t2", list = "b"),
            lists = listOf(custom("a", parent = "b"), custom("b", parent = "a"))
        )
        assertEquals(2, subtreeHeight(e, "a"))
        assertEquals(TrashCounts(1, 2), trashCounts(e, "a"))
        assertTrue(listDepth(e, "a") > 0)
        assertTrue(canMoveList(e, "a", null))
    }

    @Test
    fun liveListsIsLiveOrderedAndHasNoInboxAtTopLevel() {
        val e = reader(
            lists = listOf(
                lst("inbox", kind = ListKind.LIST_KIND_INBOX, key = "a"),
                custom("b", key = "c"),
                custom("a", key = "b"),
                custom("gone", key = "d", deleted = true),
                custom("child2", parent = "a", key = "b"),
                custom("child1", parent = "a", key = "a")
            )
        )
        assertEquals(listOf("a", "b"), liveLists(e, null).map { it.id })
        assertEquals(listOf("child1", "child2"), liveLists(e, "a").map { it.id })
    }
}

class ListCommandsTest {
    private val ids = Ids()

    @Test
    fun createListTakesTheNextHueAndAnEndKeyOfTheWholeIndex() {
        val e =
            reader(
                lists = listOf(
                    lst("inbox", kind = ListKind.LIST_KIND_INBOX, key = "a1"),
                    custom("x", key = "b", color = "red", created = 5),
                    custom("gone", key = "m", color = "blue", created = 1, deleted = true)
                )
            )
        val m = assertNotNull(createListMutation(e, "  New ", null, ids.gen))
        assertEquals("New", m.list?.name)
        assertEquals("orange", m.list?.color)
        assertTrue(m.list!!.sort_key > "m")
        assertNull(createListMutation(e, "  ", null, ids.gen))
        assertNull(createListMutation(e, "a".repeat(201), null, ids.gen))
        assertNull(createListMutation(e, "n", "inbox", ids.gen))
        assertNull(createListMutation(e, "n", "gone", ids.gen))
        assertNotNull(createListMutation(e, "n", "x", ids.gen))
    }

    @Test
    fun createListUnderADepth10ParentIsRefused() {
        val e = reader(lists = chain(10))
        assertNull(createListMutation(e, "n", "l10", ids.gen))
        assertNotNull(createListMutation(e, "n", "l9", ids.gen))
    }

    @Test
    fun renameRefusesTheInboxEmptyUnchangedAndLongNames() {
        val e = reader(lists = listOf(lst("inbox", kind = ListKind.LIST_KIND_INBOX), custom("x")))
        assertNull(renameListMutation(e, "inbox", "Z"))
        assertNull(renameListMutation(e, "x", " "))
        assertNull(renameListMutation(e, "x", "x"))
        assertEquals("Z", renameListMutation(e, "x", " Z ")?.list?.name)
    }

    @Test
    fun colourIsAllowedOnTheInbox() {
        val e = reader(lists = listOf(lst("inbox", kind = ListKind.LIST_KIND_INBOX), custom("x", color = "red")))
        assertEquals("pink", setListColorMutation(e, "inbox", Hue.PINK)?.list?.color)
        assertNull(setListColorMutation(e, "x", Hue.RED))
        assertNull(setListColorMutation(e, "nope", Hue.RED))
    }

    @Test
    fun moveWritesTheKeyOfTheDropAndSkipsWhenAlreadyThere() {
        val e =
            reader(
                lists = listOf(
                    lst("inbox", kind = ListKind.LIST_KIND_INBOX),
                    custom("a", key = "a"),
                    custom("b", key = "c"),
                    custom("m", key = "z")
                )
            )
        val ms = assertNotNull(moveListMutations(e, "m", null, 1))
        assertEquals(listOf("m"), ms.map { it.id })
        assertEquals(listOf("sort_key"), ms[0].paths)
        assertNull(moveListMutations(e, "m", null, 2))
        assertNull(moveListMutations(e, "inbox", null, 0))
        assertNull(moveListMutations(e, "m", "m", 0))
        assertNull(moveListMutations(e, "m", null, -1))
    }

    @Test
    fun moveRebalancesChangedSiblingsInTheSameStep() {
        val e = reader(lists = listOf(custom("a", key = "V"), custom("b", key = "V"), custom("m", key = "W")))
        val ms = assertNotNull(moveListMutations(e, "m", null, 1))
        assertEquals("m", ms[0].id)
        assertTrue(ms.drop(1).all { it.id in setOf("a", "b") && it.paths == listOf("sort_key") })
    }

    @Test
    fun moveUnderAParentMasksTheParent() {
        val e = reader(lists = listOf(custom("a", key = "a"), custom("m", key = "b")))
        val ms = assertNotNull(moveListMutations(e, "m", "a", 0))
        assertEquals(listOf("parent_id", "sort_key"), ms[0].paths)
        assertEquals("a", ms[0].list?.parent_id)
    }
}
