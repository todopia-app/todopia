// Port of the drawing half of apps/android/components/src/main/kotlin/com/todopia/components/cover/CoverPaint.kt and
// cover/RowCover.kt (web `.cover` backgrounds of ListRow.svelte and TaskRow.svelte, chosen by `data-sidebar-covers`):
// the stored colour, then the photo cropped like CSS `background-size: cover` at its focal point, then the theme's dim.
// Photo, the default look, is a 112 pt photo at the row's trailing end, 3 pt inset, masked in from the leading side,
// faded to the touch opacity; Thumbnail is a 36 x 20 pt capsule beside the name.
public import SwiftUI
import TPDesign

/// A cover's picture filling its frame: the colour until the photo is there, then the photo at its focal point, under
/// the theme's dim. The photo arrives by a redraw of this view only.
public struct CoverPicture: View {
    public let photo: CoverPhoto

    public init(_ photo: CoverPhoto) { self.photo = photo }

    @Environment(\.coverImages) private var images
    @Environment(\.dope) private var dope
    @State private var image: UIImage?

    public var body: some View {
        let dim = dope.shapes.coverDim
        Canvas { context, size in
            guard size.width > 0, size.height > 0 else { return }
            let box = CGRect(origin: .zero, size: size)
            if let image, image.size.width > 0, image.size.height > 0 {
                let scale = max(size.width / image.size.width, size.height / image.size.height)
                let w = image.size.width * scale
                let h = image.size.height * scale
                let x = -(w - size.width) * CGFloat(photo.focusX) / 100
                let y = -(h - size.height) * CGFloat(photo.focusY) / 100
                context.draw(Image(uiImage: image), in: CGRect(x: x, y: y, width: w, height: h))
            } else {
                context.fill(Path(box), with: .color(photo.color.color))
            }
            if dim > 0 { context.fill(Path(box), with: .color(.black.opacity(dim))) }
        }
        .task(id: photo.url) {
            guard let url = photo.url, let images else { return }
            if let hit = images.cached(url) {
                image = hit
            } else {
                image = await images.load(url)
            }
        }
        .accessibilityHidden(true)
    }
}

/// The Photo look's photo, for a row's trailing `background`: `alpha` is the touch opacity (`RowCover.photoAlpha`, a
/// closed task's `RowCover.photoDoneAlpha`).
public struct RowCoverPhoto: View {
    public let photo: CoverPhoto
    public let alpha: Double

    public init(_ photo: CoverPhoto, alpha: Double) {
        self.photo = photo
        self.alpha = alpha
    }

    @Environment(\.dope) private var dope

    public var body: some View {
        let r = dope.shapes.radiusControl
        CoverPicture(photo)
            .frame(width: RowCover.photoWidth)
            .padding(.vertical, RowCover.photoInset)
            .mask {
                LinearGradient(
                    stops: [.init(color: .clear, location: 0), .init(color: .black, location: RowCover.maskFullAt)],
                    startPoint: .leading, endPoint: .trailing
                )
            }
            .clipShape(UnevenRoundedRectangle(bottomTrailingRadius: r, topTrailingRadius: r))
            .opacity(alpha)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .trailing)
    }
}

/// The Thumbnail look's capsule: the photo in the control's corner, under the dim, on a hairline.
public struct RowCoverThumb: View {
    public let photo: CoverPhoto

    public init(_ photo: CoverPhoto) { self.photo = photo }

    @Environment(\.dope) private var dope

    public var body: some View {
        let shape = dope.shapes.control
        CoverPicture(photo)
            .frame(width: 36, height: 20)
            .clipShape(shape)
            .overlay(shape.stroke(dope.colors.border.color, lineWidth: 1))
    }
}

/// The row covers' sizes and opacities (Android's `RowCover.kt`).
public nonisolated enum RowCover {
    /// The Photo look's opacity on a touch screen (the web's `@media (hover: none)`), and a closed task row's.
    public static let photoAlpha = 0.3
    public static let photoDoneAlpha = 0.45
    static let photoWidth: CGFloat = 112
    static let photoInset: CGFloat = 3
    static let maskFullAt: CGFloat = 0.85
}
