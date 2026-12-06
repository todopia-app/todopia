// Port of the day column of apps/android/feature/calendar/src/main/kotlin/com/todopia/feature/calendar/ui/TimeGrid.kt
// (the hour lines, the day separator, the weekend wash; Kotlin draws them for the whole grid in one `drawBehind`, here
// each recycled column holds its own: a background colour, a hairline and a replicator of one line, so a scroll moves
// layers and a zoom changes one transform) and the date cell of ui/DateRow.kt (web Calendar.svelte's date cells and
// DayProgress.svelte).
import TPCore
import TPModel
import UIKit

final class DayColumnView: UIView {
    private(set) var day: EpochDay = .min
    weak var host: CalendarGridView?
    private let separator = StillLayer()
    private let lines = StillReplicatorLayer()
    private let line = StillLayer()

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        accessibilityContainerType = .semanticGroup
        layer.addSublayer(lines)
        lines.addSublayer(line)
        lines.instanceCount = 23
        layer.addSublayer(separator)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    func configure(day: EpochDay, wash: Bool, paint: CalendarPaint) {
        self.day = day
        backgroundColor = wash ? paint.wash : nil
        separator.backgroundColor = paint.gridLine.cgColor
        line.backgroundColor = paint.gridLine.cgColor
    }

    // VoiceOver: the day is a group of its cards, listed when asked.
    override var accessibilityLabel: String? {
        get { host?.dayLabel(day) }
        set {}
    }

    override var accessibilityElements: [Any]? {
        get { host?.accessibleElements(of: day, column: self) }
        set {}
    }

    private var hours: [HourSlotElement] = []

    /// The day's 24 hour slots, made once per column view and placed for `scale` points per minute on `axis` (the
    /// hours of a collapsed night are left out: the strip's control opens them).
    func hourElements(scale: CGFloat, colW: CGFloat, hour12: Bool, format: String, axis: TimeAxis = .identity) -> [HourSlotElement] {
        if hours.isEmpty { hours = (0..<24).map { HourSlotElement(column: self, hour: $0) } }
        for h in hours {
            let top = axis.yAt(Double(h.hour * 60), px: Double(scale))
            let bottom = axis.yAt(Double(h.hour * 60 + 60), px: Double(scale))
            h.accessibilityFrameInContainerSpace = CGRect(x: 0, y: CGFloat(top), width: colW, height: CGFloat(bottom - top))
            h.accessibilityLabel = String(format: format, formatTime(h.hour * 60, hour12: hour12))
        }
        if axis.isIdentity { return hours }
        return hours.filter { axis.pieceOf(Double($0.hour * 60)) == nil }
    }

    /// The column at `x`, `colW` wide, for a grid of `scale` points per minute. `height` is the day's (shorter with a
    /// collapsed night); `night`: a night is shown, whose own layer draws the hour lines (`NightLinesView`).
    func place(x: CGFloat, colW: CGFloat, scale: CGFloat, pixel: CGFloat, height: CGFloat? = nil, night: Bool = false) {
        let height = height ?? 1440 * scale
        let f = CGRect(x: x, y: 0, width: colW, height: height)
        if frame != f { frame = f }
        separator.frame = CGRect(x: 0, y: 0, width: pixel, height: height)
        if lines.isHidden != night { lines.isHidden = night }
        if night { return }
        lines.frame = CGRect(x: 0, y: 0, width: colW, height: height)
        line.frame = CGRect(x: 0, y: 60 * scale, width: colW, height: pixel)
        lines.instanceTransform = CATransform3DMakeTranslation(0, 60 * scale, 0)
    }
}

/// An hour of a day for VoiceOver: activating it drafts a task at that hour (the held empty slot's draft).
final class HourSlotElement: UIAccessibilityElement {
    let hour: Int
    private weak var column: DayColumnView?

    init(column: DayColumnView, hour: Int) {
        self.hour = hour
        self.column = column
        super.init(accessibilityContainer: column)
        accessibilityTraits = .button
    }

    override func accessibilityActivate() -> Bool {
        guard let column, let host = column.host else { return false }
        host.draftAt(day: column.day, hour: hour)
        return true
    }
}

/// A container whose accessibility elements are made when asked (by an assistive technology), never ahead.
final class LazyAccessibilityView: UIView {
    var elements: (() -> [Any])?

