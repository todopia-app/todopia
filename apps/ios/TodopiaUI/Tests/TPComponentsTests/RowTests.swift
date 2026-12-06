// Port of apps/android/components/src/test/kotlin/com/todopia/components/ScheduleTextTest.kt, with the pure parts of
// TaskRowTest.kt / ListRowTest.kt (indent, Title case, the subtask ring, the matched words, covers) at their functions.
import Foundation
import Testing
@testable import TPComponents
import TPCore
import TPDesign
import TPModel
import TPProto

private func day(_ iso: String, _ name: DayName = .date) -> LabelDay {
    LabelDay(date: epochDayOfIso(iso) ?? 0, name: name)
}

struct ScheduleTextTests {
    let words = ScheduleWords(noDate: "No date", yesterday: "Yesterday", today: "Today", tomorrow: "Tomorrow")
    let en = Locale(identifier: "en_US")

    func text(_ label: ScheduleLabel?, hour12: Bool = false) -> String {
        formatSchedule(label, words, hour12: hour12, locale: en)
    }

    @Test func noScheduleSaysNoDate() {
        #expect(text(nil) == "No date")
    }

    @Test func aSingleDayNearTodayIsNamed() {
        #expect(text(ScheduleLabel(from: day("2026-11-16", .today), to: day("2026-11-16", .today), times: nil)) == "Today")
        #expect(text(ScheduleLabel(from: day("2026-11-17", .tomorrow), to: day("2026-11-17", .tomorrow), times: nil)) == "Tomorrow")
        #expect(text(ScheduleLabel(from: day("2026-11-15", .yesterday), to: day("2026-11-15", .yesterday), times: nil))
            == "Yesterday")
    }

    @Test func aSingleFarDayKeepsItsDate() {
        #expect(text(ScheduleLabel(from: day("2026-11-16"), to: day("2026-11-16"), times: nil)) == "Mon 16 Nov")
    }

    @Test func aRangeWithinAMonthSharesTheMonth() {
        #expect(text(ScheduleLabel(from: day("2026-11-16"), to: day("2026-11-18"), times: nil)) == "16–18 Nov")
    }

    @Test func aRangeAcrossMonthsNamesBoth() {
        #expect(text(ScheduleLabel(from: day("2026-11-30"), to: day("2026-12-02"), times: nil)) == "30 Nov–2 Dec")
    }

    @Test func aTimedDayPutsItsTimesAfterTheDay() {
        let label = ScheduleLabel(
            from: day("2026-11-16", .today), to: day("2026-11-16", .today), times: LabelTimes(startMinute: 600, endMinute: 660)
        )
        #expect(text(label) == "Today · 10:00–11:00")
        #expect(text(label, hour12: true) == "Today · 10:00 AM–11:00 AM")
    }

    @Test func aTimedRangeNamesEachEndWithItsTime() {
        let label = ScheduleLabel(
            from: day("2026-11-16"), to: day("2026-11-18"), times: LabelTimes(startMinute: 600, endMinute: 660)
        )
        #expect(text(label) == "Mon 16 Nov 10:00 – Wed 18 Nov 11:00")
    }
}

struct RowTextTests {
    @Test func titleCaseChangesEachWordsFirstLetterOnly() {
        #expect(displayTitle("buy oat milk", titleCase: true) == "Buy Oat Milk")
        #expect(displayTitle("call mUM  at 5pm", titleCase: true) == "Call MUM  At 5pm")
        #expect(displayTitle("buy oat milk", titleCase: false) == "buy oat milk")
        #expect(displayTitle("", titleCase: true) == "")
    }

    @Test func theMatchedRangesAreEmphasisedAndTheTextIsUnchanged() {
        let s = marked("buy milk now", [MatchRange(4, 8)])
        #expect(String(s.characters) == "buy milk now")
        let strong = s.runs.filter { $0.inlinePresentationIntent == .stronglyEmphasized }
        #expect(strong.count == 1)
        #expect(strong.first.map { String(s[$0.range].characters) } == "milk")
        #expect(marked("plain", []).runs.allSatisfy { $0.inlinePresentationIntent == nil })
    }

