// The grid's night ("Hide the night", spec 2026-11-30 §2, §3, §5, §6; ADR 0056), the UIKit half of the web's
// Ribbon.svelte axis (the axis requested and shown, its anchoring, `showAxis`) and Calendar.svelte's night (the strip,
// chips, gutter controls, the open night's dimmed hours and its unfold / settle). Off — the night not hidden — none of
// this runs: no night view exists, every placement short-circuits on the identity axis.
import QuartzCore
import TPCore
import TPModel
import UIKit

extension CalendarGridView {
    /// The axis the host asks for: the synced night and the device's open state.
    var requestedAxis: TimeAxis { axisOf(snapshot.prefs.night, open: nightOpen) }

    /// The night's open state from the host (`CalendarGrid`'s `nightOpen`); ignored while a report of the grid's own
    /// change is still on its way to the host.
    public func setNightOpen(_ open: Bool) {
        if deferredNightOpen != nil || open == nightOpen { return }
        nightOpen = open
        syncAxis()
    }

    /// Whether the night shows open now (tests and the host).
    public var isNightOpen: Bool { nightOpen }

    /// Shows the requested axis unless a gesture holds the grid (it is applied at the release). A night that stops being
    /// hidden closes, so hiding it again shows it collapsed.
    func syncAxis() {
        if !snapshot.prefs.night.hidden, nightOpen {
            nightOpen = false
            emitNightOpen(false)
        }
        guard session == nil else { return }
        applyAxis(requestedAxis, anchor: nil)
    }

    /// Shows `axis` now, even while a gesture holds the grid (the hold to open, the collapse after its release), the
    /// minute `anchor` keeping its place on screen; the open state follows and is reported to the host.
    func showAxis(_ axis: TimeAxis, anchor: Double?) {
        applyAxis(axis, anchor: anchor)
        let open = !axis.pieces.isEmpty && !axis.collapsed
        if open != nightOpen {
            nightOpen = open
            emitNightOpen(open)
        }
    }

    /// The reveal rule's open (not a gesture's: it stays open), anchored at `anchor`; nothing while a gesture holds the
    /// grid (it keeps its axis).
    func openNight(anchor: Double?) {
        guard session == nil, shownAxis.collapsed, !shownAxis.pieces.isEmpty else { return }
        showAxis(shownAxis.with(collapsed: false), anchor: anchor)
    }

    func emitNightOpen(_ open: Bool) {
        if hostUpdating {
            deferredNightOpen = open
            flushNightLater()
        } else {
            deferredNightOpen = nil
            actions.nightOpenChanged(open)
        }
    }

    private func flushNightLater() {
        Task { @MainActor [weak self] in
            guard let self, let open = deferredNightOpen else { return }
            deferredNightOpen = nil
            actions.nightOpenChanged(open)
        }
    }

    /// Lays `next` out: the content under the user's eyes stays put (`axisAnchor`: the first changed piece's top, the
    /// minute at the viewport's top, or `anchor`), the zoom floor follows the axis, the cards a collapsed piece holds
    /// leave and those it releases come; the open's unfold and the collapse's settle (200 ms, transforms only).
    func applyAxis(_ next: TimeAxis, anchor: Double?) {
        let prev = shownAxis
        guard next != prev else { return }
        // An unfold still running (a quick open → collapse) goes now, not as a ground-coloured block later.
        for mask in nightMasks { mask.removeFromSuperview() }
        nightMasks.removeAll()
        let kept = placed ? axisAnchor(from: prev, to: next, top: Double(grid.contentOffset.y), px: Double(scale), anchor: anchor) : nil
        shownAxis = next
        stats.axisChanges += 1
        nightCountsDirty = true
        guard geometry != nil else { return }
        scale = min(max(scale, zoomFloor()), CGFloat(CalendarViewState.maxScale))
        layOutVertical()
        if let kept {
            setGridY(CGFloat(next.yAt(kept.minute, px: Double(scale)) - kept.offset))
        } else {
            setGridY(grid.contentOffset.y)
        }
        mountCards()
        placeNight()
        raiseOverlays()
        placeOverlays()
        animateAxis(from: prev, to: next)
    }

