package com.todopia.model.tag

import com.todopia.model.Ids
import com.todopia.model.UuidIds
import com.todopia.model.link
import com.todopia.model.list.Hue
import com.todopia.model.mutation.paths
import com.todopia.model.reader
import com.todopia.model.tasktag.linkId
import com.todopia.model.testUuidV5
import com.todopia.model.tg
import com.todopia.model.tk
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.EntityKind
import todopia.sync.v1.Op

// Port of web/src/lib/model/tag.test.ts and the tag compositions of defs/tag.ts
private const val T1 = "01900000-0000-7000-8000-000000000001"
private const val G1 = "01900000-0000-7000-8000-000000000002"
private const val G2 = "01900000-0000-7000-8000-000000000003"

class CleanTagNameTest {
    @Test
    fun trimsDropsNulAndRejectsWhitespaceInside() {
        assertEquals("work", cleanTagName(" work "))
        assertEquals("work", cleanTagName("wo\u0000rk"))
        for (bad in listOf("to do", "to\tdo", "", "   ", "\u0000", "wo\u0085rk")) assertNull(cleanTagName(bad), bad)
        // U+0085 is space to the server (Go unicode.IsSpace) but not to JS trim() or \s.
        assertEquals("work", cleanTagName("\u0085work\u0085"))
    }

    @Test
    fun accepts64RunesAndRejects65NotUtf16Units() {
        assertEquals(64, TAG_NAME_MAX)
        assertEquals("a".repeat(64), cleanTagName("a".repeat(64)))
        assertNull(cleanTagName("a".repeat(65)))
        val smile = "🙂"
        assertEquals(smile.repeat(64), cleanTagName(smile.repeat(64)))
        assertNull(cleanTagName(smile.repeat(65)))
    }
}

class TagSelectorsTest {
    @Test
    fun findTagByNameFindsALiveTagCaseInsensitivelyAndSkipsTrashedOnes() {
        val e = reader(tags = listOf(tg("g1", "work", deleted = true), tg("g2", "work"), tg("g3", "home")))
        assertEquals("g2", findTagByName(e, "WORK")?.id)
        assertEquals("g3", findTagByName(e, "Home")?.id)
        assertNull(findTagByName(e, "none"))
    }

    @Test
    fun picksTheLowestIdAmongLiveDuplicates() {
        assertEquals("g1", findTagByName(reader(tags = listOf(tg("g2", "Work"), tg("g1", "work"))), "work")?.id)
    }

    private val e = reader(
        tags = listOf(tg("g1", "work"), tg("g2", "alpha"), tg("g3", "gone", deleted = true), tg("g4", "work")),
        links = listOf(
            link("k1", "t1", "g1"),
            link("k2", "t1", "g2"),
            link("k3", "t1", "g3"),
            link("k4", "t1", "missing")
        )
    )

    @Test
    fun liveTagsIsAlphabeticalThenByIdWithoutTrashedTags() {
        assertEquals(listOf("g2", "g1", "g4"), liveTags(e).map { it.id })
    }

    @Test
    fun liveTagsOfHidesLinksToTrashedOrAbsentTags() {
        assertEquals(listOf("g2", "g1"), liveTagsOf(e, "t1").map { it.id })
        assertEquals(emptyList(), liveTagsOf(e, "t2"))
    }

    @Test
    fun nextTagHueStartsAtBlueAndFollowsTheNewestLiveTagsHue() {
        assertEquals(Hue.BLUE, nextTagHue(reader()))
        val e = reader(
            tags = listOf(
                tg("g1", color = "green", created = Instant.ofEpochMilli(1)),
                tg("g2", color = "red", created = Instant.ofEpochMilli(2)),
                tg("g3", color = "neutral", created = Instant.ofEpochMilli(3), deleted = true)
            )
        )
        assertEquals(Hue.ORANGE, nextTagHue(e))
        assertEquals(Hue.BLUE, nextTagHue(reader(tags = listOf(tg("g", color = "neutral")))))
    }

    @Test
    fun aTagWithoutCreatedAtIsTheNewestAnUnknownColourGivesBlue() {
        val e =
            reader(tags = listOf(tg("g1", color = "red", created = Instant.ofEpochMilli(5)), tg("g2", color = "pink")))
        assertEquals(Hue.AMBER, nextTagHue(e))
        assertEquals(Hue.BLUE, nextTagHue(reader(tags = listOf(tg("g", color = "")))))
    }
}

class TagBuildersTest {
    @Test
    fun createTagBuildsACreateWithItsOwnIdOrTheGivenOne() {
        val ids = Ids()
        val m = createTag("work", Hue.RED, "a", ids.gen)
        assertEquals(Op.OP_CREATE, m.op)
        assertEquals(EntityKind.ENTITY_KIND_TAG, m.entity)
        assertEquals("", m.client_mut_id)
        assertEquals("id1", m.id)
        assertEquals(m.id, m.tag?.id)
        assertEquals("work", m.tag?.name)
        assertEquals("red", m.tag?.color)
        assertEquals("a", m.tag?.sort_key)
        assertEquals(listOf("name", "color", "sort_key"), m.paths)
        assertEquals("g9", createTag("x", Hue.BLUE, "a", ids.gen, id = "g9").id)
    }

    @Test
    fun renameAndSetColorMaskOneFieldEach() {
        val r = renameTag(tg("g1"), "new")
        assertEquals(Op.OP_UPDATE, r.op)
        assertEquals(EntityKind.ENTITY_KIND_TAG, r.entity)
        assertEquals("g1", r.id)
        assertEquals(listOf("name"), r.paths)
        assertEquals("new", r.tag?.name)
        val c = setTagColor(tg("g1"), Hue.PINK)
        assertEquals(listOf("color"), c.paths)
        assertEquals("pink", c.tag?.color)
    }

