package com.todopia.benchmark

import android.content.Intent
import android.graphics.Rect
import androidx.benchmark.macro.MacrobenchmarkScope
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.Until

/**
 * The user journeys the baseline profile is generated from and the benchmarks measure. They find things by the
 * resource ids `:app` tags (the calendar, the task list), by content descriptions (the tab buttons) and by visible
 * text (the sign-in form, the view menu), never by pixels.
 */
private const val WAIT_MS = 30_000L
private const val SHORT_WAIT_MS = 5_000L
private const val POLL_MS = 250L
private const val GRID_TOP = 0.28f
private const val SWIPE_FRACTION = 0.7f
private const val SWIPE_STEPS = 12

private val tabBar: BySelector get() = By.desc("Tasks")
private val calendar: BySelector get() = By.res(Targets.CALENDAR)
private val tasks: BySelector get() = By.res(Targets.TASKS)

private val viewLabels = Regex("Day|\\d+ days|Week")

/** Starts the app's launcher activity (a cold or a warm start, the scope decides). */
internal fun MacrobenchmarkScope.startApp() {
    pressHome()
    startActivityAndWait()
}

/**
 * Journey 1: signs in when the sign-in screen shows, then waits for the signed-in app (its tab bar). The session
 * outlives the process, so after the first run this only waits.
 */
internal fun MacrobenchmarkScope.signInIfNeeded() {
    val form = By.clazz("android.widget.EditText")
    // Whichever shows first within the wait: the signed-in app or the sign-in form (a cold start can be slow).
    val deadline = System.currentTimeMillis() + WAIT_MS
    while (!device.hasObject(tabBar) && !device.hasObject(form)) {
        check(System.currentTimeMillis() < deadline) { "neither the app nor the sign-in form showed" }
        Thread.sleep(POLL_MS)
    }
    if (!device.hasObject(tabBar)) {
        val fields = device.findObjects(form)
        check(fields.size >= 2) { "the sign-in form did not show" }
        fields[0].text = Targets.email
        fields[1].text = Targets.password
        // The heading and the button both read "Sign in"; the button is the later one.
        device.findObjects(By.text("Sign in")).last().click()
        check(device.wait(Until.hasObject(tabBar), WAIT_MS)) { "signing in did not reach the calendar" }
    }
    waitForCalendar()
}

/** Waits for the calendar surface with data on it. */
internal fun MacrobenchmarkScope.waitForCalendar() {
    check(device.wait(Until.hasObject(calendar), WAIT_MS)) { "the calendar did not show" }
    device.waitForIdle()
}

/** Journey 2a: vertical scrolling through the day's hours, down and back up. */
internal fun MacrobenchmarkScope.scrollCalendarVertically(rounds: Int = 3) {
    repeat(rounds) {
        swipeCalendar(Direction.UP)
        swipeCalendar(Direction.DOWN)
    }
}

/** Journey 2b: paging the days sideways (the ribbon), forward and back. */
internal fun MacrobenchmarkScope.pageCalendarSideways(rounds: Int = 3) {
    repeat(rounds) {
        swipeCalendar(Direction.LEFT)
        swipeCalendar(Direction.RIGHT)
    }
}

/**
 * A fling inside the calendar's time grid (below the top bar and the date row, above the tab bar). `UiObject2.fling`
 * waits for a scroll event the Compose calendar never sends (5 s per gesture), so the swipe is injected directly: few
 * steps over a long stretch, which the ribbon turns into a fling.
 */
private fun MacrobenchmarkScope.swipeCalendar(direction: Direction) {
    val bounds = (device.wait(Until.findObject(calendar), WAIT_MS) ?: error("no calendar")).visibleBounds
    val grid = Rect(bounds.left, bounds.top + (bounds.height() * GRID_TOP).toInt(), bounds.right, bounds.bottom)
    val centerX = grid.centerX()
    val centerY = grid.centerY()
    val dx = (grid.width() * SWIPE_FRACTION / 2).toInt()
    val dy = (grid.height() * SWIPE_FRACTION / 2).toInt()
    when (direction) {
        Direction.UP -> device.swipe(centerX, centerY + dy, centerX, centerY - dy, SWIPE_STEPS)
        Direction.DOWN -> device.swipe(centerX, centerY - dy, centerX, centerY + dy, SWIPE_STEPS)
        Direction.LEFT -> device.swipe(centerX + dx, centerY, centerX - dx, centerY, SWIPE_STEPS)
        Direction.RIGHT -> device.swipe(centerX - dx, centerY, centerX + dx, centerY, SWIPE_STEPS)
    }
    device.waitForIdle()
}

/** Journey 2c: the view switch on a phone in portrait (1–3 days), Day → 2 days → 3 days. */
internal fun MacrobenchmarkScope.switchCalendarViews() {
    for (label in listOf("Day", "2 days", "3 days")) switchCalendarView(label)
}