    // ---- Views ----

    /// The night's views for the mounted days on the axis shown: a band per piece (the strip with its chips and range,
    /// or the open wash), the hour lines and the gutter's controls. Off removes them.
    func placeNight() {
        guard snapshot.prefs.nightShown, let window = mounted, geometry != nil else {
            if !nightBands.isEmpty || nightLines != nil { removeNight() }
            return
        }
        let axis = shownAxis
        let pieces = axis.pieces
        let x0 = x(window.lowerBound)
        let width = CGFloat(window.count) * colW
        let lines = nightLines ?? makeNightLines()
        lines.frame = CGRect(x: x0, y: 0, width: width, height: contentHeight)
        lines.place(axis: axis, px: scale, width: width, range: nightRange, paint: paint)
        while nightBands.count < pieces.count { nightBands.append(makeBand()) }
        while nightBands.count > pieces.count { nightBands.removeLast().removeFromSuperview() }
        if nightCountsDirty { countNight(window) }
        for (i, p) in pieces.enumerated() {
            let band = nightBands[i]
            band.configure(piece: i, collapsed: axis.collapsed, paint: paint)
            let top = yOfMinute(Double(p.from))
            let bottom = axis.collapsed ? top + CGFloat(stripPoints) : yOfMinute(Double(p.to))
            band.place(CGRect(x: x0, y: top, width: width, height: bottom - top), pixel: paint.pixel)
            band.setChips(
                window: window, x: { x($0) - x0 }, width: colW, count: { nightCounts[$0]?[i] ?? 0 },
                label: { String(format: strings.hiddenAtNightFormat, $0) }
            )
        }
        placeNightSticky()
        placeGutter()
    }

    /// What follows the ribbon's offset: the range text held at the days' visible left edge, the hold's fill across the
    /// days on screen.
    func placeNightSticky() {
        guard let window = mounted else { return }
        let x0 = x(window.lowerBound)
        let left = ribbon.contentOffset.x - x0
        let viewportW = bounds.width - CGFloat(columns.gutterW)
        let startPiece = nightStartPiece
        let text = nightRangeText
        let reduce = UIAccessibility.isReduceMotionEnabled
        for band in nightBands {
            let label = band.piece == startPiece ? text : nil
            band.setRange(label, x: left)
            band.setHold(band.collapsed && nightHold == band.piece, from: left, width: viewportW, reduceMotion: reduce)
        }
    }

    /// The piece of the axis shown holding the night's start (its strip carries the range and the VoiceOver control).
    var nightStartPiece: Int {
        let start = snapshot.prefs.night.start
        return shownAxis.pieces.firstIndex { $0.from == start } ?? 0
    }

    /// The strip's range text on the user's clock, made when the night or the clock changes.
    var nightRangeText: String {
        let key = (snapshot.prefs.night, snapshot.prefs.hour12)
        if let c = nightLabelCache, c.night == key.0, c.hour12 == key.1 { return c.text }
        let text = nightLabel(start: key.0.start, end: key.0.end, hour12: key.1)
        nightLabelCache = (key.0, key.1, text)
        return text
    }

    /// The gutter's labels on the axis shown and the night's controls in their state.
    func placeGutter() {
        let state: NightGutterState
        if !snapshot.prefs.nightShown {
            state = .none
        } else if shownAxis.collapsed {
            state = .collapsed(startIndex: nightStartPiece)
        } else {
            state = .open(range: nightRange)
        }
        if case .none = state, gutter.night == nil {
            // Off: today's gutter.
            gutter.place(width: CGFloat(columns.gutterW), scale: scale, lineHeight: paint.hourFont.lineHeight.rounded(.up))
            return
        }
        if gutter.onNightToggle == nil {
            gutter.onNightToggle = { [weak self] in self?.toggleNightTapped() }
            gutter.onNightStep = { [weak self] handle, delta in self?.stepNight(handle, delta) }
            gutter.nightName = { [weak self] in self?.nightAccessibleName() ?? "" }
        }
        gutter.place(
            width: CGFloat(columns.gutterW), scale: scale, lineHeight: paint.hourFont.lineHeight.rounded(.up),
            axis: snapshot.prefs.nightShown ? shownAxis : .identity, range: nightRange, nightState: state, paint: paint
        )
        let reach = CGFloat(columns.gutterW) + gutterReach
        if gutterClip.frame.width != reach { gutterClip.frame.size.width = reach }
    }

