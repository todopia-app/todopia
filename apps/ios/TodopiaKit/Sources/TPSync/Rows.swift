// Port of apps/android/sync/src/main/kotlin/com/todopia/sync/Rows.kt (the per-kind row accessors that
// web/src/lib/sync/rebase.ts and engine.ts derive from the protobuf schema). Written by hand (no reflection): a new
// entity kind adds its case to `Row` and its arm to every `switch` below.
public import Foundation
public import TPProto

/// A row of any entity kind this build understands: one of the six generated entity messages.
public enum Row: Sendable, Equatable {
    case list(PbList)
    case task(PbTask)
    case tag(PbTag)
    case taskTag(PbTaskTag)
    case userSettings(PbUserSettings)
    case attachment(PbAttachment)

    public var kind: Kind {
        switch self {
        case .list: .list
        case .task: .task
        case .tag: .tag
        case .taskTag: .taskTag
        case .userSettings: .userSettings
        case .attachment: .attachment
        }
    }

    public var id: String {
        switch self {
        case .list(let r): r.id
        case .task(let r): r.id
        case .tag(let r): r.id
        case .taskTag(let r): r.id
        case .userSettings(let r): r.id
        case .attachment(let r): r.id
        }
    }

    public var workspaceID: String {
        switch self {
        case .list(let r): r.workspaceID
        case .task(let r): r.workspaceID
        case .tag(let r): r.workspaceID
        case .taskTag(let r): r.workspaceID
        case .userSettings(let r): r.workspaceID
        case .attachment(let r): r.workspaceID
        }
    }

    /// True for a row of a trashable kind in the trash (`deleted_at` set).
    public var trashed: Bool {
        switch self {
        case .list(let r): r.hasDeletedAt
        case .task(let r): r.hasDeletedAt
        case .tag(let r): r.hasDeletedAt
        case .taskTag, .userSettings, .attachment: false
        }
    }

    /// The trash batch of a row; "" for a live row or a kind without trash fields (the web's `batchOf`).
    public var batch: String {
        switch self {
        case .list(let r): r.hasDeletedAt ? r.trashBatchID : ""
        case .task(let r): r.hasDeletedAt ? r.trashBatchID : ""
        case .tag(let r): r.hasDeletedAt ? r.trashBatchID : ""
        case .taskTag, .userSettings, .attachment: ""
        }
    }

    /// The row moved to the trash at `at` in `batch`; only trashable kinds change.
    func trashed(at: Google_Protobuf_Timestamp, batch: String) -> Row {
        switch self {
        case .list(var r):
            r.deletedAt = at
            r.trashBatchID = batch
            return .list(r)
        case .task(var r):
            r.deletedAt = at
            r.trashBatchID = batch
            return .task(r)
        case .tag(var r):
            r.deletedAt = at
            r.trashBatchID = batch
            return .tag(r)
        case .taskTag, .userSettings, .attachment:
            return self
        }
    }

    /// The row out of the trash.
    func restored() -> Row {
        switch self {
        case .list(var r):
            r.clearDeletedAt()
            r.trashBatchID = ""
            return .list(r)
        case .task(var r):
            r.clearDeletedAt()
            r.trashBatchID = ""
            return .task(r)
        case .tag(var r):
            r.clearDeletedAt()
            r.trashBatchID = ""
            return .tag(r)
        case .taskTag, .userSettings, .attachment:
            return self
        }
    }

    /// The Protobuf bytes of the row (the `entity.data` column).
    public func encoded() -> Data {
        switch self {
        case .list(let r): Wire.encode(r)
        case .task(let r): Wire.encode(r)
        case .tag(let r): Wire.encode(r)
        case .taskTag(let r): Wire.encode(r)
        case .userSettings(let r): Wire.encode(r)
        case .attachment(let r): Wire.encode(r)
        }
    }

