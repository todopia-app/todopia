// The grid's details the owner saw on a device (2026-11-28): a bar's checkbox clear of its colour edge, the now line's
// dot whole at the grid's edge, a new task's draft ghost in its colours from the first one, a cover photo shown once it
// loads, and when Today lights up. Relations and sources, never a design value (root "Tests that survive design changes").
import Testing
import TPCore
import UIKit
@testable import TPCalendar

@MainActor
struct GridDetailsTests {
    let monday = weekStartDay(CalendarDemo.today, 1)

    func grid(
        span: Int = 3, firstDay: EpochDay? = nil, size: CGSize = CGSize(width: 393, height: 760),
        coverImage: ((URL) -> UIImage?)? = nil
    ) -> (UIWindow, CalendarGridView) {
        let window = UIWindow(frame: CGRect(origin: .zero, size: size))
        let g = CalendarGridView(
            snapshot: CalendarDemo.snapshot(),
            viewState: CalendarViewState(span: span, firstDay: firstDay ?? monday, scrollMinute: 8 * 60)
        )
        g.coverImage = coverImage
        g.frame = window.bounds
        window.addSubview(g)
        window.isHidden = false
        g.layoutIfNeeded()
        return (window, g)
    }

    // ---- Bars ----

    @Test func aBarsCheckboxStartsPastItsColourEdgeByTheContentPadding() throws {
        let (w, g) = grid(span: 7, size: CGSize(width: 852, height: 393))
        defer { w.isHidden = true }
        let style = g.style
        #expect(style.cardEdge > 0)
        for key in ["offsite", "parcel", "rent"] {
            let view = try #require(g.barViews[key])
            let bar = try #require(view.bar)
            #expect(!bar.clippedStart)
            #expect(abs(view.checkLayer.frame.minX - (style.cardEdge + BarView.contentPad)) < 0.01, "\(key)")
        }
    }

    // ---- The now line's dot ----

    @Test func nowDotsWithinARadiusOfTheEdgeAreTheGuttersAndTheLineKeepsItsOwnBeyond() {
        let r = NowLineView.dotSide / 2
        // Today's column at the grid's edge (at rest on today): the gutter draws the line's dot whole, its own hidden.
        #expect(NowDots(todayX: 0) == NowDots(gutter: false, edge: true, line: false))
        #expect(NowDots(todayX: -r) == NowDots(gutter: false, edge: true, line: false))
        #expect(NowDots(todayX: r - 0.5) == NowDots(gutter: false, edge: true, line: false))
        // Past a radius the line's own dot is whole; the gutter's stays away while it is beside it.
        #expect(NowDots(todayX: r) == NowDots(gutter: false, edge: false, line: true))
        #expect(NowDots(todayX: NowLineView.dotSide + 1) == NowDots(gutter: true, edge: false, line: true))
        // Today scrolled past the edge, or another day shown: the gutter's dot marks the time.
        #expect(NowDots(todayX: -r - 1) == NowDots(gutter: true, edge: false, line: true))
        #expect(NowDots(todayX: -500) == NowDots(gutter: true, edge: false, line: true))
    }

    @Test func todayAtTheGridsEdgeShowsTheNowDotWholeOnTheLinesStart() throws {
        let (w, g) = grid(span: 1, firstDay: CalendarDemo.today)
        defer { w.isHidden = true }
        g.setGridY(CGFloat(g.snapshot.nowMinute) * CGFloat(g.timeScale) - 100)
        #expect(!g.nowLine.isHidden)
        #expect(g.nowLine.dot.isHidden)
        let dot = g.gutter.edgeDot
        #expect(!dot.isHidden)
        let frame = g.gutter.layer.convert(dot.frame, to: g.layer)
        let clip = g.gutterClip.frame
        #expect(clip.contains(frame), "the dot is inside the gutter's clip: not cut")
        let line = g.nowLine.convert(g.nowLine.bounds, to: g)
        #expect(abs(frame.midX - (line.minX + NowLineView.dotSide / 2)) < 0.5, "centred on the line's start")
        #expect(abs(frame.midY - line.midY) < 0.5)
        #expect(abs(frame.width - NowLineView.dotSide) < 0.01)
        #expect(!g.gutterClip.isUserInteractionEnabled, "its strip over the grid takes no touch")
    }

    @Test func todayAwayFromTheEdgeKeepsTheLinesOwnDot() throws {
        let (w, g) = grid(span: 3, firstDay: CalendarDemo.today - 1)
        defer { w.isHidden = true }
        #expect(!g.nowLine.isHidden)
        #expect(!g.nowLine.dot.isHidden)
        #expect(g.gutter.edgeDot.isHidden)
    }

    // ---- The ghost ----

    func draftGhost(look: TaskLook? = nil) -> Ghost {
        Ghost(header: false, day: monday, toDay: monday, startMin: 14 * 60 + 30, endMin: 18 * 60 + 30, lane: 0, allowed: true, look: look, text: "14:30–18:30")
    }

