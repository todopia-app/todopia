// Port of apps/android/model/src/test/kotlin/com/todopia/model/tasktag/TaskTagTest.kt
// web/src/lib/model/task-tag.test.ts. Shared with server/internal/planner/tasktag (TestLinkIDVector): both sides must
// agree.
import Testing
import TPProto
@testable import TPModel

private let task1 = "01900000-0000-7000-8000-000000000001"
private let tag1 = "01900000-0000-7000-8000-000000000002"
private let vector = "de2cde0f-1a39-55a1-bcaa-43c445f1f470"

struct LinkIdTests {
    @Test func matchesTheGoVector() throws {
        #expect(taskTagNamespace == "b22bf3e1-46d9-4d64-85c8-2ba2376bf4b2")
        #expect(try linkId(task1, tag1) == vector)
    }

    @Test func dependsOnTheOrderOfThePair() throws {
        #expect(try linkId(task1, tag1) != (try linkId(tag1, task1)))
    }

    @Test func throwsForAnIdThatIsNotAUuid() {
        #expect(throws: (any Error).self) { try linkId("t1", tag1) }
    }
}

struct LinkBuildersTests {
    @Test func addTagIsACreateWhoseIdIsTheLinkId() throws {
        let m = try addTag(task1, tag1)
        #expect(m.op == .create)
        #expect(m.entity == .taskTag)
        #expect(m.id == vector)
        #expect(m.clientMutID == "")
        #expect(m.taskTag.id == vector)
        #expect(m.taskTag.taskID == task1)
        #expect(m.taskTag.tagID == tag1)
        #expect(m.paths == ["task_id", "tag_id"])
    }

    @Test func removeTagIsAPurgeOfTheLinkWithoutAPatch() throws {
        let l = link(try linkId(task1, tag1), task1, tag1)
        let m = removeTag(l)
        #expect(m.op == .purge)
        #expect(m.entity == .taskTag)
        #expect(m.id == l.id)
        #expect(m.clientMutID == "")
        #expect(m.patch == nil)
        #expect(!m.hasMask)
    }
}
