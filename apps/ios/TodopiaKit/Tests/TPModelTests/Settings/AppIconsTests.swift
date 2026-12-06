// Port of apps/android/model/src/test/kotlin/com/todopia/model/settings/AppIconsTest.kt (web
// src/lib/model/app-icon.corpus.test.ts): `appIconName` against proto/testdata/app-icons/cases.json, read through a
// settings row so the proto's UNSPECIFIED style is read the way the app reads it; and the app's asset catalog
// (apps/ios/App/Assets.xcassets) against every name the chooser can return.
import Foundation
import Testing
import TPProto
@testable import TPModel

private let styles: [String: PbAppIcon] = [
    "plastic": .plastic, "realistic": .realistic, "standard": .standard, "unspecified": .unspecified,
]

struct AppIconsTests {
    @Test func everyCaseOfTheCorpus() throws {
        guard let cases = try corpus("app-icons/cases.json") as? [Any] else { throw CorpusError(description: "not an array") }
        #expect(cases.count > 20, "corpus too small")
        for e in cases {
            let c = try JSONObject(e)
            let name = try c.str("name")
            let style = try #require(styles[try c.str("style")], "\(name)")
            var row = PbUserSettings()
            row.id = "s1"
            row.appIcon = style
            row.theme = try c.str("theme")
            row.themeLight = try c.str("theme_light")
            row.themeDark = try c.str("theme_dark")
            let p = preferences(row, Locale(identifier: "en_US"))
            #expect(appIconName(style: p.appIcon, theme: p.theme.theme, themeLight: p.theme.light) == (try c.str("icon")), "\(name)")
        }
    }

    @Test func theNamesAreStandardAndEveryThemesIconInBothStyles() {
        #expect(appIconNames.count == 29 && Set(appIconNames).count == 29)
        #expect(appIconNames.first == standardAppIcon)
        for style in AppIconChoice.allCases {
            for theme in ["", "light", "blossom", "oled", "aurora"] + appIconThemes {
                #expect(appIconNames.contains(appIconName(style: style, theme: theme, themeLight: "")), "\(style) \(theme)")
            }
        }
    }

    @Test func thePrimaryIconIsPlasticDefaultEveryOtherAnAlternateSet() {
        #expect(appIconPreviewName("real-paper") == "AppIconPreview-real-paper")
        #expect(alternateIconName(primaryAppIcon) == nil)
        #expect(primaryAppIcon == appIconName(style: .plastic, theme: "", themeLight: ""))
        #expect(alternateIconName("real-paper") == "AppIcon-real-paper")
        #expect(alternateIconName(standardAppIcon) == "AppIcon-standard")
    }

    /// The catalog holds an icon set for every name (`AppIcon` for the primary), each image its `Contents.json` names
    /// is on disk, and no icon set wears a name the chooser cannot return.
    @Test func theAssetCatalogHoldsAnIconSetForEveryName() throws {
        let catalog = RepoRoot.url.appendingPathComponent("apps/ios/App/Assets.xcassets")
        for name in appIconNames {
            let set = catalog.appendingPathComponent("\(alternateIconName(name) ?? "AppIcon").appiconset")
            let files = try imageFiles(set)
            #expect(!files.isEmpty, "\(name): no image")
            for file in files {
                #expect(FileManager.default.fileExists(atPath: set.appendingPathComponent(file).path), "\(name): \(file)")
            }
        }
        let sets = try FileManager.default.contentsOfDirectory(atPath: catalog.path).filter { $0.hasSuffix(".appiconset") }
        let expected = Set(appIconNames.map { "\(alternateIconName($0) ?? "AppIcon").appiconset" })
        #expect(Set(sets) == expected)
    }

    /// Settings' small pictures: one image set for every name, every file it names on disk, none for another name.
    @Test func theAssetCatalogHoldsAPreviewForEveryName() throws {
        let folder = RepoRoot.url.appendingPathComponent("apps/ios/App/Assets.xcassets/AppIconPreviews")
        for name in appIconNames {
            let set = folder.appendingPathComponent("\(appIconPreviewName(name)).imageset")
            let files = try imageFiles(set)
            #expect(!files.isEmpty, "\(name): no image")
            for file in files {
                #expect(FileManager.default.fileExists(atPath: set.appendingPathComponent(file).path), "\(name): \(file)")
            }
        }
        let sets = try FileManager.default.contentsOfDirectory(atPath: folder.path).filter { $0.hasSuffix(".imageset") }
        #expect(Set(sets) == Set(appIconNames.map { "\(appIconPreviewName($0)).imageset" }))
    }

    private func imageFiles(_ set: URL) throws -> [String] {
        let data = try Data(contentsOf: set.appendingPathComponent("Contents.json"))
        let json = try JSONObject(JSONSerialization.jsonObject(with: data))
        return try json.objects("images").compactMap { $0.strOrNil("filename") }
    }
}
