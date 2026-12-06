// Port of apps/android/model/src/main/kotlin/com/todopia/model/attachments/AttachmentRefs.kt
// web/src/lib/model/attachment.ts (attachmentRefs, parseRefTarget) and server/internal/planner/attachment Refs. A scan
// over UTF-8 bytes: the prefix and a canonical id are ASCII, so a byte scan finds exactly what the UTF-16 scan finds.

private let prefix = Array("att:".utf8)
private let uuidLength = 36

/// The smallest and largest `?w=` of a sized image, in per cent of the text column.
private let widthMin = 20
private let widthMax = 100

private func isCanonicalUuid(_ u: ArraySlice<UInt8>) -> Bool {
    guard u.count == uuidLength else { return false }
    for (i, c) in u.enumerated() {
        let ok = (i == 8 || i == 13 || i == 18 || i == 23)
            ? c == UInt8(ascii: "-")
            : (UInt8(ascii: "0")...UInt8(ascii: "9")).contains(c) || (UInt8(ascii: "a")...UInt8(ascii: "f")).contains(c)
        if !ok { return false }
    }
    return true
}

/// The index of the next `att:` at or after `from`, or nil.
private func find(_ u: [UInt8], from: Int) -> Int? {
    var i = from
    while i + prefix.count <= u.count {
        if u[i] == prefix[0], u[i + 1] == prefix[1], u[i + 2] == prefix[2], u[i + 3] == prefix[3] { return i }
        i += 1
    }
    return nil
}

/// The attachments a description refers to: every `att:` followed by a canonical lowercase UUID, wherever it stands
/// (code spans and fences included: over-counting only keeps a file alive), unique, in order of first occurrence. What
/// follows the UUID (`?w=50`, `)`) is not part of it; upper case is not a reference. Shares
/// `proto/testdata/attachments/refs.json` with the server's `attachment.Refs`.
public func attachmentRefs(_ md: String) -> [String] {
    let u = Array(md.utf8)
    var out: [String] = []
    var seen = Set<String>()
    var i = 0
    while let j = find(u, from: i) {
        let start = j + prefix.count
        i = start
        let id = u[start..<min(u.count, start + uuidLength)]
        if !isCanonicalUuid(id) { continue }
        let s = String(decoding: id, as: UTF8.self)
        if seen.insert(s).inserted { out.append(s) }
        i = start + uuidLength
    }
    return out
}

/// The target of a reference: the attachment id and, on an image, its width in per cent.
public struct AttRef: Hashable, Sendable {
    public let id: String
    public let width: Int?

    public init(_ id: String, width: Int? = nil) {
        self.id = id
        self.width = width
    }
}

/// Reads the target of a link or image, `att:<uuid>[?w=n]`; nil for anything else (an ordinary URL, upper case, a short
/// or braced id). A width outside 20-100, or anything else after the id, is ignored: the target is still a reference,
/// shown at its default size.
public func parseRefTarget(_ href: String) -> AttRef? {
    let u = Array(href.utf8)
    guard u.starts(with: prefix) else { return nil }
    let id = u[prefix.count..<min(u.count, prefix.count + uuidLength)]
    guard isCanonicalUuid(id) else { return nil }
    let ref = String(decoding: id, as: UTF8.self)
    let rest = u[(prefix.count + uuidLength)...]
    guard rest.starts(with: Array("?w=".utf8)) else { return AttRef(ref) }
    let digits = rest.dropFirst(3)
    let valid = (1...3).contains(digits.count) && digits.first.map { $0 >= UInt8(ascii: "1") && $0 <= UInt8(ascii: "9") } == true
        && digits.allSatisfy { $0 >= UInt8(ascii: "0") && $0 <= UInt8(ascii: "9") }
    let width = valid ? digits.reduce(0) { $0 * 10 + Int($1 - UInt8(ascii: "0")) } : -1
    return (widthMin...widthMax).contains(width) ? AttRef(ref, width: width) : AttRef(ref)
}
