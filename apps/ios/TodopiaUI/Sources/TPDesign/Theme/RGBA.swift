// Port of the colour value of apps/android/ui/src/main/kotlin/com/todopia/ui/theme/DopeColors.kt (Compose's `Color`),
// plus the WCAG helpers of web/src/lib/ui/contrast.ts.
import CoreGraphics
import SwiftUI
import UIKit

/// A colour as a pure sRGB value (gamma-encoded channels and alpha, all 0...1). Themes are data made of these, so they
/// are testable and usable off the main actor (a widget's timeline provider); `color`, `uiColor` and `cgColor` hand
/// the value to SwiftUI, UIKit (the calendar) and Core Graphics.
public nonisolated struct RGBA: Sendable, Hashable {
    public var red: Float
    public var green: Float
    public var blue: Float
    public var alpha: Float

    public init(red: Float, green: Float, blue: Float, alpha: Float = 1) {
        self.red = red
        self.green = green
        self.blue = blue
        self.alpha = alpha
    }

    /// A colour of the Kotlin sources' literal form, `0xAARRGGBB`.
    public init(_ argb: UInt32) {
        self.init(
            red: Float((argb >> 16) & 0xFF) / 255,
            green: Float((argb >> 8) & 0xFF) / 255,
            blue: Float(argb & 0xFF) / 255,
            alpha: Float((argb >> 24) & 0xFF) / 255
        )
    }

    public static let white = RGBA(red: 1, green: 1, blue: 1)
    public static let black = RGBA(red: 0, green: 0, blue: 0)
    public static let clear = RGBA(red: 0, green: 0, blue: 0, alpha: 0)

    /// The same colour with another opacity.
    public func withAlpha(_ alpha: Float) -> RGBA {
        RGBA(red: red, green: green, blue: blue, alpha: alpha)
    }

    /// The same colour with its opacity multiplied by `factor` (a fade).
    public func faded(_ factor: Float) -> RGBA {
        withAlpha(alpha * factor)
    }

    /// This colour painted over the opaque `background` (alpha blending in sRGB, as browsers do).
    public func composited(over background: RGBA) -> RGBA {
        func mix(_ foreground: Float, _ behind: Float) -> Float { foreground * alpha + behind * (1 - alpha) }
        return RGBA(
            red: mix(red, background.red),
            green: mix(green, background.green),
            blue: mix(blue, background.blue)
        )
    }

    /// The linear blend towards `other` (`fraction` 0 = this colour, 1 = `other`), channel by channel in sRGB.
    public func mixed(with other: RGBA, fraction: Float) -> RGBA {
        func lerp(_ from: Float, _ to: Float) -> Float { from + (to - from) * fraction }
        return RGBA(
            red: lerp(red, other.red),
            green: lerp(green, other.green),
            blue: lerp(blue, other.blue),
            alpha: lerp(alpha, other.alpha)
        )
    }

    // MARK: Contrast (WCAG 2.x)

    /// The relative luminance of the colour's opaque channels.
    public var relativeLuminance: Double {
        func linear(_ channel: Float) -> Double {
            let v = Double(channel)
            return v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
    }

    /// The WCAG contrast ratio of this colour over the opaque `background` (composited first), 1...21.
    public func contrastRatio(over background: RGBA) -> Double {
        let l1 = composited(over: background).relativeLuminance
        let l2 = background.relativeLuminance
        return (max(l1, l2) + 0.05) / (min(l1, l2) + 0.05)
    }

    // MARK: Platform colours

    /// The SwiftUI colour (sRGB).
    public var color: Color {
        Color(.sRGB, red: Double(red), green: Double(green), blue: Double(blue), opacity: Double(alpha))
    }

    /// The UIKit colour.
    public var uiColor: UIColor {
        UIColor(red: CGFloat(red), green: CGFloat(green), blue: CGFloat(blue), alpha: CGFloat(alpha))
    }

    /// The Core Graphics colour (sRGB).
    public var cgColor: CGColor {
        uiColor.cgColor
    }
}