    override var accessibilityElements: [Any]? {
        get { elements?() }
        set {}
    }
}

/// A date cell's accessible name: "Monday 23 November", ", today" on today.
@MainActor
enum DateNames {
    private static var formatters: [String: DateFormatter] = [:]

    static func label(_ day: EpochDay, today: EpochDay, locale: Locale, todayWord: String) -> String {
        let f = formatters[locale.identifier] ?? {
            let f = DateFormatter()
            f.locale = locale
            f.timeZone = TimeZone(identifier: "UTC")
            f.setLocalizedDateFormatFromTemplate("EEEEdMMMM")
            formatters[locale.identifier] = f
            return f
        }()
        let name = f.string(from: Date(timeIntervalSince1970: TimeInterval(day) * 86_400))
        return day == today ? "\(name), \(todayWord)" : name
    }
}

final class DateCellView: UIView {
    private(set) var day: EpochDay = .min
    private let weekday = UILabel()
    private let number = UILabel()
    private let mark = StillLayer()
    private let border = StillLayer()
    private let ring = RingLayer()
    private var shift: CGFloat = 0
    private var today = false
    private weak var paint: CalendarPaint?

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        layer.addSublayer(border)
        layer.addSublayer(mark)
        for l in [weekday, number] {
            l.textAlignment = .center
            l.numberOfLines = 1
            l.lineBreakMode = .byClipping
            addSubview(l)
        }
        layer.addSublayer(ring)
        isAccessibilityElement = true
        accessibilityTraits = .header
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    func configure(
        day: EpochDay,
        today isToday: Bool,
        progress: DayProgress,
        prefs: CalendarPrefs,
        shift: CGFloat,
        paint: CalendarPaint,
        label: String,
        strings: CalendarStrings
    ) {
        self.day = day
        self.paint = paint
        today = isToday
        self.shift = shift
        let weekend = weekdayOfEpochDay(day) >= 6
        backgroundColor = prefs.highlightWeekends && weekend ? paint.wash : nil
        border.backgroundColor = paint.border.withAlphaComponent(paint.border.cgColor.alpha * 0.5).cgColor
        weekday.font = paint.weekdayFont
        weekday.textColor = isToday ? paint.foreground : paint.muted
        weekday.text = formatWeekday(weekdayOfEpochDay(day), prefs.locale).uppercased(with: prefs.locale)
        number.font = paint.dayNumberFont
        number.textColor = isToday ? paint.brandForeground : paint.foreground
        number.text = String(civilOfEpochDay(day).day)
        mark.isHidden = !isToday
        mark.backgroundColor = paint.brand.cgColor
        let showRing = prefs.dayRings && progress.present
        ring.isHidden = !showRing
        if showRing {
            ring.set(
                done: progress.done, total: progress.total, ink: paint.brand, trackInk: paint.border,
                checkInk: paint.brandForeground
            )
            ring.opacity = progress.quiet(isToday: isToday, todayOnly: prefs.ringsTodayOnly) ? 0 : 1
        }
        accessibilityLabel = label
        accessibilityValue = showRing ? String(format: strings.dayProgressFormat, progress.done, progress.total) : nil
        arrange()
    }

    func place(_ frame: CGRect) {
        if self.frame == frame { return }
        self.frame = frame
        arrange()
    }

    private func arrange() {
        guard let paint else { return }
        let w = bounds.width
        let h = bounds.height
        let px = paint.pixel
        border.frame = CGRect(x: 0, y: 0, width: px, height: h)
        let weekdayH = paint.weekdayLine
        let box = paint.numberBox
        let top = ((h - weekdayH - box) / 2).rounded()
        let cx = w / 2 + shift
        weekday.frame = CGRect(x: cx - w / 2 + 2, y: top, width: w - 4, height: weekdayH)
        let numberW = max(box, number.sizeThatFits(CGSize(width: w, height: box)).width.rounded(.up) + 8)
        let numberFrame = CGRect(x: (cx - numberW / 2).rounded(), y: top + weekdayH, width: numberW, height: box)
        number.frame = numberFrame
        mark.frame = numberFrame
        mark.cornerRadius = min(paint.style.controlRadius, box / 2)
        mark.cornerCurve = .continuous
        ring.position = CGPoint(x: w - 8 - RingLayer.side / 2, y: 5 + RingLayer.side / 2)
    }
}
