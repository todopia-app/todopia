// The lifted row's outline (RowChip.swift): a chip around the checkbox and the title, never the whole row.
import SwiftUI
import Testing
import TPDesign
@testable import TPTasks

struct RowChipTests {
    private let row = CGRect(x: 0, y: 0, width: 320, height: 44)
    private let body = Dope(.light).type.body

    private func chip(_ title: String, lead: CGFloat = 16) -> CGRect {
        RowChip(lead: lead, title: title, text: body, radius: 8).path(in: row).boundingRect
    }

    @Test func aShortTitlesChipHugsItInsteadOfSpanningTheRow() {
        let short = chip("Go")
        #expect(short.minX >= 16, "it starts at the checkbox, past the indent")
        #expect(short.width < row.width / 2)
        #expect(short.maxX > 16 + RowChip.titleStart, "the title is inside")
        #expect(short.minY > row.minY && short.maxY < row.maxY)
    }

    @Test func aLongerTitleMakesAWiderChipAndADeeperRowStartsLater() {
        #expect(chip("Renew the gym membership").width > chip("Go").width)
        #expect(chip("Go", lead: 60).minX > chip("Go").minX)
    }

    @Test func aTitleLongerThanTheRowStopsInsideIt() {
        let long = chip(String(repeating: "Very long title ", count: 10))
        #expect(long.maxX < row.maxX)
    }
}
