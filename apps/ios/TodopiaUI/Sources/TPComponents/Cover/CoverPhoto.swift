// Port of the data half of apps/android/components/src/main/kotlin/com/todopia/components/cover/CoverPaint.kt
// (web `coverStyle`): a cover as a surface paints it — the rendition URL, the stored colour shown before the photo
// arrives, the focal point, and the cover's identity.
public import TPDesign
public import TPModel
public import TPProto

/// How a cover shows on a row (the synced `sidebar_covers`).
public nonisolated enum RowCoverLook: Hashable, Sendable {
    case photo
    case thumbnail

    /// The synced choice as a row draws it.
    public init(_ choice: SidebarCoversChoice) {
        self = choice == .thumbnail ? .thumbnail : .photo
    }
}

/// A cover as a surface paints it: the rendition's `url` for its size (nil: the colour only), the stored `color`, the
/// focal point in percent and the cover's `ref` (its identity: tests find covered rows by it, not by pixels).
public nonisolated struct CoverPhoto: Hashable, Sendable {
    public let url: String?
    public let color: RGBA
    public let focusX: Int
    public let focusY: Int
    public let ref: String

    public init(url: String?, color: RGBA, focusX: Int, focusY: Int, ref: String) {
        self.url = url
        self.color = color
        self.focusX = focusX
        self.focusY = focusY
        self.ref = ref
    }
}

/// `#rgb[a]` / `#rrggbb[aa]` as a colour (the web's check); anything else is transparent.
public nonisolated func coverColor(_ hex: String) -> RGBA {
    let u = Array(hex.utf8)
    guard u.first == UInt8(ascii: "#"), [4, 5, 7, 9].contains(u.count) else { return RGBA(0) }
    var digits: [UInt32] = []
    for c in u.dropFirst() {
        switch c {
        case UInt8(ascii: "0")...UInt8(ascii: "9"): digits.append(UInt32(c - UInt8(ascii: "0")))
        case UInt8(ascii: "a")...UInt8(ascii: "f"): digits.append(UInt32(c - UInt8(ascii: "a") + 10))
        case UInt8(ascii: "A")...UInt8(ascii: "F"): digits.append(UInt32(c - UInt8(ascii: "A") + 10))
        default: return RGBA(0)
        }
    }
    let channels: [UInt32] = digits.count <= 4
        ? digits.map { $0 * 17 }
        : stride(from: 0, to: digits.count, by: 2).map { digits[$0] * 16 + digits[$0 + 1] }
    let a = channels.count > 3 ? channels[3] : 255
    return RGBA(a << 24 | channels[0] << 16 | channels[1] << 8 | channels[2])
}

/// The photo of `cover` for a surface of `size`; nil for no cover.
public nonisolated func coverPhoto(_ cover: PbTaskCover?, _ size: CoverSize) -> CoverPhoto? {
    guard let cover else { return nil }
    return CoverPhoto(
        url: coverUrl(cover, size), color: coverColor(cover.color), focusX: clampFocus(Int(cover.focusX)),
        focusY: clampFocus(Int(cover.focusY)), ref: cover.ref
    )
}
