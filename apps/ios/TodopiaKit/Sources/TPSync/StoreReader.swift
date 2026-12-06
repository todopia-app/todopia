// Port of apps/android/sync/src/main/kotlin/com/todopia/sync/StoreReader.kt
public import TPProto

/// The visible state (confirmed rows with the pending mutations rebased on top). Main actor only. The dictionaries are
/// values (copy on write): a reader that keeps one keeps a snapshot. Trashed rows are included (`deleted_at` set; the
/// bootstrap sends the whole trash, ADR 0016): selectors filter them.
@MainActor
public protocol StoreReader: AnyObject {
    var lists: [String: PbList] { get }
    var tasks: [String: PbTask] { get }
    var tags: [String: PbTag] { get }
    var taskTags: [String: PbTaskTag] { get }
    var attachments: [String: PbAttachment] { get }

    /// The signed-in user's settings row; nil until the bootstrap delivered it.
    var settings: PbUserSettings? { get }

    /// Bumps on every visible change of that kind (a memo key for selectors).
    func revision(_ kind: Kind) -> Int

    /// Called on the main actor once per apply that changed the visible state. Cancel the token to unsubscribe.
    func addListener(_ listener: @escaping @MainActor (StoreChange) -> Void) -> ListenerToken
}

/// The ids whose visible state changed in one apply, per kind: created, removed (purged, or gone from a bootstrap) or
/// with a field different. A trashed row is a changed row. Only kinds with a change are present.
public struct StoreChange: Sendable, Equatable {
    public let ids: [Kind: Set<String>]

    public init(ids: [Kind: Set<String>]) { self.ids = ids }

    public subscript(kind: Kind) -> Set<String> { ids[kind] ?? [] }
}

/// A mutation the server refused, after its rollback.
public struct Rejection: Sendable, Equatable {
    public let mutation: PbMutation
    public let code: PbRejectCode
    public let message: String

    public init(mutation: PbMutation, code: PbRejectCode, message: String) {
        self.mutation = mutation
        self.code = code
        self.message = message
    }
}

/// Unsubscribes a listener when cancelled (or when released).
@MainActor
public final class ListenerToken {
    private var cancelAction: (@MainActor () -> Void)?

    public init(_ cancel: @escaping @MainActor () -> Void) { cancelAction = cancel }

    public func cancel() {
        cancelAction?()
        cancelAction = nil
    }

    isolated deinit { cancel() }
}
