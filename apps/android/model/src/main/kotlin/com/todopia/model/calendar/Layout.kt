// Port of web/src/lib/model/calendar.ts (layoutDay, layoutHeader)
package com.todopia.model.calendar

/** A card's column among the side-by-side columns of its overlap cluster. */
data class ColumnPlacement(val column: Int, val columns: Int)

/**
 * Side-by-side columns of one day's cards (foundation §9.3). Items are packed greedily by start, then longer first,
 * then id; an item takes the first column whose last card has ended, and every item of an overlap cluster gets the
 * cluster's column count as `columns`. For packing an item is never shorter than [MIN_PACK_MIN] minutes.
 */
fun layoutDay(items: List<GridItem>): Map<String, ColumnPlacement> {
    if (items.isEmpty()) return emptyMap()
    fun packedEnd(i: GridItem) = maxOf(i.endMin, i.startMin + MIN_PACK_MIN)
    val sorted = items.sortedWith { a, b ->
        if (a.startMin != b.startMin) {
            a.startMin.compareTo(b.startMin)
        } else if (packedEnd(a) != packedEnd(b)) {
            packedEnd(b).compareTo(packedEnd(a))
        } else {
            a.id.compareTo(b.id)
        }
    }
    val out = HashMap<String, ColumnPlacement>(items.size * 2)
    var clusterEnd = Int.MIN_VALUE
    val columnEnds = ArrayList<Int>()
    val cluster = ArrayList<Pair<String, Int>>()

    fun close() {
        for ((id, column) in cluster) out[id] = ColumnPlacement(column, columnEnds.size)
        cluster.clear()
        columnEnds.clear()
    }
    for (item in sorted) {
        if (item.startMin >= clusterEnd) close()
        val end = packedEnd(item)
        var column = columnEnds.indexOfFirst { it <= item.startMin }
        if (column == -1) column = columnEnds.size
        if (column == columnEnds.size) columnEnds += end else columnEnds[column] = end
        cluster += item.id to column
        clusterEnd = if (cluster.size == 1) end else maxOf(clusterEnd, end)
    }
    close()
    return out
}

/** The days a header is laid out for, epoch days, inclusive. */
data class DayRange(val from: Int, val to: Int) {
    val width: Int get() = to - from + 1
}

/** A header bar placed: [startCol] and [span] are in days of the laid-out range. */
data class Lane(val id: String, val lane: Int, val startCol: Int, val span: Int)

data class HeaderLayout(val lanes: List<Lane>, val laneCount: Int)

/**
 * Packs header bars into lanes for [range]. Bars are clipped to the range, ordered by [headerOrder], and placed
 * greedily in the lowest free lane. With [prev] (the last assignment, id to lane), a bar that is still there keeps
 * its lane while that lane is free, so new bars never move it; the rest take the lowest free lane. `lanes` holds
 * every bar (the calendar renders them all and scrolls the header when they need more lanes than it shows);
 * `laneCount` counts the lanes used.
 */
fun layoutHeader(range: DayRange, items: List<HeaderItem>, prev: Map<String, Int>? = null): HeaderLayout {
    val width = range.width
    val bars = items.filter { it.to >= range.from && it.from <= range.to }.sortedWith(headerOrder)
    val taken = ArrayList<BooleanArray>() // per lane, the columns in use

    fun fits(lane: Int, from: Int, span: Int): Boolean {
        val cols = taken.getOrNull(lane) ?: return true
        for (c in from until from + span) if (cols[c]) return false
        return true
    }

    fun place(lane: Int, from: Int, span: Int) {
        while (taken.size <= lane) taken += BooleanArray(width)
        taken[lane].fill(true, from, from + span)
    }
    val placed = HashMap<String, Lane>(bars.size * 2)
    for (pass in booleanArrayOf(true, false)) {
        for (bar in bars) {
            val kept = prev?.get(bar.id)
            if ((kept != null) != pass) continue
            val startCol = maxOf(bar.from, range.from) - range.from
            val span = minOf(bar.to, range.to) - range.from + 1 - startCol
            var lane = if (kept != null && fits(kept, startCol, span)) kept else 0
            while (!fits(lane, startCol, span)) lane++
            place(lane, startCol, span)
            placed[bar.id] = Lane(bar.id, lane, startCol, span)
        }
    }
    return HeaderLayout(bars.map { placed.getValue(it.id) }, taken.size)
}
