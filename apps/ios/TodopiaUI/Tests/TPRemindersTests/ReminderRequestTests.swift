// The request as a value and as the system's: the deep link, the identifiers, the content and the calendar trigger, and
// what a pending or a delivered request reads back as.
import Foundation
import Testing
import TPProto
import TPCore
@preconcurrency import UserNotifications
@testable import TPReminders

struct ReminderTargetTests {
    @Test func theDeepLinkNamesTheTask() {
        #expect(ReminderTarget(taskId: "abc", occurrence: nil).url.absoluteString == "todopia://task/abc")
        #expect(ReminderTarget(taskId: "abc", occurrence: "2026-11-24").url.absoluteString == "todopia://task/abc?occ=2026-11-24")
    }

    @Test func aDeepLinkReadsBack() {
        for target in [ReminderTarget(taskId: "0192a3b4-0000-7000-8000-000000000001", occurrence: nil),
                       ReminderTarget(taskId: "t1", occurrence: "2026-11-24")] {
            #expect(ReminderTarget(url: target.url) == target)
        }
    }

    @Test func anEmptyOrMalformedOccurrenceReadsAsNone() {
        #expect(ReminderTarget(url: URL(string: "todopia://task/abc?occ=")!)?.occurrence == nil)
        #expect(ReminderTarget(url: URL(string: "todopia://task/abc?occ=tomorrow")!)?.occurrence == nil)
    }

    @Test func anotherURLIsNotATarget() {
        #expect(ReminderTarget(url: URL(string: "todopia://capture")!) == nil)
        #expect(ReminderTarget(url: URL(string: "https://todopia.app/task/abc")!) == nil)
        #expect(ReminderTarget(url: URL(string: "todopia://task/")!) == nil)
        #expect(ReminderTarget(url: URL(string: "todopia://task/a/b")!) == nil)
    }
}

struct ReminderRequestTests {
    /// An instant the system's clock has not reached (`nextTriggerDate()` answers only for those).
    private let farFuture = at("2046-03-05T09:00:00Z")

    private func sample(
        kind: ReminderRequest.Kind = .planned,
        occurrence: String? = "2026-11-24",
        at fire: Date = at("2026-11-24T09:00:00Z")
    ) -> ReminderRequest {
        let target = ReminderTarget(taskId: "t1", occurrence: occurrence)
        return ReminderRequest(
            id: kind == .planned ? "tp.reminder.t1.2026-11-24.1" : ReminderIds.snooze(target),
            kind: kind,
            fireAt: fire,
            title: "Call mum · 10:00 AM",
            subtitle: "Family",
            target: target
        )
    }

    @Test func identifiersAreOursAndSnoozesAreOnePerOccurrence() {
        #expect(ReminderIds.isOurs("tp.reminder.x"))
        #expect(ReminderIds.isOurs("tp.snooze.x.-"))
        #expect(!ReminderIds.isOurs("other.thing"))
        #expect(ReminderIds.snooze(ReminderTarget(taskId: "t1", occurrence: nil)) == "tp.snooze.t1.-")
        #expect(ReminderIds.snooze(ReminderTarget(taskId: "t1", occurrence: "2026-11-24")) == "tp.snooze.t1.2026-11-24")
    }

    @Test func aFireIsRoundedToTheSecondAndNeverEarly() {
        let whole = at("2026-11-24T09:00:00Z")
        #expect(ReminderIds.wholeSeconds(whole) == whole)
        // Noise below a millisecond is not a second.
        #expect(ReminderIds.wholeSeconds(whole.addingTimeInterval(0.0000003)) == whole)
        #expect(ReminderIds.wholeSeconds(whole.addingTimeInterval(-0.0000003)) == whole)
        #expect(ReminderIds.wholeSeconds(whole.addingTimeInterval(0.4)) == whole.addingTimeInterval(1))
    }

    @Test func aSnoozeIsTheSameContentUnderItsOwnIdentifier() {
        let snoozed = sample().snoozed(until: at("2026-11-24T09:10:00Z"))
        #expect(snoozed.kind == .snooze)
        #expect(snoozed.id == "tp.snooze.t1.2026-11-24")
        #expect(snoozed.fireAt == at("2026-11-24T09:10:00Z"))
        #expect(snoozed.title == "Call mum · 10:00 AM" && snoozed.subtitle == "Family" && snoozed.target == sample().target)
        // Snoozing the snooze replaces it.
        #expect(snoozed.snoozed(until: at("2026-11-24T09:20:00Z")).id == snoozed.id)
    }