    @Test func aFirstDraftGhostHasItsFillAndFontsNotTheLayersDefaults() throws {
        let paint = CalendarPaint(style: .standard, traits: UITraitCollection(userInterfaceStyle: .dark))
        let ghost = GhostView()
        ghost.configure(draftGhost(), paint: paint)
        ghost.place(CGRect(x: 0, y: 0, width: 200, height: 240), paint: paint)
        let surface = paint.surface(.neutral)
        let fill = try #require(ghost.outline.fillColor)
        #expect(fill == surface.withAlphaComponent(surface.cgColor.alpha * 0.85).cgColor)
        #expect(ghost.outline.strokeColor == paint.ring.cgColor)
        #expect(ghost.titleLabel.isHidden)
        #expect(ghost.textLabel.font == paint.smallFont)
        #expect(ghost.textLabel.textColor == paint.muted)
        // No title: the time is centred, not left below an empty title line.
        #expect(abs(ghost.textLabel.frame.midY - 120) <= paint.smallLine / 2)
    }

    @Test func aDraftAfterAMoveDropsTheTitleAndANewPaintRestyles() throws {
        let light = CalendarPaint(style: .standard, traits: UITraitCollection(userInterfaceStyle: .light))
        let dark = CalendarPaint(style: .standard, traits: UITraitCollection(userInterfaceStyle: .dark))
        let look = try #require(CalendarDemo.snapshot().cards(monday).first { $0.key == "lunch" }?.look)
        let ghost = GhostView()
        let rect = CGRect(x: 0, y: 0, width: 200, height: 240)
        ghost.configure(draftGhost(look: look), paint: light)
        ghost.place(rect, paint: light)
        #expect(!ghost.titleLabel.isHidden)
        ghost.configure(draftGhost(), paint: light)
        ghost.place(rect, paint: light)
        #expect(ghost.titleLabel.isHidden)
        #expect(abs(ghost.textLabel.frame.midY - rect.midY) <= light.smallLine / 2, "laid out again at the same size")
        ghost.configure(draftGhost(), paint: dark)
        let surface = dark.surface(.neutral)
        #expect(ghost.outline.fillColor == surface.withAlphaComponent(surface.cgColor.alpha * 0.85).cgColor)
    }

    // ---- Covers ----

    @Test func aCoverThatLoadsAfterTheCardIsShownOnTheNextRevisionOnly() throws {
        var photo: UIImage?
        let (w, g) = grid(coverImage: { _ in photo })
        defer { w.isHidden = true }
        let lunch = try #require(g.cardViews["lunch"])
        #expect(lunch.shownCover == nil)
        // The photo arrives: the snapshot is the same value, so a snapshot alone changes nothing.
        photo = UIGraphicsImageRenderer(size: CGSize(width: 4, height: 4)).image { ctx in
            UIColor.red.setFill()
            ctx.fill(CGRect(x: 0, y: 0, width: 4, height: 4))
        }
        g.setSnapshot(g.snapshot)
        #expect(lunch.shownCover == nil)
        let configured = g.stats.cardConfigures
        g.setCoversRevision(1)
        #expect(lunch.shownCover === photo)
        #expect(g.stats.cardConfigures == configured + 1, "only the covered card is configured")
        g.setCoversRevision(1)
        #expect(g.stats.cardConfigures == configured + 1, "the same revision does nothing")
        g.setCoversRevision(2)
        #expect(g.stats.cardConfigures == configured + 1, "a card already showing its photo is untouched")
    }

    // ---- Today ----

    @Test func todayIsAwayOnlyWhenTheVisibleDaysLeaveItOut() {
        let today = CalendarDemo.today
        #expect(!isTodayAway(today: today, visible: nil), "before the grid's first report")
        #expect(!isTodayAway(today: today, visible: today...today))
        #expect(!isTodayAway(today: today, visible: (today - 2)...today))
        #expect(!isTodayAway(today: today, visible: today...(today + 6)))
        #expect(isTodayAway(today: today, visible: (today + 1)...(today + 3)))
        #expect(isTodayAway(today: today, visible: (today - 3)...(today - 1)))
    }
}

// ---- The checkbox mark and the subtask ring, as on the web ----

@MainActor
struct CheckAndRingTests {
    @Test func theCheckSitsInsideItsBoxLessASixthOnEachSide() {
        let g = CheckGlyph(side: 18)
        #expect(g.inset == 3) // the web's 3 px of an 18 px box
        let corners = [g.point(0, 0), g.point(24, 24)]
        #expect(corners[0] == CGPoint(x: 3, y: 3))
        #expect(corners[1] == CGPoint(x: 15, y: 15))
        // The mark's own points stay off the box's edge.
        for (x, y) in [(20.0, 6.0), (9.0, 17.0), (4.0, 12.0)] {
            let p = g.point(x, y)
            #expect(p.x > g.inset && p.x < 18 - g.inset && p.y > g.inset && p.y < 18 - g.inset)
        }
        #expect(abs(g.lineWidth - 1.5) < 0.001) // 3 units of the 12 px mark
    }

    @Test func aRingClosesWithACheckOnlyWhenEverySubtaskIsDone() {
        let ring = RingLayer()
        ring.set(done: 2, total: 3, ink: .red, trackInk: .gray, checkInk: .white)
        #expect(!ring.closed)
        ring.set(done: 3, total: 3, ink: .red, trackInk: .gray, checkInk: .white)
        #expect(ring.closed)
        ring.set(done: 0, total: 0, ink: .red, trackInk: .gray, checkInk: .white)
        #expect(!ring.closed)
    }
}
