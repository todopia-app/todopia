// Port of apps/android/auth/src/test/kotlin/com/todopia/auth/PkceTest.kt
import Foundation
import Testing
@testable import TPAuth

/// SplitMix64: a seeded generator for the determinism test (never for real verifiers).
private struct SeededGenerator: RandomNumberGenerator {
    var state: UInt64

    mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }
}

struct PKCETests {
    @Test func rfc7636AppendixBVector() {
        #expect(PKCE.challenge(for: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk") == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
    }

    @Test func generatedPairIsWhatTheServerValidates() {
        let pair = PKCE.generate()
        #expect(pair.verifier.count == 43)
        #expect(PKCE.isValidVerifier(pair.verifier))
        #expect(pair.challenge.count == 43)
        #expect(pair.challenge.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") })
        #expect(PKCE.challenge(for: pair.verifier) == pair.challenge)
    }

    @Test func pairsDiffer() {
        #expect(PKCE.generate().verifier != PKCE.generate().verifier)
    }

    @Test func aSeededGeneratorIsDeterministic() {
        var a = SeededGenerator(state: 7)
        var b = SeededGenerator(state: 7)
        #expect(PKCE.generate(using: &a) == PKCE.generate(using: &b))
        var c = SeededGenerator(state: 8)
        var d = SeededGenerator(state: 7)
        #expect(PKCE.generate(using: &c) != PKCE.generate(using: &d))
    }

    @Test func base64URLHasNoPaddingAndNoStandardAlphabet() {
        // 0xFB 0xFF encodes to "+/8=" in standard base64.
        #expect(PKCE.base64URL(Data([0xFB, 0xFF])) == "-_8")
    }

    @Test func verifierRules() {
        #expect(PKCE.isValidVerifier(String(repeating: "a", count: 43)))
        #expect(PKCE.isValidVerifier(String(String(repeating: "A-._~z9", count: 19).prefix(128))))
        #expect(!PKCE.isValidVerifier(String(repeating: "a", count: 42)))
        #expect(!PKCE.isValidVerifier(String(repeating: "a", count: 129)))
        #expect(!PKCE.isValidVerifier(String(repeating: "a", count: 42) + "+"))
        #expect(!PKCE.isValidVerifier(String(repeating: "a", count: 42) + " "))
        #expect(!PKCE.isValidVerifier(String(repeating: "a", count: 42) + "é"))
    }

    @Test func descriptionsHideTheVerifier() {
        let pair = PKCE.generate()
        #expect(!String(describing: pair).contains(pair.verifier))
        #expect(!String(reflecting: pair).contains(pair.verifier))
        var dumped = ""
        dump(pair, to: &dumped)
        #expect(!dumped.contains(pair.verifier))
    }
}
