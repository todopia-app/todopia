// The iOS counterpart of Android's `ConnectivityManager` callback that apps/android/app feeds into
// Engine.onConnectivity / onNetworkChanged (apps/android/sync/src/main/kotlin/com/todopia/sync/Engine.kt, spec §5.2):
// an injected source of network events and its `NWPathMonitor` implementation.
import Foundation
import Network

/// A change of the device's network.
public enum ConnectivityEvent: Sendable, Equatable {
    /// A usable network appeared (true) or went away (false).
    case available(Bool)
    /// Still online, but over another interface (Wi-Fi to cellular): an open socket may be dead without a close.
    case networkChanged
}

/// Reports the device's network to the engine. `start` delivers events on any thread until `stop`.
public protocol Connectivity: AnyObject, Sendable {
    func start(_ onEvent: @escaping @Sendable (ConnectivityEvent) -> Void)
    func stop()
}

/// `NWPathMonitor`, debounced (`PathDebouncer`): `.satisfied` is available; another primary interface type while
/// satisfied is a network change. The first path only records the state (the transport starts out assuming it is
/// online).
// @unchecked Sendable: every mutable property is read and written only on `queue` (the monitor's callback queue, the
// debounce timer and the `async` blocks of `start` / `stop`), so no two threads touch them at once.
public final class PathMonitorConnectivity: Connectivity, @unchecked Sendable {
    private let queue = DispatchQueue(label: "app.todopia.sync.connectivity")
    private let debounceMs: Int64
    private var monitor: NWPathMonitor?
    private var debouncer: PathDebouncer?

    /// - Parameter debounceMs: how long the path must hold still before a change is reported (one second: longer than
    ///   an interface handover's burst, short next to the dead-link watchdog).
    public init(debounceMs: Int64 = 1_000) { self.debounceMs = debounceMs }

    public func start(_ onEvent: @escaping @Sendable (ConnectivityEvent) -> Void) {
        queue.async { [weak self] in
            guard let self, self.monitor == nil else { return }
            let queue = self.queue
            let d = PathDebouncer(delayMs: self.debounceMs, emit: onEvent) { ms, action in
                queue.asyncAfter(deadline: .now() + .milliseconds(Int(clamping: ms)), execute: action)
            }
            let m = NWPathMonitor()
            m.pathUpdateHandler = { path in d.update(PathState(path)) }
            self.debouncer = d
            self.monitor = m
            m.start(queue: queue)
        }
    }

    public func stop() {
        queue.async {
            self.monitor?.cancel()
            self.monitor = nil
            self.debouncer?.cancel()
            self.debouncer = nil
        }
    }
}

/// What a path says: usable or not, and the type of the interface it would use first (loopback aside).
struct PathState: Equatable, Sendable {
    let available: Bool
    let interface: NWInterface.InterfaceType?

    init(available: Bool, interface: NWInterface.InterfaceType?) {
        self.available = available
        self.interface = interface
    }

    init(_ path: NWPath) {
        available = path.status == .satisfied
        interface = path.availableInterfaces.first { $0.type != .loopback }?.type
    }
}

/// Turns raw path reports into the engine's events without reconnect storms: a report is acted on only once the path
/// has held still for `delayMs` (Wi-Fi Assist, a VPN toggle and a flapping radio send bursts of paths), and then only
/// when it differs from what was last reported — unusable ↔ usable is `.available`, another interface type while usable
/// is `.networkChanged`; a burst that ends where it began reports nothing. The first report only records the state
/// (an unusable one is reported at once). Not thread-safe: called on one queue, as is `after`'s action.
// @unchecked Sendable: confined to the caller's queue (the monitor's), as the class comment says.
final class PathDebouncer: @unchecked Sendable {
    private let delayMs: Int64
    private let emit: @Sendable (ConnectivityEvent) -> Void
    private let after: (Int64, @escaping @Sendable () -> Void) -> Void
    private var reported: PathState?
    private var latest: PathState?
    private var generation = 0

    init(
        delayMs: Int64,
        emit: @escaping @Sendable (ConnectivityEvent) -> Void,
        after: @escaping (Int64, @escaping @Sendable () -> Void) -> Void
    ) {
        self.delayMs = delayMs
        self.emit = emit
        self.after = after
    }

    func update(_ s: PathState) {
        guard reported != nil else {
            reported = s
            if !s.available { emit(.available(false)) }
            return
        }
        latest = s
        generation += 1
        let g = generation
        after(delayMs) { [weak self] in self?.settle(g) }
    }

    /// Forget everything (the monitor stopped); a pending report is dropped.
    func cancel() {
        generation += 1
        reported = nil
        latest = nil
    }

    private func settle(_ g: Int) {
        guard g == generation, let was = reported, let s = latest else { return }
        latest = nil
        reported = s
        if was.available != s.available {
            emit(.available(s.available))
        } else if s.available, s.interface != was.interface {
            emit(.networkChanged)
        }
    }
}
