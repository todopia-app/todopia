// Port of apps/android/model/src/test/kotlin/com/todopia/model/calendar/DayItemsTest.kt
// web/src/lib/model/calendar.test.ts (dayItems, mergeHeader, occurrenceItems, mergeHeader of occurrences).
import Foundation
import Testing
import TPCore
import TPProto
@testable import TPModel

private let berlin = zone("Europe/Berlin")
private let newYork = zone("America/New_York")
private let berlinId = "Europe/Berlin"

/// C1 off: no rendered day is before a series' today.
private let longAgo = -100_000_000

private func items(_ tasks: PbTask...) -> MapPlannerReader { views(tasks: tasks) }

private func grid(
    _ id: String,
    _ startMin: Int,
    _ endMin: Int,
    _ d: String,
    occ: String? = nil,
    done: Bool = false,
    wontDo: Bool = false
) -> GridCard {
    GridCard(id: id, task: id, occ: occ, day: day(d), startMin: startMin, endMin: endMin, done: done, wontDo: wontDo)
}

private func bar(
    _ id: String,
    _ from: String,
    _ to: String? = nil,
    startMin: Int? = nil,
    occ: String? = nil,
    key: String? = nil,
    done: Bool = false,
    wontDo: Bool = false
) -> HeaderItem {
    HeaderItem(
        id: id, task: id, occ: occ, from: day(from), to: day(to ?? from), startMin: startMin, key: key, done: done,
        wontDo: wontDo
    )
}

private func on(_ r: any PlannerReader, _ d: String, _ z: TimeZone = berlin) -> DayItems { dayItems(r, day: day(d), zone: z) }

private func byId(_ xs: [GridCard]) -> [GridCard] { xs.sorted { $0.id < $1.id } }

private func trashed(_ t: PbTask) -> PbTask { with(t) { $0.deletedAt = tsMs(1) } }

struct DayItemsTests {
    @Test func putsATimedTaskInsideTheDayOnTheGridInWallClockMinutes() {
        let r = items(timedTask("a", "2026-11-16T08:00:00Z", "2026-11-16T09:30:00Z")) // 09:00-10:30 Berlin
        let i = on(r, "2026-11-16")
        #expect(i.grid == [grid("a", 540, 630, "2026-11-16")])
        #expect(i.header.isEmpty)
    }

    @Test func excludesTrashedAndBacklogTasksFlagsDoneOnes() {
        let r = items(
            timedTask("live", "2026-11-16T08:00:00Z", "2026-11-16T09:00:00Z"),
            trashed(timedTask("trashed", "2026-11-16T08:00:00Z", "2026-11-16T09:00:00Z")),
            timedTask("backlog", "2026-11-16T08:00:00Z", "2026-11-16T09:00:00Z", status: .backlog),
            timedTask("done", "2026-11-16T10:00:00Z", "2026-11-16T11:00:00Z", status: .done),
            trashed(allDayTask("trashedAll", "2026-11-16")),
            allDayTask("backlogAll", "2026-11-16", status: .backlog),
            allDayTask("doneAll", "2026-11-16", status: .done)
        )
        let i = on(r, "2026-11-16")
        #expect(byId(i.grid).map { "\($0.id):\($0.done)" } == ["done:true", "live:false"])
        #expect(i.header.map { "\($0.id):\($0.done)" } == ["doneAll:true"])
    }

    @Test func aNoteIsNeverOnTheCalendar() {
        let r = items(timedTask("n", "2026-11-16T08:00:00Z", "2026-11-16T09:00:00Z", status: .note))
        #expect(on(r, "2026-11-16") == DayItems.empty)
    }

    @Test func aTimedTaskCrossingLocalMidnightIsAHeaderItemNotAGridItem() {
        let r = items(timedTask("night", "2026-11-16T22:00:00Z", "2026-11-17T00:00:00Z")) // 23:00-01:00 Berlin
        for d in ["2026-11-16", "2026-11-17"] {
            let i = on(r, d)
            #expect(i.grid.isEmpty)
            #expect(i.header == [bar("night", "2026-11-16", "2026-11-17", startMin: 1380)])
        }
    }

