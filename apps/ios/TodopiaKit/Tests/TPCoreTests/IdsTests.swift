// Port of apps/android/core/src/test/kotlin/com/todopia/core/IdsTest.kt
import Foundation
import Testing
@testable import TPCore

@Suite(.serialized) struct IdsTests {
    let dns = "6ba7b810-9dad-11d1-80b4-00c04fd430c8"

    init() { Ids.resetForTest() }

    @Test func uuidv7HasVersionVariantAndTimestamp() {
        let id = Ids.uuidv7(nowMs: 0x0fed_cba9_8765)
        #expect(Ids.isUuid(id))
        #expect(Array(id)[14] == "7")
        #expect("89ab".contains(Array(id)[19]))
        #expect(id.replacingOccurrences(of: "-", with: "").prefix(12) == "0fedcba98765")
        #expect(Ids.millisOfOrNil(id) == 0x0fed_cba9_8765)
        #expect(id == id.lowercased())
    }

    @Test func uuidv7IsStrictlyIncreasingWithinAMillisecondAndWhenTheClockGoesBack() {
        var last = Ids.uuidv7(nowMs: 1_000)
        for i in 0..<10_000 {
            let next = Ids.uuidv7(nowMs: i % 3 == 0 ? 999 : 1_000) // the clock jumps back now and then
            #expect(next > last)
            last = next
        }
    }

    @Test func idsFromEightThreadsAreUnique() async {
        let ids = await withTaskGroup(of: [String].self) { group in
            for _ in 0..<8 { group.addTask { (0..<5_000).map { _ in Ids.uuidv7(nowMs: 1_000) } } }
            var all: [String] = []
            for await chunk in group { all += chunk }
            return all
        }
        #expect(Set(ids).count == ids.count)
    }

    @Test func floorMakesLaterIdsSortAfterARestoredOne() {
        let restored = Ids.uuidv7(nowMs: 5_000_000)
        Ids.resetForTest()
        Ids.floor(restored)
        let next = Ids.uuidv7(nowMs: 1_000) // a clock far behind
        #expect(next > restored)
        Ids.floor("not-a-uuid") // ignored
        #expect(Ids.uuidv7(nowMs: 1_000) > next)
    }

    @Test func floorNeverLowersTheGenerator() {
        let high = Ids.uuidv7(nowMs: 9_000_000)
        Ids.floorMillis(1_000)
        #expect(Ids.uuidv7(nowMs: 1_000) > high)
    }

    @Test func millisOfRejectsOtherVersions() {
        #expect(Ids.millisOfOrNil(dns) == nil) // a v1 uuid
        #expect(Ids.millisOfOrNil("zzz") == nil)
    }

    @Test func uuidv5Vector() throws {
        #expect(try Ids.uuidv5(namespace: dns, name: "www.example.com") == "2ed6657d-e927-568b-95e1-2665a8aea6a2")
    }

    @Test func uuidv5HashesRawBytesAsTheyAre() throws {
        #expect(try Ids.uuidv5(namespace: dns, name: Array("ключ".utf8)) == "ff123a47-9d83-5361-b0a1-db044a308d6f")
    }

    @Test func uuidv5KnownAnswers() throws {
        // Python's uuid.uuid5(uuid.NAMESPACE_DNS, name).
        let cases: [(String, String)] = [
            ("ключ", "ff123a47-9d83-5361-b0a1-db044a308d6f"),
            ("日本語🙂", "e7dcd0e3-8af7-535f-8aad-22d7d8ae8188"),
            (String(repeating: "x", count: 200), "ddcc691a-b8e2-53e5-b059-6a232874b2eb"),
            (String(repeating: "a", count: 55), "ab36061e-9983-59b3-a171-f60bda1e5897"),
            (String(repeating: "b", count: 56), "e676f367-ec8d-542e-a978-7a2613a3feca"),
        ]
        for (name, want) in cases { #expect(try Ids.uuidv5(namespace: dns, name: name) == want, "\(name)") }
    }

    @Test func theTaskTagLinkIdMatchesTheGoVector() throws {
        let task = "01900000-0000-7000-8000-000000000001"
        let tag = "01900000-0000-7000-8000-000000000002"
        let namespace = "b22bf3e1-46d9-4d64-85c8-2ba2376bf4b2"
        let id = try Ids.uuidv5(namespace: namespace, name: try Ids.bytes(task) + Ids.bytes(tag))
        #expect(id == "de2cde0f-1a39-55a1-bcaa-43c445f1f470")
        #expect(try id != Ids.uuidv5(namespace: namespace, name: try Ids.bytes(tag) + Ids.bytes(task)))
    }

    @Test func uuidv5RejectsAMalformedNamespace() {
        #expect(throws: IdError.invalidUuid("nope")) { try Ids.uuidv5(namespace: "nope", name: "x") }
    }

    @Test func bytesRoundTripAnyCase() throws {
        let b = try Ids.bytes("6BA7B810-9DAD-11D1-80B4-00C04FD430C8")
        #expect(b.count == 16)
        #expect(b[0] == 0x6b && b[15] == 0xc8)
    }

    @Test func isUuidChecksTheShape() {
        #expect(Ids.isUuid(dns))
        #expect(!Ids.isUuid(dns.replacingOccurrences(of: "-", with: "")))
        #expect(!Ids.isUuid("6ba7b810-9dad-11d1-80b4-00c04fd430cg"))
    }
}
