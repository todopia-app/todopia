// Port of apps/android/model/src/main/kotlin/com/todopia/model/cover/CoverCredit.kt
// web/src/lib/model/cover-credit.ts (task cover spec A18, Unsplash's attribution guideline): the links "Photo by <name>
// on Unsplash" names, both with the UTM parameters. Pure.

/// Unsplash's attribution parameters on every link to it (their guidelines; A18).
public let unsplashUtm = "utm_source=todopia&utm_medium=referral"

/// The photographer's `name`, their `profile` and Unsplash's home (`unsplash`), both links with the UTM parameters.
public struct CoverCredit: Hashable, Sendable {
    public let name: String
    public let profile: String
    public let unsplash: String

    public init(name: String, profile: String, unsplash: String) {
        self.name = name
        self.profile = profile
        self.unsplash = unsplash
    }
}

/// The credit of a photo by `authorName` (`@authorUsername` on Unsplash); `encodeURIComponent` of the username.
public func unsplashCredit(_ authorName: String, _ authorUsername: String) -> CoverCredit {
    CoverCredit(
        name: authorName,
        profile: "https://unsplash.com/@\(encodeComponent(authorUsername))?\(unsplashUtm)",
        unsplash: "https://unsplash.com/?\(unsplashUtm)"
    )
}

/// JS `encodeURIComponent`: every UTF-8 byte but `A-Z a-z 0-9 - _ . ! ~ * ' ( )` as `%XX` (upper-case hex).
func encodeComponent(_ s: String) -> String {
    let hex = Array("0123456789ABCDEF".utf8)
    var out: [UInt8] = []
    out.reserveCapacity(s.utf8.count)
    for b in s.utf8 {
        switch b {
        case UInt8(ascii: "A")...UInt8(ascii: "Z"), UInt8(ascii: "a")...UInt8(ascii: "z"),
             UInt8(ascii: "0")...UInt8(ascii: "9"), UInt8(ascii: "-"), UInt8(ascii: "_"), UInt8(ascii: "."),
             UInt8(ascii: "!"), UInt8(ascii: "~"), UInt8(ascii: "*"), UInt8(ascii: "'"), UInt8(ascii: "("),
             UInt8(ascii: ")"):
            out.append(b)
        default:
            out.append(UInt8(ascii: "%"))
            out.append(hex[Int(b >> 4)])
            out.append(hex[Int(b & 0x0F)])
        }
    }
    return String(decoding: out, as: UTF8.self)
}
