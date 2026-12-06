// The UI smoke suite (spec §11.2): the real app — engine, runner, model and features — over the fixture store
// (`-tp-ui-test`: a signed-in account seeded with a week around today, no network, no Keychain), driven through the
// accessibility tree only: identifiers, labels and roles, never screen coordinates. Each scenario relaunches the app,
// which starts again from the seed.
import XCTest

/// Fixture titles the tests use (`FixtureData.Titles` in TPAppShell).
private enum FixtureTitles {
    static let inboxTask = "Buy groceries"
}

@MainActor
final class SmokeTests: XCTestCase {
    /// The fixture's Inbox (`FixtureData.inboxID` in TPAppShell): its "Completed (N)" row is `done.<id>`.
    private let inboxID = "01900000-0000-7000-8000-00000000f101"
    /// The fixture's task on today two hours before now (`FixtureData.Titles.now`).
    private let nowCard = "Plan the sprint"
    private let wait: TimeInterval = 15

    override func setUp() async throws {
        continueAfterFailure = false
    }

    // (a) The app opens on the calendar with the fixture's cards.
    func testLaunchShowsTheCalendarWithTheFixturesCards() {
        let app = launch()
        XCTAssertTrue(labelled(nowCard, in: app).waitForExistence(timeout: wait))
        XCTAssertTrue(app.buttons["shell.newTask"].exists)
        XCTAssertFalse(app.buttons["calendar.today"].exists, "today is in view: no Today")
    }

