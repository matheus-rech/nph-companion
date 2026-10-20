import XCTest

/// Simulator smoke test for the NPH Companion iOS shell.
///
/// Drives the real web app inside the WKWebView through the accessibility tree, visits every tab,
/// runs the built-in demos (gait TUG, brain4care waveform), exercises the gait Start/Stop path
/// (the simulator has no motion sensors, so the app must fail gracefully) and asserts that the
/// app-local NativeMotion plugin is registered. Each step attaches a screenshot; the CI workflow
/// records the simulator screen for the whole run.
final class SmokeTests: XCTestCase {
    private var app: XCUIApplication!
    private var web: XCUIElement { app.webViews.firstMatch }
    private var step = 0

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments += ["-UITests"]
        app.launch()
    }

    // MARK: - helpers

    private func shot(_ name: String) {
        step += 1
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = String(format: "%02d-%@", step, name)
        a.lifetime = .keepAlways
        add(a)
    }

    private func text(containing s: String) -> XCUIElement {
        web.staticTexts.containing(NSPredicate(format: "label CONTAINS[c] %@", s)).firstMatch
    }

    private func button(_ s: String) -> XCUIElement {
        web.buttons.containing(NSPredicate(format: "label CONTAINS[c] %@", s)).firstMatch
    }

    @discardableResult
    private func waitFor(_ e: XCUIElement, _ timeout: TimeInterval = 20, _ what: String) -> Bool {
        let ok = e.waitForExistence(timeout: timeout)
        XCTAssertTrue(ok, "Expected to find: \(what)")
        return ok
    }

    /// XCUITest does not auto-scroll inside WKWebView: nudge the page until the element is hittable.
    /// Keeps the target away from the sticky header (top) and the tab bar (bottom).
    private func scrollIntoView(_ e: XCUIElement, maxSwipes: Int = 12) {
        guard e.waitForExistence(timeout: 10) else { return }
        let screen = app.windows.firstMatch.frame
        let safeTop = screen.minY + 110, safeBottom = screen.maxY - 130
        for _ in 0..<maxSwipes {
            let f = e.frame
            if e.isHittable && f.midY > safeTop && f.midY < safeBottom { return }
            let start = web.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.55))
            let delta: CGFloat = f.midY >= safeBottom ? -260 : (f.midY <= safeTop ? 260 : -120)
            let end = start.withOffset(CGVector(dx: 0, dy: delta))
            start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .fast, thenHoldForDuration: 0.1)
            usleep(250_000)
        }
    }

    private func tap(_ e: XCUIElement, _ what: String) {
        scrollIntoView(e)
        XCTAssertTrue(e.exists, "tap target exists: \(what)")
        e.tap()
    }

    /// Bottom tab bar: scrollable horizontally; later tabs may be off-screen.
    private func openTab(_ name: String) {
        let tab = web.buttons.containing(NSPredicate(format: "label CONTAINS[c] %@", name)).firstMatch
        if !tab.exists || !tab.isHittable {
            // swipe the tab bar from a tab that is surely visible
            let anchor = web.buttons.containing(NSPredicate(format: "label CONTAINS[c] %@", "Imaging")).firstMatch
            if anchor.exists { anchor.swipeLeft() }
        }
        XCTAssertTrue(tab.waitForExistence(timeout: 10), "tab \(name) exists")
        tab.tap()
    }

    // MARK: - the smoke flow

    func testSmokeEveryTab() throws {
        // 1. launch
        waitFor(web, 30, "web view")
        waitFor(text(containing: "NPH Companion"), 30, "app header")
        waitFor(button("Load simulated patients"), 30, "Patients page rendered")
        shot("launch-patients")

        // 2. native plugin registered (Patients -> Analysis server card, native-only diagnostic line)
        let plugin = text(containing: "NativeMotion plugin:")
        waitFor(plugin, 15, "NativeMotion diagnostic line")
        XCTAssertTrue(plugin.label.contains("registered"), "plugin line: \(plugin.label)")
        XCTAssertFalse(plugin.label.contains("not registered"), "plugin must be registered: \(plugin.label)")

        // 3. simulated patients + a new patient
        tap(button("Load simulated patients"), "Load simulated patients")
        waitFor(text(containing: "Loaded 4 patients"), 15, "simulated patients loaded")
        let code = web.textFields.containing(NSPredicate(format: "placeholderValue == %@", "e.g. NPH-014")).firstMatch
        waitFor(code, 10, "patient code field")
        scrollIntoView(code)
        code.tap()
        code.typeText("CI-001")
        // Dismiss the keyboard without moving focus ("return" would focus the next field, the Sex
        // <select>, whose native picker then swallows the next tap): tap a static text instead.
        let heading = text(containing: "New patient")
        if heading.exists { heading.tap() } else if app.toolbars.buttons["Done"].exists { app.toolbars.buttons["Done"].tap() }
        usleep(400_000)
        tap(button("Add and select"), "Add and select")
        waitFor(text(containing: "CI-001"), 15, "patient selected in header")
        shot("patient-created")

        // 4. brain4care demo
        openTab("brain4care")
        waitFor(button("Demo reduced compliance"), 15, "brain4care page")
        tap(button("Demo reduced compliance"), "Demo reduced compliance")
        waitFor(text(containing: "Waveform analysis"), 20, "waveform analysed")
        shot("brain4care-demo")

        // 5. gait demo + native Start/Stop path (no sensors on the simulator -> graceful message)
        openTab("Gait TUG")
        waitFor(button("Load demo recording"), 15, "gait page")
        tap(button("Load demo recording"), "Load demo recording")
        waitFor(text(containing: "TUG time"), 20, "demo TUG analysed")
        shot("gait-demo-result")
        tap(button("Discard"), "Discard")
        waitFor(button("Start TUG recording"), 10, "start button back")
        tap(button("Start TUG recording"), "Start TUG recording")
        let stop = button("Stop")
        if stop.waitForExistence(timeout: 12) {
            sleep(3)
            shot("gait-recording")
            tap(stop, "Stop")
            let result = text(containing: "TUG time")
            let noData = text(containing: "No motion data")
            let gotOutcome = result.waitForExistence(timeout: 15) || noData.waitForExistence(timeout: 2)
            XCTAssertTrue(gotOutcome, "Stop must yield a result or the no-data message")
        } else {
            // permission refused path must still show a message, not hang
            waitFor(text(containing: "permission"), 10, "permission message")
        }
        shot("gait-after-stop")

        // 6. remaining tabs render
        openTab("Imaging");   waitFor(text(containing: "Load a CT or MRI slice"), 15, "imaging page"); shot("imaging")
        openTab("Urinary");   waitFor(text(containing: "Incontinence"), 15, "urinary page");  shot("urinary")
        openTab("Cognition"); waitFor(text(containing: "Cognitive battery"), 15, "cognition"); shot("cognition")
        openTab("Tap Test");  waitFor(text(containing: "Tap test"), 15, "tap test page");     shot("taptest")
        openTab("Decision");  waitFor(text(containing: "Clinical decision"), 15, "decision"); shot("decision")
        openTab("Report");    waitFor(text(containing: "Composite report"), 20, "report");    shot("report")
        openTab("Stats");     waitFor(text(containing: "Journey statistics"), 15, "stats");   shot("stats")
    }
}
