// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/theme/ThemeFonts.kt and the `ThemeFont` of ThemeId.kt.
// Android downloads each theme's Google Font; iOS bundles the web's own files (ADR 0048): the same `@fontsource` woff2
// files the web's theme CSS loads, latin and cyrillic subsets, read by Core Text from `Fonts/` (TPDesign's resources,
// in the app and in the widget extension). A family's two subsets are one font: the latin file with the cyrillic file
// as its cascade list, so Russian text draws in the theme's family as the web's `unicode-range` faces do. The latin
// files are also registered for the process, so the fonts' names resolve where UIKit and SwiftUI pass a font by name.

import CoreText
import os
import SwiftUI
import UIKit

/// The system font design: the theme font's stand-in when its files cannot be read (a damaged bundle), and the
/// explicit monospaced design.
public nonisolated enum ThemeFontDesign: String, CaseIterable, Sendable {
    /// SF Pro.
    case sans
    /// New York.
    case serif
    /// SF Rounded.
    case rounded
    /// SF Mono.
    case monospaced

    /// SwiftUI's design.
    public var fontDesign: Font.Design {
        switch self {
        case .sans: .default
        case .serif: .serif
        case .rounded: .rounded
        case .monospaced: .monospaced
        }
    }

    /// UIKit's design.
    public var systemDesign: UIFontDescriptor.SystemDesign {
        switch self {
        case .sans: .default
        case .serif: .serif
        case .rounded: .rounded
        case .monospaced: .monospaced
        }
    }
}

/// A theme's typeface: the web's family (`googleName`: the theme CSS's `--font-sans` without fontsource's " Variable"),
/// the weights the app uses, the bundled files (`faces`) and the system design that stands in should they fail.
public nonisolated struct ThemeFont: Sendable, Hashable {
    public static let defaultWeights = [400, 500, 600, 700]
    /// The subsets the web loads for every family (its `@font-face` rules), in cascade order.
    public static let subsets = ["latin", "cyrillic"]

    /// How a family's files are cut (the web's packages: `@fontsource-variable/<stem>` or `@fontsource/<stem>`).
    public enum Faces: Sendable, Hashable {
        /// One file per subset, `<stem>-<subset>-wght-normal.woff2`; a weight is a value on its `wght` axis.
        case variable(stem: String)
        /// One file per subset and weight, `<stem>-<subset>-<weight>-normal.woff2`, for each of the font's `weights`
        /// (the family has no variable build).
        case fixed(stem: String)
    }

    public let googleName: String
    public let weights: [Int]
    public let faces: Faces
    public let design: ThemeFontDesign

    init(_ googleName: String, weights: [Int] = ThemeFont.defaultWeights, faces: Faces, design: ThemeFontDesign) {
        self.googleName = googleName
        self.weights = weights
        self.faces = faces
        self.design = design
    }

    /// Every bundled file of the family, the web's file names.
    public var files: [String] {
        switch faces {
        case let .variable(stem): Self.subsets.map { "\(stem)-\($0)-wght-normal.woff2" }
        case let .fixed(stem): weights.flatMap { w in Self.subsets.map { "\(stem)-\($0)-\(w)-normal.woff2" } }
        }
    }

    /// The face a CSS weight draws with: a variable family's `wght` value, or the static file CSS font matching picks
    /// (`file`, the weight of the file).
    public func face(for weight: Int) -> (file: Int?, wght: Int?) {
        switch faces {
        case .variable: (nil, weight)
        case .fixed: (Self.matchWeight(weight, among: weights), nil)
        }
    }

    /// CSS Fonts 4 §5.2 weight matching over the available `weights`: for a desired weight in 400...500, the weights
    /// from it up to 500 ascending, then those below it descending, then those above 500 ascending; below 400 lighter
    /// first (descending), then heavier; above 500 heavier first (ascending), then lighter.
    static func matchWeight(_ desired: Int, among weights: [Int]) -> Int {
        precondition(!weights.isEmpty, "a static family has at least one weight")
        if weights.contains(desired) { return desired }
        let below = weights.filter { $0 < desired }.sorted(by: >)
        let above = weights.filter { $0 > desired }.sorted()
        let order: [Int]
        if (400...500).contains(desired) {
            order = above.filter { $0 <= 500 } + below + above.filter { $0 > 500 }
        } else if desired < 400 {
            order = below + above
        } else {
            order = above + below
        }
        return order[0]
    }
}