    /// How far the gutter's clip reaches over the grid: the now line's edge dot, or the open night's controls (the
    /// handles and the collapse ⌃ overflow right over the strip and the wash: they never widen the gutter).
    var gutterReach: CGFloat {
        max(NowLineView.dotSide, (gutter.night?.extent ?? 0) - CGFloat(columns.gutterW))
    }

    /// The night as shown: a handle's preview, else the synced range.
    var nightRange: Night { nightPreview ?? snapshot.prefs.night }

    /// "Show night hours, 01:00–07:00, 3 items hidden": the collapsed night's control, counted over the days on screen.
    func nightAccessibleName() -> String {
        let night = snapshot.prefs.night
        var hidden = 0
        for day in visibleDays { hidden += (nightCounts[day] ?? []).reduce(0, +) }
        let hour12 = snapshot.prefs.hour12
        let range = "\(formatTime(night.start, hour12: hour12))–\(formatTime(night.end, hour12: hour12))"
        return String(format: strings.showNightFormat, range, hidden)
    }

    /// The hidden cards of each mounted day, per collapsed piece.
    private func countNight(_ window: ClosedRange<EpochDay>) {
        nightCountsDirty = false
        nightCounts.removeAll(keepingCapacity: true)
        guard !shownAxis.isIdentity else { return }
        for day in window {
            if let c = dayHidden(snapshot.cards(day), axis: shownAxis) { nightCounts[day] = c }
        }
    }

    /// The hidden cards per piece on `day` (tests).
    public func hiddenCount(_ day: EpochDay) -> [Int] {
        if nightCountsDirty, let window = mounted { countNight(window) }
        return nightCounts[day] ?? []
    }

    private func makeBand() -> NightBandView {
        let band = NightBandView()
        gridContent.insertSubview(band, at: 0)
        sendColumnsBack()
        return band
    }

    private func makeNightLines() -> NightLinesView {
        let lines = NightLinesView()
        gridContent.insertSubview(lines, at: 0)
        sendColumnsBack()
        nightLines = lines
        return lines
    }

    /// The day columns (their weekend wash) stay under the night's lines and bands, which stay under the cards.
    private func sendColumnsBack() {
        if let lines = nightLines { gridContent.sendSubviewToBack(lines) }
        for v in columnViews.values { gridContent.sendSubviewToBack(v) }
        for v in columnPool { gridContent.sendSubviewToBack(v) }
        for band in nightBands { if let lines = nightLines { gridContent.insertSubview(band, aboveSubview: lines) } }
    }

    private func removeNight() {
        for b in nightBands { b.removeFromSuperview() }
        nightBands.removeAll()
        nightLines?.removeFromSuperview()
        nightLines = nil
        nightCounts.removeAll()
        nightHold = nil
        placeGutter()
    }

    // ---- Controls ----

    /// The strip (or its ☾) or the collapse ⌃ tapped: `calendar.toggleNightOpen` through the host, or the grid's own flip.
    func toggleNightTapped() {
        lower()
        if let toggle = actions.toggleNightOpen {
            toggle()
            return
        }
        nightOpen.toggle()
        syncAxis()
        emitNightOpen(nightOpen)
    }

    /// A handle stepped a quarter hour by VoiceOver: one `calendar.nightHours`; the new range, or nil when the rule (or
    /// the command) refused it.
    @discardableResult
    func stepNight(_ handle: NightHandle, _ delta: Int) -> Night? {
        guard let next = nightStepped(nightRange, handle: handle, delta: delta) else { return nil }
        guard commitNight(next) else { return nil }
        return next
    }

