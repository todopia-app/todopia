// Port of apps/android/ui/src/test/kotlin/com/todopia/ui/SnackbarStateTest.kt
import Testing

@testable import TPDesign

struct SnackbarStateTests {
    /// Lets the main actor run the pending `show` until `count` timeouts are waiting.
    private func settle(_ clock: ManualClock, sleepers count: Int = 1) async {
        for _ in 0..<1_000 where clock.sleeperCount < count { await Task.yield() }
    }

    @Test func pressingTheActionReturnsActionAndClearsTheMessage() async {
        let clock = ManualClock()
        let state = SnackbarState(clock: clock)
        let shown = Task { await state.show(SnackbarMessage("Deleted", actionLabel: "Undo")) }
        await settle(clock)
        #expect(state.current?.text == "Deleted")
        state.performAction()
        #expect(await shown.value == .action)
        #expect(state.current == nil)
    }

    @Test func aMessageTimesOutAsDismissed() async {
        let clock = ManualClock()
        let state = SnackbarState(clock: clock)
        let shown = Task { await state.show(SnackbarMessage("Saved", duration: .seconds(2))) }
        await settle(clock)
        clock.advance(by: .milliseconds(1_999))
        await Task.yield()
        #expect(state.current?.text == "Saved")
        clock.advance(by: .milliseconds(2))
        #expect(await shown.value == .dismissed)
        #expect(state.current == nil)
    }

    @Test func aNewMessageReplacesTheOneOnScreen() async {
        let clock = ManualClock()
        let state = SnackbarState(clock: clock)
        let first = Task { await state.show(SnackbarMessage("First", actionLabel: "Undo")) }
        await settle(clock)
        let second = Task { await state.show(SnackbarMessage("Second")) }
        #expect(await first.value == .dismissed)
        await settle(clock)
        #expect(state.current?.text == "Second")
        state.dismiss()
        #expect(await second.value == .dismissed)
        #expect(state.current == nil)
    }

    @Test func theTimeoutOfAReplacedMessageDoesNotEndItsSuccessor() async {
        let clock = ManualClock()
        let state = SnackbarState(clock: clock)
        let first = Task { await state.show(SnackbarMessage("First", duration: .seconds(1))) }
        await settle(clock)
        let second = Task { await state.show(SnackbarMessage("Second", duration: .seconds(5))) }
        _ = await first.value
        await settle(clock)
        clock.advance(by: .seconds(2))
        await Task.yield()
        #expect(state.current?.text == "Second", "the first message's second is over, the second message's is not")
        clock.advance(by: .seconds(3))
        #expect(await second.value == .dismissed)
    }

    @Test func aCancelledCallerTakesItsMessageOffTheScreen() async {
        let clock = ManualClock()
        let state = SnackbarState(clock: clock)
        let shown = Task { await state.show(SnackbarMessage("Gone soon")) }
        await settle(clock)
        shown.cancel()
        #expect(await shown.value == .dismissed)
        #expect(state.current == nil)
    }

    @Test func pressingTheActionWithNothingOnScreenDoesNothing() {
        let state = SnackbarState(clock: ManualClock())
        state.performAction()
        state.dismiss()
        #expect(state.current == nil)
    }

    @Test func eachMessageHasItsOwnIdentity() {
        #expect(SnackbarMessage("A") != SnackbarMessage("A"))
        let message = SnackbarMessage("A")
        #expect(message == message)
    }
}
