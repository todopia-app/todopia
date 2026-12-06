// Port of the Appearance cases of apps/android/feature/account/src/test/kotlin/com/todopia/feature/account/
// SettingsScreenTest.kt: the theme grid and its mode, each change a settings command; the App icon row (app icons spec
// 2026-11-29 §4).
import Foundation
import TPCommands
import TPDesign
import TPModel
import TPProto
import Testing

@testable import TPAccount

@MainActor
struct SettingsThemeTests {
    private func marked(_ m: SettingsModel) -> Set<ThemeID> {
        Set((m.themeTiles(.light) + m.themeTiles(.dark)).filter(\.isMarked).map(\.theme))
    }

    @Test func everyThemeOfTheCatalogueHasATileInItsSchemesGroupInCatalogueOrder() {
        let m = SettingsFixture().model()
        let light = m.themeTiles(.light).map(\.theme)
        let dark = m.themeTiles(.dark).map(\.theme)
        #expect(light == ThemeID.allCases.filter { $0.scheme == .light })
        #expect(dark == ThemeID.allCases.filter { $0.scheme == .dark })
        #expect(light.count + dark.count == ThemeID.allCases.count && ThemeID.allCases.count == 16)
        #expect(m.themeTiles(.light).first?.title == "Default Light")
        #expect(m.themeTiles(.dark).first?.title == "Default Dark")
    }

    @Test func matchSystemMarksTheDefaultsWhileNothingIsPicked() {
        let m = SettingsFixture().model()
        #expect(m.themeMode == .matchSystem)
        #expect(marked(m) == [.light, .dark])
    }

    @Test func matchSystemMarksTheLightAndTheDarkPickAndAnUnknownIdReadsAsTheDefault() {
        let f = SettingsFixture(row: settingsRow {
            $0.themeLight = "paper"
            $0.themeDark = "no-such-theme"
        })
        #expect(marked(f.model()) == [.paper, .dark])
    }

    @Test func aSingleThemeMarksOnlyItself() {
        let f = SettingsFixture(row: settingsRow {
            $0.theme = "mint"
            $0.themeLight = "paper"
        })
        let m = f.model()
        #expect(m.themeMode == .single)
        #expect(marked(m) == [.mint])
    }

    @Test func anUnknownSingleThemeShowsTheSystemsDefault() {
        let f = SettingsFixture(row: settingsRow { $0.theme = "from-a-newer-build" })
        let m = f.model()
        #expect(marked(m) == [.light])
        f.systemDark = true
        #expect(marked(m) == [.dark])
    }

    @Test func matchSystemTilesPickTheLightAndTheDarkTheme() throws {
        let f = SettingsFixture()
        let m = f.model()
        m.chooseTheme(.paper)
        let light = try #require(f.lastStep)
        #expect(light.count == 1 && light[0].mask.paths == ["theme_light"] && light[0].userSettings.themeLight == "paper")
        m.chooseTheme(.midnight)
        #expect(f.lastStep?.first?.mask.paths == ["theme_dark"])
        #expect(f.row?.themeLight == "paper" && f.row?.themeDark == "midnight" && f.row?.theme == "")
        #expect(marked(m) == [.paper, .midnight])
        #expect(!f.runner.canUndo, "a preference is no undo step")
    }

    @Test func singleThemeKeepsWhatIsOnScreenThenAnyTileChoosesIt() {
        let f = SettingsFixture(row: settingsRow { $0.themeLight = "paper" })
        let m = f.model()
        m.setThemeMode(.single)
        #expect(f.row?.theme == "paper", "the theme on screen for the system's (light) appearance")
        #expect(m.themeMode == .single)
        m.chooseTheme(.mint)
        #expect(f.row?.theme == "mint" && marked(m) == [.mint])
        m.chooseTheme(.espresso)
        #expect(f.row?.theme == "espresso", "a dark tile chooses the single theme too")
        m.setThemeMode(.matchSystem)
        #expect(f.row?.theme == "")
        #expect(f.row?.themeLight == "paper", "Match system keeps its picks")
        #expect(m.themeMode == .matchSystem)
    }

    @Test func singleThemeFromADarkSystemKeepsTheDarkPick() {
        let f = SettingsFixture(row: settingsRow { $0.themeDark = "forest" })
        f.systemDark = true
        let m = f.model()
        m.setThemeMode(.single)
        #expect(f.row?.theme == "forest")
    }

    @Test func switchingToTheModeThatIsAlreadyOnSendsNothing() {
        let f = SettingsFixture()
        let m = f.model()
        m.setThemeMode(.matchSystem)
        #expect(f.store.calls.isEmpty)
        m.setThemeMode(.single)
        m.setThemeMode(.single)
        #expect(f.store.calls.count == 1)
    }

    @Test func aMatchSystemPickOnASingleThemeSwitchesToMatchSystem() {
        let f = SettingsFixture(row: settingsRow { $0.theme = "mint" })
        let m = f.model()
        // The tile of a single theme chooses it; the command a Match system pick runs (ADR 0033) also leaves Single.
        f.runner.execute(SettingsCommands.themeLight, "paper")
        #expect(f.row?.theme == "" && f.row?.themeLight == "paper")
        #expect(m.themeMode == .matchSystem)
    }

    @Test func theTilesAreNamedByTheirThemesAndSayWhetherTheyAreMarked() {
        let f = SettingsFixture(row: settingsRow { $0.theme = "nordic" })
        let tiles = f.model().themeTiles(.light)
        let nordic = tiles.first { $0.theme == .nordic }
        #expect(nordic?.title == "Nordic" && nordic?.isMarked == true)
        #expect(tiles.filter(\.isMarked).count == 1)
        #expect(tiles.first { $0.theme == .blossom }?.title == "Sakura", "the id stays blossom, the title is Sakura")
    }

    // MARK: App icon

    @Test func theAppIconRowShowsTheChosenThemesIconInEachStyleThePlasticMarkedByDefault() {
        let m = SettingsFixture(row: settingsRow { $0.theme = "blossom" }).model()
        let tiles = m.appIconTiles
        #expect(tiles.map(\.style) == [.plastic, .realistic, .standard])
        #expect(tiles.map(\.title) == ["Plastic", "Realistic", "Standard"])
        #expect(tiles.map(\.icon) == ["plastic-sakura", "real-sakura", "standard"])
        #expect(tiles.filter(\.isMarked).map(\.style) == [.plastic], "UNSPECIFIED reads Plastic")
    }

    @Test func underMatchSystemTheTilesWearTheLightPicksIcon() {
        let m = SettingsFixture(row: settingsRow {
            $0.themeLight = "paper"
            $0.themeDark = "midnight"
            $0.appIcon = .realistic
        }).model()
        #expect(m.appIconTiles.map(\.icon) == ["plastic-paper", "real-paper", "standard"])
        #expect(m.appIconTiles.filter(\.isMarked).map(\.style) == [.realistic])
    }

    @Test func choosingAStyleIsOneMaskedUpdateAndNoUndoStep() throws {
        let f = SettingsFixture()
        let m = f.model()
        m.setAppIcon(.standard)
        let step = try #require(f.lastStep)
        try #require(step.count == 1)
        #expect(step[0].op == .update && step[0].mask.paths == ["app_icon"])
        #expect(f.row?.appIcon == .standard)
        #expect(!f.runner.canUndo)
        #expect(m.appIconTiles.filter(\.isMarked).map(\.style) == [.standard])
        m.setAppIcon(.plastic)
        #expect(f.row?.appIcon == .plastic, "choosing the default still writes it")
    }
}
