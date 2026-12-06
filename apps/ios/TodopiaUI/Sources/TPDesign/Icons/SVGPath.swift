// Port of the path parsing of apps/android/ui/src/main/kotlin/com/todopia/ui/icons/FeatherBuilder.kt (Compose's
// `addPathNodes`): a parser of SVG path data into a Core Graphics path.
import CoreGraphics
import Foundation

/// A malformed path string, with the offset (in UTF-8 bytes) it was found at.
public nonisolated enum SVGPathError: Error, Equatable {
    case unexpectedCharacter(offset: Int)
    case missingNumber(offset: Int)
    case invalidFlag(offset: Int)
    case missingMoveTo
}

/// Parses SVG path data: `M L H V C S Q T A Z`, absolute and relative, with implicit repeats, numbers written
/// together (`1-1`, `.5.5`) and arc flags without separators. Arcs become cubic curves (at most a quarter turn each).
public nonisolated enum SVGPath {
    public static func parse(_ data: String) throws -> CGPath {
        var parser = Parser(bytes: Array(data.utf8))
        return try parser.run()
    }

    private struct Parser {
        let bytes: [UInt8]
        var index = 0
        let path = CGMutablePath()
        var current = CGPoint.zero
        var subpathStart = CGPoint.zero
        /// The previous cubic's second control point (for `S`) or quadratic's control point (for `T`), and its kind.
        var lastControl = CGPoint.zero
        var lastKind: UInt8 = 0

        init(bytes: [UInt8]) {
            self.bytes = bytes
        }

        mutating func run() throws -> CGPath {
            skipSeparators()
            var command: UInt8 = 0
            var hasMoveTo = false
            while index < bytes.count {
                let byte = bytes[index]
                if isLetter(byte) {
                    command = byte
                    index += 1
                } else if command == 0 || command == UInt8(ascii: "z") || command == UInt8(ascii: "Z") {
                    throw SVGPathError.unexpectedCharacter(offset: index)
                }
                if !hasMoveTo, command != UInt8(ascii: "M"), command != UInt8(ascii: "m") {
                    throw SVGPathError.missingMoveTo
                }
                hasMoveTo = true
                try apply(command)
                // After M, further pairs are implicit line-tos.
                if command == UInt8(ascii: "M") { command = UInt8(ascii: "L") }
                if command == UInt8(ascii: "m") { command = UInt8(ascii: "l") }
                skipSeparators()
            }
            return path
        }

        private mutating func apply(_ command: UInt8) throws {
            let relative = command >= UInt8(ascii: "a")
            let origin = relative ? current : .zero
            switch command | 0x20 {  // lower-cased
            case UInt8(ascii: "m"):
                let p = try point(origin)
                path.move(to: p)
                current = p
                subpathStart = p
                lastKind = 0
            case UInt8(ascii: "l"):
                let p = try point(origin)
                path.addLine(to: p)
                current = p
                lastKind = 0
            case UInt8(ascii: "h"):
                let x = try number() + (relative ? current.x : 0)
                current = CGPoint(x: x, y: current.y)
                path.addLine(to: current)
                lastKind = 0
            case UInt8(ascii: "v"):
                let y = try number() + (relative ? current.y : 0)
                current = CGPoint(x: current.x, y: y)
                path.addLine(to: current)
                lastKind = 0
            case UInt8(ascii: "c"):
                let c1 = try point(origin)
                let c2 = try point(origin)
                let end = try point(origin)
                path.addCurve(to: end, control1: c1, control2: c2)
                current = end
                lastControl = c2
                lastKind = UInt8(ascii: "c")
            case UInt8(ascii: "s"):
                let c1 = lastKind == UInt8(ascii: "c") ? reflected() : current
                let c2 = try point(origin)
                let end = try point(origin)
                path.addCurve(to: end, control1: c1, control2: c2)
                current = end
                lastControl = c2
                lastKind = UInt8(ascii: "c")
            case UInt8(ascii: "q"):
                let c = try point(origin)
                let end = try point(origin)
                path.addQuadCurve(to: end, control: c)
                current = end
                lastControl = c
                lastKind = UInt8(ascii: "q")
            case UInt8(ascii: "t"):
                let c = lastKind == UInt8(ascii: "q") ? reflected() : current
                let end = try point(origin)
                path.addQuadCurve(to: end, control: c)
                current = end
                lastControl = c
                lastKind = UInt8(ascii: "q")
            case UInt8(ascii: "a"):
                let rx = try number()
                let ry = try number()
                let rotation = try number()
                let large = try flag()
                let sweep = try flag()
                let end = try point(origin)
                addArc(from: current, rx: rx, ry: ry, rotation: rotation, large: large, sweep: sweep, to: end)
                current = end
                lastKind = 0
            case UInt8(ascii: "z"):
                path.closeSubpath()
                current = subpathStart
                lastKind = 0
            default:
                throw SVGPathError.unexpectedCharacter(offset: index - 1)
            }
        }

        /// The last control point mirrored about the current point.
        private func reflected() -> CGPoint {
            CGPoint(x: 2 * current.x - lastControl.x, y: 2 * current.y - lastControl.y)
        }

        private mutating func point(_ origin: CGPoint) throws -> CGPoint {
            let x = try number()
            let y = try number()
            return CGPoint(x: origin.x + x, y: origin.y + y)
        }

        // MARK: Tokens

        private func isLetter(_ byte: UInt8) -> Bool {
            let lower = byte | 0x20
            return lower >= UInt8(ascii: "a") && lower <= UInt8(ascii: "z") && lower != UInt8(ascii: "e")
        }

        private mutating func skipSeparators() {
            while index < bytes.count, bytes[index] == 0x20 || bytes[index] == 0x2C || bytes[index] == 0x0A
                || bytes[index] == 0x09 || bytes[index] == 0x0D
            {
                index += 1
            }
        }

        /// An arc flag: one `0` or `1`, which may be followed directly by the next number.
        private mutating func flag() throws -> Bool {
            skipSeparators()
            guard index < bytes.count else { throw SVGPathError.missingNumber(offset: index) }
            let byte = bytes[index]
            guard byte == UInt8(ascii: "0") || byte == UInt8(ascii: "1") else {
                throw SVGPathError.invalidFlag(offset: index)
            }
            index += 1
            return byte == UInt8(ascii: "1")
        }

        private mutating func number() throws -> CGFloat {
            skipSeparators()
            let start = index
            var i = index
            if i < bytes.count, bytes[i] == UInt8(ascii: "-") || bytes[i] == UInt8(ascii: "+") { i += 1 }
            var digits = 0
            while i < bytes.count, isDigit(bytes[i]) {
                i += 1
                digits += 1
            }
            if i < bytes.count, bytes[i] == UInt8(ascii: ".") {
                i += 1
                while i < bytes.count, isDigit(bytes[i]) {
                    i += 1
                    digits += 1
                }
            }
            guard digits > 0 else { throw SVGPathError.missingNumber(offset: start) }
            // An exponent: `e` or `E`, an optional sign and digits (only when digits follow).
            if i < bytes.count, bytes[i] | 0x20 == UInt8(ascii: "e") {
                var j = i + 1
                if j < bytes.count, bytes[j] == UInt8(ascii: "-") || bytes[j] == UInt8(ascii: "+") { j += 1 }
                if j < bytes.count, isDigit(bytes[j]) {
                    while j < bytes.count, isDigit(bytes[j]) { j += 1 }
                    i = j
                }
            }
            guard let value = Double(String(decoding: bytes[start..<i], as: UTF8.self)) else {
                throw SVGPathError.missingNumber(offset: start)
            }
            index = i
            return CGFloat(value)
        }

        private func isDigit(_ byte: UInt8) -> Bool {
            byte >= UInt8(ascii: "0") && byte <= UInt8(ascii: "9")
        }

        // MARK: Arcs

        /// Adds an elliptical arc as cubic Béziers (SVG 1.1 implementation notes, F.6): the endpoint form converted
        /// to the centre form, then split into pieces of at most a quarter turn.
        private func addArc(
            from p0: CGPoint, rx rawRx: CGFloat, ry rawRy: CGFloat, rotation: CGFloat, large: Bool, sweep: Bool,
            to p1: CGPoint
        ) {
            if p0 == p1 { return }
            var rx = abs(rawRx)
            var ry = abs(rawRy)
            if rx == 0 || ry == 0 {
                path.addLine(to: p1)
                return
            }
            let phi = rotation * .pi / 180
            let cosPhi = cos(phi)
            let sinPhi = sin(phi)
            let dx = (p0.x - p1.x) / 2
            let dy = (p0.y - p1.y) / 2
            let x1 = cosPhi * dx + sinPhi * dy
            let y1 = -sinPhi * dx + cosPhi * dy
            // Radii too small to span the endpoints are scaled up.
            let lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry)
            if lambda > 1 {
                let scale = lambda.squareRoot()
                rx *= scale
                ry *= scale
            }
            let rx2 = rx * rx
            let ry2 = ry * ry
            let numerator = rx2 * ry2 - rx2 * y1 * y1 - ry2 * x1 * x1
            let denominator = rx2 * y1 * y1 + ry2 * x1 * x1
            var coefficient = denominator == 0 ? 0 : max(0, numerator / denominator).squareRoot()
            if large == sweep { coefficient = -coefficient }
            let cxp = coefficient * rx * y1 / ry
            let cyp = -coefficient * ry * x1 / rx
            let cx = cosPhi * cxp - sinPhi * cyp + (p0.x + p1.x) / 2
            let cy = sinPhi * cxp + cosPhi * cyp + (p0.y + p1.y) / 2
            let theta1 = atan2((y1 - cyp) / ry, (x1 - cxp) / rx)
            let theta2 = atan2((-y1 - cyp) / ry, (-x1 - cxp) / rx)
            var delta = theta2 - theta1
            if !sweep, delta > 0 { delta -= 2 * .pi }
            if sweep, delta < 0 { delta += 2 * .pi }
            let pieces = max(1, Int((abs(delta) / (.pi / 2) - 1e-9).rounded(.up)))
            let step = delta / CGFloat(pieces)
            let handle = 4.0 / 3.0 * tan(step / 4)
            func map(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
                CGPoint(x: cx + cosPhi * rx * x - sinPhi * ry * y, y: cy + sinPhi * rx * x + cosPhi * ry * y)
            }
            for piece in 0..<pieces {
                let a1 = theta1 + CGFloat(piece) * step
                let a2 = a1 + step
                let c1 = map(cos(a1) - handle * sin(a1), sin(a1) + handle * cos(a1))
                let c2 = map(cos(a2) + handle * sin(a2), sin(a2) - handle * cos(a2))
                // The last piece ends exactly on the given endpoint.
                let end = piece == pieces - 1 ? p1 : map(cos(a2), sin(a2))
                path.addCurve(to: end, control1: c1, control2: c2)
            }
        }
    }
}
