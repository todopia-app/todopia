// Port of apps/android/feature/editor/src/main/kotlin/com/todopia/feature/editor/schedule/RepeatSection.kt (web
// widgets/schedule/RepeatSection.svelte, M5b spec §6.2): a menu of presets, a custom form (every n units, weekdays, the
// monthly choice), the end, the mode and a preview of the next dates. Every control is one `task.setRepeat` of the
// panel's session (one undo step); the section holds only what is on screen and reads the rule from the task, so a
// change another device made shows at once. A closed task has no repeat: the section is not drawn for it. A subtask
// repeats as any task does (ADR 0068).
import SwiftUI
import TPCore
import TPDesign
import TPModel
import TPProto

private let nextDates = 3
private let previewWindows = [45, 400, 3700]
private let defaultCount = 10
private let simplePresets: Set<PresetKey> = [.daily, .weekly, .monthlyDay, .yearly]

private enum EndKind: Hashable { case never, on, after }

struct RepeatSection: View {
    let model: EditorModel
    let task: PbTask
    let start: EpochDay
    @State private var customOpen = false

    var body: some View {
        if task.status != .done && task.status != .wontDo {
            content
        }
    }

    private var weekStart: Int { model.prefs.weekStart }

    @ViewBuilder private var content: some View {
        let rule = task.rrule.isEmpty ? nil : parseRule(task.rrule)
        let mode = repeatModeOf(task)
        let completion = mode == .completion
        let presets = panelPresets(start).filter { !completion || simplePresets.contains($0.key) }
        let key: PresetKey = rule.map { presetKeyOf($0, start) } ?? .none
        let locale = model.locale
        let buttonText: String =
            if task.rrule.isEmpty { EditorStrings.repeatNone }
            else if let rule { key != .custom ? presetLabel(key, start, completion: completion, locale)
                : ruleDescription(rule, start, completion: completion, locale) }
            else { EditorStrings.repeatUnreadable }
        VStack(alignment: .leading, spacing: 12) {
            DopeDivider()
            HStack {
                Caption(EditorStrings.repeatCaption)
                Spacer()
                Menu {
                    menuItem(.none, checked: task.rrule.isEmpty, completion: completion) {
                        customOpen = false
                        run(nil, mode)
                    }
                    ForEach(presets, id: \.key) { p in
                        menuItem(p.key, checked: key == p.key, completion: completion) {
                            customOpen = false
                            // A preset is a cadence: the end the rule has stays.
                            var base = completion ? simplify(p.rule) : p.rule
                            base.count = rule?.count
                            base.until = rule?.until
                            run(base, mode)
                        }
                    }
                    menuItem(.custom, checked: key == .custom, completion: completion) {
                        customOpen = true
                        // From no repeat the form starts at the weekly preset; from a rule it edits that one.
                        if rule == nil, let weekly = presets.first(where: { $0.key == .weekly })?.rule {
                            run(completion ? simplify(weekly) : weekly, mode)
                        }
                    }
                } label: {
                    ValueButton(buttonText, label: EditorStrings.repeatValue(buttonText)) {}
                        .allowsHitTesting(false)
                }
                .accessibilityLabel(Text(verbatim: EditorStrings.repeatValue(buttonText)))
            }
            if let rule {
                if customOpen || key == .custom {
                    CustomRuleForm(rule: rule, completion: completion, start: start, weekStart: weekStart, locale: locale) {
                        customOpen = true
                        run($0, mode)
                    }
                }
                EndsField(rule: rule, start: start, locale: locale) { run($0, mode) }
                ModeField(completion: completion) { next in
                    if next != mode { run(next == .completion ? simplify(rule) : rule, next) }
                }
                Caption(preview(rule, completion: completion, locale))
            }
        }
    }

