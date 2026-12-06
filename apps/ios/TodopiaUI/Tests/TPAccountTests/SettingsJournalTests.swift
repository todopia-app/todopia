// Port of apps/android/feature/account/src/test/kotlin/com/todopia/feature/account/SettingsJournalTest.kt over the real
// `TPPlatform.Journal` in a temporary directory: the entries newest first, what Copy all puts on the pasteboard, Clear,
// and the About group's build line.
import Foundation
import TPCore
import TPPlatform
import Testing

@testable import TPAccount

private struct Boom: Error, CustomStringConvertible {
    let description: String
}

@MainActor
struct SettingsJournalTests {
    private let directory = FileManager.default.temporaryDirectory
        .appendingPathComponent("settings-journal-\(UUID().uuidString)", isDirectory: true)
    private let clock = FixedClock(Date(timeIntervalSince1970: 1_795_000_000))

    private func journal() -> Journal {
        Journal(
            directory: directory,
            build: { BuildInfo(version: "1.2.3", build: "45", configuration: "debug", device: "iPhone17,1", os: "iOS 27") },
            clock: clock
        )
    }

    /// The journal with a failure at 09:00 and a crash an hour later (newest is the crash).
    private func filled() -> Journal {
        let j = journal()
        j.report(area: "search.index", error: Boom(description: "pattern syntax"))
        clock.advance(by: 3600)
        j.recordDiagnostic(summary: "clipboard", detail: "stack line 1\nstack line 2")
        return j
    }

    private func cleanUp() { try? FileManager.default.removeItem(at: directory) }

    @Test func listsTheEntriesNewestFirstWithTheirKindAndTime() async {
        defer { cleanUp() }
        let model = JournalModel(journal: filled(), copyToPasteboard: { _ in })
        #expect(model.rows == nil, "nothing is read until the screen opens")
        await model.load()
        let rows = model.rows ?? []
        #expect(rows.count == 2)
        #expect(rows.map(\.isCrash) == [true, false], "newest first")
        #expect(rows[0].kind == "The app closed" && rows[0].summary == "clipboard")
        #expect(rows[1].kind == "Failed: search.index")
        #expect(rows[1].area == "search.index")
        #expect(rows[0].at == Date(timeIntervalSince1970: 1_795_003_600))
        #expect(rows[1].at == Date(timeIntervalSince1970: 1_795_000_000))
        #expect(rows[0].text.contains("stack line 2"), "the whole report is kept for its screen")
    }

    @Test func anEmptyJournalIsAnEmptyList() async {
        defer { cleanUp() }
        let model = JournalModel(journal: journal(), copyToPasteboard: { _ in })
        await model.load()
        #expect(model.rows == [])
    }

    @Test func copyAllPutsEveryReportOnThePasteboardNewestFirstApartByARule() async throws {
        defer { cleanUp() }
        var copied: [String] = []
        let model = JournalModel(journal: filled(), copyToPasteboard: { copied.append($0) })
        model.copyAll()
        #expect(copied.isEmpty && !model.copied, "nothing to copy before the entries are read")
        await model.load()
        model.copyAll()
        let text = try #require(copied.first)
        #expect(model.copied)
        let rows = try #require(model.rows)
        #expect(text == JournalRowData.copyText(rows))
        #expect(text.contains("\n----\n\n"))
        let crash = try #require(text.range(of: "stack line 2"))
        let failure = try #require(text.range(of: "pattern syntax"))
        #expect(crash.lowerBound < failure.lowerBound, "newest first")
        #expect(text.hasSuffix("\n") && !text.hasSuffix("\n\n"), "each report ends in one line break")
    }

    @Test func copyTextJoinsTrimmedReportsWithARule() {
        func row(_ id: String, _ text: String) -> JournalRowData {
            JournalRowData(id: id, at: nil, isCrash: false, area: nil, summary: "", text: text)
        }
        let text = JournalRowData.copyText([row("a", "one \n\n"), row("b", "two")])
        #expect(text == "one\n\n----\n\ntwo\n")
    }

    @Test func copyingOneEntryCopiesItsReportOnly() async throws {
        defer { cleanUp() }
        var copied: [String] = []
        let model = JournalModel(journal: filled(), copyToPasteboard: { copied.append($0) })
        await model.load()
        let row = try #require(model.rows?.last)
        model.copy(row)
        #expect(copied == [row.text])
        #expect(!model.copied, "Copy all's flag is its own")
    }

    @Test func clearEmptiesTheJournalAndTheListAndForgetsCopied() async {
        defer { cleanUp() }
        let j = filled()
        let model = JournalModel(journal: j, copyToPasteboard: { _ in })
        await model.load()
        model.copyAll()
        await model.clear()
        #expect(model.rows == [] && !model.copied)
        #expect(j.entries().isEmpty, "gone from the disk")
    }

    @Test func theTimeComesFromTheFileName() {
        #expect(JournalRowData.time(ofName: "1795000000000-0001-failure.txt") == Date(timeIntervalSince1970: 1_795_000_000))
        #expect(JournalRowData.time(ofName: "garbage.txt") == nil)
        #expect(JournalRowData.time(ofName: "17950000000xx-0001-failure.txt") == nil)
    }

    @Test func theJournalConformsToTheSettingsProtocolOffTheMainActor() async {
        defer { cleanUp() }
        let source: any SettingsJournal = filled()
        #expect(await source.entries().count == 2)
        await source.clear()
        #expect(await source.entries().isEmpty)
    }

    // MARK: About

    @Test func aboutShowsTheVersionAndTheBuild() {
        let about = SettingsAbout(
            build: BuildInfo(version: "1.2.3", build: "45", configuration: "release", device: "d", os: "o")
        )
        #expect(about.versionText == "1.2.3 (45)")
        #expect(about.privacyPolicy == nil && about.termsOfService == nil, "the shell configures the links")
    }
}