    @Test func aTaskEndingExactlyAtLocalMidnightEndsAtMinute1440OfItsDay() {
        let r = items(timedTask("late", "2026-11-16T21:00:00Z", "2026-11-16T23:00:00Z")) // 22:00-24:00 Berlin
        #expect(on(r, "2026-11-16").grid == [grid("late", 1320, 1440, "2026-11-16")])
        #expect(on(r, "2026-11-17").grid.isEmpty)
    }

    @Test func showsATimedCardAtTheWallTimeOfTheZoneAskedFor() {
        let r = items(timedTask("x", "2026-11-15T23:30:00Z", "2026-11-16T00:30:00Z"))
        // Berlin: 00:30-01:30 on the 16th. New York: 18:30-19:30 on the 15th.
        #expect(on(r, "2026-11-16").grid == [grid("x", 30, 90, "2026-11-16")])
        #expect(on(r, "2026-11-15").grid.isEmpty)
        #expect(on(r, "2026-11-15", newYork).grid == [grid("x", 1110, 1170, "2026-11-15")])
        #expect(on(r, "2026-11-16", newYork).grid.isEmpty)
    }

    @Test func keepsAnAllDayBarOnItsFloatingDatesWhateverTheZone() {
        let r = items(allDayTask("trip", "2026-11-16", "2026-11-18"))
        for z in ["Europe/Berlin", "America/New_York", "Pacific/Auckland"].map(zone) {
            #expect(on(r, "2026-11-15", z).header.isEmpty)
            #expect(on(r, "2026-11-17", z).header == [bar("trip", "2026-11-16", "2026-11-18")])
            #expect(on(r, "2026-11-19", z).header.isEmpty)
        }
    }

