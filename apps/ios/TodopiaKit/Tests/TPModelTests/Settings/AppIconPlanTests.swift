// iOS only: when the shell asks the system to change the home-screen icon (app icons spec 2026-11-29 §5, "iOS").
import Testing
@testable import TPModel

struct AppIconPlanTests {
    private func plan(wanting name: String? = nil, active: Bool = true) -> AppIconPlan {
        var p = AppIconPlan()
        if let name { p.want(name) }
        p.setActive(active)
        return p
    }

    @Test func asksForTheWantedIconWhenTheSystemShowsAnother() {
        var p = plan(wanting: "real-paper")
        #expect(p.next(current: nil) == AlternateIconRequest(alternateName: "AppIcon-real-paper"))
        var q = plan(wanting: "plastic-default")
        #expect(q.next(current: "AppIcon-standard") == AlternateIconRequest(alternateName: nil), "the primary is nil")
    }

    @Test func asksNothingWhenTheIconAlreadyShows() {
        var p = plan(wanting: "plastic-default")
        #expect(p.next(current: nil) == nil)
        var q = plan(wanting: "real-midnight")
        #expect(q.next(current: "AppIcon-real-midnight") == nil)
        #expect(q.inFlight == nil)
    }

    @Test func asksNothingBeforeASettingsRowOrWhileNotActive() {
        var none = plan()
        #expect(none.next(current: "AppIcon-real-paper") == nil, "signed out: the icon stays")
        var background = plan(wanting: "real-paper", active: false)
        #expect(background.next(current: nil) == nil)
        background.setActive(true)
        #expect(background.next(current: nil)?.alternateName == "AppIcon-real-paper")
    }

    @Test func oneRequestAtATimeThenTheLatestWish() {
        var p = plan(wanting: "real-paper")
        #expect(p.next(current: nil)?.alternateName == "AppIcon-real-paper")
        p.want("standard")
        #expect(p.next(current: nil) == nil, "in flight")
        p.finished(succeeded: true)
        #expect(p.next(current: "AppIcon-real-paper")?.alternateName == "AppIcon-standard")
        p.finished(succeeded: true)
        #expect(p.next(current: "AppIcon-standard") == nil)
    }

    @Test func aFailureWaitsForTheNextActivation() {
        var p = plan(wanting: "real-paper")
        #expect(p.next(current: nil) != nil)
        p.finished(succeeded: false)
        #expect(p.next(current: nil) == nil, "not retried in a loop")
        p.setActive(true)
        #expect(p.next(current: nil) == nil, "still active: no new activation")
        p.setActive(false)
        p.setActive(true)
        #expect(p.next(current: nil)?.alternateName == "AppIcon-real-paper", "tried again on activation")
    }

    @Test func aNewWishAfterAFailureIsTriedAtOnce() {
        var p = plan(wanting: "real-paper")
        _ = p.next(current: nil)
        p.finished(succeeded: false)
        p.want("plastic-mint")
        #expect(p.next(current: nil)?.alternateName == "AppIcon-plastic-mint")
    }

    @Test func finishingWithNothingInFlightChangesNothing() {
        var p = plan(wanting: "real-paper")
        p.finished(succeeded: false)
        #expect(p.failed == nil)
        #expect(p.next(current: nil) != nil)
    }
}
