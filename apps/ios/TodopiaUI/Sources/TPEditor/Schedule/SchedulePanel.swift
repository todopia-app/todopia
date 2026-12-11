// Port of apps/android/feature/editor/src/main/kotlin/com/todopia/feature/editor/schedule/SchedulePanel.kt,
// MonthGrid.kt and TimePicker.kt (web widgets/SchedulePanel.svelte, ui/MonthGrid.svelte, M3a §6.5): quick buttons, a
// month grid, the range and All day switches, a timed schedule's start and end with the duration, then the repeat and
// reminders sections of an existing task. Every control runs `task.setSchedule` (a draft keeps the value until it is
// created); one panel session shares one coalesce key, so one undo takes the whole session back. The transitions are
// TPModel's, on the device's zone: a timed schedule is instants and its zone, an all-day one floating dates.
import SwiftUI
import TPCore
import TPDesign
import TPModel

private enum TimeFieldKind { case start, end }

private let dayMinutes = 1440

struct SchedulePanel: View {
    let model: EditorModel
    @State private var month: YearMonth?
    @State private var rangeMode = false
    @State private var rangeFrom: EpochDay?
    @State private var endRefused = false
    @State private var open: TimeFieldKind?
    @Environment(\.dope) private var dope

    var body: some View {
        let ctx = model.scheduleCtx
        let zone = model.zone
        let prefs = model.prefs
        let schedule = model.schedule
        let todayDate = today(ctx)
        let span = daysOf(schedule, zone)
        let shown = month ?? YearMonth(day: span?.from ?? todayDate)
        // The command layer refuses every date for this task (a backlog subtask of a backlog parent): Today and
        // Tomorrow always differ from the current schedule, so both refused means none.
        let refused = model.taskId != nil && !model.canSchedule(preset(.today, schedule, ctx))
            && !model.canSchedule(preset(.tomorrow, schedule, ctx))
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text(verbatim: EditorStrings.scheduleTitle).dopeText(\.title).accessibilityAddTraits(.isHeader)
                    Spacer()
                    TextButton(EditorStrings.done) { model.closeSchedule() }
                }
                if refused { Caption(EditorStrings.scheduleRefused) }
                HStack(spacing: 8) {
                    quickChip(EditorStrings.quickToday, .today)
                    quickChip(EditorStrings.quickTomorrow, .tomorrow)
                    quickChip(EditorStrings.quickNextWeek, .nextWeek)
                }
                .disabled(refused)
                MonthGrid(
                    month: shown, weekStart: prefs.weekStart, selectedFrom: span?.from, selectedTo: span?.to,
                    today: todayDate, locale: model.locale, onPick: { pick($0, span: span) }, onMonth: { month = $0 }
                )
                .disabled(refused)
                Toggle(isOn: Binding(get: { rangeMode }, set: {
                    rangeMode = $0
                    rangeFrom = span?.from
                })) { Text(verbatim: EditorStrings.rangeSelect).dopeText(\.body) }
                    .disabled(refused)
                // No date counts as "all day" for the switch: switching it off then gives a timed schedule today.
                Toggle(isOn: Binding(get: { !isTimed(schedule) }, set: {
                    apply(setAllDay(model.schedule, on: $0, model.scheduleCtx))
                })) { Text(verbatim: EditorStrings.allDay).dopeText(\.body) }
                    .disabled(refused)
                if case let .timed(t) = schedule { times(t, prefs.hour12) }
                if let task = model.task {
                    // A task that takes no date takes no repeat either (a rule dates it, C4): no section then.
                    if !refused { RepeatSection(model: model, task: task, start: repeatStart(task, today: todayDate)) }
                    RemindersSection(model: model, task: task, hour12: prefs.hour12)
                }
                DopeDivider()
                HStack(alignment: .top) {
                    if model.task?.rrule.isEmpty == false {
                        Caption(EditorStrings.scheduleRepeatNote)
                    }
                    Spacer()
                    TextButton(EditorStrings.clear) { quick(.clear) }
                        .disabled(schedule == .none)
                }
            }
            // Switches take the theme's highlight.
            .tint(dope.colors.brand.color)
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
        }
    }

    private func isTimed(_ s: Schedule) -> Bool {
        if case .timed = s { return true }
        return false
    }

    private func quickChip(_ label: String, _ p: SchedulePreset) -> some View {
        Chip(action: { quick(p) }) {
            Text(verbatim: label).lineLimit(1).frame(maxWidth: .infinity)
        }
    }

    @discardableResult
    private func apply(_ next: Schedule) -> Bool {
        endRefused = false
        return model.applySchedule(next)
    }

    private func quick(_ p: SchedulePreset) {
        let next = preset(p, model.schedule, model.scheduleCtx)
        if let from = daysOf(next, model.zone)?.from { month = YearMonth(day: from) }
        rangeFrom = nil
        apply(next)
    }

    private func pick(_ day: EpochDay, span: DaySpan?) {
        let anchor = rangeMode ? (rangeFrom ?? span?.from) : nil
        if let anchor {
            rangeFrom = anchor
            // A range the planner refuses (over 14 days timed, a year and a day all-day) does not extend.
            apply(pickRange(model.schedule, from: anchor, to: day, model.scheduleCtx))
        } else {
            rangeFrom = day
            apply(pickDay(model.schedule, day, model.scheduleCtx))
        }
    }

    @ViewBuilder private func times(_ t: Schedule.Timed, _ hour12: Bool) -> some View {
        let wall = wallOf(t, model.zone)
        let minutes = Int((Instants.between(t.startAt, t.endAt) / 60).rounded())
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Caption(EditorStrings.starts)
                Spacer()
                ValueButton(formatTime(wall.startMinute, hour12: hour12), label: EditorStrings.starts, selected: open == .start) {
                    open = open == .start ? nil : .start
                }
            }
            if open == .start {
                TimePicker(minute: wall.startMinute, hour12: hour12) { apply(setStart(model.schedule, minute: $0, model.scheduleCtx)) }
            }
            HStack(spacing: 8) {
                Caption(EditorStrings.ends)
                Spacer()
                Caption(durationLabel(minutes))
                ValueButton(
                    formatTime(wall.endMinute, hour12: hour12), label: EditorStrings.ends, selected: open == .end,
                    error: endRefused
                ) { open = open == .end ? nil : .end }
            }
            if endRefused { Text(verbatim: EditorStrings.endError).dopeText(\.body).dopeInk(\.destructive) }
            if open == .end {
                TimePicker(minute: wall.endMinute % dayMinutes, hour12: hour12) { picked in
                    // An end at midnight is the end of the day.
                    let next = setEnd(model.schedule, minute: picked == 0 ? dayMinutes : picked, model.scheduleCtx)
                    if let next { apply(next) } else { endRefused = true }
                }
            }
        }
    }
}

