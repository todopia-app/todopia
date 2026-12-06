// The settings screens' fixture: a store holding the user's settings row whose mutations are applied with the sync
// layer's pure rebase (the engine's optimistic view without a server), read through the model's `StorePlannerReader` and
// the `StoreRevisions` SwiftUI observes, with the command `Runner` on top: exactly the wiring of `PlannerSession`
// (apps/android's `SettingsStore`, over the real reader and runner).
import Foundation
import Observation
import TPCommands
import TPComponents
import TPCore
import TPDesign
import TPModel
import TPProto
import TPSync
import Testing

@testable import TPAccount

/// A `StoreReader` over the settings row (the other kinds are empty).
@MainActor
final class SettingsStoreFake: StoreReader {
    var lists: [String: PbList] { [:] }
    var tasks: [String: PbTask] { [:] }
    var tags: [String: PbTag] { [:] }
    var taskTags: [String: PbTaskTag] { [:] }
    var attachments: [String: PbAttachment] { [:] }
    private(set) var settings: PbUserSettings?

    /// Every batch the runner sent, in order.
    private(set) var calls: [[PbMutation]] = []
    private var revisions: [Kind: Int] = [:]
    private var listeners: [Int: @MainActor (StoreChange) -> Void] = [:]
    private var next = 0

    init(_ settings: PbUserSettings?) { self.settings = settings }

    var sent: [PbMutation] { calls.flatMap { $0 } }

    func revision(_ kind: Kind) -> Int { revisions[kind, default: 0] }

    func addListener(_ listener: @escaping @MainActor (StoreChange) -> Void) -> ListenerToken {
        let key = next
        next += 1
        listeners[key] = listener
        return ListenerToken { [weak self] in self?.listeners[key] = nil }
    }

    /// The engine's `mutate`: apply the batch optimistically and tell the listeners what changed.
    func mutate(_ mutations: [PbMutation]) {
        calls.append(mutations)
        apply(mutations)
    }

    /// A change that arrives from the server (another device): the same state change, nothing "sent".
    func deliver(_ mutations: [PbMutation]) { apply(mutations) }

    /// The row arrives (the bootstrap).
    func bootstrap(_ row: PbUserSettings) {
        settings = row
        changed()
    }

    private func apply(_ mutations: [PbMutation]) {
        for m in mutations where m.entity == .userSettings {
            switch Rebase.rebase(settings.map(Row.userSettings), [m]) {
            case let .userSettings(row)?: settings = row
            default: break
            }
        }
        changed()
    }

    private func changed() {
        revisions[.userSettings, default: 0] += 1
        let change = StoreChange(ids: [.userSettings: [settings?.id ?? ""]])
        for listener in listeners.values { listener(change) }
    }
}

/// The notification permission the way TPReminders' adapter presents it, scriptable.
@MainActor
@Observable
final class FakeNotifications: SettingsNotifications {
    var state: SettingsNotificationState
    var systemSettingsURL: URL? = URL(string: "app-settings:fake")
    /// What the system prompt answers when it is shown.
    var answer: SettingsNotificationState = .authorized
    private(set) var requests = 0
    private(set) var refreshes = 0

    init(_ state: SettingsNotificationState = .authorized) { self.state = state }

    func refresh() async { refreshes += 1 }

    func request() async {
        requests += 1
        if state == .notDetermined { state = answer }
    }
}

let settingsZone = TimeZone(identifier: "Europe/Berlin")!
let settingsNow = Date(timeIntervalSince1970: 1_795_000_000)

/// The catalogue's scheme of a theme id, as the shell wires it into the command environment.
nonisolated func catalogueScheme(_ id: String) -> TPModel.ThemeScheme? {
    guard let theme = ThemeID(id: id) else { return nil }
    return theme.scheme == .dark ? .dark : .light
}

@MainActor
final class ZoneBox {
    var zone = settingsZone
}

@MainActor
final class SettingsFixture {
    let store: SettingsStoreFake
    let planner: PlannerContext
    let runner: Runner
    let notifications: FakeNotifications
    private(set) var previews: [Voice] = []
    var systemDark = false
    private let zoneBox = ZoneBox()
    /// The device's zone commands see.
    var zone: TimeZone {
        get { zoneBox.zone }
        set { zoneBox.zone = newValue }
    }

    /// `row` nil is a session whose bootstrap has not delivered the settings row yet.
    init(
        row: PbUserSettings? = settingsRow(),
        locale: Locale = Locale(identifier: "en_US"),
        permission: SettingsNotificationState = .authorized
    ) {
        store = SettingsStoreFake(row)
        notifications = FakeNotifications(permission)
        let reader = StorePlannerReader(store)
        let store = store
        let box = zoneBox
        let environment: @MainActor () -> CommandEnvironment = {
            CommandEnvironment(zone: box.zone, locale: locale, themeScheme: catalogueScheme)
        }
        runner = Runner(
            sink: { mutations throws(MutationError) in store.mutate(mutations) },
            reader: { reader },
            rejections: { _ in ListenerToken {} },
            clock: FixedClock(settingsNow),
            environment: { environment() }
        )
        planner = PlannerContext(
            reader: reader, runner: runner, revisions: StoreRevisions(store: store), clock: FixedClock(settingsNow),
            environment: { environment() }
        )
    }

    func model() -> SettingsModel {
        SettingsModel(
            context: planner,
            notifications: notifications,
            // Weak: a view test may keep the model past the fixture (the completion row reads the appearance too).
            systemIsDark: { [weak self] in self?.systemDark ?? false },
            previewSound: { [weak self] in self?.previews.append($0) }
        )
    }

    var row: PbUserSettings? { store.settings }

    /// The mutations of the last data step.
    var lastStep: [PbMutation]? { store.calls.last }
}

func settingsRow(_ edit: (inout PbUserSettings) -> Void = { _ in }) -> PbUserSettings {
    var row = PbUserSettings()
    row.id = "s1"
    row.userID = "u1"
    edit(&row)
    return row
}

/// A mutation that sets `edit` on the row `s1`, masked to `paths`, as a delta from another device would.
func remoteUpdate(_ paths: [String], _ edit: (inout PbUserSettings) -> Void) -> PbMutation {
    var m = PbMutation()
    m.op = .update
    m.entity = .userSettings
    m.id = "s1"
    var mask = Google_Protobuf_FieldMask()
    mask.paths = paths
    m.mask = mask
    m.userSettings = settingsRow(edit)
    return m
}

/// What an `onChange` of `withObservationTracking` sets (its closure is `@Sendable`).
nonisolated final class Flag: @unchecked Sendable {
    private let lock = NSLock()
    private var set = false
    var value: Bool { lock.withLock { set } }
    func raise() { lock.withLock { set = true } }
}

/// True when reading `read` is invalidated by `change`.
@MainActor
func invalidates<T>(_ read: () -> T, by change: () -> Void) -> Bool {
    let flag = Flag()
    withObservationTracking { _ = read() } onChange: { flag.raise() }
    change()
    return flag.value
}