/// CSS font weights (100...900) on the system's weight scales (the stand-in system font's).
public nonisolated enum FontWeights {
    /// `weight` on SwiftUI's scale. A weight between two steps rounds up, as CSS font matching draws a 550 in the 600.
    public static func font(_ weight: Int) -> Font.Weight {
        switch step(weight) {
        case ...100: .ultraLight
        case 200: .thin
        case 300: .light
        case 400: .regular
        case 500: .medium
        case 600: .semibold
        case 700: .bold
        case 800: .heavy
        default: .black
        }
    }

    /// `weight` on UIKit's scale.
    public static func ui(_ weight: Int) -> UIFont.Weight {
        switch step(weight) {
        case ...100: .ultraLight
        case 200: .thin
        case 300: .light
        case 400: .regular
        case 500: .medium
        case 600: .semibold
        case 700: .bold
        case 800: .heavy
        default: .black
        }
    }

    /// The nearest hundred, halves up (550 → 600), clamped to 100...900.
    static func step(_ weight: Int) -> Int {
        min(900, max(100, (weight + 50) / 100 * 100))
    }
}

/// The bundled theme fonts of this process: each file read and handed to Core Text once (`prepare`), each font made
/// once per weight, size and figures (`font`). Thread-safe; a file is decoded outside the lock, so a widget's timeline
/// or the launch's background preload never holds up the main actor's lookups of what is already loaded.
public nonisolated enum ThemeFonts {
    /// `wght`, the variation axis of weight.
    static let weightAxis = 0x7767_6874

    private struct Key: Hashable {
        let font: ThemeFont
        let weight: Int
        let size: CGFloat
        let tabular: Bool
    }

    private struct State {
        /// A file's first face, by file name; `nil` once a file failed to read (reported once, not retried).
        var faces: [String: CTFontDescriptor?] = [:]
        var fonts: [Key: CTFont] = [:]
    }

    private static let state = OSAllocatedUnfairLock(uncheckedState: State())
    fileprivate static let log = Logger(subsystem: "app.todopia", category: "fonts")

    /// The directory of the bundled files (TPDesign's resource bundle: the app's and the widget extension's own).
    static let directory: URL? = Bundle.module.url(forResource: "Fonts", withExtension: nil)

    /// Reads `font`'s files into Core Text (idempotent: a second call reads nothing). Call it off the main actor as
    /// soon as the theme is known (the app's launch does, for the mirrored theme); a font asked for before that loads its
    /// two files on first use. Returns whether every file is available.
    @discardableResult
    public static func prepare(_ font: ThemeFont) -> Bool {
        font.files.allSatisfy { face($0) != nil }
    }

    /// The number of files read so far (for tests: idempotence).
    static var loadedFileCount: Int { state.withLockUnchecked { $0.faces.count } }

    /// `font` at `weight` (CSS) and `size`, with tabular figures if asked: the latin face with the cyrillic face as its
    /// cascade, a variable family's weight on its `wght` axis. nil when a file cannot be read (the caller draws the system
    /// stand-in).
    public static func font(_ font: ThemeFont, weight: Int, size: CGFloat, tabular: Bool = false) -> CTFont? {
        let key = Key(font: font, weight: weight, size: size, tabular: tabular)
        if let cached = state.withLockUnchecked({ $0.fonts[key] }) { return cached }
        guard let made = make(key) else { return nil }
        return state.withLockUnchecked { state in
            if let raced = state.fonts[key] { return raced }
            state.fonts[key] = made
            return made
        }
    }

    private static func make(_ key: Key) -> CTFont? {
        let (fileWeight, wght) = key.font.face(for: key.weight)
        let names: [String] = ThemeFont.subsets.map { subset in
            switch key.font.faces {
            case let .variable(stem): "\(stem)-\(subset)-wght-normal.woff2"
            case let .fixed(stem): "\(stem)-\(subset)-\(fileWeight ?? 400)-normal.woff2"
            }
        }
        var subsets: [CTFontDescriptor] = []
        for name in names {
            guard let face = face(name) else { return nil }
            subsets.append(face)
        }
        var attributes: [CFString: Any] = [:]
        if let wght { attributes[kCTFontVariationAttribute] = [weightAxis: wght] }
        if key.tabular {
            attributes[kCTFontFeatureSettingsAttribute] = [[
                kCTFontOpenTypeFeatureTag: "tnum",
                kCTFontOpenTypeFeatureValue: 1,
            ] as [CFString: Any]]
        }
        let shared = attributes as CFDictionary
        let cascade = subsets.dropFirst().map { CTFontDescriptorCreateCopyWithAttributes($0, shared) }
        attributes[kCTFontCascadeListAttribute] = cascade
        let primary = CTFontDescriptorCreateCopyWithAttributes(subsets[0], attributes as CFDictionary)
        return CTFontCreateWithFontDescriptor(primary, key.size, nil)
    }

    /// The first face of a bundled file, read once.
    private static func face(_ name: String) -> CTFontDescriptor? {
        if let known = state.withLockUnchecked({ $0.faces[name] }) { return known }
        let read = read(name)
        return state.withLockUnchecked { state in
            if let raced = state.faces[name] { return raced }
            state.faces[name] = .some(read)
            return read
        }
    }

    private static func read(_ name: String) -> CTFontDescriptor? {
        guard let url = directory?.appendingPathComponent(name) else {
            log.fault("theme fonts: the Fonts resource directory is missing")
            assertionFailure("TPDesign's Fonts resources are missing")
            return nil
        }
        do {
            let data = try Data(contentsOf: url)
            let faces = CTFontManagerCreateFontDescriptorsFromData(data as CFData) as? [CTFontDescriptor] ?? []
            guard let first = faces.first else {
                log.fault("theme fonts: \(name, privacy: .public) holds no font")
                assertionFailure("\(name) holds no font")
                return nil
            }
            if name.contains("-\(ThemeFont.subsets[0])-") { register(url, name) }
            return first
        } catch {
            log.fault("theme fonts: \(name, privacy: .public) unreadable: \(error.localizedDescription, privacy: .public)")
            assertionFailure("\(name) unreadable: \(error)")
            return nil
        }
    }
}