// MARK: - Small controls

struct Caption: View {
    let text: String

    init(_ text: String) { self.text = text }

    var body: some View {
        Text(verbatim: text).dopeText(\.body).dopeInk(\.mutedForeground).fixedSize(horizontal: false, vertical: true)
    }
}

struct TextButton: View {
    let text: String
    let action: () -> Void
    @Environment(\.isEnabled) private var isEnabled

    init(_ text: String, action: @escaping () -> Void) {
        self.text = text
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            Text(verbatim: text)
                .dopeText(\.bodyMedium)
                .padding(.horizontal, 8)
                .frame(minHeight: DopeMetrics.touchTarget)
                .opacity(isEnabled ? 1 : DopeMetrics.disabledOpacity)
        }
        .buttonStyle(.pressFeedback)
    }
}

/// A value that opens its editor (a time, a repeat): a filled chip, named "<label>: <value>".
struct ValueButton: View {
    let value: String
    let label: String
    var selected = false
    var error = false
    let action: () -> Void
    @Environment(\.dope) private var dope

    init(_ value: String, label: String, selected: Bool = false, error: Bool = false, action: @escaping () -> Void) {
        self.value = value
        self.label = label
        self.selected = selected
        self.error = error
        self.action = action
    }

    var body: some View {
        Chip(isSelected: selected, action: action) {
            Text(verbatim: value).lineLimit(1).foregroundStyle((error ? dope.colors.destructive : dope.colors.foreground).color)
        }
        .accessibilityLabel(Text(verbatim: label))
        .accessibilityValue(Text(verbatim: value))
    }
}

// MARK: - The month grid

/// A month at a time, weeks starting on the synced week start, today ringed, the picked day or range filled. A day is a
/// button named by its date; the range is announced as selected on each of its days. Days before `minDay` cannot be
/// picked.
struct MonthGrid: View {
    let month: YearMonth
    let weekStart: Int
    let selectedFrom: EpochDay?
    let selectedTo: EpochDay?
    let today: EpochDay
    let locale: Locale
    var minDay: EpochDay?
    let onPick: (EpochDay) -> Void
    let onMonth: (YearMonth) -> Void
    @Environment(\.dope) private var dope
    @ScaledMetric(relativeTo: .body) private var cell: CGFloat = 44

    init(
        month: YearMonth, weekStart: Int, selectedFrom: EpochDay?, selectedTo: EpochDay?, today: EpochDay, locale: Locale,
        minDay: EpochDay? = nil, onPick: @escaping (EpochDay) -> Void, onMonth: @escaping (YearMonth) -> Void
    ) {
        self.month = month
        self.weekStart = min(max(weekStart, 1), 7)
        self.selectedFrom = selectedFrom
        self.selectedTo = selectedTo
        self.today = today
        self.locale = locale
        self.minDay = minDay
        self.onPick = onPick
        self.onMonth = onMonth
    }