    @Test func theSystemsRequestCarriesTheContentTheLinkTheThreadAndTheCategory() {
        let un = sample().unRequest()
        #expect(un.identifier == "tp.reminder.t1.2026-11-24.1")
        let c = un.content
        #expect(c.title == "Call mum · 10:00 AM")
        #expect(c.subtitle == "Family")
        #expect(c.body.isEmpty)
        #expect(c.threadIdentifier == "tp.task.t1")
        #expect(c.categoryIdentifier == ReminderCategory.identifier)
        #expect(c.userInfo["task"] as? String == "t1")
        #expect(c.userInfo["occ"] as? String == "2026-11-24")
        #expect(c.userInfo["url"] as? String == "todopia://task/t1?occ=2026-11-24")
        #expect(c.sound == .default)
        // Time Sensitive needs an entitlement and breaks through a Focus: not asked for.
        #expect(c.interruptionLevel == .active)
        #expect(c.badge == nil)
    }

    @Test func theAnchorDayTravelsInTheNotificationAndReadsBackButNotInTheLink() {
        let target = ReminderTarget(taskId: "t1", occurrence: nil, anchor: "2026-11-24")
        let r = ReminderRequest(id: "tp.reminder.t1.2026-11-24.1", kind: .planned, fireAt: at("2026-11-24T09:00:00Z"),
                                title: "x", subtitle: nil, target: target)
        let c = r.unRequest().content
        #expect(c.userInfo["anchor"] as? String == "2026-11-24")
        #expect(c.userInfo["url"] as? String == "todopia://task/t1")
        #expect(ReminderRequest(un: r.unRequest())?.target == target)
        #expect(sample().unRequest().content.userInfo["anchor"] == nil)
    }

    @Test func aTargetIsOpenWhileItsOccurrenceIsAnOpenOneOfItsTask() {
        var series = PbTask()
        series.id = "s"
        series.status = .todo
        series.scheduleKind = .allDay
        series.startDate = "2026-11-24"
        series.endDate = "2026-11-24"
        series.rrule = "FREQ=DAILY"
        series.repeatMode = .completion
        var plain = PbTask()
        plain.id = "p"
        plain.status = .todo
        let all = ["s": series, "p": plain]
        #expect(ReminderTarget(taskId: "s", occurrence: nil, anchor: "2026-11-24").isOpen(in: all))
        // Completed: a completion-mode series moves on to its next day and stays a to-do.
        #expect(!ReminderTarget(taskId: "s", occurrence: nil, anchor: "2026-11-23").isOpen(in: all))
        #expect(ReminderTarget(taskId: "p", occurrence: nil).isOpen(in: all))
        #expect(!ReminderTarget(taskId: "gone", occurrence: nil).isOpen(in: all))
        plain.status = .done
        #expect(!ReminderTarget(taskId: "p", occurrence: nil).isOpen(in: ["p": plain]))
    }

    @Test func aTaskWithoutAnOccurrenceHasNoOccInItsLink() {
        let c = sample(occurrence: nil).unRequest().content
        #expect(c.userInfo["occ"] == nil)
        #expect(c.userInfo["url"] as? String == "todopia://task/t1")
    }

    @Test func noSubtitleLeavesItEmpty() {
        let r = ReminderRequest(id: "tp.reminder.t1.d.1", kind: .planned, fireAt: at("2026-11-24T09:00:00Z"),
                                title: "x", subtitle: nil, target: ReminderTarget(taskId: "t1", occurrence: nil))
        #expect(r.unRequest().content.subtitle.isEmpty)
        #expect(ReminderRequest(un: r.unRequest())?.subtitle == nil)
    }

    @Test func aPendingRequestReadsBackEqual() {
        for request in [sample(), sample(occurrence: nil), sample(kind: .snooze)] {
            #expect(ReminderRequest(un: request.unRequest()) == request)
        }
    }

