import Foundation
import SwiftUI
import Testing
import TPCore
import TPShared
import UIKit
@testable import TPCapture

private func tempQueue() -> (LineQueue<CaptureEntry>, URL) {
    let directory = FileManager.default.temporaryDirectory
        .appendingPathComponent("tp-capture-\(UUID().uuidString)", isDirectory: true)
    return (LineQueue(directory: directory, name: "capture.queue"), directory)
}

struct CaptureTitleTests {
    @Test func trimsAndDropsNul() {
        #expect(CaptureTitle.clean("  Call mom \n") == "Call mom")
        #expect(CaptureTitle.clean("a\u{0}b") == "ab")
        #expect(CaptureTitle.clean(" \u{0} \t") == "")
    }

    @Test func capsAtTheServersCodePoints() {
        let long = String(repeating: "😀", count: CaptureTitle.maxCodePoints + 20)
        #expect(CaptureTitle.clean(long).unicodeScalars.count == CaptureTitle.maxCodePoints)
        #expect(CaptureTitle.clean(String(repeating: "a", count: 900)) == String(repeating: "a", count: 500))
        // A cut that ends on a space is trimmed again.
        let spaced = String(repeating: "a", count: 499) + " " + String(repeating: "b", count: 10)
        #expect(CaptureTitle.clean(spaced) == String(repeating: "a", count: 499))
        #expect(CaptureTitle.maxCodePoints == 500)
    }
}

@MainActor
struct CaptureModelTests {
    let fixed = Date(epochMillis: 1_800_000_000_000)

    @Test func returnSavesOneTrimmedEntryAndCloses() throws {
        let (queue, directory) = tempQueue()
        defer { try? FileManager.default.removeItem(at: directory) }
        let model = CaptureModel(queue: queue, now: { fixed })
        model.text = "  Buy milk  "
        #expect(model.submit())
        let entries = try queue.peek()
        #expect(entries.map(\.title) == ["Buy milk"])
        #expect(entries.first?.at == fixed.epochMillis)
        #expect(entries.first.map { Ids.isUuid($0.id) } == true)
        #expect(entries.first.flatMap { Ids.millisOfOrNil($0.id) } == fixed.epochMillis)
    }

    @Test func blankInputWritesNothingAndCloses() throws {
        let (queue, directory) = tempQueue()
        defer { try? FileManager.default.removeItem(at: directory) }
        let model = CaptureModel(queue: queue)
        model.text = "   "
        #expect(model.save() == .empty)
        #expect(model.submit())
        #expect(try queue.peek().isEmpty)
    }

    @Test func plusSavesClearsAndStays() throws {
        let (queue, directory) = tempQueue()
        defer { try? FileManager.default.removeItem(at: directory) }
        let model = CaptureModel(queue: queue)
        model.text = "First"
        model.addAnother()
        #expect(model.text.isEmpty)
        #expect(model.status == .saved)
        model.text = "Second"
        model.addAnother()
        model.addAnother() // empty: nothing
        #expect(try queue.peek().map(\.title) == ["First", "Second"])
        #expect(model.savedCount == 2)
        // Distinct ids, so the drain creates two tasks.
        #expect(Set(try queue.peek().map(\.id)).count == 2)
    }

    @Test func aLongTitleIsCapped() throws {
        let (queue, directory) = tempQueue()
        defer { try? FileManager.default.removeItem(at: directory) }
        let model = CaptureModel(queue: queue)
        model.text = String(repeating: "x", count: 2000)
        _ = model.save()
        #expect(try queue.peek().first?.title.count == CaptureTitle.maxCodePoints)
    }

    @Test func aFailedWriteKeepsTheTextAndSaysSo() {
        // A directory under a file cannot be created: the append throws.
        let blocked = LineQueue<CaptureEntry>(directory: URL(fileURLWithPath: "/dev/null/capture"), name: "capture.queue")
        let model = CaptureModel(queue: blocked)
        model.text = "Keep me"
        #expect(model.submit() == false)
        #expect(model.text == "Keep me")
        #expect(model.status == .failed)
        model.addAnother()
        #expect(model.text == "Keep me")
        #expect(model.close() == false)
    }

    @Test func noContainerFailsToo() {
        let model = CaptureModel(queue: nil)
        model.text = "x"
        #expect(model.save() == .failed)
        #expect(model.status == .failed)
    }

    @Test func theScreenRenders() throws {
        let (queue, directory) = tempQueue()
        defer { try? FileManager.default.removeItem(at: directory) }
        let model = CaptureModel(queue: queue)
        model.text = "Call the plumber"
        let renderer = ImageRenderer(content: CaptureView(model: model, onClose: {}).frame(width: 390, height: 300))
        renderer.scale = 2
        let image = try #require(renderer.uiImage)
        #expect(image.size.width == 390)
        if let directory = ProcessInfo.processInfo.environment["TP_WIDGET_RENDER_DIR"], !directory.isEmpty {
            try image.pngData()?.write(to: URL(fileURLWithPath: directory).appendingPathComponent("widget-capture.png"))
        }
    }
}

struct CaptureDrainTests {
    private func entry(_ title: String, at: Int64) -> CaptureEntry {
        CaptureEntry(id: Ids.uuidv7(nowMs: at), at: at, title: title)
    }

    @Test func deliversInOrderAndEmptiesTheQueue() throws {
        let (queue, directory) = tempQueue()
        defer { try? FileManager.default.removeItem(at: directory) }
        for (index, title) in ["one", "two", "three"].enumerated() { try queue.append(entry(title, at: Int64(index + 1))) }
        var seen: [String] = []
        let result = try CaptureDrain.drain(queue) { seen.append($0.title); return true }
        #expect(seen == ["one", "two", "three"])
        #expect(result == CaptureDrain.Result(delivered: 3, skipped: 0, pending: false))
        #expect(try queue.peek().isEmpty)
    }

    @Test func aRefusalKeepsTheEntriesForTheNextDrain() throws {
        let (queue, directory) = tempQueue()
        defer { try? FileManager.default.removeItem(at: directory) }
        try queue.append(entry("one", at: 1))
        try queue.append(entry("two", at: 2))
        var created = Set<String>()
        let refused = try CaptureDrain.drain(queue) { entry in
            guard entry.title == "one" else { return false } // the store went away mid-batch
            created.insert(entry.id)
            return true
        }
        #expect(refused.pending)
        #expect(try queue.peek().map(\.title) == ["one", "two"])
        // The next drain delivers both again; "one" is the same id, so the sink creates it once.
        let again = try CaptureDrain.drain(queue) { created.insert($0.id); return true }
        #expect(again.delivered == 2 && !again.pending)
        #expect(created.count == 2)
    }

    @Test func badEntriesAreDroppedAndCounted() throws {
        let (queue, directory) = tempQueue()
        defer { try? FileManager.default.removeItem(at: directory) }
        try queue.append(CaptureEntry(id: "not-a-uuid", at: 1, title: "x"))
        try queue.append(entry("   ", at: 2))
        try queue.append(entry("  padded  ", at: 3))
        var titles: [String] = []
        let result = try CaptureDrain.drain(queue) { titles.append($0.title); return true }
        #expect(titles == ["padded"])
        #expect(result.skipped == 2)
        #expect(result.delivered == 1)
    }

    @Test func anEmptyQueueDeliversNothing() throws {
        let (queue, directory) = tempQueue()
        defer { try? FileManager.default.removeItem(at: directory) }
        let result = try CaptureDrain.drain(queue) { _ in true }
        #expect(result == CaptureDrain.Result(delivered: 0, skipped: 0, pending: false))
    }
}
