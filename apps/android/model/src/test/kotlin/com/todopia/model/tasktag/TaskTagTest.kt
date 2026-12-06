package com.todopia.model.tasktag

import com.todopia.model.link
import com.todopia.model.mutation.paths
import com.todopia.model.testUuidV5
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import todopia.sync.v1.EntityKind
import todopia.sync.v1.Op

// Port of web/src/lib/model/task-tag.test.ts. Shared with server/internal/planner/tasktag (TestLinkIDVector): both
// sides must agree.
private const val TASK = "01900000-0000-7000-8000-000000000001"
private const val TAG = "01900000-0000-7000-8000-000000000002"
private const val VECTOR = "de2cde0f-1a39-55a1-bcaa-43c445f1f470"

class LinkIdTest {
    @Test
    fun matchesTheGoVector() {
        assertEquals("b22bf3e1-46d9-4d64-85c8-2ba2376bf4b2", TASK_TAG_NAMESPACE)
        assertEquals(VECTOR, linkId(TASK, TAG, ::testUuidV5))
    }

    @Test
    fun dependsOnTheOrderOfThePair() {
        assertNotEquals(linkId(TASK, TAG, ::testUuidV5), linkId(TAG, TASK, ::testUuidV5))
    }
}

class LinkBuildersTest {
    @Test
    fun addTagIsACreateWhoseIdIsTheLinkId() {
        val m = addTag(TASK, TAG, ::testUuidV5)
        assertEquals(Op.OP_CREATE, m.op)
        assertEquals(EntityKind.ENTITY_KIND_TASK_TAG, m.entity)
        assertEquals(VECTOR, m.id)
        assertEquals("", m.client_mut_id)
        assertEquals(VECTOR, m.task_tag?.id)
        assertEquals(TASK, m.task_tag?.task_id)
        assertEquals(TAG, m.task_tag?.tag_id)
        assertEquals(listOf("task_id", "tag_id"), m.paths)
    }

    @Test
    fun removeTagIsAPurgeOfTheLinkWithoutAPatch() {
        val l = link(linkId(TASK, TAG, ::testUuidV5), TASK, TAG)
        val m = removeTag(l)
        assertEquals(Op.OP_PURGE, m.op)
        assertEquals(EntityKind.ENTITY_KIND_TASK_TAG, m.entity)
        assertEquals(l.id, m.id)
        assertEquals("", m.client_mut_id)
        assertNull(m.task_tag)
        assertNull(m.mask)
    }
}
