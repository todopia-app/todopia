import Foundation
import Testing
import TPCore
import TPDesign
import TPShared
@testable import TPWidgetsUI

struct AgendaLayoutTests {
    let locale = Locale(identifier: "en_US")

    @Test func allDayItemsComeFirstThenTimedByStartLongerFirst() {
        let day = Fixture.day(
            0,
            allDay: [Fixture.item("bar2", column: 1), Fixture.item("bar1", column: 0)],
            timed: [
                Fixture.item("late", start: 600, end: 660),
                Fixture.item("short", start: 540, end: 570),
                Fixture.item("long", start: 540, end: 660),
            ]
        )
        #expect(AgendaLayout.items(of: day).map(\.id) == ["bar1", "bar2", "long", "short", "late"])
    }

    @Test func aSmallWidgetShowsTodayOnlyAndCountsWhatDoesNotFit() throws {
        let content = AgendaLayout.content(
            snapshot: Fixture.snapshot(), now: Fixture.now, size: .small, height: 170, locale: locale
        )
        let today = try #require(content.sections.first)
        #expect(content.sections.count == 1)
        #expect(today.day == Fixture.today)
        #expect(today.title == "Today")
        let all = try #require(Fixture.snapshot().day(Fixture.today)).allDay.count + 6
        #expect(today.rows.count + today.hidden == all)
        #expect(today.hidden > 0)
        #expect(today.rows.count < AgendaLayout.capacity(size: .small, height: 170))
        // The first rows are the all-day ones: no time.
        #expect(today.rows.first?.time == nil)
        #expect(today.rows.contains { $0.time != nil } || today.rows.count <= 2)
    }

    @Test func aLargeWidgetLooksAheadAndLeavesEmptyDaysOut() {
        var snapshot = Fixture.snapshot()
        snapshot.days[1].allDay = []
        snapshot.days[1].timed = [] // tomorrow empty
        let content = AgendaLayout.content(
            snapshot: snapshot, now: Fixture.now, size: .large, height: 2000, locale: locale
        )
        #expect(content.sections.first?.day == Fixture.today)
        #expect(content.sections.count > 1)
        #expect(!content.sections.contains { $0.day == Fixture.today + 1 })
        #expect(content.sections.allSatisfy { $0.day < Fixture.today + AgendaLayout.largeDays })
    }

    @Test func anEmptyTodayIsShownEmpty() {
        var snapshot = Fixture.snapshot()
        snapshot.days[0] = Fixture.day(Fixture.today)
        let content = AgendaLayout.content(snapshot: snapshot, now: Fixture.now, size: .medium, height: 170, locale: locale)
        #expect(content.isEmpty)
        #expect(content.sections.count == 1)
    }

    @Test func capacityGrowsWithTheHeightAndNeverDropsBelowOne() {
        for size in AgendaSize.allCases {
            #expect(AgendaLayout.capacity(size: size, height: 400) > AgendaLayout.capacity(size: size, height: 170))
            #expect(AgendaLayout.capacity(size: size, height: 0) == 1)
        }
    }

    @Test func dayTitles() {
        #expect(AgendaLayout.dayTitle(10, today: 10, locale: locale) == "Today")
        #expect(AgendaLayout.dayTitle(11, today: 10, locale: locale) == "Tomorrow")
        #expect(AgendaLayout.dayTitle(epochDayOfCivil(2026, 11, 29), today: 0, locale: locale) == "Sun 29 Nov")
    }
}

struct WidgetTimelineTests {
    @Test func entriesFallOnEveryWholeHourIncludingMidnight() throws {
        let zone = Fixture.zone
        let dates = WidgetTimeline.entryDates(from: Fixture.now, zone: zone)
        #expect(dates.first == Fixture.now)
        #expect(dates.count == WidgetTimeline.horizonHours + 1)
        for date in dates.dropFirst() {
            #expect(minuteOfDay(date, zone) % 60 == 0)
        }
        #expect(dates.contains(WidgetTimeline.nextMidnight(after: Fixture.now, zone: zone)))
        #expect(zip(dates, dates.dropFirst()).allSatisfy { $0 < $1 })
        let first = try #require(dates.dropFirst().first)
        #expect(minuteOfDay(first, zone) == 11 * 60)
    }

    @Test func aHalfHourZoneUsesItsOwnWallHours() throws {
        let zone = try #require(TimeZone(identifier: "Asia/Kolkata"))
        let dates = WidgetTimeline.entryDates(from: Fixture.now, zone: zone)
        for date in dates.dropFirst() {
            #expect(minuteOfDay(date, zone) % 60 == 0)
        }
    }

    @Test func aDaylightSavingDayHasNoDuplicateAndNoGap() throws {
        let zone = Fixture.zone
        // 29 March 2026: Berlin skips 2:00–3:00.
        let start = atWallTime(epochDayOfCivil(2026, 3, 29), 0, zone)
        let dates = WidgetTimeline.entryDates(from: start, zone: zone, hours: 5)
        #expect(Set(dates).count == dates.count)
        #expect(zip(dates, dates.dropFirst()).allSatisfy { $1.timeIntervalSince($0) <= 3600 })
        // 25 October 2026: 2:00–3:00 happens twice; still strictly increasing.
        let autumn = atWallTime(epochDayOfCivil(2026, 10, 25), 0, zone)
        let back = WidgetTimeline.entryDates(from: autumn, zone: zone, hours: 5)
        #expect(zip(back, back.dropFirst()).allSatisfy { $0 < $1 })
    }
}

