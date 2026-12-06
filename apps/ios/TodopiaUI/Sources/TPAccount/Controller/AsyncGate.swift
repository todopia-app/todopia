// Android's `Mutex` of AccountController (`transitions`): the changes of who is signed in run one at a time, in the
// order they asked, although each suspends (the wipe, the Keychain, the network).

/// A FIFO async mutex on the main actor. `run` waits for the gate, runs the body and opens the gate again; the body may
/// suspend. Not re-entrant: a body must not call `run` of its own gate.
@MainActor
final class AsyncGate {
    private var held = false
    private var waiters: [CheckedContinuation<Void, Never>] = []

    func run<T>(_ body: () async -> T) async -> T {
        if held {
            await withCheckedContinuation { waiters.append($0) }
        } else {
            held = true
        }
        // The gate stays held while a waiter is handed it: `held` is only cleared when nobody waits.
        let result = await body()
        if waiters.isEmpty {
            held = false
        } else {
            waiters.removeFirst().resume()
        }
        return result
    }
}