    /// Writes `range` (`calendar.nightHours`): previewed until the snapshot carrying it arrives; a command that wrote
    /// nothing drops the preview at once (no silent revert later).
    @discardableResult
    func commitNight(_ range: Night) -> Bool {
        if actions.nightHours(range.start, range.end) {
            nightPreview = range
            previewAwaitsSnapshot = true
            placeNight()
            return true
        }
        nightPreview = nil
        previewAwaitsSnapshot = false
        placeNight()
        return false
    }

    /// The hold to open counts on `piece` (its strip's fill grows), or stops.
    func setNightHold(_ piece: Int?) {
        if piece == nightHold { return }
        nightHold = piece
        placeNightSticky()
    }

    /// A reveal ("Show in calendar"): an item wholly inside a collapsed piece opens the night (it stays open) and comes
    /// into view. A request is applied once (by its id); not while a gesture holds the grid.
    public func reveal(_ r: CalendarReveal?) {
        guard let r, r.id != lastRevealID else { return }
        lastRevealID = r.id
        guard session == nil, let piece = shownAxis.hiddenWhole(r.startMin, r.endMin) else { return }
        openNight(anchor: Double(shownAxis.pieces[piece].from))
        let top = yOfMinute(Double(r.startMin))
        let bottom = yOfMinute(Double(max(r.endMin, r.startMin + minPackMinutes)))
        let view = grid.contentOffset.y
        if top < view || bottom > view + gridViewportHeight { setGridY(top - gridViewportHeight / 3) }
    }

    // ---- Motion (owner 2026-11-30, spec §2): compositor-only, none under Reduce Motion ----

    /// Just opened, a mask per piece in the ground's colour folds away towards the piece's foot, so the night appears to
    /// unfold; just collapsed, each strip settles in from its top edge. As wide as the days on screen; 200 ms.
    private func animateAxis(from prev: TimeAxis, to next: TimeAxis) {
        guard placed, window != nil, UIView.areAnimationsEnabled, !UIAccessibility.isReduceMotionEnabled, prev.pieces == next.pieces, !next.pieces.isEmpty else { return }
        let left = ribbon.contentOffset.x
        let width = bounds.width - CGFloat(columns.gutterW)
        if prev.collapsed, !next.collapsed {
            for p in next.pieces {
                let top = yOfMinute(Double(p.from))
                let h = yOfMinute(Double(p.to)) - top
                guard h > 0 else { continue }
                let mask = UIView(frame: CGRect(x: left, y: top, width: width, height: h))
                mask.backgroundColor = paint.background
                mask.isUserInteractionEnabled = false
                mask.isAccessibilityElement = false
                gridContent.insertSubview(mask, belowSubview: nowLine)
                nightMasks.append(mask)
                let fold = CABasicAnimation(keyPath: "transform")
                fold.fromValue = CATransform3DIdentity
                fold.toValue = CATransform3DConcat(CATransform3DMakeScale(1, 0.001, 1), CATransform3DMakeTranslation(0, h / 2, 0))
                fold.duration = 0.2
                fold.timingFunction = CAMediaTimingFunction(name: .easeOut)
                fold.fillMode = .forwards
                fold.isRemovedOnCompletion = false
                CATransaction.begin()
                CATransaction.setCompletionBlock { [weak self, weak mask] in
                    mask?.removeFromSuperview()
                    self?.nightMasks.removeAll { $0 === mask || $0.superview == nil }
                }
                mask.layer.add(fold, forKey: "unfold")
                CATransaction.commit()
            }
        } else if !prev.collapsed, next.collapsed {
            for band in nightBands {
                let h = band.bounds.height
                let settle = CABasicAnimation(keyPath: "transform")
                settle.fromValue = CATransform3DConcat(CATransform3DMakeScale(1, 0.001, 1), CATransform3DMakeTranslation(0, -h / 2, 0))
                settle.toValue = CATransform3DIdentity
                settle.duration = 0.2
                settle.timingFunction = CAMediaTimingFunction(name: .easeOut)
                band.layer.add(settle, forKey: "settle")
            }
        }
    }
}