    @Test func theTriggerIsOneOffAndNamesTheInstantInUTC() throws {
        let un = sample(at: farFuture).unRequest()
        let trigger = try #require(un.trigger as? UNCalendarNotificationTrigger)
        #expect(!trigger.repeats)
        #expect(trigger.dateComponents.timeZone == TimeZone.gmt)
        #expect(trigger.nextTriggerDate() == farFuture)
    }

    @Test func theTriggerIsTheSameInstantWhateverZoneTheDeviceIsIn() throws {
        let saved = NSTimeZone.default
        defer { NSTimeZone.default = saved }
        for name in ["Asia/Tokyo", "America/Los_Angeles", "Pacific/Chatham"] {
            NSTimeZone.default = zone(name)
            let trigger = try #require(sample(at: farFuture).unRequest().trigger as? UNCalendarNotificationTrigger)
            #expect(trigger.nextTriggerDate() == farFuture, "\(name)")
        }
    }

    @Test func theCategoryOffersCompleteAndSnoozeWithoutOpeningTheAppOrAskingToUnlock() {
        let category = ReminderCategory.make()
        #expect(category.identifier == ReminderCategory.identifier)
        #expect(category.actions.map(\.identifier) == [ReminderCategory.complete, ReminderCategory.snooze])
        #expect(category.actions.map(\.title) == ["Complete", "Snooze 10 min"])
        // Not .authenticationRequired, not .foreground: both run in the background from the lock screen.
        #expect(category.actions.allSatisfy { $0.options.isEmpty })
        // Previews off: the placeholder shows, and the title and subtitle stay hidden.
        #expect(!category.hiddenPreviewsBodyPlaceholder.isEmpty)
        #expect(!category.options.contains(.hiddenPreviewsShowTitle))
        #expect(!category.options.contains(.hiddenPreviewsShowSubtitle))
    }

    @Test func theRequestNamesItsSceneTarget() {
        #expect(sample().unRequest().content.targetContentIdentifier == "todopia://task/t1?occ=2026-11-24")
    }

    @Test func aRequestThatIsNotOursOrHasNoTaskReadsAsNil() {
        let content = UNMutableNotificationContent()
        content.userInfo = ["task": "t1"]
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 60, repeats: false)
        #expect(ReminderRequest(un: UNNotificationRequest(identifier: "other.id", content: content, trigger: trigger)) == nil)
        let noTask = UNMutableNotificationContent()
        #expect(ReminderRequest(un: UNNotificationRequest(identifier: "tp.reminder.x", content: noTask, trigger: trigger)) == nil)
    }

    @Test func aRequestWhoseInstantHasPassedReadsBackLikeAnyOther() {
        // A delivered notification's request (the delegate reads it) has a trigger in the past: `nextTriggerDate()` has
        // nothing sensible to say about it, the components do.
        let long = ReminderRequest(id: "tp.reminder.t1.2020-01-01.1", kind: .planned, fireAt: at("2020-01-01T00:00:00Z"),
                                   title: "x", subtitle: nil, target: ReminderTarget(taskId: "t1", occurrence: nil))
        #expect(ReminderRequest(un: long.unRequest()) == long)
    }

    @Test func aTriggerThatIsNotOursReadsAsNil() {
        let content = UNMutableNotificationContent()
        content.userInfo = ["task": "t1"]
        var c = DateComponents()
        c.hour = 9
        let daily = UNCalendarNotificationTrigger(dateMatching: c, repeats: true)
        #expect(ReminderRequest(un: UNNotificationRequest(identifier: "tp.reminder.x", content: content, trigger: daily)) == nil)
        let interval = UNTimeIntervalNotificationTrigger(timeInterval: 60, repeats: false)
        #expect(ReminderRequest(un: UNNotificationRequest(identifier: "tp.reminder.x", content: content, trigger: interval)) == nil)
    }

    @Test func theActionsAreReadFromTheSystemsIdentifiers() {
        #expect(ReminderAction(identifier: UNNotificationDefaultActionIdentifier) == .open)
        #expect(ReminderAction(identifier: ReminderCategory.complete) == .complete)
        #expect(ReminderAction(identifier: ReminderCategory.snooze) == .snooze)
        #expect(ReminderAction(identifier: UNNotificationDismissActionIdentifier) == nil)
        #expect(ReminderAction(identifier: "something.else") == nil)
    }
}
