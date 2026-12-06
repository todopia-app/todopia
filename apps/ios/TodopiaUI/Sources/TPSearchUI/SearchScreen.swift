// Port of apps/android/feature/search/src/main/kotlin/com/todopia/feature/search/SearchScreen.kt and SearchRowViews.kt
// (web SearchResults.svelte, SearchField.svelte) as an iOS screen: a field focused on open, results as task rows with
// the matched words marked, "Completed (N)", `#tag` chips, over the index kept off the main actor.
public import SwiftUI
import TPComponents
import TPDesign
import TPModel

/// The search screen over `model`. The shell presents it (a sheet); it brings the index up to date while it shows.
public struct SearchScreen: View {
    @Bindable private var model: SearchModel

    public init(model: SearchModel) {
        self.model = model
    }

    @Environment(\.dope) private var dope
    @FocusState private var focused: Bool

    public var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                HStack(spacing: 6) {
                    Icon(.search, size: DopeMetrics.inlineIconSize).dopeInk(\.mutedForeground)
                    TextField(text: $model.query, prompt: Text(verbatim: SearchStrings.placeholder)) {
                        Text(verbatim: SearchStrings.field)
                    }
                    .dopeText(\.input)
                    .focused($focused)
                    .submitLabel(.search)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .accessibilityIdentifier("search.field")
                    if !model.query.isEmpty {
                        IconButton(.x, label: SearchStrings.close) { model.clear() }
                    }
                }
                .padding(.horizontal, 10)
                .frame(minHeight: DopeMetrics.touchTarget)
                .background(dope.colors.muted.color, in: dope.shapes.control)
                Button(SearchStrings.close) { model.close() }
                    .accessibilityIdentifier("search.close")
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            if !model.chips.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 4) {
                        ForEach(model.chips, id: \.id) { TagChip($0.name) }
                    }
                    .padding(.horizontal, 16)
                }
            }
            if let status = model.status {
                Text(verbatim: status)
                    .dopeText(\.body)
                    .dopeInk(\.mutedForeground)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                    .accessibilityAddTraits(.updatesFrequently)
                    .accessibilityIdentifier("search.status")
            }
            List {
                ForEach(model.rows) { row in
                    ResultRowView(model: model, row: row)
                        .listRowInsets(EdgeInsets())
                        .listRowSeparator(.hidden)
                        .listRowBackground(dope.colors.background.color)
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .scrollDismissesKeyboard(.immediately)
            .accessibilityLabel(Text(verbatim: SearchStrings.results))
            .accessibilityIdentifier("search.results")
        }
        .background(dope.colors.background.color.ignoresSafeArea())
        .task(id: model.indexKey) { await model.syncIndex() }
        .task(id: QueryKey(query: model.query, indexed: model.indexed)) { await model.runQuery() }
        .onAppear { focused = true }
    }
}

private struct QueryKey: Equatable {
    let query: String
    let indexed: Int
}

/// One row of the results. Its body depends on the revisions a result draws from (`SearchModel.rowRevision`): the hit
/// alone does not change when its task or list is renamed.
struct ResultRowView: View {
    let model: SearchModel
    let row: ResultRow

    var body: some View {
        let _ = model.rowRevision
        switch row {
        case let .hit(_, id, hit):
            if let m = model.rowModel(id, hit) {
                TaskRow(m, actions: TaskRowActions(open: { model.open(id) }, toggle: { model.toggle(id) }))
                    .equatable()
                    .accessibilityIdentifier("result.\(id)")
            }
        case let .toggle(count, open):
            Button { model.doneOpen.toggle() } label: {
                HStack(spacing: 8) {
                    Icon(open ? .chevronDown : .chevronRight, size: DopeMetrics.inlineIconSize)
                    Text(verbatim: SearchStrings.completed(count)).dopeText(\.body)
                    Spacer(minLength: 0)
                }
                .dopeInk(\.mutedForeground)
                .padding(.horizontal, 12)
                .frame(maxWidth: .infinity, minHeight: DopeMetrics.touchTarget)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("search.completed")
        case let .more(count):
            Text(verbatim: SearchStrings.more(count))
                .dopeText(\.body)
                .dopeInk(\.mutedForeground)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
        }
    }
}
