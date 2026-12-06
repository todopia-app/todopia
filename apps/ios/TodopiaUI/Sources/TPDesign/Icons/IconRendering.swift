// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/icons/FeatherBuilder.kt and ui/Icon.kt
// A Feather icon is built once per process as a Core Graphics path in its 24 x 24 box, then drawn by SwiftUI (`Icon`,
// `IconShape`) or rendered once per size to a template image for UIKit (`DopeIcon.image`).
import CoreGraphics
import os
import SwiftUI
import UIKit

extension DopeIcon {
    /// The Feather box the paths are drawn in.
    public nonisolated static let viewport: CGFloat = 24
    /// Feather's stroke width, in viewport units.
    public nonisolated static let strokeWidth: CGFloat = 2

    /// The icon's strokes as one path in the 24 x 24 box (cached). A path that fails to parse is left out (a bug the
    /// tests catch: they parse every icon).
    public nonisolated var cgPath: CGPath {
        DopeIconPaths.path(for: self)
    }

    /// The icon in the 24 x 24 box as a SwiftUI path.
    public nonisolated var path: Path {
        Path(cgPath)
    }

    /// The stroke of the icon at `size` points: Feather's 2 units, scaled, with round caps and joins.
    public nonisolated static func strokeStyle(size: CGFloat) -> StrokeStyle {
        StrokeStyle(lineWidth: strokeWidth * size / viewport, lineCap: .round, lineJoin: .round)
    }
}

/// The parsed icon paths, built on first use and kept.
private nonisolated enum DopeIconPaths {
    /// An immutable `CGPath` is safe to share across threads; CoreGraphics does not say so in its types.
    private struct Built: @unchecked Sendable {
        let path: CGPath
    }

    private static let cache = OSAllocatedUnfairLock<[DopeIcon: Built]>(initialState: [:])

    static func path(for icon: DopeIcon) -> CGPath {
        if let cached = cache.withLock({ $0[icon] }) { return cached.path }
        let combined = CGMutablePath()
        for data in icon.paths {
            do {
                combined.addPath(try SVGPath.parse(data))
            } catch {
                assertionFailure("DopeIcon \(icon.featherName): bad path data \(data): \(error)")
            }
        }
        let built = combined.copy() ?? combined
        let box = Built(path: built)
        cache.withLock { $0[icon] = box }
        return built
    }
}

/// An icon as a SwiftUI shape: its paths scaled from the 24 x 24 box into the rect. Stroke it with
/// ``DopeIcon/strokeStyle(size:)``; ``Icon`` does.
public struct IconShape: Shape {
    public let icon: DopeIcon

    public init(_ icon: DopeIcon) {
        self.icon = icon
    }

    public nonisolated func path(in rect: CGRect) -> Path {
        let scale = CGAffineTransform(translationX: rect.minX, y: rect.minY)
            .scaledBy(x: rect.width / DopeIcon.viewport, y: rect.height / DopeIcon.viewport)
        return Path(icon.cgPath).applying(scale)
    }
}

/// A Feather icon drawn in the surrounding foreground style (`dopeInk`, `foregroundStyle`): `size` points square, the
/// stroke scaled with it. Decorative (hidden from VoiceOver) unless `label` is given; inside a labelled button leave
/// it off.
public struct Icon: View {
    public let icon: DopeIcon
    public let size: CGFloat
    public let label: String?

    public init(_ icon: DopeIcon, size: CGFloat = DopeMetrics.iconSize, label: String? = nil) {
        self.icon = icon
        self.size = size
        self.label = label
    }

    public var body: some View {
        IconShape(icon)
            .stroke(style: DopeIcon.strokeStyle(size: size))
            .frame(width: size, height: size)
            .accessibilityHidden(label == nil)
            .accessibilityLabel(Text(verbatim: label ?? ""))
    }
}

// MARK: UIKit

extension DopeIcon {
    @MainActor private static let images = NSCache<NSString, UIImage>()

    /// The icon as a template image of `pointSize` points square (tint it with `tintColor`, or `withTintColor`),
    /// rendered once per size and scale and kept. Main actor, like every UIKit drawing.
    @MainActor
    public func image(pointSize: CGFloat = DopeMetrics.iconSize, scale: CGFloat? = nil) -> UIImage {
        let scale = scale ?? UITraitCollection.current.displayScale
        let key = "\(rawValue)|\(pointSize)|\(scale)" as NSString
        if let cached = Self.images.object(forKey: key) { return cached }
        let format = UIGraphicsImageRendererFormat()
        format.scale = scale
        format.opaque = false
        let side = CGSize(width: pointSize, height: pointSize)
        let image = UIGraphicsImageRenderer(size: side, format: format).image { context in
            let factor = pointSize / Self.viewport
            let cg = context.cgContext
            cg.scaleBy(x: factor, y: factor)
            cg.setStrokeColor(UIColor.black.cgColor)
            cg.setLineWidth(Self.strokeWidth)
            cg.setLineCap(.round)
            cg.setLineJoin(.round)
            cg.addPath(cgPath)
            cg.strokePath()
        }.withRenderingMode(.alwaysTemplate)
        Self.images.setObject(image, forKey: key)
        return image
    }
}
