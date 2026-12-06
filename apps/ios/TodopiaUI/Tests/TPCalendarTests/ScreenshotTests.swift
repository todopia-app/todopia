// Renders the grid with the demo week into PNGs for a look by eye. Writes only when `TP_CALENDAR_SNAPSHOT_DIR` is set
// (`TEST_RUNNER_TP_CALENDAR_SNAPSHOT_DIR=… xcodebuild test …`); otherwise it only checks that a render has pixels.
// Images are never committed.
import Foundation
import Testing
import TPCore
import TPDesign
import TPModel
import UIKit
@testable import TPCalendar

@MainActor
struct ScreenshotTests {
    func render(
        _ name: String, span: Int, size: CGSize, dark: Bool = false, lift: String? = nil, style: CalendarStyle = .standard,
        night: Night? = nil, nightOpen: Bool = false
    ) throws -> UIImage {
        let window = UIWindow(frame: CGRect(origin: .zero, size: size))
        window.overrideUserInterfaceStyle = dark ? .dark : .light
        var snapshot = CalendarDemo.snapshot()
        if let night { snapshot.prefs.night = night }
        let grid = CalendarGridView(
            snapshot: snapshot, style: style, viewState: CalendarViewState(span: span, scrollMinute: night == nil ? 8 * 60 + 30 : 0)
        )
        grid.coverImage = { _ in CalendarDemoHost.photo }
        grid.frame = window.bounds
        window.addSubview(grid)
        window.isHidden = false
        grid.layoutIfNeeded()
        grid.show(day: TPCalendar.weekStartDay(CalendarDemo.today, 1), animated: false)
        if let lift {
            grid.lifted = lift
            grid.placeOverlays()
        }
        if nightOpen {
            // The unfold's mask is an animation `render(in:)` would freeze over the night: none in a still picture.
            UIView.setAnimationsEnabled(false)
            grid.setNightOpen(true)
            UIView.setAnimationsEnabled(true)
        }
        grid.layoutIfNeeded()
        let format = UIGraphicsImageRendererFormat()
        format.scale = 3
        let image = UIGraphicsImageRenderer(size: size, format: format).image { ctx in
            window.layer.render(in: ctx.cgContext)
        }
        if let dir = ProcessInfo.processInfo.environment["TP_CALENDAR_SNAPSHOT_DIR"] {
            let url = URL(fileURLWithPath: dir).appendingPathComponent("calendar-\(name).png")
            try #require(image.pngData()).write(to: url)
        }
        window.isHidden = true
        return image
    }

    @Test func theDemoWeekRendersInEveryView() throws {
        let phone = CGSize(width: 393, height: 760)
        for (name, span, dark) in [("day", 1, false), ("3days", 3, false), ("3days-dark", 3, true)] {
            let image = try render(name, span: span, size: phone, dark: dark, lift: span == 3 ? "lunch" : nil)
            #expect(image.size == phone)
        }
        _ = try render("week-landscape", span: 7, size: CGSize(width: 852, height: 393))
        // Neon (round 14): the lit cards and the clear cover.
        _ = try render("3days-neon", span: 3, size: phone, dark: true, style: CalendarStyle(theme: .neon))
        // Hide the night (spec 2026-11-30): the collapsed strip with its chips, and the open night with its handles.
        let night = Night(hidden: true, start: 60, end: 8 * 60)
        _ = try render("3days-night", span: 3, size: phone, night: night)
        _ = try render("3days-night-open", span: 3, size: phone, night: night, nightOpen: true)
        _ = try render("3days-night-dark", span: 3, size: phone, dark: true, night: Night(hidden: true, start: 23 * 60, end: 7 * 60))
    }
}