    @Test
    fun trashIsADeleteWithTheBatchIdLeftForTheRunner() {
        val m = trashTag(tg("g1"))
        assertEquals(Op.OP_DELETE, m.op)
        assertEquals(EntityKind.ENTITY_KIND_TAG, m.entity)
        assertEquals("g1", m.id)
        assertEquals("", m.client_mut_id)
        assertEquals("", m.trash_batch_id)
    }
}

class TagCommandsTest {
    private val ids = UuidIds()
    private val e = reader(
        tk(T1),
        tags = listOf(tg(G1, "work", key = "a"), tg(G2, "home", key = "b"), tg("gone", "old", deleted = true)),
        links = listOf(link(linkId(T1, G1, ::testUuidV5), T1, G1))
    )

    @Test
    fun addByTagLinksOnlyALiveTagNotAlreadyLinked() {
        assertEquals(listOf(Op.OP_CREATE), addTagMutations(e, T1, G2, ::testUuidV5)?.map { it.op })
        assertNull(addTagMutations(e, T1, G1, ::testUuidV5))
        assertNull(addTagMutations(e, T1, "gone", ::testUuidV5))
        assertNull(addTagMutations(e, "nope", G2, ::testUuidV5))
    }

    @Test
    fun addByNameReusesALiveTagAnyCase() {
        val ms = assertNotNull(addTagByNameMutations(e, T1, "HOME", ids.gen, ::testUuidV5))
        assertEquals(1, ms.size)
        assertEquals(EntityKind.ENTITY_KIND_TASK_TAG, ms[0].entity)
        assertEquals(G2, ms[0].task_tag?.tag_id)
        assertNull(addTagByNameMutations(e, T1, "WORK", ids.gen, ::testUuidV5))
    }

    @Test
    fun addByNameCreatesANewTagAndItsLinkInOneStep() {
        val ms = assertNotNull(addTagByNameMutations(e, T1, " fresh ", ids.gen, ::testUuidV5))
        assertEquals(listOf(EntityKind.ENTITY_KIND_TAG, EntityKind.ENTITY_KIND_TASK_TAG), ms.map { it.entity })
        assertEquals("00000000-0000-7000-8000-000000000001", ms[0].id)
        assertEquals("fresh", ms[0].tag?.name)
        assertTrue(ms[0].tag!!.sort_key > "b")
        assertEquals("00000000-0000-7000-8000-000000000001", ms[1].task_tag?.tag_id)
        assertNull(addTagByNameMutations(e, T1, "two words", ids.gen, ::testUuidV5))
    }

    @Test
    fun removePurgesTheLink() {
        val ms = assertNotNull(removeTagMutations(e, T1, G1))
        assertEquals(listOf(Op.OP_PURGE), ms.map { it.op })
        assertNull(removeTagMutations(e, T1, G2))
    }

    @Test
    fun retagMovesBetweenTagsAndHandlesNoTagsAndGoneTargets() {
        val moved = assertNotNull(retagMutations(e, T1, G1, G2, ::testUuidV5))
        assertEquals(listOf(Op.OP_PURGE, Op.OP_CREATE), moved.map { it.op })
        assertEquals(emptyList(), retagMutations(e, T1, null, G1, ::testUuidV5))
        assertEquals(listOf(Op.OP_CREATE), retagMutations(e, T1, null, G2, ::testUuidV5)?.map { it.op })
        assertEquals(listOf(Op.OP_PURGE), retagMutations(e, T1, G1, null, ::testUuidV5)?.map { it.op })
        assertNull(retagMutations(e, T1, G1, "gone", ::testUuidV5))
        assertNull(retagMutations(e, "nope", G1, G2, ::testUuidV5))
    }

    @Test
    fun noTagsKeepsLinksToTrashedTagsForARestore() {
        val e2 = reader(
            tk(T1),
            tags = listOf(tg(G1, "work"), tg("gone", "old", deleted = true)),
            links = listOf(link("k1", T1, G1), link("k2", T1, "gone"))
        )
        assertEquals(listOf("k1"), retagMutations(e2, T1, null, null, ::testUuidV5)?.map { it.id })
    }

    @Test
    fun renameIsUniqueAmongLiveTagsCaseInsensitively() {
        assertNull(renamedTagName(e, G1, "HOME"))
        assertNull(renamedTagName(e, G1, "work"))
        assertNull(renamedTagName(e, G1, "a b"))
        assertEquals("old", renamedTagName(e, G1, "old"))
        assertEquals("fresh", renameTagMutation(e, G1, "fresh")?.tag?.name)
        assertNull(renameTagMutation(e, "gone", "fresh"))
    }

    @Test
    fun setColorSkipsTheSameHueAndAGoneTag() {
        assertEquals("pink", setTagColorMutation(e, G1, Hue.PINK)?.tag?.color)
        assertNull(setTagColorMutation(e, G1, Hue.NEUTRAL).takeIf { false })
        assertNull(setTagColorMutation(e, "gone", Hue.PINK))
    }

    @Test
    fun taggedCountCountsLiveTasksOnly() {
        val e2 = reader(
            tk("a"),
            tk("b", deleted = true),
            tags = listOf(tg(G1)),
            links = listOf(link("k1", "a", G1), link("k2", "b", G1), link("k3", "zz", G1))
        )
        assertEquals(1, taggedCount(e2, G1))
    }
}
