import Foundation
import Testing
import TPCore
@testable import TPPlatform

private struct Boom: Error {}

struct JournalTests {
    private func journal(_ clock: FixedClock) -> (Journal, URL) {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("tp-journal-\(UUID().uuidString)")
        let build = BuildInfo(version: "1.0.0", build: "7", configuration: "debug", device: "iPhone", os: "iOS 27.2")
        return (Journal(directory: dir, build: { build }, clock: clock), dir)
    }

    @Test func aFailureIsOneEntryNewestFirst() {
        let clock = FixedClock(Date(timeIntervalSince1970: 1_800_000_000))
        let (j, _) = journal(clock)
        j.report(area: "search.index", error: Boom())
        clock.advance(by: 1)
        j.recordDiagnostic(summary: "EXC_BAD_ACCESS", detail: "{}")
        let entries = j.entries()
        #expect(entries.count == 2)
        #expect(entries[0].crash && entries[0].summary == "EXC_BAD_ACCESS" && entries[0].area == nil)
        #expect(!entries[1].crash && entries[1].area == "search.index" && entries[1].summary == "Boom")
        #expect(entries[1].text.contains("version: 1.0.0 (7) debug"))
    }

    @Test func rotationKeepsTheNewestFifty() {
        let clock = FixedClock(Date(timeIntervalSince1970: 1_800_000_000))
        let (j, _) = journal(clock)
        for i in 0..<60 {
            clock.advance(by: 1)
            j.report(area: "a\(i)", error: Boom())
        }
        let entries = j.entries()
        #expect(entries.count == Journal.maxEntries)
        #expect(entries.first?.area == "a59")
        j.clear()
        #expect(j.entries().isEmpty)
    }
}

struct AppConfigTests {
    @Test func releaseServerGivesTheHttpsRedirect() {
        let c = AppConfig.current(info: ["TPServerURL": "https://todopia.app", "TPAppGroup": "group.x"], arguments: [])
        #expect(c.serverURL.absoluteString == "https://todopia.app")
        #expect(c.oauthRedirect.absoluteString == "https://todopia.app/api/auth/oauth/native")
        #expect(c.appGroup == "group.x")
        #expect(!c.uiTest)
    }

    @Test func developmentDefaultsAndTheUITestFlag() {
        let c = AppConfig.current(info: [:], arguments: ["app", "-tp-ui-test"])
        #expect(c.serverURL.absoluteString == "http://127.0.0.1:8180")
        #expect(c.oauthRedirect.absoluteString == "com.todopia.app:/oauth")
        #expect(c.uiTest)
    }

    @Test func aNonHttpServerIsRefused() {
        let c = AppConfig.current(info: ["TPServerURL": "file:///etc"], arguments: [])
        #expect(c.serverURL.scheme == "http")
    }
}
