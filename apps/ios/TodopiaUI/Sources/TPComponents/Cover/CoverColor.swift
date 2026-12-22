// Port of `coverColor` of apps/android/components/src/main/kotlin/com/todopia/components/cover/CoverPaint.kt: the stored
// colour a cover shows before its photo arrives. The calendar and the editor paint the photo themselves; a row shows none.
public import TPDesign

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