struct WidgetPaletteTests {
    @Test func hexRoundTrips() throws {
        #expect(HexColor.parse("#FF8000") == RGBA(red: 1, green: Float(0x80) / 255, blue: 0))
        #expect(HexColor.parse("ff800080")?.alpha == Float(0x80) / 255)
        #expect(HexColor.parse("#FFF") == nil)
        #expect(HexColor.parse("#GG0000") == nil)
        #expect(HexColor.parse("") == nil)
        let color = RGBA(red: 0.2, green: 0.4, blue: 0.6, alpha: 0.5)
        let back = try #require(HexColor.parse(HexColor.format(color)))
        #expect(abs(back.red - color.red) < 0.003 && abs(back.alpha - color.alpha) < 0.003)
        #expect(HexColor.format(.white) == "#FFFFFF")
    }

    @Test func everyThemeMapsToASnapshotThemeThatParsesBack() {
        for theme in ThemeID.allCases {
            let snapshotTheme = WidgetTheme(themeID: theme)
            #expect(snapshotTheme.id == theme.id)
            #expect(snapshotTheme.hues.count == ListHue.allCases.count)
            let palette = WidgetPalette(snapshotTheme)
            #expect(palette.themeID == theme)
            #expect(palette.background == theme.tokens.colors.background.opaqueRounded)
            #expect(palette.hue("green").surface == theme.tokens.colors.hue(.green).surface.rounded)
        }
    }

    @Test func aMalformedColourFallsBackToTheDefaultTheme() {
        var theme = WidgetTheme(themeID: .paper)
        theme.background = "oops"
        theme.hues["blue"] = WidgetHue(surface: "", ink: "#000000")
        theme.id = "a-future-theme"
        let palette = WidgetPalette(theme)
        #expect(palette.themeID == .light)
        #expect(palette.background == WidgetPalette.defaultLight.background)
        #expect(palette.hue("blue").surface == WidgetPalette.defaultLight.hue("blue").surface)
        #expect(palette.hue("blue").ink == RGBA(red: 0, green: 0, blue: 0))
    }

    @Test func anUnknownHueIsNeutral() {
        let palette = WidgetPalette.defaultLight
        #expect(palette.hue("") == palette.neutral)
        #expect(palette.hue("chartreuse") == palette.neutral)
        #expect(palette.priorityTone(3) == palette.priorityHigh)
        #expect(palette.priorityTone(0) == palette.inkMuted)
    }

    @Test func typeScaleIsClamped() {
        #expect(WidgetTypeScale.factor(.large) == 1)
        #expect(WidgetTypeScale.factor(.accessibility5) == WidgetTypeScale.factor(.accessibility1))
        #expect(WidgetTypeScale.factor(.xSmall) < 1)
        #expect(WidgetTypeScale.factor(.accessibility5) <= 1.2)
    }

    @Test func neonsSnapshotCarriesItsLitCardFillsAndInks() {
        let c = ThemeID.neon.tokens.colors
        let palette = WidgetPalette(WidgetTheme(themeID: .neon))
        #expect(palette.hue("blue").card == c.hue(.blue).card.rounded)
        #expect(palette.hue("blue").card != palette.hue("blue").surface, "the card is lit, not the chip's surface")
        #expect(palette.cardInk == c.cardText.opaqueRounded)
        #expect(palette.wontDo == c.wontDoTint.rounded)
        for theme in ThemeID.allCases where theme != .neon {
            let p = WidgetPalette(WidgetTheme(themeID: theme))
            #expect(p.hue("green").card == p.hue("green").surface, "\(theme)")
            #expect(p.cardInk == p.ink && p.cardInkMuted == p.inkMuted, "\(theme)")
            #expect(p.wontDo == p.neutral.surface, "\(theme)")
        }
    }

    @Test func aSnapshotThemeWrittenBeforeTheCardFieldsStillDecodes() throws {
        // A snapshot of the build before Neon: no `card` in a hue, no card inks. It decodes, and draws as before.
        var old = WidgetTheme(themeID: .paper)
        old.cardInk = nil
        old.cardInkMuted = nil
        old.wontDo = nil
        for key in old.hues.keys { old.hues[key]?.card = nil }
        let json = try JSONEncoder().encode(old)
        let text = try #require(String(data: json, encoding: .utf8))
        #expect(!text.contains("cardInk") && !text.contains("\"card\""))
        let palette = WidgetPalette(try JSONDecoder().decode(WidgetTheme.self, from: json))
        #expect(palette.hue("green").card == palette.hue("green").surface)
        #expect(palette.cardInk == palette.ink)
        #expect(palette.cardInkMuted == palette.inkMuted)
        #expect(palette.wontDo == palette.neutral.surface)
    }
}

struct WidgetLinksTests {
    @Test func links() {
        #expect(WidgetLinks.capture.absoluteString == "todopia://capture")
        #expect(WidgetLinks.task("0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b").absoluteString
            == "todopia://task/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b")
        #expect(WidgetLinks.task("t", occurrence: "2026-11-28").absoluteString == "todopia://task/t?occ=2026-11-28")
        #expect(WidgetLinks.day(epochDayOfCivil(2026, 11, 27)).absoluteString == "todopia://day/2026-11-27")
        #expect(WidgetLinks.task("a b/c?").scheme == "todopia")
    }
}

private extension RGBA {
    /// The value after a trip through 8-bit hex.
    var rounded: RGBA {
        HexColor.parse(HexColor.format(self)) ?? self
    }

    var opaqueRounded: RGBA { rounded }
}
