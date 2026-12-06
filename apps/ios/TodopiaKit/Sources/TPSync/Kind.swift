// Port of apps/android/sync/src/main/kotlin/com/todopia/sync/Kind.kt (the KINDS table of web/src/lib/sync/rebase.ts).
public import TPProto

/// The entity kinds this build understands. `wireName` is the kind's name in the stored kind set (meta `kinds:<ws>`,
/// the web's `Kind`); `immutable` kinds (a link, an attachment) are never UPDATEd by a client (the server rejects it,
/// so rebase leaves them unchanged); `trashable` kinds carry `deleted_at` / `trash_batch_id`.
public enum Kind: CaseIterable, Hashable, Sendable {
    case list
    case task
    case tag
    case taskTag
    case userSettings
    /// A client only CREATEs an attachment; every other field is the server's (M5d, ADR 0022).
    case attachment

    public var entity: PbEntityKind {
        switch self {
        case .list: .list
        case .task: .task
        case .tag: .tag
        case .taskTag: .taskTag
        case .userSettings: .userSettings
        case .attachment: .attachment
        }
    }

    public var wireName: String {
        switch self {
        case .list: "list"
        case .task: "task"
        case .tag: "tag"
        case .taskTag: "task_tag"
        case .userSettings: "user_settings"
        case .attachment: "attachment"
        }
    }

    public var immutable: Bool { self == .taskTag || self == .attachment }

    public var trashable: Bool { self == .list || self == .task || self == .tag }

    /// The kind of a wire `EntityKind`; nil for one this build does not know (external calendars, ADR 0045, are skipped
    /// at protocol 7 as Android does).
    public static func of(_ entity: PbEntityKind) -> Kind? { allCases.first { $0.entity == entity } }

    /// What meta `kinds:<ws>` stores and compares (the web's `SNAPSHOT_SHAPE`): the sorted kind set plus `+trash`
    /// (ADR 0016: the snapshot carries every trashed row). A stored value that differs re-bootstraps.
    public static let snapshotShape: String = allCases.map(\.wireName).sorted().joined(separator: ",") + "+trash"
}