private fun MacrobenchmarkScope.switchCalendarView(label: String) {
    val chip = device.wait(Until.findObject(By.text(viewLabels.toPattern())), WAIT_MS)
        ?: error("no view switch")
    if (chip.text == label) return
    chip.click()
    // The menu's row of day counts: each figure is named by its view ("2 days").
    val item = device.wait(Until.findObject(By.desc(label)), SHORT_WAIT_MS) ?: error("no $label item")
    item.click()
    device.waitForIdle()
}

/** Journey 3: the Tasks tab, a scroll down and up, and back to the calendar. */
internal fun MacrobenchmarkScope.browseTasks() {
    device.wait(Until.findObject(By.desc("Tasks")), WAIT_MS)?.click() ?: error("no Tasks tab")
    val bounds = (device.wait(Until.findObject(tasks), WAIT_MS) ?: error("no task list")).visibleBounds
    device.waitForIdle()
    val x = bounds.centerX()
    val dy = (bounds.height() * SWIPE_FRACTION / 2).toInt()
    device.swipe(x, bounds.centerY() + dy, x, bounds.centerY() - dy, SWIPE_STEPS)
    device.waitForIdle()
    device.swipe(x, bounds.centerY() - dy, x, bounds.centerY() + dy, SWIPE_STEPS)
    device.waitForIdle()
    device.findObject(By.desc("Calendar")).click()
    waitForCalendar()
}

/** Journey 4: the capture window — it opens, a title is typed, the keyboard's Done saves and closes it. */
internal fun MacrobenchmarkScope.captureATask(title: String = "Benchmark capture") {
    startCapture()
    typeAndFinishCapture(title)
}

/** Opens the capture window as a tile / shortcut would (its action; a new task, no animation). */
internal fun MacrobenchmarkScope.startCapture() {
    pressHome()
    val intent = Intent(Targets.CAPTURE_ACTION)
        .setClassName(Targets.PACKAGE, Targets.CAPTURE_ACTIVITY)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
    startActivityAndWait(intent)
}

internal fun MacrobenchmarkScope.typeAndFinishCapture(title: String) {
    val input = device.wait(Until.findObject(By.res(Targets.PACKAGE, "capture_input")), SHORT_WAIT_MS)
        ?: device.wait(Until.findObject(By.desc("Add a task…")), SHORT_WAIT_MS)
        ?: error("no capture input")
    input.text = title
    device.pressEnter()
    device.waitForIdle()
}

/** The end of the day (the evening's night strip, the one with the label, in view): a few flings up. */
internal fun MacrobenchmarkScope.scrollCalendarToEnd() {
    repeat(END_FLINGS) { swipeCalendar(Direction.UP) }
}

/**
 * Journey 5 (hide the night): a card held (a lift), carried onto the collapsed evening strip and rested there until
 * the night opens under it (`NIGHT_HOLD_MS`, 600 ms, and a margin), moved a little on the open night, then cancelled
 * by the system (`input motionevent CANCEL`): the drag ends without a write and the night collapses again. Finds the
 * strip by its gutter label ("Show night hours, …", on the evening strip) and a card above it by its name ("Bench …").
 */
internal fun MacrobenchmarkScope.holdCardOnTheNightStrip() {
    val label = device.wait(Until.findObject(By.descStartsWith("Show night hours")), WAIT_MS)
        ?: error("no night strip (is the account's night on? SeedNight)")
    val strip = label.visibleBounds
    // The labelled strip is the evening's (23:00–24:00, at the day's end): a card above it, carried down onto it.
    val card = device.findObjects(By.descStartsWith("Bench "))
        .filter { it.visibleBounds.bottom < strip.top - CARD_GAP_PX }
        .maxByOrNull { it.visibleBounds.bottom }
        ?: error("no card above the strip")
    val x = card.visibleBounds.centerX()
    val y = card.visibleBounds.centerY()
    fun motion(action: String, px: Int, py: Int) = device.executeShellCommand("input motionevent $action $px $py")
    motion("DOWN", x, y)
    Thread.sleep(LIFT_MS)
    val steps = 6
    for (i in 1..steps) motion("MOVE", x, y + (strip.centerY() - y) * i / steps)
    Thread.sleep(REST_MS)
    motion("MOVE", x, strip.centerY() - NUDGE_PX)
    Thread.sleep(SETTLE_MS)
    motion("CANCEL", x, strip.centerY() - NUDGE_PX)
    device.wait(Until.hasObject(By.descStartsWith("Show night hours")), WAIT_MS)
    device.waitForIdle()
}

private const val END_FLINGS = 4
private const val CARD_GAP_PX = 40
private const val LIFT_MS = 700L
private const val REST_MS = 1_000L
private const val SETTLE_MS = 300L
private const val NUDGE_PX = 120