    @Test func laysA23hSpringForwardDayOut() {
        // Berlin 2026-03-29: 02:00 -> 03:00. 01:30 CET = 00:30Z, 03:30 CEST = 01:30Z.
        let r = items(
            timedTask("jump", "2026-03-29T00:30:00Z", "2026-03-29T01:30:00Z"),
            timedTask("eve", "2026-03-29T20:00:00Z", "2026-03-29T22:00:00Z")
        )
        let g = on(r, "2026-03-29").grid
        #expect(byId(g) == [
            grid("eve", 1320, 1440, "2026-03-29"), // 22:00-24:00 CEST
            grid("jump", 90, 210, "2026-03-29"), // 01:30-03:30 wall clock
        ])
        for v in layoutDay(g).values { #expect(v.column < v.columns) }
    }

    @Test func placesACardInTheRepeatedFallBackHourByWallClock() {
        // Berlin 2026-10-25: 03:00 CEST -> 02:00 CET. 02:30 first pass = 00:30Z, second = 01:30Z.
        let r = items(
            timedTask("first", "2026-10-25T00:30:00Z", "2026-10-25T00:45:00Z"),
            timedTask("second", "2026-10-25T01:30:00Z", "2026-10-25T01:45:00Z")
        )
        #expect(byId(on(r, "2026-10-25").grid) == [grid("first", 150, 165, "2026-10-25"), grid("second", 150, 165, "2026-10-25")])
    }

    @Test func aCardThatEndsInTheRepeatedHourBeforeItsWallClockStartGetsNoNegativeHeight() {
        // 02:50 CEST (00:50Z) to 02:10 CET (01:10Z): 20 minutes long, but the wall clock reads 02:50 to 02:10.
        let r = items(timedTask("loop", "2026-10-25T00:50:00Z", "2026-10-25T01:10:00Z"))
        let i = on(r, "2026-10-25")
        #expect(i.header.isEmpty)
        #expect(i.grid == [grid("loop", 170, 170, "2026-10-25")])
        // zero height in the model: the layout packs it as 15 minutes
        let next = grid("next", 180, 200, "2026-10-25")
        #expect(layoutDay(i.grid + [next])["next"] == ColumnPlacement(column: 1, columns: 2))
        #expect(layoutDay(i.grid + [with(next) { $0.startMin = 185 }])["next"] == ColumnPlacement(column: 0, columns: 1))
    }

    @Test func showsA300DayAllDayTaskAndA14DayTimedTaskOnEveryDayTheyCover() {
        let r = items(
            allDayTask("year", "2026-01-10", "2026-11-06"),
            timedTask("fortnight", "2026-11-02T10:00:00Z", "2026-11-16T10:00:00Z")
        )
        var d = day("2026-01-10")
        while d <= day("2026-11-06") {
            #expect(dayItems(r, day: d, zone: berlin).header.map(\.id).contains("year"))
            d += 17
        }
        #expect(on(r, "2026-11-06").header.map(\.id).sorted() == ["fortnight", "year"])
        #expect(on(r, "2026-11-07").header.map(\.id) == ["fortnight"])
        #expect(on(r, "2026-11-02").header.map(\.id).contains("fortnight"))
        #expect(on(r, "2026-11-16").header.map(\.id).contains("fortnight"))
        #expect(on(r, "2026-11-17").header.isEmpty)
    }

    @Test func aWontDoItemCarriesWontDoNotDoneADoneOneDoneOnly() {
        let r = items(
            timedTask("w", "2026-11-16T08:00:00Z", "2026-11-16T09:00:00Z", status: .wontDo),
            allDayTask("wa", "2026-11-16", status: .wontDo),
            timedTask("d", "2026-11-16T10:00:00Z", "2026-11-16T11:00:00Z", status: .done)
        )
        let i = on(r, "2026-11-16")
        #expect(byId(i.grid) == [grid("d", 660, 720, "2026-11-16", done: true), grid("w", 540, 600, "2026-11-16", wontDo: true)])
        #expect(i.header == [bar("wa", "2026-11-16", wontDo: true)])
    }

    @Test func aDayOfAWindowsItemsIsThatDaysOwnItems() {
        // The calendar reads a week per pass and splits it: each day must be what a pass of its own gives.
        let r = items(
            timedTask("a", "2026-11-16T08:00:00Z", "2026-11-16T09:00:00Z"),
            timedTask("b", "2026-11-16T08:00:00Z", "2026-11-16T10:00:00Z"),
            timedTask("night", "2026-11-17T21:00:00Z", "2026-11-18T03:00:00Z"),
            timedTask("fortnight", "2026-11-02T10:00:00Z", "2026-11-16T10:00:00Z"),
            allDayTask("trip", "2026-11-14", "2026-11-17"),
            allDayTask("one", "2026-11-19", status: .done),
            allDayTask("outside", "2026-12-01")
        )
        let week = dayItems(r, from: day("2026-11-14"), to: day("2026-11-20"), zone: berlin)
        for d in day("2026-11-14")...day("2026-11-20") {
            #expect(week.on(d) == dayItems(r, day: d, zone: berlin), "day \(d)")
        }
        #expect(week.on(day("2026-11-25")) == DayItems.empty)
    }

    @Test func ignoresUnscheduledTasksAndTasksOfOtherDays() {
        let r = items(
            mkTask("none"),
            allDayTask("other", "2026-11-20"),
            timedTask("t", "2026-11-20T08:00:00Z", "2026-11-20T09:00:00Z")
        )
        #expect(on(r, "2026-11-16") == DayItems.empty)
    }

    @Test func aWindowGivesEachCardOnItsDayAndEveryBarOnce() {
        let r = items(
            timedTask("a", "2026-11-16T08:00:00Z", "2026-11-16T09:00:00Z"),
            timedTask("b", "2026-11-18T08:00:00Z", "2026-11-18T09:00:00Z"),
            timedTask("outside", "2026-11-30T08:00:00Z", "2026-11-30T09:00:00Z"),
            allDayTask("trip", "2026-11-14", "2026-11-17"),
            timedTask("night", "2026-11-18T22:00:00Z", "2026-11-18T23:30:00Z")
        )
        let i = dayItems(r, from: day("2026-11-16"), to: day("2026-11-22"), zone: berlin)
        #expect(i.grid.map { "\($0.id)@\($0.day)" } == ["a@\(day("2026-11-16"))", "b@\(day("2026-11-18"))"])
        #expect(i.header.map(\.id) == ["trip", "night"])
    }

    @Test func dayItemsCarriesATasksHeaderKeyAndNoneWhenItIsEmpty() {
        let r = items(with(allDayTask("k", "2026-11-16")) { $0.headerSortKey = "a3" }, allDayTask("n", "2026-11-16"))
        let header = on(r, "2026-11-16").header
        #expect(header.first { $0.id == "k" }?.key == "a3")
        #expect(header.first { $0.id == "n" }?.key == nil)
    }
}