    @Test func rangesAreUTF16UnitsAndABrokenOneIsSkipped() {
        // "é" is one unit, "👍" two: "milk" starts at unit 5.
        let s = marked("é👍 milk", [MatchRange(4, 8), MatchRange(2, 1), MatchRange(6, 40)])
        let strong = s.runs.filter { $0.inlinePresentationIntent == .stronglyEmphasized }
        #expect(strong.map { String(s[$0.range].characters) } == ["milk"])
    }

    @Test func theSubtaskRingCountsWorkOnly() {
        func sub(_ id: String, _ status: PbTaskStatus, deleted: Bool = false) -> PbTask {
            var t = PbTask()
            t.id = id
            t.listID = "l"
            t.parentTaskID = "p"
            t.sortKey = id
            t.status = status
            if deleted { t.deletedAt = Instants.timestamp(of: Date(timeIntervalSince1970: 0)) }
            return t
        }
        var parent = PbTask()
        parent.id = "p"
        parent.listID = "l"
        let r = MapPlannerReader(tasks: Dictionary(uniqueKeysWithValues: [
            parent, sub("a", .done), sub("b", .todo), sub("c", .note), sub("d", .wontDo), sub("e", .done, deleted: true),
        ].map { ($0.id, $0) }))
        #expect(subtaskProgress(r, "p") == SubtaskProgress(done: 1, total: 2))
        #expect(subtaskProgress(r, "a") == nil)
    }

    @Test func thePriorityToneAndTheMarks() {
        #expect(priorityTone(3) == .high)
        #expect(priorityTone(2) == .medium)
        #expect(priorityTone(1) == .low)
        #expect(priorityTone(0) == .none)
        #expect(priorityTone(9) == .none)
        #expect(hasAttachments("See [it](att:0193)"))
        #expect(!hasAttachments("See [it](https://x)"))
    }
}

struct TreeIndentTests {
    @Test func theIndentGrowsByLevelThenStopsOnATouchScreen() {
        #expect(TreeIndent.list(2) - TreeIndent.list(1) == TreeIndent.step)
        #expect(TreeIndent.offset(levels: TreeIndent.wideLevels + 1) - TreeIndent.offset(levels: TreeIndent.wideLevels)
            == TreeIndent.deepStep)
        #expect(TreeIndent.list(TreeIndent.coarseLevels) == TreeIndent.list(10))
        #expect(TreeIndent.task(TreeIndent.coarseLevels + 1) == TreeIndent.task(10))
    }

    @Test func aListsTasksStartUnderItsName() {
        // A list's tasks (its depth + 1) sit to the right of the list's chevron and dot.
        #expect(TreeIndent.task(2) > TreeIndent.list(1) + TreeIndent.chevronWidth + TreeIndent.dotSize)
        #expect(TreeIndent.task(3) - TreeIndent.task(2) == TreeIndent.step)
        #expect(TreeIndent.taskLead(1) >= 0)
    }
}

struct CoverTests {
    @Test func aColourIsTheWebsHexOrTransparent() {
        #expect(coverColor("#ff0000") == RGBA(0xFFFF_0000))
        #expect(coverColor("#f00") == RGBA(0xFFFF_0000))
        #expect(coverColor("#ff000080") == RGBA(0x80FF_0000))
        #expect(coverColor("red") == RGBA(0))
        #expect(coverColor("#ff00g0") == RGBA(0))
        #expect(coverColor("") == RGBA(0))
    }

