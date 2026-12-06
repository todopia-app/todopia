// Port of apps/android/feature/editor/src/test/kotlin/com/todopia/feature/editor/schedule/ScheduleTextTest.kt, plus the
// pure parts of the panel's Kotlin (durations, reminder labels, the custom reminder form, the month grid's first day,
// the repeat anchor) and of the footer (the list picker's rows, the tag field's suggestions).
import Foundation
import Testing
import TPCore
@testable import TPEditor
import TPModel
import TPProto

private let names = DayNames(yesterday: "Yesterday", today: "Today", tomorrow: "Tomorrow", noDate: "No date")
private let today = day("2026-11-23")

private func text(_ s: Schedule, hour12: Bool = false, locale: Locale = UK) -> String {
    scheduleText(s, ZONE, today: today, hour12: hour12, locale, names)
}

struct ScheduleTextTests {
    @Test func noDate() { #expect(text(.none) == "No date") }

    @Test func aSingleDayNearTodayIsNamed() {
        #expect(text(.days("2026-11-23", "2026-11-23")) == "Today")
        #expect(text(.days("2026-11-24", "2026-11-24")) == "Tomorrow")
        #expect(text(.days("2026-11-22", "2026-11-22")) == "Yesterday")
        #expect(text(.days("2026-11-27", "2026-11-27")) == "Fri 27 Nov")
    }

    @Test func aRangeKeepsItsDatesAndNamesBothMonthsAcrossOne() {
        #expect(text(.days("2026-11-23", "2026-11-25")) == "23–25 Nov")
        #expect(text(.days("2026-11-30", "2026-12-02")) == "30 Nov–2 Dec")
    }

    @Test func aTimedSchedulePutsItsTimesAfterTheDay() {
        #expect(text(timed("2026-11-23", 600, 660)) == "Today · 10:00–11:00")
        #expect(text(timed("2026-11-24", 570, 615), hour12: true) == "Tomorrow · 9:30 AM–10:15 AM")
    }

    @Test func acrossDaysEachEndNamesItsOwnDay() {
        guard case let .timed(a) = timed("2026-11-23", 600, 660), case let .timed(b) = timed("2026-11-25", 600, 660) else {
            Issue.record("not timed")
            return
        }
        #expect(text(.at(a.startAt, b.endAt, ZONE.identifier)) == "Today 10:00 – Wed 25 Nov 11:00")
    }

    @Test func monthAndWeekdayNamesFollowTheLocale() {
        let ru = text(.days("2026-11-27", "2026-11-27"), locale: Locale(identifier: "ru"))
        #expect(ru.contains("27") && ru != text(.days("2026-11-27", "2026-11-27")))
    }

    // MARK: - Durations and reminders

    @Test func durationsReadAsHoursAndMinutes() {
        #expect(durationLabel(15) == "15 min")
        #expect(durationLabel(60) == "1 h")
        #expect(durationLabel(90) == "1 h 30 min")
    }

    @Test func remindersAreNamedRelativeToTheStart() {
        #expect(reminderLabel(.timed(beforeMin: 0), hour12: false) == "At start")
        #expect(reminderLabel(.timed(beforeMin: 90), hour12: false) == "1 h 30 min before")
        #expect(reminderLabel(.timed(beforeMin: 1440 * 2 + 180), hour12: false) == "2 days 3 h before")
        #expect(reminderLabel(.allDay(daysBefore: 0, minute: 540), hour12: false) == "On the day · 09:00")
        #expect(reminderLabel(.allDay(daysBefore: 1, minute: 540), hour12: false) == "The day before · 09:00")
        #expect(reminderLabel(.allDay(daysBefore: 14, minute: 1020), hour12: true) == "2 weeks before · 5:00 PM")
        #expect(reminderLabel(.allDay(daysBefore: 3, minute: 540), hour12: false) == "3 days before · 09:00")
    }

    @Test func theCustomFormSaysWhyItCannotAdd() {
        #expect(customForm(.timed, text: "", unit: .hours, minute: 540, present: []) == CustomForm(reminder: nil, problem: nil))
        #expect(customForm(.timed, text: "x", unit: .hours, minute: 540, present: []).problem == .whole)
        #expect(customForm(.timed, text: "-1", unit: .hours, minute: 540, present: []).problem == .whole)
        #expect(customForm(.timed, text: " 2 ", unit: .hours, minute: 540, present: []).reminder == .timed(beforeMin: 120))
        #expect(customForm(.timed, text: "29", unit: .days, minute: 540, present: []).problem == .atMost)
        #expect(customForm(.timed, text: "28", unit: .days, minute: 540, present: []).reminder == .timed(beforeMin: 40_320))
        #expect(customForm(.timed, text: "99999999999999999", unit: .days, minute: 540, present: []).problem != nil)
        #expect(customForm(.allDay, text: "3", unit: .hours, minute: 600, present: []).reminder
            == .allDay(daysBefore: 3, minute: 600))
        #expect(customForm(.allDay, text: "29", unit: .hours, minute: 600, present: []).problem == .atMost)
        #expect(customForm(.timed, text: "1", unit: .hours, minute: 0, present: ["b60"]).problem == .already)
    }

