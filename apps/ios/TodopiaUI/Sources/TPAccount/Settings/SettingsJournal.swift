// Port of apps/android/feature/account/src/main/kotlin/com/todopia/feature/account/SettingsJournal.kt (no web twin:
// Settings → About → Error journal, docs/specs/2026-11-23-android-reliability-design.md §C): the crashes and isolated
// failures the app recorded on this device, newest first, each opening to its full report, Copy all, Clear.
import Foundation
import Observation
import SwiftUI
import TPDesign
import TPPlatform
import UIKit

/// An entry as the screens show it.
struct JournalRowData: Identifiable, Hashable {
    /// Stable: the entry's file name.
    let id: String
    /// When it happened; nil when the name does not say.
    let at: Date?
    /// Whether the app closed (else a feature failed and degraded: `area` names it).
    let isCrash: Bool
    let area: String?
    /// The exception's (or the diagnostic's) first line.
    let summary: String
    /// The whole report as written on the device: what Copy copies.
    let text: String

    init(id: String, at: Date?, isCrash: Bool, area: String?, summary: String, text: String) {
        self.id = id
        self.at = at
        self.isCrash = isCrash
        self.area = area
        self.summary = summary
        self.text = text
    }

    init(_ entry: JournalEntry) {
        id = entry.name
        at = Self.time(ofName: entry.name)
        isCrash = entry.crash
        area = entry.area
        summary = entry.summary
        text = entry.text
    }

    /// What the entry was: "The app closed" or "Failed: search.index".
    var kind: String { isCrash ? SettingsStrings.journalCrash : SettingsStrings.journalFailure(area ?? "") }

    /// The journal names a file `<epoch milliseconds, 13 digits>-<counter>-<kind>.txt`.
    static func time(ofName name: String) -> Date? {
        let digits = name.prefix(13)
        guard digits.count == 13, let millis = Int64(digits) else { return nil }
        return Date(timeIntervalSince1970: TimeInterval(millis) / 1000)
    }

    /// What Copy all puts on the clipboard: every report, newest first, apart by a rule.
    static func copyText(_ rows: [JournalRowData]) -> String {
        rows.map { $0.text.trimmingEnd() + "\n" }
            .joined(separator: "\n----\n\n")
    }
}

/// The journal screens' state: the entries (read when the screen opens and after Clear, off the main actor), whether
/// Copy all was just done.
@MainActor
@Observable
final class JournalModel {
    /// Nil until the first read.
    private(set) var rows: [JournalRowData]?
    private(set) var copied = false

    @ObservationIgnored private let journal: any SettingsJournal
    @ObservationIgnored private let copyToPasteboard: @MainActor (String) -> Void

    init(
        journal: any SettingsJournal,
        copyToPasteboard: @escaping @MainActor (String) -> Void = { UIPasteboard.general.string = $0 }
    ) {
        self.journal = journal
        self.copyToPasteboard = copyToPasteboard
    }

    func load() async {
        rows = await journal.entries().map(JournalRowData.init)
    }

    func copyAll() {
        guard let rows, !rows.isEmpty else { return }
        copyToPasteboard(JournalRowData.copyText(rows))
        copied = true
    }

    func copy(_ row: JournalRowData) { copyToPasteboard(row.text) }

    func clear() async {
        await journal.clear()
        copied = false
        await load()
    }
}

/// The list: each entry on the theme's card with what and when, its first line; an entry opens its report.
struct ErrorJournalView: View {
    @Environment(\.dope) private var dope
    let model: JournalModel
    @State private var open: JournalRowData?
    @State private var confirmClear = false

    var body: some View {
        ScrollView {
            if let rows = model.rows {
                if rows.isEmpty {
                    Text(verbatim: SettingsStrings.journalEmpty)
                        .dopeText(\.body)
                        .dopeInk(\.mutedForeground)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(16)
                } else {
                    LazyVStack(spacing: 8) {
                        ForEach(rows) { row in
                            Button { open = row } label: { JournalCard(row: row) }
                                .buttonStyle(.plain)
                        }
                    }
                    .padding(16)
                }
            }
        }
        .scrollBounceBehavior(.basedOnSize)
        .background(dope.colors.background.color.ignoresSafeArea())
        .navigationTitle(SettingsStrings.errorJournal)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let rows = model.rows, !rows.isEmpty {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button(model.copied ? SettingsStrings.journalCopied : SettingsStrings.journalCopyAll) {
                        model.copyAll()
                    }
                    Button(SettingsStrings.journalClear, role: .destructive) { confirmClear = true }
                }
            }
        }
        .confirmationDialog(SettingsStrings.journalClearTitle, isPresented: $confirmClear, titleVisibility: .visible) {
            Button(SettingsStrings.journalClear, role: .destructive) { Task { await model.clear() } }
            Button(SettingsStrings.journalCancel, role: .cancel) {}
        } message: {
            Text(verbatim: SettingsStrings.journalClearBody)
        }
        .navigationDestination(item: $open) { row in
            JournalReportView(row: row) { model.copy(row) }
        }
        .task { await model.load() }
    }
}

private struct JournalCard: View {
    @Environment(\.dope) private var dope
    let row: JournalRowData

    var body: some View {
        let colors = dope.colors
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(verbatim: row.kind)
                    .dopeText(\.bodyMedium)
                    .foregroundStyle((row.isCrash ? colors.hues.red.ink : colors.foreground).color)
                Spacer(minLength: 0)
                if let at = row.at {
                    Text(verbatim: at.formatted(date: .abbreviated, time: .standard))
                        .dopeText(\.small)
                        .dopeInk(\.mutedForeground)
                }
            }
            Text(verbatim: row.summary)
                .dopeText(\.body)
                .dopeInk(\.mutedForeground)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
        .background(colors.card.color, in: dope.shapes.lg)
        .contentShape(dope.shapes.lg)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
    }
}

/// One entry's whole report, selectable, in a monospaced face that scrolls sideways (stack lines are long).
struct JournalReportView: View {
    @Environment(\.dope) private var dope
    let row: JournalRowData
    let copy: () -> Void

    var body: some View {
        ScrollView([.vertical, .horizontal]) {
            Text(verbatim: row.text)
                .font(.system(.footnote, design: .monospaced))
                .textSelection(.enabled)
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(dope.colors.background.color.ignoresSafeArea())
        .navigationTitle(row.kind)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { Button(SettingsStrings.journalCopy, action: copy) }
        }
    }
}

extension String {
    /// Without trailing whitespace and line breaks (Kotlin's `trimEnd()`).
    fileprivate func trimmingEnd() -> String {
        var s = Substring(self)
        while let last = s.last, last.isWhitespace || last.isNewline { s.removeLast() }
        return String(s)
    }
}
