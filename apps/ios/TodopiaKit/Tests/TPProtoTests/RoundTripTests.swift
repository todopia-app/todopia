import Foundation
import Testing
import TPProto

/// The generated types encode and decode the wire format, and keep a field this client does not know.
struct RoundTripTests {
    @Test func taskRoundTripsThroughBinary() throws {
        var task = PbTask()
        task.id = "0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b"
        task.title = "Write the iOS spec"
        task.status = .todo
        task.scheduleKind = .timed
        task.startAt = Google_Protobuf_Timestamp(seconds: 1_795_000_000)
        let bytes: Data = try task.serializedData()
        let back = try PbTask(serializedBytes: bytes)
        #expect(back == task)
    }

    @Test func unknownFieldsSurviveARoundTrip() throws {
        var task = PbTask()
        task.id = "x"
        var bytes: Data = try task.serializedData()
        // field 999, varint 7: a field a newer server could send
        bytes.append(contentsOf: [0xB8, 0x3E, 0x07])
        let decoded = try PbTask(serializedBytes: bytes)
        let again: Data = try decoded.serializedData()
        #expect(again == bytes)
    }
}