    // MARK: - The month grid

    @Test func theGridStartsOnTheWeekStart() {
        // November 2026 begins on a Sunday.
        #expect(isoOfEpochDay(gridStart(year: 2026, month: 11, weekStart: 1)) == "2026-10-26")
        #expect(isoOfEpochDay(gridStart(year: 2026, month: 11, weekStart: 7)) == "2026-11-01")
        #expect(isoOfEpochDay(gridStart(year: 2026, month: 11, weekStart: 6)) == "2026-10-31")
        // A month that begins on the week start shows it first.
        #expect(isoOfEpochDay(gridStart(year: 2026, month: 6, weekStart: 1)) == "2026-06-01")
    }

    @Test func monthsStepAcrossYears() {
        #expect(YearMonth(year: 2026, month: 12).plus(1) == YearMonth(year: 2027, month: 1))
        #expect(YearMonth(year: 2026, month: 1).plus(-1) == YearMonth(year: 2025, month: 12))
        #expect(YearMonth(year: 2026, month: 5).plus(-17) == YearMonth(year: 2024, month: 12))
        #expect(YearMonth(day: day("2026-11-23")).contains(day("2026-11-01")))
    }

    @Test func theRepeatAnchorIsTheStartOnItsOwnClock() {
        #expect(repeatStart(allDayTask("a", "2026-12-01"), today: today) == day("2026-12-01"))
        #expect(repeatStart(task("u"), today: today) == today)
        guard case let .timed(t) = timed("2026-11-30", 30, 90) else { return }
        let tokyo = task("t") {
            $0.scheduleKind = .timed
            $0.startAt = Instants.timestamp(of: t.startAt)
            $0.endAt = Instants.timestamp(of: t.endAt)
            $0.tz = "Asia/Tokyo"
        }
        // 00:30 in Berlin is 08:30 in Tokyo, the same day; the series' own zone decides.
        #expect(repeatStart(tokyo, today: today) == day("2026-11-30"))
    }

    // MARK: - The footer

    @Test func theListPickerListsTheInboxThenTheTreeWithDepths() {
        let reader = MapPlannerReader(
            lists: [
                INBOX: inbox(), WORK: work(),
                "x": { var l = work(); l.id = "x"; l.name = "Sub"; l.parentID = WORK; return l }(),
            ],
            tasks: [:], tags: [:], taskTags: [:], settings: nil
        )
        let rows = flattenLists(reader)
        #expect(rows.map(\.list.name) == ["Inbox", "Work", "Sub"])
        #expect(rows.map(\.depth) == [0, 0, 1])
    }

    @MainActor @Test func theTagFieldFiltersCreatesAndRefusesSpaces() throws {
        let link = try { () throws -> PbTaskTag in
            var k = PbTaskTag()
            k.id = try linkId(uid(1), uid(3))
            k.taskID = uid(1)
            k.tagID = uid(3)
            return k
        }()
        let reader = MapPlannerReader(
            lists: [INBOX: inbox()], tasks: [uid(1): task(uid(1))],
            tags: [uid(2): tag(uid(2), "home"), uid(3): tag(uid(3), "homework"), uid(4): tag(uid(4), "ho")],
            taskTags: [link.id: link], settings: nil
        )
        let q = tagQuery(reader, taskId: uid(1), text: "ho")
        #expect(q.error == nil)
        #expect(q.matches.map(\.name) == ["ho", "home"], "an exact name first; a tag the task carries is left out")
        #expect(q.create == nil, "a tag of that name exists")
        #expect(tagQuery(reader, taskId: uid(1), text: "errands").create == "errands")
        #expect(tagQuery(reader, taskId: uid(1), text: "two words").error == EditorStrings.tagSpaces)
        #expect(tagQuery(reader, taskId: uid(1), text: "two words").matches.isEmpty)
        #expect(tagQuery(reader, taskId: uid(1), text: String(repeating: "x", count: 65)).error == EditorStrings.tagTooLong)
    }
}