    /// A row of `kind` from its Protobuf bytes; throws on bytes that are not one.
    public static func decode(_ kind: Kind, _ bytes: Data) throws -> Row {
        switch kind {
        case .list: .list(try PbList(serializedBytes: bytes))
        case .task: .task(try PbTask(serializedBytes: bytes))
        case .tag: .tag(try PbTag(serializedBytes: bytes))
        case .taskTag: .taskTag(try PbTaskTag(serializedBytes: bytes))
        case .userSettings: .userSettings(try PbUserSettings(serializedBytes: bytes))
        case .attachment: .attachment(try PbAttachment(serializedBytes: bytes))
        }
    }
}

/// What a mutation's `patch` or a change's `row` holds, as far as this build understands it.
enum Arm: Equatable {
    /// No arm set (a mutation without a patch; a change that is a PURGE).
    case none
    case row(Row)
    /// An arm of a kind this build does not know (external calendars at protocol 7, ADR 0045).
    case foreign
}

enum Rows {
    /// The mutation's `patch` arm, whatever kind it is.
    static func patchOf(_ m: PbMutation) -> Arm {
        switch m.patch {
        case nil: .none
        case .list(let r): .row(.list(r))
        case .task(let r): .row(.task(r))
        case .tag(let r): .row(.tag(r))
        case .taskTag(let r): .row(.taskTag(r))
        case .userSettings(let r): .row(.userSettings(r))
        case .attachment(let r): .row(.attachment(r))
        case .calendarAccount, .externalCalendar, .externalEvent, .entitlement, .goal, .goalCheckin, .lifeRecord:
            .foreign
        }
    }

    /// The patch as a row; nil when none (or a foreign one) is set.
    static func patchRow(_ m: PbMutation) -> Row? {
        if case .row(let r) = patchOf(m) { return r }
        return nil
    }

    /// The change's `row` arm (`.none` on a PURGE).
    static func rowOf(_ c: PbChange) -> Arm {
        switch c.row {
        case nil: .none
        case .list(let r): .row(.list(r))
        case .task(let r): .row(.task(r))
        case .tag(let r): .row(.tag(r))
        case .taskTag(let r): .row(.taskTag(r))
        case .userSettings(let r): .row(.userSettings(r))
        case .attachment(let r): .row(.attachment(r))
        case .calendarAccount, .externalCalendar, .externalEvent, .entitlement, .goal, .goalCheckin, .lifeRecord:
            .foreign
        }
    }

    static func snapshotRows(_ s: PbSnapshot, _ kind: Kind) -> [Row] {
        switch kind {
        case .list: s.lists.map(Row.list)
        case .task: s.tasks.map(Row.task)
        case .tag: s.tags.map(Row.tag)
        case .taskTag: s.taskTags.map(Row.taskTag)
        case .userSettings: s.userSettings.map(Row.userSettings)
        case .attachment: s.attachments.map(Row.attachment)
        }
    }
}

/// A batch op (ADR 0016): a RESTORE or PURGE that names a trash batch acts on every row of that batch.
extension PbMutation {
    var isBatchOp: Bool { (op == .restore || op == .purge) && !trashBatchID.isEmpty }
}

extension Kind {
    /// The kind's index in `Kind.allCases` (array-backed per-kind state).
    var ordinal: Int {
        switch self {
        case .list: 0
        case .task: 1
        case .tag: 2
        case .taskTag: 3
        case .userSettings: 4
        case .attachment: 5
        }
    }
}

/// Encoding of wire messages. Proto3 messages without `Any` fields cannot fail to encode (there are no required
/// fields to miss), so a failure is a broken contract of the generated code, not an input error.
enum Wire {
    static func encode(_ m: some SwiftProtobuf.Message) -> Data {
        do {
            return try m.serializedData()
        } catch {
            preconditionFailure("encoding \(type(of: m)) failed: \(error)")
        }
    }

    static func size(_ m: some SwiftProtobuf.Message) -> Int { encode(m).count }
}

extension Google_Protobuf_Timestamp {
    /// The instant of Unix milliseconds (exact: no floating point on the way).
    init(epochMillis ms: Int64) {
        let (q, r) = ms.quotientAndRemainder(dividingBy: 1000)
        let seconds = r < 0 ? q - 1 : q
        let millis = r < 0 ? r + 1000 : r
        self.init(seconds: seconds, nanos: Int32(millis) * 1_000_000)
    }
}