    private func menuItem(_ key: PresetKey, checked: Bool, completion: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            let text = Text(verbatim: presetLabel(key, start, completion: completion, model.locale))
            if checked { Label { text } icon: { Icon(.check) } } else { text }
        }
    }

    private func run(_ next: Rule?, _ mode: RepeatMode) {
        model.setRepeat(rruleToWrite(next, completion: mode == .completion, start: start, weekStart: weekStart), mode)
    }

    private func preview(_ rule: Rule, completion: Bool, _ locale: Locale) -> String {
        guard let series = Series.of(task) else { return "" }
        if completion { return EditorStrings.previewCompletion(unitAmount(rule.freq, rule.interval)) }
        // Windows of growing length: a daily rule needs 3 days, a yearly one 3 years.
        var found: [EpochDay] = []
        for span in previewWindows {
            found = Array(series.futureOccurrences(from: series.anchor + 1, to: series.anchor + span).prefix(nextDates))
            if found.count == nextDates { break }
        }
        if found.isEmpty { return EditorStrings.previewNone }
        return EditorStrings.previewNext(found.map { formatDay($0, .chip, locale) }.joined(separator: " · "))
    }
}

/// Every n units; on a weekly due rule the weekdays, on a monthly one the day / nth weekday / last day.
private struct CustomRuleForm: View {
    let rule: Rule
    let completion: Bool
    let start: EpochDay
    let weekStart: Int
    let locale: Locale
    let change: (Rule) -> Void
    @State private var interval = ""
    @Environment(\.dope) private var dope

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Caption(EditorStrings.everyCaption)
                TextField(text: $interval) { Text(verbatim: "1") }
                    .keyboardType(.numberPad)
                    .dopeText(\.input)
                    .frame(width: 72)
                    .textFieldStyle(.roundedBorder)
                    .accessibilityLabel(Text(verbatim: EditorStrings.everyLabel))
            }
            Picker(selection: Binding(get: { rule.freq }, set: { change(withInterval(rule, rule.interval, freq: $0)) })) {
                Text(verbatim: EditorStrings.unitDay).tag(Freq.daily)
                Text(verbatim: EditorStrings.unitWeek).tag(Freq.weekly)
                Text(verbatim: EditorStrings.unitMonth).tag(Freq.monthly)
                Text(verbatim: EditorStrings.unitYear).tag(Freq.yearly)
            } label: { Text(verbatim: EditorStrings.unit) }
                .pickerStyle(.segmented)
            if rule.freq == .weekly && !completion { weekdays } else if rule.freq == .monthly && !completion { monthly }
        }
        .onAppear { interval = String(rule.interval) }
        // The field keeps its text while it is not a number in range; the rule wins once it changes.
        .onChange(of: rule.interval) { _, n in if Int(interval) != n { interval = String(n) } }
        .onChange(of: interval) { _, typed in
            if let n = Int(typed), (1...99).contains(n), n != rule.interval { change(withInterval(rule, n)) }
        }
    }

    private var weekdays: some View {
        let days = rule.byDay ?? [Weekday(epochDay: start)]
        return HStack(spacing: 4) {
            ForEach(0..<7, id: \.self) { i in
                let d = Weekday(rawValue: (weekStart - 1 + i) % 7 + 1) ?? .monday
                let on = days.contains(d)
                Button {
                    // At least one stays on.
                    if !(on && days.count == 1) {
                        change(withWeekdays(rule, on ? days.filter { $0 != d } : days + [d], weekStart: weekStart))
                    }
                } label: {
                    Text(verbatim: formatWeekday(d.rawValue, locale))
                        .dopeText(\.body)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .foregroundStyle((on ? dope.colors.primaryForeground : dope.colors.mutedForeground).color)
                        .frame(maxWidth: .infinity, minHeight: DopeMetrics.touchTarget)
                        .background((on ? dope.colors.primary : dope.colors.muted).color, in: dope.shapes.control)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text(verbatim: weekdayName(d, locale)))
                .accessibilityAddTraits(on ? [.isSelected, .isToggle] : .isToggle)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(verbatim: EditorStrings.weekdaysGroup))
    }

    private var monthly: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(monthlyChoices(rule, start), id: \.kind) { choice in
                Button { change(withMonthly(rule, choice.kind, start)) } label: {
                    HStack(spacing: 8) {
                        Icon(.check, size: DopeMetrics.inlineIconSize).opacity(choice.checked ? 1 : 0)
                        Text(verbatim: monthlyChoiceLabel(choice, locale)).dopeText(\.body)
                        Spacer(minLength: 0)
                    }
                    .frame(minHeight: DopeMetrics.touchTarget)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(choice.checked ? .isSelected : [])
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(verbatim: EditorStrings.monthlyOn))
    }
}