    // (b) ＋ opens the editor on a draft; a title makes the task, which shows on the calendar.
    // (a2) Today shows only while today is off screen, and takes the calendar back to it.
    func testTodayShowsAwayFromTodayAndBringsItBack() {
        let app = launch()
        XCTAssertTrue(labelled(nowCard, in: app).waitForExistence(timeout: wait))
        let today = app.buttons["calendar.today"]
        XCTAssertFalse(today.exists)
        let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.6))
        let to = app.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.6))
        for _ in 0..<3 where !today.exists {
            from.press(forDuration: 0.05, thenDragTo: to)
            _ = today.waitForExistence(timeout: 3)
        }
        XCTAssertTrue(today.exists, "away from today: Today")
        today.tap()
        XCTAssertTrue(labelled(nowCard, in: app).waitForExistence(timeout: wait), "back on today")
        XCTAssertTrue(today.waitForNonExistence(timeout: wait), "today in view: no Today")
    }

    func testNewTaskFromTheCalendarShowsOnTheCalendar() {
        let app = launch()
        XCTAssertTrue(labelled(nowCard, in: app).waitForExistence(timeout: wait))
        app.buttons["shell.newTask"].tap()
        let title = editorTitle(in: app)
        XCTAssertTrue(title.waitForExistence(timeout: wait))
        title.typeText("Water the plants\n")
        dismissEditor(in: app)
        XCTAssertTrue(labelled("Water the plants", in: app).waitForExistence(timeout: wait))
    }

    // (c) A card opens the editor; completing there marks the card done; the snackbar's Undo reopens it.
    func testCompletingACardInTheEditorAndUndoingIt() throws {
        let app = launch()
        let card = labelled(nowCard, in: app)
        XCTAssertTrue(card.waitForExistence(timeout: wait))
        card.tap()
        XCTAssertTrue(app.descendants(matching: .any)["Task editor"].waitForExistence(timeout: wait))
        let complete = labelled("Complete \(nowCard)", in: app)
        if !complete.waitForExistence(timeout: wait) { print(app.debugDescription) }
        XCTAssertTrue(complete.exists)
        complete.tap()
        // The card (behind the sheet) shows done; the step's notice with Undo shows over the sheet at once.
        XCTAssertTrue(card.waitForValue("Done", timeout: wait))
        // The root's snackbar shows the same notice under the sheet: the one on top is the one a finger reaches.
        let undo = try XCTUnwrap(hittable(app.buttons.matching(identifier: "snackbar.action")))
        XCTAssertEqual(undo.label, "Undo")
        undo.tap()
        XCTAssertTrue(card.waitForValue(nil, timeout: wait))
        dismissEditor(in: app)
        XCTAssertTrue(card.waitForValue(nil, timeout: wait))
    }

    // (d) The Tasks tab lists Inbox and the lists; completing a row moves it to "Completed (1)".
    func testTasksTabListsInboxAndListsAndCompletesARow() {
        let app = launch()
        XCTAssertTrue(labelled(nowCard, in: app).waitForExistence(timeout: wait))
        app.buttons["tab.tasks"].tap()
        for name in ["Inbox", "Work", "Personal"] {
            XCTAssertTrue(app.buttons[name].firstMatch.waitForExistence(timeout: wait), name)
        }
        let row = app.buttons["Buy groceries"].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: wait))
        row.swipeRight()
        let complete = app.buttons["Complete"]
        if complete.waitForExistence(timeout: 2) { complete.tap() } // a full swipe completes without the button
        let done = app.buttons["done.\(inboxID)"]
        XCTAssertTrue(done.waitForExistence(timeout: wait))
        XCTAssertEqual(done.label, "Completed (1)")
    }

    // (e) Search finds a fixture task by a word.
    func testSearchFindsAFixtureTaskByAWord() {
        let app = launch()
        XCTAssertTrue(labelled(nowCard, in: app).waitForExistence(timeout: wait))
        app.buttons["shell.search"].tap()
        let field = app.textFields["search.field"]
        XCTAssertTrue(field.waitForExistence(timeout: wait))
        field.typeText("quarterly")
        XCTAssertTrue(labelled("Write the quarterly report", in: app).waitForExistence(timeout: wait))
    }

    // (f) todopia://capture shows the capture screen; Return saves; the drain puts the task in Inbox.
    func testCaptureLinkSavesATaskIntoInbox() throws {
        let app = launch()
        XCTAssertTrue(labelled(nowCard, in: app).waitForExistence(timeout: wait))
        app.open(try XCTUnwrap(URL(string: "todopia://capture")))
        // The system asks before a URL opens an app; the test answers for the user.
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let open = springboard.buttons["Open"]
        if open.waitForExistence(timeout: 3) { open.tap() }
        let field = app.textFields["Task title"]
        XCTAssertTrue(field.waitForExistence(timeout: wait))
        field.typeText("Call the plumber\n")
        XCTAssertTrue(app.buttons["tab.tasks"].waitForExistence(timeout: wait))
        app.buttons["tab.tasks"].tap()
        XCTAssertTrue(app.buttons["Call the plumber"].firstMatch.waitForExistence(timeout: wait))
    }

    // (g) Settings opens from the Tasks menu; picking a theme changes the theme the app shows.
    func testSettingsThemePickChangesTheAppsTheme() {
        let app = launch()
        XCTAssertTrue(labelled(nowCard, in: app).waitForExistence(timeout: wait))
        let theme = app.descendants(matching: .any)["shell.theme"]
        XCTAssertTrue(theme.waitForValue("light", timeout: wait))
        app.buttons["tab.tasks"].tap()
        let more = app.buttons["tasks.more"]
        XCTAssertTrue(more.waitForExistence(timeout: wait))
        more.tap()
        let settings = app.buttons["Settings"]
        XCTAssertTrue(settings.waitForExistence(timeout: wait))
        settings.tap()
        let midnight = app.buttons["Midnight"].firstMatch
        XCTAssertTrue(midnight.waitForExistence(timeout: wait))
        var swipes = 0
        while !midnight.isHittable, swipes < 8 {
            app.swipeUp()
            swipes += 1
        }
        midnight.tap()
        XCTAssertTrue(theme.waitForValue("midnight", timeout: wait))
    }

    // (h) Signed out, the app shows the sign-in screen.
    func testSignedOutShowsTheSignInScreen() {
        let app = launch(["-tp-ui-test-signed-out"])
        XCTAssertTrue(app.textFields["Email"].waitForExistence(timeout: wait))
        XCTAssertTrue(app.buttons["Sign in"].exists)
        XCTAssertFalse(app.buttons["shell.newTask"].exists)
    }

    // (i) In landscape (the wide layout) a task row of the Tasks panel dragged onto an hour of the calendar is scheduled
    // there: its card shows on the calendar.
    func testDraggingATaskFromThePanelOntoTheCalendarSchedulesIt() {
        XCUIDevice.shared.orientation = .landscapeLeft
        defer { XCUIDevice.shared.orientation = .portrait }
        let app = launch()
        let target = labelled(nowCard, in: app)
        XCTAssertTrue(target.waitForExistence(timeout: wait))
        let title = FixtureTitles.inboxTask
        let row = app.buttons[title].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: wait), "the wide layout shows the Tasks panel")
        let card = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", title + ", ")).firstMatch
        XCTAssertFalse(card.exists, "an undated Inbox task has no card")
        row.press(forDuration: 1.2, thenDragTo: target, withVelocity: .slow, thenHoldForDuration: 1.5)
        XCTAssertTrue(card.waitForExistence(timeout: wait), "the dropped task shows on the calendar")
    }

    // (j) In landscape a timed card dragged off the calendar onto the Inbox in the Tasks panel loses its date and lands
    // in the Inbox (`task.unscheduleTo`): its card is gone from the calendar, its row is in the panel.
    func testDraggingACardFromTheCalendarOntoTheInboxUnschedulesIt() {
        XCUIDevice.shared.orientation = .landscapeLeft
        defer { XCUIDevice.shared.orientation = .portrait }
        let app = launch()
        let card = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", nowCard + ", ")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: wait))
        let inbox = app.descendants(matching: .any)["list.\(inboxID)"]
        XCTAssertTrue(inbox.waitForExistence(timeout: wait), "the wide layout shows the Tasks panel")
        let row = app.buttons[nowCard].firstMatch
        XCTAssertFalse(row.exists, "a scheduled task has no row while scheduled tasks are hidden")
        card.press(forDuration: 1.0, thenDragTo: inbox, withVelocity: .slow, thenHoldForDuration: 1.0)
        XCTAssertTrue(row.waitForExistence(timeout: wait), "the task lands in the Inbox")
        XCTAssertTrue(card.waitForNonExistence(timeout: wait), "its card is gone from the calendar")
    }

    // (k) The description shows formatted text, no Markdown syntax (owner 2026-11-28): a typed checklist and bold text,
    // Return continuing the list and ending it, Backspace after the bold text deleting a letter; saved and shown again.
    func testTheDescriptionShowsFormattedTextAndStoresMarkdown() throws {
        let app = launch()
        let card = labelled(nowCard, in: app)
        XCTAssertTrue(card.waitForExistence(timeout: wait))
        card.tap()
        let field = app.textViews["Description"]
        XCTAssertTrue(field.waitForExistence(timeout: wait))
        field.tap()
        field.typeText("[ ] Milk\nEggs\n\nSay **hi** ok")
        // " ok" goes, then one more Backspace takes the bold text's last letter, not a hidden asterisk.
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 4))
        let shown = field.value as? String ?? ""
        XCTAssertEqual(shown, "Milk\nEggs\n\nSay h", "the field shows the text, no syntax")
        // Saved and shown again from the store, read-only: the same text (the Markdown itself is the unit tests').
        app.buttons["Done"].firstMatch.tap()
        dismissEditor(in: app)
        card.tap()
        XCTAssertTrue(field.waitForExistence(timeout: wait))
        XCTAssertEqual(field.value as? String, "Milk\nEggs\n\nSay h")
    }

    // (k) A heading folds while the description is edited, as on the web (owner 2026-11-28): its chevron hides the
    // section and shows it again; the caret stays out of sight of nothing.
    func testAHeadingFoldsWhileTheDescriptionIsEdited() throws {
        let app = launch()
        let card = labelled(nowCard, in: app)
        XCTAssertTrue(card.waitForExistence(timeout: wait))
        card.tap()
        let field = app.textViews["Description"]
        XCTAssertTrue(field.waitForExistence(timeout: wait))
        field.tap()
        field.typeText("# Plan\nsecret step\n# Next\nshown")
        XCTAssertTrue(app.buttons["Done"].firstMatch.exists, "still editing")
        // The H1's chevron sits at the end of its line, at the field's right edge.
        let chevron = field.coordinate(withNormalizedOffset: CGVector(dx: 1, dy: 0)).withOffset(CGVector(dx: -12, dy: 24))
        chevron.tap()
        XCTAssertTrue(field.waitForValue("Plan\n\nNext\nshown", timeout: wait), "the section is hidden")
        XCTAssertTrue(app.buttons["Done"].firstMatch.exists, "folding keeps the keyboard")
        chevron.tap()
        XCTAssertTrue(field.waitForValue("Plan\nsecret step\nNext\nshown", timeout: wait), "the section is back")
    }

    // Screens of the running fixture for a review (calendar, editor, Tasks, settings), written as PNGs only when
    // `TEST_RUNNER_TP_SCREENSHOT_DIR=<dir>` is set (never committed).
    func testScreenshotsOfTheFixture() throws {
        guard let dir = ProcessInfo.processInfo.environment["TP_SCREENSHOT_DIR"], !dir.isEmpty else {
            throw XCTSkip("TP_SCREENSHOT_DIR is not set")
        }
        func shoot(_ name: String) throws {
            RunLoop.current.run(until: Date().addingTimeInterval(1)) // animations settle
            let url = URL(fileURLWithPath: dir).appendingPathComponent("app-\(name).png")
            try XCUIScreen.main.screenshot().pngRepresentation.write(to: url)
        }
        let app = launch()
        let card = labelled(nowCard, in: app)
        XCTAssertTrue(card.waitForExistence(timeout: wait))
        try shoot("calendar")
        card.tap()
        XCTAssertTrue(app.descendants(matching: .any)["Task editor"].waitForExistence(timeout: wait))
        try shoot("editor")
        dismissEditor(in: app)
        app.buttons["tab.tasks"].tap()
        XCTAssertTrue(app.buttons["Buy groceries"].firstMatch.waitForExistence(timeout: wait))
        try shoot("tasks")
        app.buttons["tasks.more"].tap()
        let settings = app.buttons["Settings"]
        XCTAssertTrue(settings.waitForExistence(timeout: wait))
        settings.tap()
        XCTAssertTrue(app.buttons["Midnight"].firstMatch.waitForExistence(timeout: wait))
        try shoot("settings")
    }

    // MARK: - Helpers

    private func launch(_ arguments: [String] = ["-tp-ui-test"]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = arguments
        app.launch()
        return app
    }

    /// The element whose label starts with `text` (a calendar card's label is its title, then its day and time).
    private func labelled(_ text: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", text)).firstMatch
    }

    /// The first element of `query` a tap can reach (waits for one).
    private func hittable(_ query: XCUIElementQuery) -> XCUIElement? {
        let end = Date().addingTimeInterval(wait)
        while Date() < end {
            if let found = query.allElementsBoundByIndex.first(where: { $0.exists && $0.isHittable }) { return found }
            RunLoop.current.run(until: Date().addingTimeInterval(0.2))
        }
        return nil
    }

    /// The editor's title field (a vertical `TextField`, a text view).
    private func editorTitle(in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(
            format: "label == %@ AND (elementType == %d OR elementType == %d)",
            "Task title", XCUIElement.ElementType.textView.rawValue, XCUIElement.ElementType.textField.rawValue
        )).firstMatch
    }

    /// Drags the editor sheet down (the system's dismissal), and waits for it to go.
    private func dismissEditor(in app: XCUIApplication) {
        let editor = app.descendants(matching: .any)["Task editor"]
        XCTAssertTrue(editor.waitForExistence(timeout: wait))
        editor.swipeDown(velocity: .fast)
        if !editor.waitForNonExistence(timeout: 3) { editor.swipeDown(velocity: .fast) }
        XCTAssertTrue(editor.waitForNonExistence(timeout: wait))
    }
}

extension XCUIElement {
    /// Waits until the element's accessibility value is `value` (nil: no value).
    @MainActor
    func waitForValue(_ value: String?, timeout: TimeInterval) -> Bool {
        let predicate = value.map { NSPredicate(format: "value == %@", $0) }
            ?? NSPredicate(format: "value == nil OR value == ''")
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: self)
        return XCTWaiter.wait(for: [expectation], timeout: timeout) == .completed
    }
}
