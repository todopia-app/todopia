// Swift-only test support: an `HTTPTransport` that never answers until it is cancelled (the cancellation tests) or
// fails at once, counting its calls.
import Foundation
@testable import TPAuth

final class FakeTransport: HTTPTransport, @unchecked Sendable {
    enum Behaviour { case hang, fail }

    private let lock = NSLock()
    private var calls = 0
    private let behaviour: Behaviour

    init(_ behaviour: Behaviour) {
        self.behaviour = behaviour
    }

    var callCount: Int { lock.withLock { calls } }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        lock.withLock { calls += 1 }
        switch behaviour {
        case .hang:
            try await Task.sleep(for: .seconds(60))
            throw URLError(.timedOut)
        case .fail:
            throw URLError(.notConnectedToInternet)
        }
    }
}
