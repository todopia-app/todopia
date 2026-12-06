import Foundation
import SwiftUI
import Testing
import TPDesign
import TPShared
import UIKit
import WidgetKit
@testable import TPWidgetsUI

/// Every widget family drawn from the sample snapshot, in a light and a dark theme, through `ImageRenderer`: the views
/// build and render at their sizes, and differ by theme. The PNGs go to `TP_WIDGET_RENDER_DIR` when it is set (pass
/// `TEST_RUNNER_TP_WIDGET_RENDER_DIR=<dir>` to xcodebuild) for a person to look at; they are never committed.
@MainActor
struct WidgetRenderTests {
    /// iPhone 17's widget sizes (an iPad's for the extra large).
    static let small = CGSize(width: 170, height: 170)
    static let medium = CGSize(width: 364, height: 170)
    static let large = CGSize(width: 364, height: 382)
    static let extraLarge = CGSize(width: 715, height: 330)

    enum Look: String, CaseIterable {
        case light, dark

        var scheme: ColorScheme { self == .dark ? .dark : .light }
    }

    static let snapshot = WidgetSnapshot.preview(now: Fixture.now, zone: Fixture.zone, light: .light, dark: .dark)

    @Test(arguments: Look.allCases)
    func calendarFamilies(_ look: Look) throws {
        for (name, size) in [("medium", Self.medium), ("large", Self.large), ("extralarge", Self.extraLarge)] {
            let entry = CalendarEntry(
                date: Fixture.now, data: .ready(Self.snapshot), dayOption: 0, offset: 0, family: "systemMedium",
                size: size
            )
            try render("calendar-\(name)-\(look)", size: size, look: look, margins: 0) {
                CalendarWidgetView(entry: entry)
            }
        }
        // Paged a day on: Today shows in the header, the now line goes.
        let paged = CalendarEntry(
            date: Fixture.now, data: .ready(Self.snapshot), dayOption: 3, offset: 1, family: "systemLarge",
            size: Self.large
        )
        try render("calendar-large-paged-\(look)", size: Self.large, look: look, margins: 0) {
            CalendarWidgetView(entry: paged)
        }
    }

    @Test(arguments: [ThemeID.paper, .blossom, .nordic, .midnight, .christmas, .oled])
    func calendarInThemes(_ theme: ThemeID) throws {
        let snapshot = WidgetSnapshot.preview(now: Fixture.now, zone: Fixture.zone, light: theme, dark: theme, hour12: true)
        let entry = CalendarEntry(
            date: Fixture.now, data: .ready(snapshot), dayOption: 0, offset: 0, family: "systemLarge", size: Self.large
        )
        let look: Look = theme.scheme == .dark ? .dark : .light
        try render("calendar-large-\(theme.id)", size: Self.large, look: look, margins: 0, source: snapshot) {
            CalendarWidgetView(entry: entry)
        }
    }

    @Test(arguments: Look.allCases)
    func agendaFamilies(_ look: Look) throws {
        for (name, size, agenda) in [
            ("small", Self.small, AgendaSize.small), ("medium", Self.medium, .medium), ("large", Self.large, .large),
        ] {
            let entry = AgendaEntry(date: Fixture.now, data: .ready(Self.snapshot), size: agenda, displaySize: size)
            try render("agenda-\(name)-\(look)", size: size, look: look, margins: 16) {
                AgendaWidgetView(entry: entry)
            }
        }
        var empty = Self.snapshot
        empty.days[0] = Fixture.day(Fixture.today)
        let entry = AgendaEntry(date: Fixture.now, data: .ready(empty), size: .medium, displaySize: Self.medium)
        try render("agenda-medium-empty-\(look)", size: Self.medium, look: look, margins: 16) {
            AgendaWidgetView(entry: entry)
        }
    }

    @Test(arguments: Look.allCases)
    func quickAddAndNotices(_ look: Look) throws {
        let entry = QuickAddEntry(
            date: Fixture.now, lightTheme: Self.snapshot.lightTheme, darkTheme: Self.snapshot.darkTheme
        )
        try render("quickadd-small-\(look)", size: Self.small, look: look, margins: 16) {
            QuickAddView(entry: entry, family: .systemSmall)
        }
        try render("quickadd-rectangular-\(look)", size: CGSize(width: 172, height: 76), look: look, margins: 0) {
            QuickAddView(entry: entry, family: .accessoryRectangular)
        }
        try render("quickadd-circular-\(look)", size: CGSize(width: 76, height: 76), look: look, margins: 0) {
            QuickAddView(entry: entry, family: .accessoryCircular)
        }
        var signedOut = Self.snapshot
        signedOut.signedIn = false
        let calendar = CalendarEntry(
            date: Fixture.now, data: .signedOut(signedOut), dayOption: 0, offset: 0, family: "systemMedium",
            size: Self.medium
        )
        try render("calendar-signedout-\(look)", size: Self.medium, look: look, margins: 0) {
            CalendarWidgetView(entry: calendar)
        }
        let agenda = AgendaEntry(date: Fixture.now, data: .missing, size: .small, displaySize: Self.small)
        try render("agenda-missing-\(look)", size: Self.small, look: look, margins: 16) {
            AgendaWidgetView(entry: agenda)
        }
    }

    @Test func lightAndDarkDiffer() throws {
        let entry = CalendarEntry(
            date: Fixture.now, data: .ready(Self.snapshot), dayOption: 0, offset: 0, family: "systemMedium",
            size: Self.medium
        )
        let lightImage = image(size: Self.medium, look: .light, margins: 0) { CalendarWidgetView(entry: entry) }
        let darkImage = image(size: Self.medium, look: .dark, margins: 0) { CalendarWidgetView(entry: entry) }
        let light = try #require(lightImage)
        let dark = try #require(darkImage)
        #expect(light.pngData() != dark.pngData())
    }

    // MARK: Harness

    /// The widget as the home screen frames it: its theme's background, the continuous corner, on a wallpaper.
    private func image(
        size: CGSize, look: Look, margins: CGFloat, source: WidgetSnapshot = WidgetRenderTests.snapshot,
        @ViewBuilder _ content: () -> some View
    ) -> UIImage? {
        let palette = WidgetStyle.palette(for: source, colorScheme: look.scheme)
        let framed = content()
            .padding(margins)
            .frame(width: size.width, height: size.height)
            .background(palette.background.color)
            .clipShape(RoundedRectangle(cornerRadius: size.height < 100 ? size.height / 2 : 22, style: .continuous))
            .padding(24)
            .background(look == .dark ? Color(white: 0.12) : Color(white: 0.86))
            .environment(\.colorScheme, look.scheme)
        let renderer = ImageRenderer(content: framed)
        renderer.scale = 3
        return renderer.uiImage
    }

    private func render(
        _ name: String, size: CGSize, look: Look, margins: CGFloat, source: WidgetSnapshot = WidgetRenderTests.snapshot,
        @ViewBuilder _ content: () -> some View
    ) throws {
        let rendered = image(size: size, look: look, margins: margins, source: source, content)
        let image = try #require(rendered, "\(name) rendered")
        #expect(image.size.width >= size.width && image.size.height >= size.height)
        guard let directory = ProcessInfo.processInfo.environment["TP_WIDGET_RENDER_DIR"], !directory.isEmpty else {
            return
        }
        let url = URL(fileURLWithPath: directory).appendingPathComponent("widget-\(name).png")
        try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
        try #require(image.pngData()).write(to: url)
    }
}
