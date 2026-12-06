package com.todopia.model.attachments

import com.todopia.model.array
import com.todopia.model.corpus
import com.todopia.model.str
import com.todopia.model.strings
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

// attachmentRefs against proto/testdata/attachments/refs.json (shared with the server's attachment.Refs); parseRefTarget
// after web/src/lib/model/attachment.test.ts
class AttachmentRefsTest {
    private val id = "01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d"

    @Test
    fun everyCaseOfTheCorpus() {
        val cases = corpus("attachments/refs.json").let { (it as kotlinx.serialization.json.JsonArray) }
        assertTrue(cases.size >= 10, "corpus too small")
        for (e in cases) {
            val c = e as kotlinx.serialization.json.JsonObject
            assertEquals(c.strings("refs"), attachmentRefs(c.str("md")), c.str("name"))
        }
    }

    @Test
    fun aNameThatItselfContainsAReferenceCountsTheIdIsFirst() {
        assertEquals(listOf(id), attachmentRefs("![😀 \"q\" ](](att:$id)"))
        val md = "[\\\\ [x](att:01937c20-1111-7222-8333-444455556666)](att:$id)"
        assertTrue(id in attachmentRefs(md))
    }

    @Test
    fun parseRefTargetReadsAttId() {
        assertEquals(AttRef(id), parseRefTarget("att:$id"))
    }

    @Test
    fun parseRefTargetReadsAWidthOf20To100() {
        for (w in listOf(20, 50, 100)) assertEquals(AttRef(id, w), parseRefTarget("att:$id?w=$w"))
    }

    @Test
    fun anOutOfRangeOrMalformedWidthIsIgnoredStillAReference() {
        for (w in listOf("19", "101", "0", "-5", "5x", "", "50.5", "050", "9999")) {
            assertEquals(
                AttRef(id),
                parseRefTarget("att:$id?w=$w"),
                w
            )
        }
        assertEquals(AttRef(id), parseRefTarget("att:$id?h=50"))
        assertEquals(AttRef(id), parseRefTarget("att:$id#frag"))
        assertEquals(AttRef(id), parseRefTarget("att:$id?w=50&x=1"))
    }

    @Test
    fun parseRefTargetIsNullForAnythingThatIsNotACanonicalAttTarget() {
        assertNull(parseRefTarget("att:${id.uppercase()}"))
        assertNull(parseRefTarget("ATT:$id"))
        assertNull(parseRefTarget("att:${id.drop(1)}"))
        assertNull(parseRefTarget("att:${id.replace("-", "")}"))
        assertNull(parseRefTarget("https://example.com/att:$id"))
        assertNull(parseRefTarget(" att:$id"))
    }
}