    @Test func anUnsplashCoverHasARenditionAndAClampedFocus() {
        var c = PbTaskCover()
        c.source = .unsplash
        c.ref = "https://images.unsplash.com/photo-1?ixid=abc"
        c.color = "#102030"
        c.focusX = 140
        c.focusY = 30
        let photo = coverPhoto(c, .card)
        #expect(photo?.url == "https://images.unsplash.com/photo-1?ixid=abc&w=480&q=60&auto=format")
        #expect(photo?.focusX == 100)
        #expect(photo?.focusY == 30)
        #expect(photo?.ref == c.ref)
        #expect(coverPhoto(nil, .card) == nil)
        #expect(RowCoverLook(.thumbnail) == .thumbnail)
        #expect(RowCoverLook(.photo) == .photo)
    }
}

@MainActor
struct RowModelTests {
    @Test func whatVoiceOverSaysOfATaskRow() {
        let m = TaskRowModel(
            id: "t", title: "Write the report", done: false, priority: 2, expanded: true, repeats: true,
            subtasks: SubtaskProgress(done: 1, total: 3), schedule: "Today"
        )
        #expect(m.name == "Write the report")
        #expect(m.accessibilityValue == "Today, Repeats, 1 of 3 subtasks done, Expanded")
        #expect(TaskRowModel(id: "u", title: "").name == "Untitled task")
        #expect(TaskRowModel(id: "w", title: "x", wontDo: true).accessibilityValue == "Won't do")
        #expect(TaskRowModel(id: "w", title: "x", wontDo: true).closed)
    }

    @Test func equalModelsAreTheSameRow() {
        let a = TaskRowModel(id: "t", title: "A")
        var b = a
        let noop = TaskRowActions(open: {}, toggle: {})
        #expect(TaskRow(a, actions: noop) == TaskRow(b, actions: TaskRowActions(open: {}, toggle: {})))
        b.title = "B"
        #expect(TaskRow(a, actions: noop) != TaskRow(b, actions: noop))
        let l = ListRowModel(id: "l", name: "", count: 0, hue: .blue, depth: 1, collapsed: false)
        #expect(l.shownName == "Untitled list")
        #expect(ListRow(l, toggle: {}) == ListRow(l, toggle: {}))
        #expect(ListRow(l, toggle: {}, addTask: {}) != ListRow(l, toggle: {}))
    }
}

@MainActor
struct CoverImagesTests {
    struct Boom: Error {}

    @Test func aPhotoLoadsOnceHoweverManyAskAndAFailureIsNil() async {
        let calls = Counter()
        let png = UIImageTestData.onePixelPNG
        let images = CoverImages(fetch: { url in
            await calls.bump()
            if url.absoluteString.contains("bad") { throw Boom() }
            return png
        })
        async let a = images.load("https://x/1")
        async let b = images.load("https://x/1")
        let (first, second) = await (a, b)
        #expect(first != nil && second != nil)
        #expect(await calls.value == 1)
        #expect(images.cached("https://x/1") != nil)
        #expect(await images.load("https://x/bad") == nil)
    }
}

struct CoverFaultTests {
    @Test func beingOfflineOrCancelledIsNoFaultAndABrokenResponseIs() {
        for code in [URLError.Code.notConnectedToInternet, .networkConnectionLost, .timedOut, .cancelled, .cannotFindHost,
                     .cannotConnectToHost, .dnsLookupFailed, .dataNotAllowed] {
            #expect(!CoverImages.isReported(URLError(code)), "\(code)")
        }
        #expect(!CoverImages.isReported(CancellationError()))
        #expect(CoverImages.isReported(URLError(.badServerResponse)))
        #expect(CoverImages.isReported(URLError(.cannotDecodeContentData)))
        #expect(CoverImages.isReported(CoverImagesTests.Boom()))
    }
}

actor Counter {
    private(set) var value = 0
    func bump() { value += 1 }
}

enum UIImageTestData {
    /// A 1 x 1 PNG.
    static let onePixelPNG = Data(base64Encoded:
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==") ?? Data()
}