/// Never, on a date (a month grid from the start) or after a count.
private struct EndsField: View {
    let rule: Rule
    let start: EpochDay
    let locale: Locale
    let change: (Rule) -> Void
    @State private var count = ""
    @State private var month: YearMonth?

    private var kind: EndKind { rule.count != nil ? .after : rule.until != nil ? .on : .never }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Caption(EditorStrings.repeatEnds)
            Picker(selection: Binding(get: { kind }, set: { next in
                switch next {
                // Three months on, ten times: an end the start does not shut out.
                case .on: change(withEnd(rule, .on(threeMonthsAfter(start))))
                case .after: change(withEnd(rule, .after(defaultCount)))
                case .never: change(withEnd(rule, .never))
                }
            })) {
                Text(verbatim: EditorStrings.endNever).tag(EndKind.never)
                Text(verbatim: EditorStrings.endOn).tag(EndKind.on)
                Text(verbatim: EditorStrings.endAfter).tag(EndKind.after)
            } label: { Text(verbatim: EditorStrings.repeatEnds) }
                .pickerStyle(.segmented)
            switch kind {
            case .on:
                MonthGrid(
                    month: month ?? YearMonth(day: rule.until ?? start), weekStart: 1, selectedFrom: rule.until,
                    selectedTo: rule.until, today: start, locale: locale, minDay: start,
                    onPick: { change(withEnd(rule, .on($0))) }, onMonth: { month = $0 }
                )
            case .after:
                TextField(text: $count) { Text(verbatim: String(defaultCount)) }
                    .keyboardType(.numberPad)
                    .dopeText(\.input)
                    .frame(width: 96)
                    .textFieldStyle(.roundedBorder)
                    .accessibilityLabel(Text(verbatim: EditorStrings.occurrences))
                Caption(EditorStrings.countingFrom(formatDay(start, .chip, locale)))
            case .never:
                EmptyView()
            }
        }
        .onAppear { count = String(rule.count ?? defaultCount) }
        .onChange(of: rule.count) { _, n in if let n, Int(count) != n { count = String(n) } }
        .onChange(of: rule.until) { _, _ in month = nil }
        .onChange(of: count) { _, typed in
            if let n = Int(typed), (1...999).contains(n), rule.count != nil, n != rule.count {
                change(withEnd(rule, .after(n)))
            }
        }
    }

    private func threeMonthsAfter(_ day: EpochDay) -> EpochDay {
        let c = civilOfEpochDay(day)
        let m = YearMonth(year: c.year, month: c.month).plus(3)
        return epochDayOfCivil(m.year, m.month, min(c.day, daysInMonth(m.year, m.month)))
    }
}

/// Repeat from the due date or from the completion.
private struct ModeField: View {
    let completion: Bool
    let onMode: (RepeatMode) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Caption(EditorStrings.repeatFrom)
            Picker(selection: Binding(get: { completion ? RepeatMode.completion : .due }, set: { onMode($0) })) {
                Text(verbatim: EditorStrings.fromDue).tag(RepeatMode.due)
                Text(verbatim: EditorStrings.fromCompletion).tag(RepeatMode.completion)
            } label: { Text(verbatim: EditorStrings.repeatFrom) }
                .pickerStyle(.segmented)
            if completion { Caption(EditorStrings.completionHint) }
        }
    }
}
