// Port of web/src/lib/model/time-axis.test.ts: the shared corpus `proto/testdata/time-axis/cases.json` (every check of
// every case) and the web's property tests ("Hide the night", spec 2026-11-30 §3, ADR 0056).
import Foundation
import Testing
@testable import TPModel

struct TimeAxisCorpusTests {
    private static func cases() throws -> [JSONObject] {
        guard let list = try corpus("time-axis/cases.json") as? [Any] else { throw CorpusError(description: "not a list") }
        return try list.map(JSONObject.init)
    }

    private func int(_ o: JSONObject, _ key: String) throws -> Int {
        guard let n = o.raw[key] as? NSNumber else { throw CorpusError(description: "no number \(key)") }
        return n.intValue
    }

    private func double(_ o: [String: Any], _ key: String) throws -> Double {
        guard let n = o[key] as? NSNumber else { throw CorpusError(description: "no number \(key)") }
        return n.doubleValue
    }

    private func bool(_ o: JSONObject, _ key: String) throws -> Bool {
        guard let n = o.raw[key] as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else {
            throw CorpusError(description: "no bool \(key)")
        }
        return n.boolValue
    }

    @Test func everyCaseOfTheCorpus() throws {
        let all = try Self.cases()
        #expect(all.count >= 20)
        for c in all {
            let name = try c.str("name")
            let start = try int(c, "start")
            let end = try int(c, "end")
            let axis = axisOf(Night(hidden: try bool(c, "hidden"), start: start, end: end), open: try bool(c, "open"))
            for k in try c.objects("checks") {
                let r = k.raw
                let shapes = ["place", "minuteAt", "hiddenWhole", "nextVisible", "validNight", "axis", "nightLabel"]
                    .filter { r[$0] != nil }
                #expect(shapes.count == 1, "\(name): an unrecognised check \(r)")
                if let want = r["validNight"] as? Bool {
                    let a = try int(k, "a")
                    let b = try int(k, "b")
                    #expect(validNight(start: a, end: b) == want, "\(name): validNight \(a)-\(b)")
                }
                if let want = r["axis"] as? [String: Any] {
                    let pieces = (want["pieces"] as? [[NSNumber]] ?? []).map { NightPiece(from: $0[0].intValue, to: $0[1].intValue) }
                    #expect(axis.pieces == pieces, "\(name): pieces")
                    #expect(axis.collapsed == (want["collapsed"] as? Bool), "\(name): collapsed")
                }
                if let want = r["nightLabel"] as? String {
                    #expect(nightLabel(start: start, end: end, hour12: try bool(k, "hour12")) == want, "\(name): label")
                }
                if let want = r["place"] as? [String: Any] {
                    let m = try int(k, "m")
                    let got = axis.place(Double(m))
                    #expect(got.vis == (try double(want, "vis")), "\(name): place \(m) vis")
                    #expect(got.strips == (try double(want, "strips")), "\(name): place \(m) strips")
                }
                if let want = r["minuteAt"] as? [String: Any] {
                    let y = try double(k.raw, "y")
                    let got = axis.minuteAt(y, px: try double(k.raw, "px"))
                    #expect(abs(got.minute - (try double(want, "minute"))) < 1e-6, "\(name): minuteAt \(y)")
                    #expect(got.piece == (want["piece"] as? NSNumber)?.intValue, "\(name): piece at \(y)")
                }
                if r.keys.contains("hiddenWhole") {
                    let s = try int(k, "start")
                    let e = try int(k, "end")
                    let want = (r["hiddenWhole"] as? NSNumber)?.intValue
                    #expect(axis.hiddenWhole(s, e) == want, "\(name): hiddenWhole \(s)-\(e)")
                }
                if let want = r["nextVisible"] as? NSNumber {
                    let m = try int(k, "m")
                    #expect(axis.nextVisible(m) == want.intValue, "\(name): nextVisible \(m)")
                }
            }
        }
    }
}

struct TimeAxisTests {
    private func collapsed(_ s: Int, _ e: Int) -> TimeAxis { axisOf(Night(hidden: true, start: s, end: e), open: false) }

    @Test func equalityIsTheSamePiecesAndCollapsedState() {
        let night = Night(hidden: true, start: 60, end: 420)
        #expect(axisOf(night, open: false) == axisOf(Night(hidden: true, start: 60, end: 420), open: false))
        #expect(axisOf(night, open: false) != axisOf(night, open: true))
        #expect(axisOf(night, open: false) != collapsed(60, 480))
        #expect(collapsed(1380, 420) != collapsed(1380, 0))
        #expect(TimeAxis.identity == axisOf(Night(hidden: false, start: 60, end: 420), open: false))
    }

    @Test func minuteAtInvertsYAtOutsideTheStripsAndIsMonotonic() {
        for (s, e) in [(60, 420), (1380, 420), (0, 480), (1320, 0)] {
            let a = collapsed(s, e)
            var prev = -1.0
            for m in 0...1440 {
                let y = a.yAt(Double(m), px: 0.8)
                #expect(y >= prev)
                prev = y
                let got = a.minuteAt(y, px: 0.8)
                #expect(abs(got.minute - Double(m)) < 1e-6, "\(s)-\(e) at \(m)")
                #expect(got.piece == a.pieceOf(Double(m)), "\(s)-\(e) piece at \(m)")
            }
            #expect(abs(a.dayHeight(px: 0.8) - (Double(a.visibleMin) * 0.8 + Double(a.stripCount) * stripPoints)) < 1e-6)
        }
    }

    @Test func openAndIdentityAxesAreLinear() {
        let open = axisOf(Night(hidden: true, start: 60, end: 420), open: true)
        for a in [TimeAxis.identity, open, axisOf(Night(hidden: false, start: 60, end: 420), open: false)] {
            #expect(a.isIdentity)
            for m in stride(from: 0, through: 1440, by: 15) { #expect(abs(a.yAt(Double(m), px: 0.8) - Double(m) * 0.8) < 1e-6) }
            #expect(abs(a.dayHeight(px: 0.8) - 1440 * 0.8) < 1e-6)
            #expect(a.stripCount == 0)
            #expect(a.pieceOf(100) == nil)
        }
    }

    @Test func aCollapsedAxisIsNotTheIdentity() {
        let a = collapsed(60, 420)
        #expect(!a.isIdentity)
        #expect(a.visibleMin == 1080)
        #expect(a.stripCount == 1)
        #expect(a.pieceOf(60) == 0)
        #expect(a.pieceOf(419) == 0)
        #expect(a.pieceOf(420) == nil)
    }

    @Test func nightPiecesAreOneOrTwoNeverAnEmptyOne() {
        #expect(nightPieces(start: 60, end: 420) == [NightPiece(from: 60, to: 420)])
        #expect(nightPieces(start: 1380, end: 420) == [NightPiece(from: 0, to: 420), NightPiece(from: 1380, to: 1440)])
        #expect(nightPieces(start: 1320, end: 0) == [NightPiece(from: 1320, to: 1440)])
        #expect(nightPieces(start: 0, end: 480) == [NightPiece(from: 0, to: 480)])
    }

    /// iOS only: the hold to open's delay is the web's `NIGHT_HOLD_MS` and the strip the web's `STRIP_PX`.
    @Test func theHoldAndTheStripAreTheWebs() {
        #expect(nightHoldSeconds == 0.6)
        #expect(stripPoints == 24)
    }
}
