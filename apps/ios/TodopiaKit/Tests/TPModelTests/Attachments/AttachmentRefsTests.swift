// Port of apps/android/model/src/test/kotlin/com/todopia/model/attachments/AttachmentRefsTest.kt
// attachmentRefs against proto/testdata/attachments/refs.json (shared with the server's attachment.Refs);
// parseRefTarget after web/src/lib/model/attachment.test.ts.
import Testing
@testable import TPModel

struct AttachmentRefsTests {
    private let id = "01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d"

    @Test func everyCaseOfTheCorpus() throws {
        guard let cases = try corpus("attachments/refs.json") as? [Any] else { throw CorpusError(description: "not an array") }
        #expect(cases.count >= 10, "corpus too small")
        for e in cases {
            let c = try JSONObject(e)
            let name = try c.str("name")
            let md = try c.str("md")
            let refs = try c.strings("refs")
            #expect(attachmentRefs(md) == refs, "\(name)")
        }
    }

    @Test func aNameThatItselfContainsAReferenceCountsTheIdIsFirst() {
        #expect(attachmentRefs("![😀 \"q\" ](](att:\(id))") == [id])
        let md = "[\\\\ [x](att:01937c20-1111-7222-8333-444455556666)](att:\(id))"
        #expect(attachmentRefs(md).contains(id))
    }

    @Test func parseRefTargetReadsAttId() { #expect(parseRefTarget("att:\(id)") == AttRef(id)) }

    @Test func parseRefTargetReadsAWidthOf20To100() {
        for w in [20, 50, 100] { #expect(parseRefTarget("att:\(id)?w=\(w)") == AttRef(id, width: w)) }
    }

    @Test func anOutOfRangeOrMalformedWidthIsIgnoredStillAReference() {
        for w in ["19", "101", "0", "-5", "5x", "", "50.5", "050", "9999"] {
            #expect(parseRefTarget("att:\(id)?w=\(w)") == AttRef(id), "\(w)")
        }
        #expect(parseRefTarget("att:\(id)?h=50") == AttRef(id))
        #expect(parseRefTarget("att:\(id)#frag") == AttRef(id))
        #expect(parseRefTarget("att:\(id)?w=50&x=1") == AttRef(id))
    }

    @Test func parseRefTargetIsNilForAnythingThatIsNotACanonicalAttTarget() {
        #expect(parseRefTarget("att:\(id.uppercased())") == nil)
        #expect(parseRefTarget("ATT:\(id)") == nil)
        #expect(parseRefTarget("att:\(id.dropFirst())") == nil)
        #expect(parseRefTarget("att:\(id.replacingOccurrences(of: "-", with: ""))") == nil)
        #expect(parseRefTarget("https://example.com/att:\(id)") == nil)
        #expect(parseRefTarget(" att:\(id)") == nil)
    }
}