struct MergeHeaderTests {
    private func window(_ r: any PlannerReader, _ from: String, _ to: String, _ z: TimeZone) -> [HeaderItem] {
        mergeHeader((day(from)...day(to)).map { dayItems(r, day: $0, zone: z).header })
    }

    @Test func mergesThePerDayHeadersOfAWindowIntoWhatAReadOfTheWholeWindowFinds() {
        let r = items(
            allDayTask("trip", "2026-11-14", "2026-11-17"),
            allDayTask("single", "2026-11-19"),
            allDayTask("year", "2026-01-10", "2026-11-06"),
            allDayTask("long", "2026-01-10", "2026-11-12"),
            allDayTask("longer", "2026-02-01", "2026-12-20"),
            allDayTask("later", "2026-11-30"),
            timedTask("night", "2026-11-18T22:00:00Z", "2026-11-18T23:30:00Z"),
            timedTask("inside", "2026-11-18T08:00:00Z", "2026-11-18T09:00:00Z"),
            trashed(allDayTask("gone", "2026-11-16")),
            allDayTask("back", "2026-11-16", status: .backlog),
            allDayTask("done", "2026-11-17", status: .done)
        )
        let expected = [
            bar("longer", "2026-02-01", "2026-12-20"),
            bar("trip", "2026-11-14", "2026-11-17"),
            bar("done", "2026-11-17", done: true),
            bar("night", "2026-11-18", "2026-11-19", startMin: 1380),
            bar("single", "2026-11-19"),
        ]
        #expect(window(r, "2026-11-16", "2026-11-22", berlin) == expected)
        // The one-call window gives the same.
        #expect(dayItems(r, from: day("2026-11-16"), to: day("2026-11-22"), zone: berlin).header == expected)
    }

    @Test func includesA300DayBarThatCoversTheWindowAndNoneThatEndedBeforeIt() {
        let r = items(allDayTask("cover", "2026-01-01", "2026-11-28"), allDayTask("over", "2026-01-01", "2026-11-10"))
        #expect(window(r, "2026-11-16", "2026-11-22", berlin).map(\.id) == ["cover"])
    }

    @Test func takesTheFirstOccurrenceOfAnIdAndOrdersByStartLongerFirstThenId() {
        let a = bar("a", "2026-11-16", "2026-11-17")
        let b = bar("b", "2026-11-16", "2026-11-19")
        let c = bar("c", "2026-11-16", "2026-11-19")
        let early = bar("e", "2026-11-14")
        let merged = mergeHeader([[c, a], [a, b], [early, with(b) { $0.done = true }]])
        #expect(merged == [early, b, c, a])
        #expect(!merged[1].done)
        #expect(mergeHeader([[HeaderItem]]()).isEmpty)
        #expect(mergeHeader([[], []]).isEmpty)
    }

