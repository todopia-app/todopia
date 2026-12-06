// Port of apps/android/model/src/main/kotlin/com/todopia/model/calendar/Layout.kt
// web/src/lib/model/calendar.ts (layoutDay, layoutHeader).
public import TPCore

/// A card's column among the side-by-side columns of its overlap cluster.
public struct ColumnPlacement: Hashable, Sendable {
    public let column: Int
    public let columns: Int

    public init(column: Int, columns: Int) {
        self.column = column
        self.columns = columns
    }
}

/// Side-by-side columns of one day's cards (foundation §9.3). Items are packed greedily by start, then longer first,
/// then id; an item takes the first column whose last card has ended, and every item of an overlap cluster gets the
/// cluster's column count as `columns`. For packing an item is never shorter than `minPackMin` minutes.
public func layoutDay(_ items: [GridCard]) -> [String: ColumnPlacement] {
    if items.isEmpty { return [:] }
    @inline(__always) func packedEnd(_ i: GridCard) -> Int { max(i.endMin, i.startMin + minPackMin) }
    let sorted = items.sorted { a, b in
        if a.startMin != b.startMin { return a.startMin < b.startMin }
        let ea = packedEnd(a)
        let eb = packedEnd(b)
        if ea != eb { return ea > eb }
        return codeUnitLess(a.id, b.id)
    }
    var out: [String: ColumnPlacement] = [:]
    out.reserveCapacity(items.count)
    var clusterEnd = Int.min
    var columnEnds: [Int] = []
    var cluster: [(id: String, column: Int)] = []

    func close() {
        for (id, column) in cluster { out[id] = ColumnPlacement(column: column, columns: columnEnds.count) }
        cluster.removeAll(keepingCapacity: true)
        columnEnds.removeAll(keepingCapacity: true)
    }
    for item in sorted {
        if item.startMin >= clusterEnd { close() }
        let end = packedEnd(item)
        let column = columnEnds.firstIndex { $0 <= item.startMin } ?? columnEnds.count
        if column == columnEnds.count { columnEnds.append(end) } else { columnEnds[column] = end }
        cluster.append((item.id, column))
        clusterEnd = cluster.count == 1 ? end : max(clusterEnd, end)
    }
    close()
    return out
}

/// The days a header is laid out for, epoch days, inclusive.
public struct DayRange: Hashable, Sendable {
    public let from: EpochDay
    public let to: EpochDay

    public init(_ from: EpochDay, _ to: EpochDay) {
        self.from = from
        self.to = to
    }

    public var width: Int { to - from + 1 }
}

/// A header bar placed: `startCol` and `span` are in days of the laid-out range.
public struct Lane: Hashable, Sendable {
    public let id: String
    public let lane: Int
    public let startCol: Int
    public let span: Int

    public init(_ id: String, lane: Int, startCol: Int, span: Int) {
        self.id = id
        self.lane = lane
        self.startCol = startCol
        self.span = span
    }
}

public struct HeaderLayout: Hashable, Sendable {
    public let lanes: [Lane]
    public let laneCount: Int

    public init(lanes: [Lane], laneCount: Int) {
        self.lanes = lanes
        self.laneCount = laneCount
    }
}

/// Packs header bars into lanes for `range`. Bars are clipped to the range, ordered by `headerOrder`, and placed
/// greedily in the lowest free lane. With `prev` (the last assignment, id to lane), a bar that is still there keeps its
/// lane while that lane is free, so new bars never move it; the rest take the lowest free lane. `lanes` holds every bar
/// (the calendar renders them all and scrolls the header when they need more lanes than it shows); `laneCount` counts
/// the lanes used.
public func layoutHeader(_ range: DayRange, _ items: [HeaderItem], prev: [String: Int]? = nil) -> HeaderLayout {
    let width = range.width
    let bars = items.filter { $0.to >= range.from && $0.from <= range.to }.sorted(by: headerOrder)
    var taken: [[Bool]] = [] // per lane, the columns in use

    func fits(_ lane: Int, _ from: Int, _ span: Int) -> Bool {
        guard lane < taken.count else { return true }
        for c in from..<(from + span) where taken[lane][c] { return false }
        return true
    }

    func place(_ lane: Int, _ from: Int, _ span: Int) {
        while taken.count <= lane { taken.append([Bool](repeating: false, count: width)) }
        for c in from..<(from + span) { taken[lane][c] = true }
    }
    var placed: [String: Lane] = [:]
    placed.reserveCapacity(bars.count)
    for pass in [true, false] {
        for bar in bars {
            let kept = prev?[bar.id]
            if (kept != nil) != pass { continue }
            let startCol = max(bar.from, range.from) - range.from
            let span = min(bar.to, range.to) - range.from + 1 - startCol
            var lane = 0
            if let kept, kept >= 0, fits(kept, startCol, span) { lane = kept }
            while !fits(lane, startCol, span) { lane += 1 }
            place(lane, startCol, span)
            placed[bar.id] = Lane(bar.id, lane: lane, startCol: startCol, span: span)
        }
    }
    return HeaderLayout(lanes: bars.compactMap { placed[$0.id] }, laneCount: taken.count)
}
