// The editor's views hosted in a window on the simulator, over a real PlannerContext: the sheet and the date panel lay
// out for a rich task (cover, series, reminders, description, subtasks, tags) and for a draft, at the default and the
// largest Dynamic Type, and the description is one live field: editable when empty, read-only (the same layout)
// otherwise. Behaviour is in the model's and the field's tests.
import SwiftUI
import Testing
import TPDesign
@testable import TPEditor
import TPModel
import TPProto
import UIKit

@MainActor
private final class Hosted {
    let window: UIWindow
    let controller: UIHostingController<AnyView>

    init<V: View>(_ view: V, dynamicType: DynamicTypeSize = .large) {
        controller = UIHostingController(
            rootView: AnyView(view.dopeTheme(.light).environment(\.dynamicTypeSize, dynamicType))
        )
        window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = controller
        window.makeKeyAndVisible()
        controller.view.setNeedsLayout()
        controller.view.layoutIfNeeded()
        RunLoop.current.run(until: Date().addingTimeInterval(0.05))
        controller.view.layoutIfNeeded()
    }

    func views<T: UIView>(_ type: T.Type) -> [T] { Self.collect(type, in: controller.view) }

    /// The description's source field (the title is a text view of SwiftUI's too).
    var descriptionFields: [UITextView] {
        views(UITextView.self).filter { $0.accessibilityLabel == EditorStrings.descriptionLabel }
    }

    private static func collect<T: UIView>(_ type: T.Type, in view: UIView) -> [T] {
        ((view as? T).map { [$0] } ?? []) + view.subviews.flatMap { collect(type, in: $0) }
    }
}

private func richEnv() -> Env {
    var cover = PbTaskCover()
    cover.source = .unsplash
    // An address that is never fetched successfully in a test: the strip shows the cover's colour.
    cover.ref = "https://127.0.0.1:9/photo?ixid=a"
    cover.color = "#336699"
    cover.authorName = "Ann"
    cover.authorUsername = "ann"
    return Env(
        tasks: [
            allDaySeries("s", "FREQ=WEEKLY;BYDAY=MO", "2026-11-23") {
                $0.listID = WORK
                $0.descriptionMd = "# Plan\n\n- [ ] one\n- [x] two\n\n**bold** [link](https://example.com)"
                $0.reminders = [pbDay(0, 540)]
                $0.priority = 3
            },
            child("a", "s", "a") { $0.listID = WORK },
            child("b", "s", "b") {
                $0.listID = WORK
                $0.status = .done
            },
        ],
        lists: [work { $0.cover = cover }],
        tags: [tag(uid(9), "home")]
    )
}

@MainActor
struct EditorViewsTests {
    @Test(arguments: [DynamicTypeSize.large, .accessibility5])
    func theSheetLaysOutForARichTask(size: DynamicTypeSize) {
        let env = richEnv()
        let host = Hosted(TaskEditor(context: env.context, target: .task(id: "s"), actions: env.recorder.actions()),
                          dynamicType: size)
        #expect(host.controller.view.bounds.height > 0)
        // A stored description is shown read-only, in the field's own layout.
        #expect(host.descriptionFields.count == 1)
        #expect(host.descriptionFields.first?.isEditable == false)
        #expect(env.sent.isEmpty, "showing writes nothing")
    }

    @Test func aDraftShowsTheSourceFieldAndCreatesNothing() {
        let env = Env()
        let host = Hosted(TaskEditor(
            context: env.context, target: .draft(EditorDraft(when: .at(day: day("2026-11-24"), minute: 600))),
            onClose: {}, requestReminderPermission: {}
        ))
        #expect(host.descriptionFields.count == 1)
        #expect(host.descriptionFields.first?.isEditable == true)
        #expect(env.sent.isEmpty)
    }

    @Test(arguments: [DynamicTypeSize.large, .accessibility5])
    func theDatePanelLaysOutForASeriesWithReminders(size: DynamicTypeSize) {
        let env = richEnv()
        let model = env.model(.task(id: "s"))
        let host = Hosted(SchedulePanel(model: model), dynamicType: size)
        #expect(host.controller.view.bounds.height > 0)
        #expect(env.sent.isEmpty)
    }

    @Test func aTimedDraftsPanelLaysOut() {
        let env = Env()
        let model = env.model(.draft(EditorDraft(when: .schedule(timed("2026-11-24", 600, 660)))))
        _ = Hosted(SchedulePanel(model: model))
        #expect(env.sent.isEmpty)
    }
}
