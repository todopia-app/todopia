// No Kotlin counterpart: `Math.floorDiv` / `Math.floorMod` of the JDK, which the Kotlin model calls (TPCore keeps its
// own copies private).

/// The quotient rounded toward negative infinity (`Math.floorDiv`).
@inline(__always)
func floorDiv(_ a: Int, _ b: Int) -> Int {
    let q = a / b
    return (a % b != 0 && (a < 0) != (b < 0)) ? q - 1 : q
}

/// The remainder with the sign of the divisor (`Math.floorMod`).
@inline(__always)
func floorMod(_ a: Int, _ b: Int) -> Int {
    let r = a % b
    return (r != 0 && (r < 0) != (b < 0)) ? r + b : r
}
