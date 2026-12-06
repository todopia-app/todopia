// The home-screen icon as the system holds it (app icons spec 2026-11-29 §5, "iOS"): UIKit's alternate icon API behind
// a seam, so the shell's applier is tested with a fake. The icon sets are the app's asset catalog (`AppIcon` the
// primary, `AppIcon-<name>` the alternates, compiled by `ASSETCATALOG_COMPILER_INCLUDE_ALL_APPICON_ASSETS`).
import UIKit

/// What the shell asks of the system's alternate icons. Main actor, as UIApplication.
public protocol AlternateIcons: AnyObject {
    /// Whether the system lets this app change its icon.
    var supportsAlternateIcons: Bool { get }
    /// The alternate icon set the home screen shows; nil for the primary icon.
    var alternateIconName: String? { get }
    /// Changes the icon (nil the primary). iOS shows its own alert. Throws when the system refuses (not active, an
    /// unknown name, a change still in progress).
    func setAlternateIconName(_ name: String?) async throws
}

/// `UIApplication.shared`'s alternate icon.
public final class SystemAlternateIcons: AlternateIcons {
    public init() {}

    public var supportsAlternateIcons: Bool { UIApplication.shared.supportsAlternateIcons }

    public var alternateIconName: String? { UIApplication.shared.alternateIconName }

    public func setAlternateIconName(_ name: String?) async throws {
        try await UIApplication.shared.setAlternateIconName(name)
    }
}
