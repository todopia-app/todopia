// Port of apps/android/feature/editor/src/main/kotlin/com/todopia/feature/editor/schedule/RemindersSection.kt (web
// widgets/schedule/RemindersSection.svelte, ReminderEditor.svelte, ReminderCustom.svelte, M5c spec §8): the task's
// reminders as rows with a remove button, "Add reminder" (the kind's presets and "Custom…") and the custom form, then the
// series and done notes. Every change is one `task.setReminders` of the panel's session; the section reads the list from
// the task. An added reminder asks the host for the notifications permission.
import SwiftUI
import TPCore
import TPDesign
import TPModel
import TPProto

private let nineAm = 540

struct RemindersSection: View {
    let model: EditorModel
    let task: PbTask
    let hour12: Bool
    @State private var customOpen = false

    var body: some View {
        if task.scheduleKind == .allDay || task.scheduleKind == .timed {
            content
        }
    }

    @ViewBuilder private var content: some View {
        let kind: ReminderKind = task.scheduleKind == .timed ? .timed : .allDay
        let list = remindersOf(task.reminders)
        // Closed (done or won't do): nothing reminds.
        let done = task.isClosed
        let series = done ? nil : Series.of(task)
        let full = list.count >= maxReminders
        let present = Set(list.map(\.code))
        VStack(alignment: .leading, spacing: 8) {
            DopeDivider()
            Caption(EditorStrings.remindersCaption)
            ForEach(Array(list.enumerated()), id: \.element.code) { i, r in
                let name = reminderLabel(r, hour12: hour12)
                HStack {
                    Text(verbatim: name).dopeText(\.body)
                    Spacer()
                    IconButton(.x, label: EditorStrings.reminderRemove(name)) {
                        var next = list
                        next.remove(at: i)
                        model.setReminders(next, added: false)
                    }
                }
            }
            Menu {
                ForEach(presets(kind), id: \.code) { p in
                    Button {
                        customOpen = false
                        add(p, to: list)
                    } label: { Text(verbatim: reminderLabel(p, hour12: hour12)) }
                        .disabled(present.contains(p.code))
                }
                Button { customOpen = true } label: { Text(verbatim: EditorStrings.reminderCustom) }
            } label: {
                Text(verbatim: EditorStrings.reminderAdd)
                    .dopeText(\.bodyMedium)
                    .frame(minHeight: DopeMetrics.touchTarget)
                    .opacity(full ? DopeMetrics.disabledOpacity : 1)
            }
            .disabled(full)
            if full { Caption(EditorStrings.reminderMax(maxReminders)) }
            if customOpen && !full {
                CustomReminder(kind: kind, present: present, hour12: hour12) {
                    customOpen = false
                    add($0, to: list)
                }
            }
            if done {
                Caption(EditorStrings.remindersDone)
            } else if series != nil {
                Caption(task.repeatMode == .completion ? EditorStrings.remindersSeriesCurrent : EditorStrings.remindersSeriesEvery)
            }
        }
    }

    /// A refused list is never sent (`canonical` is nil for a sixth or a duplicate).
    private func add(_ r: Reminder, to list: [Reminder]) {
        if let next = canonical(list + [r]) { model.setReminders(next, added: true) }
    }
}

/// Timed: an amount and a unit before the start. All-day: days before (0-28) and a time of day.
private struct CustomReminder: View {
    let kind: ReminderKind
    let present: Set<String>
    let hour12: Bool
    let onAdd: (Reminder) -> Void
    @State private var text = "1"
    @State private var unit = DurationUnit.hours
    @State private var minute = nineAm
    @State private var timeOpen = false

    var body: some View {
        let form = customForm(kind, text: text, unit: unit, minute: minute, present: present)
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                TextField(text: $text) { Text(verbatim: "1") }
                    .keyboardType(.numberPad)
                    .dopeText(\.input)
                    .frame(width: 72)
                    .textFieldStyle(.roundedBorder)
                    .accessibilityLabel(Text(verbatim: kind == .timed ? EditorStrings.amount : EditorStrings.daysLabel))
                Caption(kind == .timed ? EditorStrings.beforeWord : EditorStrings.daysBeforeAt)
            }
            if kind == .timed {
                Picker(selection: $unit) {
                    ForEach(DurationUnit.allCases, id: \.self) { Text(verbatim: $0.title).tag($0) }
                } label: { Text(verbatim: EditorStrings.unit) }
                    .pickerStyle(.segmented)
            } else {
                ValueButton(formatTime(minute, hour12: hour12), label: EditorStrings.time, selected: timeOpen) {
                    timeOpen.toggle()
                }
                if timeOpen { TimePicker(minute: minute, hour12: hour12) { minute = $0 } }
            }
            if let problem = form.problem { Caption(problem.text) }
            TextButton(EditorStrings.addConfirm) { if let r = form.reminder { onAdd(r) } }
                .disabled(form.reminder == nil)
        }
    }
}
