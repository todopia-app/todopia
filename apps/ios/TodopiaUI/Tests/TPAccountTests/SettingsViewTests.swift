// The settings screens hosted in a window on the simulator: that the page lays out at the smallest and the largest
// Dynamic Type without overflowing sideways, and that its groups come and go with the state they stand for (signed in,
// the links configured, entries in the journal). Structure only, no pixel comparisons: they are slow headless and a
// failed one prints its whole bitmap. Behaviour, and what a theme, a choice or a remote change does to the values the
// views read, is in the models' tests; SwiftUI's accessibility tree is not built without an assistive technology, so the
// labels the views read are asserted on the values they come from (`SettingsModelTests`, `SettingsThemeTests`).
import SwiftUI
import TPDesign
import TPPlatform
import Testing
import UIKit

@testable import TPAccount

nonisolated struct EmptyJournal: SettingsJournal {
    func entries() async -> [JournalEntry] { [] }
    func clear() async {}
}

/// A view in a navigation stack in a window of an iPhone's size, laid out and drawn.
@MainActor
private final class SettingsHosted {
    let window: UIWindow
    let controller: UIHostingController<AnyView>

    init<V: View>(_ view: V, theme: ThemeID = .light, size: DynamicTypeSize = .large, height: CGFloat = 844) {
        controller = UIHostingController(
            rootView: AnyView(NavigationStack { view }.dopeTheme(theme).environment(\.dynamicTypeSize, size))
        )
        window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: height))
        window.rootViewController = controller
        window.makeKeyAndVisible()
    }

    func settle(_ seconds: Double = 0.25) async {
        try? await Task.sleep(for: .seconds(seconds))
        spin()
    }

    private func spin() {
        controller.view.layoutIfNeeded()
        RunLoop.current.run(until: Date().addingTimeInterval(0.05))
        controller.view.layoutIfNeeded()
    }

    /// The page's scroll view: where its content ends.
    var content: CGSize { Self.scrollViews(in: controller.view).map(\.contentSize).max { $0.height < $1.height } ?? .zero }

    private static func scrollViews(in view: UIView) -> [UIScrollView] {
        ((view as? UIScrollView).map { [$0] } ?? []) + view.subviews.flatMap { scrollViews(in: $0) }
    }
}

@MainActor
struct SettingsViewTests {
    private func settings(
        _ f: SettingsFixture, account: AccountController, about: SettingsAbout = SettingsAbout(),
        journal: any SettingsJournal = EmptyJournal()
    ) -> SettingsView {
        SettingsView(
            model: f.model(), journal: JournalModel(journal: journal, copyToPasteboard: { _ in }), account: account,
            pendingChanges: { 0 }, about: about
        )
    }

    private func signedIn() async -> AccountController { await Fixture().signedInController() }

    private func signedOut() async -> AccountController {
        let controller = Fixture().controller()
        await controller.start()
        return controller
    }

    @Test(arguments: [DynamicTypeSize.xSmall, .large, .accessibility5], [ThemeID.light, .blossom, .nordic])
    func thePageLaysOutAtEveryTextSizeInEveryShapeWithoutOverflowingSideways(_ size: DynamicTypeSize, _ theme: ThemeID) async {
        let host = SettingsHosted(
            settings(SettingsFixture(), account: await signedIn()), theme: theme, size: size
        )
        await host.settle()
        let content = host.content
        #expect(content.height > host.window.bounds.height, "a long page that scrolls")
        #expect(content.width <= host.window.bounds.width + 0.5, "nothing is wider than the screen")
    }

    @Test func largerTextMakesAPageTaller() async {
        let account = await signedIn()
        let small = SettingsHosted(settings(SettingsFixture(), account: account), size: .small)
        let large = SettingsHosted(settings(SettingsFixture(), account: account), size: .accessibility3)
        await small.settle()
        await large.settle()
        #expect(large.content.height > small.content.height)
    }

    @Test func theAccountGroupShowsOnlyWhileSignedIn() async {
        let on = SettingsHosted(settings(SettingsFixture(), account: await signedIn()))
        let off = SettingsHosted(settings(SettingsFixture(), account: await signedOut()))
        await on.settle()
        await off.settle()
        #expect(on.content.height > off.content.height, "the email, Sign out and Delete account rows")
    }

    @Test func thePolicyLinksShowOnlyWhereTheShellConfiguredThem() async {
        let account = await signedIn()
        let bare = SettingsHosted(settings(SettingsFixture(), account: account))
        let linked = SettingsHosted(
            settings(
                SettingsFixture(), account: account,
                about: SettingsAbout(
                    privacyPolicy: URL(string: "https://example.test/privacy"),
                    termsOfService: URL(string: "https://example.test/terms")
                )
            )
        )
        await bare.settle()
        await linked.settle()
        #expect(linked.content.height > bare.content.height)
    }

    @Test func theAiAssistantsRowShowsWhereTheShellConfiguredIt() async {
        let account = await signedIn()
        let bare = SettingsHosted(settings(SettingsFixture(), account: account))
        let linked = SettingsHosted(
            settings(
                SettingsFixture(), account: account,
                about: SettingsAbout(aiAssistants: URL(string: "https://example.test/ai"))
            )
        )
        await bare.settle()
        await linked.settle()
        #expect(linked.content.height > bare.content.height)
    }

    @Test func aPageWaitingForItsRowStillLaysOut() async {
        let host = SettingsHosted(settings(SettingsFixture(row: nil), account: await signedIn()))
        await host.settle()
        #expect(host.content.height > 0)
        #expect(host.content.width <= host.window.bounds.width + 0.5)
    }

    @Test func theErrorJournalListsItsEntriesAndLaysOutAtTheLargestTextSize() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("view-journal-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: directory) }
        let journal = Journal(directory: directory)
        let empty = SettingsHosted(ErrorJournalView(model: JournalModel(journal: journal, copyToPasteboard: { _ in })))
        await empty.settle()
        let emptyHeight = empty.content.height
        for i in 0..<3 { journal.report(area: "area.\(i)", error: URLError(.badURL)) }
        let model = JournalModel(journal: journal, copyToPasteboard: { _ in })
        let host = SettingsHosted(ErrorJournalView(model: model), size: .accessibility5)
        await host.settle()
        #expect(model.rows?.count == 3)
        #expect(host.content.width <= host.window.bounds.width + 0.5)
        #expect(host.content.height > emptyHeight, "three entries make the list longer")
    }

    @Test func aReportOpensInAMonospacedSelectableView() async {
        let row = JournalRowData(
            id: "1795000000000-0001-crash.txt", at: Date(timeIntervalSince1970: 1_795_000_000), isCrash: true,
            area: nil, summary: "s", text: String(repeating: "a very long stack line ", count: 40)
        )
        let host = SettingsHosted(JournalReportView(row: row, copy: {}), size: .accessibility3)
        await host.settle()
        #expect(host.content.width > host.window.bounds.width, "a long line scrolls sideways instead of wrapping")
    }
}