    var body: some View {
        let start = gridStart(year: month.year, month: month.month, weekStart: weekStart)
        VStack(spacing: 2) {
            HStack {
                IconButton(.chevronLeft, label: EditorStrings.monthPrevious) { onMonth(month.plus(-1)) }
                Text(verbatim: formatMonth(month.year, month.month, locale))
                    .dopeText(\.bodyMedium)
                    .frame(maxWidth: .infinity)
                    .accessibilityAddTraits(.isHeader)
                IconButton(.chevronRight, label: EditorStrings.monthNext) { onMonth(month.plus(1)) }
            }
            HStack(spacing: 0) {
                ForEach(0..<7, id: \.self) { i in
                    Text(verbatim: formatWeekday((weekStart - 1 + i) % 7 + 1, locale).uppercased(with: locale))
                        .dopeText(\.weekday)
                        .dopeInk(\.mutedForeground)
                        .lineLimit(1)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 4)
                        .accessibilityHidden(true)
                }
            }
            ForEach(0..<6, id: \.self) { w in
                HStack(spacing: 0) {
                    ForEach(0..<7, id: \.self) { d in dayCell(start + w * 7 + d) }
                }
            }
        }
    }

    private func dayCell(_ day: EpochDay) -> some View {
        let colors = dope.colors
        let inRange = selectedFrom.map { day >= $0 } == true && selectedTo.map { day <= $0 } == true
        let edge = inRange && (day == selectedFrom || day == selectedTo)
        let allowed = minDay.map { day >= $0 } ?? true
        let ink: RGBA = edge ? colors.primaryForeground : month.contains(day) ? colors.foreground : colors.mutedForeground
        return Button { onPick(day) } label: {
            Text(verbatim: String(civilOfEpochDay(day).day))
                .dopeText(\.figures)
                .foregroundStyle(ink.color)
                .frame(maxWidth: .infinity, minHeight: cell - 4)
                .background {
                    // The days' faces keep a gap, so a picked day, a range and today never touch.
                    if edge {
                        dope.shapes.control.fill(colors.primary.color)
                    } else if inRange {
                        dope.shapes.control.fill(colors.accent.color)
                    }
                }
                .overlay { if day == today { dope.shapes.control.stroke(colors.brand.color, lineWidth: 1) } }
                .padding(2)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!allowed)
        .opacity(allowed ? 1 : DopeMetrics.disabledOpacity)
        .accessibilityLabel(Text(verbatim: formatDay(day, .chip, locale)))
        .accessibilityAddTraits(inRange ? .isSelected : [])
    }
}

// MARK: - The time picker

/// A time of day in five-minute steps (a minute that is not a multiple of 5 stays selectable as its own item): an hour
/// wheel, a minute wheel and, on a 12-hour clock, AM / PM. A pick reports the new minute of the day at once.
struct TimePicker: View {
    let minute: Int
    let hour12: Bool
    let onChange: (Int) -> Void

    var body: some View {
        let h24 = (minute / 60) % 24
        let m = minute % 60
        let pm = h24 >= 12
        let hours = hour12 ? [12] + Array(1..<12) : Array(0..<24)
        let shownHour = hour12 ? (h24 % 12 == 0 ? 12 : h24 % 12) : h24
        var minutes = Array(stride(from: 0, to: 60, by: 5))
        if !minutes.contains(m) { minutes = (minutes + [m]).sorted() }
        return HStack(spacing: 8) {
            Picker(selection: Binding(get: { shownHour }, set: { h in
                let base = hour12 ? h % 12 + (pm ? 12 : 0) : h
                onChange(base * 60 + m)
            })) {
                ForEach(hours, id: \.self) { h in
                    Text(verbatim: hour12 ? String(h) : String(format: "%02d", h)).tag(h)
                }
            } label: { EmptyView() }
                .pickerStyle(.wheel)
            Picker(selection: Binding(get: { m }, set: { onChange(h24 * 60 + $0) })) {
                ForEach(minutes, id: \.self) { v in Text(verbatim: String(format: "%02d", v)).tag(v) }
            } label: { EmptyView() }
                .pickerStyle(.wheel)
            if hour12 {
                Picker(selection: Binding(get: { pm }, set: { next in
                    if next != pm { onChange(next ? minute + 720 : minute - 720) }
                })) {
                    Text(verbatim: "AM").tag(false)
                    Text(verbatim: "PM").tag(true)
                } label: { EmptyView() }
                    .pickerStyle(.wheel)
            }
        }
        .frame(height: 150)
    }
}