    @Test func findsABarOnlyInAZoneWhereTheTaskCrossesMidnightLisbonVsBerlin() {
        // 23:30Z-01:30Z is 00:30-02:30 on Nov 16 in Berlin (a card, no bar) but crosses midnight in Lisbon.
        let r = items(timedTask("x", "2026-11-15T23:30:00Z", "2026-11-16T01:30:00Z", "Europe/Lisbon"))
        #expect(window(r, "2026-11-16", "2026-11-16", berlin).isEmpty)
        #expect(
            window(r, "2026-11-16", "2026-11-16", zone("Europe/Lisbon"))
                == [bar("x", "2026-11-15", "2026-11-16", startMin: 1410)]
        )
    }

    @Test func mergeHeaderOrdersTheWindowByHeaderOrder() {
        let x = bar("x", "2026-11-16")
        let y = bar("y", "2026-11-16", key: "a1")
        let z = bar("z", "2026-11-17", key: "a0z")
        #expect(mergeHeader([[x, y], [z]]).map(\.id) == ["y", "x", "z"])
    }
}

struct ItemKeyTests {
    @Test func isTheTaskIdWithTheDateOnlyForAVirtualOccurrenceAndParseItemKeyReadsItBack() {
        #expect(itemKey("s") == "s")
        #expect(itemKey("s", "2026-11-23") == "s")
        #expect(itemKey("s", "2026-11-23", virtual: true) == "s/2026-11-23")
        #expect(parseItemKey("s/2026-11-23") == ItemKey(task: "s", occ: "2026-11-23"))
        #expect(parseItemKey("s") == ItemKey(task: "s", occ: nil))
    }
}

struct RepeatingDayItemsTests {
    @Test func everyItemCarriesItsTaskADueModeSeriesItemItsCurrentOccurrenceOthersNone() {
        let ny = repeatingTimed("ny", "FREQ=DAILY", "2026-11-16T01:30:00Z", "2026-11-16T02:30:00Z", "America/New_York")
        let r = items(
            timedTask("plain", "2026-11-16T08:00:00Z", "2026-11-16T09:00:00Z"),
            repeatingAllDay("due", "FREQ=DAILY", "2026-11-16"),
            with(repeatingAllDay("comp", "FREQ=DAILY", "2026-11-16")) { $0.repeatMode = .completion },
            with(repeatingAllDay("over", "FREQ=DAILY", "2026-11-16")) { $0.status = .done },
            // 20:30 in New York on the 15th is 02:30 on the 16th in Berlin: the occurrence is New York's date.
            ny
        )
        let i = on(r, "2026-11-16")
        #expect(byId(i.grid) == [grid("ny", 150, 210, "2026-11-16", occ: "2026-11-15"), grid("plain", 540, 600, "2026-11-16")])
        #expect(i.header.sorted { $0.id < $1.id } == [
            bar("comp", "2026-11-16"),
            bar("due", "2026-11-16", occ: "2026-11-16"),
            bar("over", "2026-11-16", done: true),
        ])
    }
}

private func occ(
    _ r: any PlannerReader,
    _ d: Int,
    _ z: TimeZone = berlin,
    _ todayIn: (TimeZone) -> Int = { _ in longAgo }
) -> DayItems {
    occurrenceItems(calendarSeries(r), from: d, to: d, zone: z, todayIn: todayIn)
}

private func occ(
    _ r: any PlannerReader,
    _ d: String,
    _ z: TimeZone = berlin,
    _ todayIn: (TimeZone) -> Int = { _ in longAgo }
) -> DayItems {
    occ(r, day(d), z, todayIn)
}

