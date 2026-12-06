// Port of apps/android/sync/src/test/kotlin/com/todopia/sync/Fixtures.kt (the row and mutation builders of
// web/test/sync-fixtures.ts).
import Foundation
@testable import TPSync
import TPProto

let WS = "01900000-0000-7000-8000-00000000aaaa"
let USER = "01900000-0000-7000-8000-00000000bbbb"

func ts(_ ms: Int64) -> Google_Protobuf_Timestamp { Google_Protobuf_Timestamp(epochMillis: ms) }

func task(_ id: String, _ title: String = "", listID: String = "inbox") -> PbTask {
    PbTask.with {
        $0.id = id
        $0.workspaceID = WS
        $0.listID = listID
        $0.title = title
        $0.sortKey = "a"
    }
}

func list(_ id: String, _ name: String = "", parent: String = "") -> PbList {
    PbList.with {
        $0.id = id
        $0.workspaceID = WS
        $0.name = name
        $0.parentID = parent
        $0.sortKey = "a"
        $0.kind = .custom
    }
}

func tag(_ id: String, _ name: String = "") -> PbTag {
    PbTag.with {
        $0.id = id
        $0.workspaceID = WS
        $0.name = name
        $0.sortKey = "a"
    }
}

func taskTag(_ taskID: String, _ tagID: String) -> PbTaskTag {
    PbTaskTag.with {
        $0.id = "\(taskID):\(tagID)"
        $0.workspaceID = WS
        $0.taskID = taskID
        $0.tagID = tagID
    }
}

func settings(_ id: String, userID: String = USER) -> PbUserSettings {
    PbUserSettings.with {
        $0.id = id
        $0.workspaceID = WS
        $0.userID = userID
    }
}

func attachment(_ id: String, taskID: String = "t1") -> PbAttachment {
    PbAttachment.with {
        $0.id = id
        $0.workspaceID = WS
        $0.taskID = taskID
        $0.name = "a.pdf"
        $0.sizeBytes = 5
        $0.referenced = true
    }
}

extension Row {
    /// The message itself, for the `mut` / `change` builders.
    static func of(_ m: some SwiftProtobuf.Message) -> Row {
        switch m {
        case let r as PbList: .list(r)
        case let r as PbTask: .task(r)
        case let r as PbTag: .tag(r)
        case let r as PbTaskTag: .taskTag(r)
        case let r as PbUserSettings: .userSettings(r)
        case let r as PbAttachment: .attachment(r)
        default: preconditionFailure("not an entity: \(type(of: m))")
        }
    }

    var task: PbTask? { if case .task(let r) = self { r } else { nil } }
    var list: PbList? { if case .list(let r) = self { r } else { nil } }
    var tag: PbTag? { if case .tag(let r) = self { r } else { nil } }
    var taskTag: PbTaskTag? { if case .taskTag(let r) = self { r } else { nil } }
    var settings: PbUserSettings? { if case .userSettings(let r) = self { r } else { nil } }
    var attachment: PbAttachment? { if case .attachment(let r) = self { r } else { nil } }
}

extension PbMutation {
    /// Sets the `patch` arm from a row.
    mutating func setPatch(_ row: Row?) {
        switch row {
        case nil: patch = nil
        case .list(let r): list = r
        case .task(let r): task = r
        case .tag(let r): tag = r
        case .taskTag(let r): taskTag = r
        case .userSettings(let r): userSettings = r
        case .attachment(let r): attachment = r
        }
    }
}

/// A mutation; the entity kind follows the patch unless `entity` says otherwise (TASK without either).
func mut(
    _ clientMutID: String,
    _ op: PbOp,
    _ id: String,
    _ patch: Row? = nil,
    _ paths: [String]? = nil,
    batch: String = "",
    entity: PbEntityKind? = nil
) -> PbMutation {
    var m = PbMutation()
    m.clientMutID = clientMutID
    m.entity = entity ?? patch?.kind.entity ?? .task
    m.id = id
    m.op = op
    if let paths { m.mask = Google_Protobuf_FieldMask(protoPaths: paths) }
    m.trashBatchID = batch
    m.setPatch(patch)
    return m
}

func mut(
    _ clientMutID: String,
    _ op: PbOp,
    _ id: String,
    _ patch: some SwiftProtobuf.Message,
    _ paths: [String]? = nil,
    batch: String = "",
    entity: PbEntityKind? = nil
) -> PbMutation {
    mut(clientMutID, op, id, Row.of(patch), paths, batch: batch, entity: entity)
}

func update(_ id: String, _ cm: String, _ title: String) -> PbMutation {
    mut(cm, .update, id, PbTask.with { $0.title = title }, ["title"])
}

/// A change carrying `row` as its post-image (or none: a PURGE).
func change(
    _ syncID: UInt64,
    _ row: Row?,
    op: PbOp = .update,
    clientMutID: String = "",
    id: String? = nil,
    kind: Kind? = nil
) -> PbChange {
    var c = PbChange()
    c.syncID = syncID
    c.entity = (kind ?? row?.kind ?? .task).entity
    c.entityID = id ?? row?.id ?? ""
    c.op = row == nil ? .purge : op
    c.clientMutID = clientMutID
    switch row {
    case nil: break
    case .list(let r): c.list = r
    case .task(let r): c.task = r
    case .tag(let r): c.tag = r
    case .taskTag(let r): c.taskTag = r
    case .userSettings(let r): c.userSettings = r
    case .attachment(let r): c.attachment = r
    }
    return c
}

func change(
    _ syncID: UInt64,
    _ row: some SwiftProtobuf.Message,
    op: PbOp = .update,
    clientMutID: String = "",
    id: String? = nil
) -> PbChange {
    change(syncID, Row.of(row), op: op, clientMutID: clientMutID, id: id)
}

func snapshot(
    _ syncID: UInt64,
    lists: [PbList] = [],
    tasks: [PbTask] = [],
    tags: [PbTag] = [],
    settings: [PbUserSettings] = []
) -> PbSnapshot {
    PbSnapshot.with {
        $0.syncID = syncID
        $0.lists = lists
        $0.tasks = tasks
        $0.tags = tags
        $0.userSettings = settings
    }
}

func trashed(_ row: PbTask, _ batch: String) -> PbTask {
    var r = row
    r.deletedAt = ts(1)
    r.trashBatchID = batch
    return r
}

func trashed(_ row: PbList, _ batch: String) -> PbList {
    var r = row
    r.deletedAt = ts(1)
    r.trashBatchID = batch
    return r
}

func serverMessage(_ build: (inout PbServerMessage) -> Void) -> PbServerMessage {
    var m = PbServerMessage()
    build(&m)
    return m
}

func delta(_ from: UInt64, _ to: UInt64, _ changes: [PbChange] = [], caughtUp: Bool = false, ws: String = WS) -> PbDelta {
    PbDelta.with {
        $0.workspaceID = ws
        $0.fromSyncID = from
        $0.toSyncID = to
        $0.changes = changes
        $0.caughtUp = caughtUp
    }
}

extension SwiftProtobuf.Message {
    var bytes: Data { Wire.encode(self) }
}
