// Port of apps/android/commands/src/main/kotlin/com/todopia/commands/HeaderGroup.kt
// web/src/lib/model/header-order.ts `startGroup`, `groupAt` (ADR 0021): the header bars that start on one day, the
// task's own and the virtual occurrences of series, in the header's order — what a header reorder rewrites.
import Foundation
import TPCore
import TPModel

extension CommandContext {
    /// The start group of epoch day `day` on the device's clock, as the bars `headerDropKeys` reads.
    func headerGroup(_ day: EpochDay) -> [HeaderBar] {
        let own = dayItems(reader, day: day, zone: zone).header
        let now = now
        let virtual = occurrenceItems(calendarSeries(reader), from: day, to: day, zone: zone) { tz in
            wallClock(now, tz).day
        }.header
        return (own + virtual).filter { $0.from == day }.sorted(by: headerOrder).map { HeaderBar($0.task, $0.key) }
    }
}