struct OccurrenceItemsTests {
    private func vbar(
        _ id: String,
        _ date: String,
        from: String? = nil,
        to: String? = nil,
        startMin: Int? = nil,
        key: String? = nil
    ) -> HeaderItem {
        with(bar(id, from ?? date, to ?? date, startMin: startMin, occ: date, key: key)) {
            $0.id = "\(id)/\(date)"
            $0.virtual = true
        }
    }

    private func vgrid(_ id: String, _ date: String, _ d: String, _ startMin: Int, _ endMin: Int) -> GridCard {
        with(grid(id, startMin, endMin, d, occ: date)) {
            $0.id = "\(id)/\(date)"
            $0.virtual = true
        }
    }

    @Test func anAllDayWeeklySeriesGivesAVirtualBarOnEachLaterRuleDateNoneOnItsCurrentDateOrBetween() {
        let r = items(repeatingAllDay("s", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16"))
        #expect(occ(r, "2026-11-16") == DayItems.empty)
        #expect(occ(r, "2026-11-19") == DayItems.empty)
        #expect(occ(r, "2026-11-23") == DayItems(grid: [], header: [vbar("s", "2026-11-23")]))
        #expect(occ(r, "2026-11-30").header.map(\.id) == ["s/2026-11-30"])
    }

    @Test func a3DaySeriesShowsEachOccurrenceOnEveryDayItCoversTheWindowsHeaderOncePerOccurrence() {
        let r = items(repeatingAllDay("s", "FREQ=WEEKLY;BYDAY=SA", "2026-11-14", "2026-11-16"))
        let sat = vbar("s", "2026-11-21", to: "2026-11-23")
        for d in ["2026-11-21", "2026-11-22", "2026-11-23"] { #expect(occ(r, d).header == [sat]) }
        #expect(occ(r, "2026-11-24").header.isEmpty)
        // The week Mon 23 - Sun 29: the occurrence from Saturday runs in, the next one starts on the 28th.
        let perDay = (day("2026-11-23")...day("2026-11-29")).map { dayItems(r, day: $0, zone: berlin).header + occ(r, $0).header }
        #expect(mergeHeader(perDay).map { "\($0.id) \($0.from) \($0.to)" } == [
            "s/2026-11-21 \(day("2026-11-21")) \(day("2026-11-23"))",
            "s/2026-11-28 \(day("2026-11-28")) \(day("2026-11-30"))",
        ])
        // The one-call window agrees.
        let window = occurrenceItems(calendarSeries(r), from: day("2026-11-23"), to: day("2026-11-29"), zone: berlin) { _ in longAgo }
        #expect(window.header.map(\.id) == ["s/2026-11-21", "s/2026-11-28"])
    }

    @Test func aTimedDailySeriesInNewYorkSeenFromBerlinHasNewYorkDatesAtTheBerlinWallClock() {
        let r = items(
            // 09:00 NY = 15:00 Berlin
            repeatingTimed("ny", "FREQ=DAILY", "2026-11-16T14:00:00Z", "2026-11-16T15:00:00Z", "America/New_York"),
            // 20:30 NY on the 16th = 02:30 Berlin on the 17th
            repeatingTimed("late", "FREQ=DAILY", "2026-11-17T01:30:00Z", "2026-11-17T02:30:00Z", "America/New_York")
        )
        #expect(occ(r, "2026-11-16") == DayItems.empty)
        #expect(byId(occ(r, "2026-11-17").grid) == [vgrid("ny", "2026-11-17", "2026-11-17", 900, 960)])
        #expect(byId(occ(r, "2026-11-18").grid) == [
            vgrid("late", "2026-11-17", "2026-11-18", 150, 210),
            vgrid("ny", "2026-11-18", "2026-11-18", 900, 960),
        ])
    }

    @Test func placesEveryOccurrenceWhereDayItemsWouldPlaceItAsATaskAcrossBothBerlinDSTChanges() throws {
        let series = [
            // 01:30-02:30 CET: the spring gap on the 29th
            repeatingTimed("night", "FREQ=DAILY", "2026-03-24T00:30:00Z", "2026-03-24T01:30:00Z", berlinId),
            // 02:30 CEST: the repeated hour on the 25th
            repeatingTimed("fall", "FREQ=DAILY", "2026-10-21T00:30:00Z", "2026-10-21T01:00:00Z", berlinId),
            // 23:00-01:00: a bar every night
            repeatingTimed("eve", "FREQ=DAILY", "2026-03-24T22:00:00Z", "2026-03-25T00:00:00Z", berlinId),
            repeatingTimed("ny", "FREQ=WEEKLY;BYDAY=MO,TH,SA", "2026-03-23T03:00:00Z", "2026-03-23T04:00:00Z", "America/New_York"),
            repeatingTimed("ny2", "FREQ=DAILY", "2026-10-20T14:00:00Z", "2026-10-20T15:00:00Z", "America/New_York"),
        ]
        let r = views(tasks: series)
        func shape(_ g: GridCard) -> String { "card \(g.startMin)-\(g.endMin)" }
        func shape(_ h: HeaderItem) -> String { "bar \(h.startMin.map(String.init) ?? "-") \(h.from)-\(h.to)" }
        for (first, last) in [("2026-03-25", "2026-04-02"), ("2026-10-22", "2026-10-30")] {
            for d in day(first)...day(last) {
                var expected: [String] = []
                for t in series {
                    let s = try #require(Series.of(t))
                    for o in s.futureOccurrences(from: d - 3, to: d + 3) {
                        let sched = try #require(s.occurrenceSchedule(o).asTimed)
                        let plain = timedTask("\(t.id)/x", rfc3339(sched.startAt), rfc3339(sched.endAt), sched.tz)
                        let got = dayItems(items(plain), day: d, zone: berlin)
                        let key = itemKey(t.id, isoOfEpochDay(o), virtual: true)
                        expected += got.grid.map { "\(key) \(shape($0))" } + got.header.map { "\(key) \(shape($0))" }
                    }
                }
                let got = occurrenceItems(calendarSeries(r), from: d, to: d, zone: berlin) { _ in longAgo }
                let actual = got.grid.map { "\($0.id) \(shape($0))" } + got.header.map { "\($0.id) \(shape($0))" }
                #expect(actual.sorted() == expected.sorted(), "day \(isoOfEpochDay(d))")
            }
        }
    }

    @Test func leavesOutExdatesAndTheDatesPastCOUNT() {
        let r = items(with(repeatingAllDay("s", "FREQ=DAILY;COUNT=3", "2026-11-16")) { $0.exdates = ["2026-11-17"] })
        #expect(occ(r, "2026-11-17").header.isEmpty)
        #expect(occ(r, "2026-11-18").header.map(\.id) == ["s/2026-11-18"])
        #expect(occ(r, "2026-11-19").header.isEmpty)
    }

    @Test func aRepeatingSubtaskDrawsItsOccurrencesAsATopLevelSeriesDoes() {
        // ADR 0068.
        let r = items(with(repeatingAllDay("s", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16")) { $0.parentTaskID = "p" })
        let current = dayItems(r, day: day("2026-11-16"), zone: berlin).header
        #expect(current.map { "\($0.id):\($0.occ ?? "")" } == ["s:2026-11-16"])
        let later = occ(r, "2026-11-23").header
        #expect(later.map { "\($0.id):\($0.task):\($0.occ ?? "")" } == ["s/2026-11-23:s:2026-11-23"])
    }

    @Test func drawsNothingForACompletionModeDoneTrashedOrBacklogSeries() {
        let r = items(
            with(repeatingAllDay("comp", "FREQ=DAILY", "2026-11-16")) { $0.repeatMode = .completion },
            with(repeatingAllDay("done", "FREQ=DAILY", "2026-11-16")) { $0.status = .done },
            trashed(repeatingAllDay("gone", "FREQ=DAILY", "2026-11-16")),
            with(repeatingAllDay("back", "FREQ=DAILY", "2026-11-16")) { $0.status = .backlog }
        )
        #expect(calendarSeries(r).isEmpty)
        #expect(occ(r, "2026-11-18") == DayItems.empty)
    }

    @Test func c1NoneOnADayBeforeTheSeriesTodayOneBegunBeforeTodayThatStillCoversItShows() {
        let r = items(
            repeatingAllDay("s", "FREQ=WEEKLY;BYDAY=SA", "2026-11-14", "2026-11-16"),
            repeatingTimed("ny", "FREQ=DAILY", "2026-11-16T14:00:00Z", "2026-11-16T15:00:00Z", "America/New_York")
        )
        var asked = Set<String>()
        let todayIn = { (z: TimeZone) -> Int in
            asked.insert(z.identifier)
            return day("2026-11-22")
        }
        #expect(occ(r, "2026-11-21", berlin, todayIn) == DayItems.empty)
        #expect(occ(r, "2026-11-22", berlin, todayIn).header.map(\.id) == ["s/2026-11-21"])
        #expect(occ(r, "2026-11-22", berlin, todayIn).grid.map(\.id) == ["ny/2026-11-22"])
        // An all-day series' today is the calendar's (the device's), a timed one's that of its zone.
        #expect(asked == ["Europe/Berlin", "America/New_York"])
    }

    @Test func c1AcrossZonesATimedSeriesAheadOfTheDeviceDrawsEachOccurrenceByItsOwnZonesToday() {
        // Daily 03:00 in Berlin; the device is in New York at 2026-11-17T01:30Z: 02:30 on the 17th in Berlin (its
        // today), 20:30 on the 16th in New York. Berlin's 17th is New York's 16th at 21:00.
        let r = items(repeatingTimed("s", "FREQ=DAILY", "2026-11-15T02:00:00Z", "2026-11-15T03:00:00Z", berlinId))
        let todays = ["Europe/Berlin": day("2026-11-17"), "America/New_York": day("2026-11-16")]
        let todayIn = { (z: TimeZone) -> Int in todays[z.identifier] ?? longAgo }
        #expect(occ(r, "2026-11-16", newYork, todayIn).grid == [vgrid("s", "2026-11-17", "2026-11-16", 1260, 1320)])
        // Berlin's 16th (New York's 15th at 21:00) is past in Berlin: not drawn.
        #expect(occ(r, "2026-11-15", newYork, todayIn).grid.isEmpty)
        #expect(occ(r, "2026-11-17", newYork, todayIn).grid.map(\.id) == ["s/2026-11-18"])
    }

    @Test func occurrenceItemsCarriesTheSeriesKey() {
        let r = items(with(repeatingAllDay("s", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16")) { $0.headerSortKey = "b1" })
        #expect(occ(r, "2026-11-23").header.first?.key == "b1")
    }

    @Test func mergeHeaderKeepsTwoOccurrencesOfOneAllDaySeriesAndTheSeriesOwnBar() {
        let r = items(repeatingAllDay("s", "FREQ=DAILY", "2026-11-16", "2026-11-17"))
        let perDay = (day("2026-11-16")...day("2026-11-18")).map { dayItems(r, day: $0, zone: berlin).header + occ(r, $0).header }
        #expect(mergeHeader(perDay).map(\.id) == ["s", "s/2026-11-17", "s/2026-11-18"])
    }

    @Test func currentOccurrenceOfADueSeriesIsItsSchedulesDate() throws {
        let t = repeatingAllDay("s", "FREQ=DAILY", "2026-11-16")
        #expect(try #require(Series.of(t)).anchor == epochDayOfIso("2026-11-16"))
        #expect(scheduleOf(t) == Schedule.days("2026-11-16", "2026-11-16"))
        #expect(Zones.zone(named: "Local") == nil)
    }
}