extension ThemeFonts {
    /// Registers a latin file with the font manager for this process, so its PostScript name resolves: UIKit and SwiftUI
    /// hand a font to the screen by name (a font that only lives in memory comes back as Helvetica there, as from a keyed
    /// archive). Only the first subset: the cyrillic file shares the latin file's names, which iOS registers once (error
    /// 305), and it reaches the screen as the cascade of the already-made font.
    fileprivate nonisolated static func register(_ url: URL, _ name: String) {
        var error: Unmanaged<CFError>?
        guard !CTFontManagerRegisterFontsForURL(url as CFURL, .process, &error) else { return }
        let failure = error?.takeRetainedValue()
        let code = failure.map { CFErrorGetCode($0) } ?? 0
        // Already registered in this process (a second reader raced this one): its name resolves, nothing to do.
        if code == CTFontManagerError.alreadyRegistered.rawValue { return }
        if code == CTFontManagerError.duplicatedName.rawValue {
            // A font of the same name is installed (a user's font profile): the name resolves to that font on screen.
            log.error("theme fonts: \(name, privacy: .public) shares its name with an installed font")
            return
        }
        log.fault("theme fonts: \(name, privacy: .public) not registered: \(code)")
        assertionFailure("\(name) not registered: \(String(describing: failure))")
    }
}

extension CTFont {
    /// The same font as UIKit's (`UIFont` and `CTFont` are toll-free bridged).
    public nonisolated var uiFont: UIFont { unsafeBitCast(self, to: UIFont.self) }
}
