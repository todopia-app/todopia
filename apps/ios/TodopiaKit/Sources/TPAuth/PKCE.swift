// Port of apps/android/auth/src/main/kotlin/com/todopia/auth/Pkce.kt
import CryptoKit
import Foundation

/// A PKCE pair (RFC 7636): the `verifier` stays in the app, the `challenge` goes to the server's start URL. The
/// verifier never appears in a description or a mirror.
public struct PKCEPair: Equatable, Hashable, Sendable, CustomStringConvertible, CustomReflectable {
    public let verifier: String
    public let challenge: String

    public init(verifier: String, challenge: String) {
        self.verifier = verifier
        self.challenge = challenge
    }

    public var description: String { "PKCEPair(challenge: \(challenge), verifier: <redacted>)" }

    public var customMirror: Mirror { Mirror(self, children: ["challenge": challenge, "verifier": "<redacted>"]) }
}

/// PKCE S256 for the native OAuth handoff (ADR 0044; the server validates in server/internal/identity/session/handoff.go:
/// a challenge is exactly 43 base64url characters of a sha256, a verifier 43 to 128 characters of `[A-Za-z0-9-._~]`).
public enum PKCE {
    private static let verifierBytes = 32 // 43 base64url characters
    private static let minVerifier = 43
    private static let maxVerifier = 128

    /// A fresh pair from the system's cryptographically secure generator.
    public static func generate() -> PKCEPair {
        var system = SystemRandomNumberGenerator()
        return generate(using: &system)
    }

    /// A pair from `generator` (tests pass a seeded one; the app uses `generate()`).
    public static func generate(using generator: inout some RandomNumberGenerator) -> PKCEPair {
        var bytes = [UInt8]()
        bytes.reserveCapacity(verifierBytes)
        while bytes.count < verifierBytes {
            withUnsafeBytes(of: generator.next() as UInt64) { bytes.append(contentsOf: $0) }
        }
        let verifier = base64URL(Data(bytes.prefix(verifierBytes)))
        return PKCEPair(verifier: verifier, challenge: challenge(for: verifier))
    }

    /// `base64url(sha256(verifier))` without padding (always 43 characters).
    public static func challenge(for verifier: String) -> String {
        base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))
    }

    /// Whether `verifier` is a valid RFC 7636 §4.1 code verifier.
    public static func isValidVerifier(_ verifier: String) -> Bool {
        (minVerifier...maxVerifier).contains(verifier.unicodeScalars.count)
            && verifier.unicodeScalars.allSatisfy(isUnreserved)
    }

    private static func isUnreserved(_ c: Unicode.Scalar) -> Bool {
        ("A"..."Z").contains(c) || ("a"..."z").contains(c) || ("0"..."9").contains(c)
            || c == "-" || c == "." || c == "_" || c == "~"
    }

    /// RFC 4648 §5 without padding.
    static func base64URL(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
