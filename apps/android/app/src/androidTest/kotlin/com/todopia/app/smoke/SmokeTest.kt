package com.todopia.app.smoke

import android.content.ClipboardManager
import android.content.Context
import android.content.pm.ActivityInfo
import android.util.Log
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.printToLog
import androidx.test.ext.junit.rules.ActivityScenarioRule
import androidx.test.platform.app.InstrumentationRegistry
import com.todopia.app.MainActivity
import com.todopia.app.R
import org.junit.Before
import org.junit.Rule
import org.junit.rules.RuleChain
import org.junit.rules.TestWatcher
import org.junit.runner.Description

/**
 * The device smoke suite's base (docs/specs/2026-11-23-android-reliability-design.md §A). Every scenario runs in the app's
 * own process against the minified `smoke` build: the Compose test rule starts [MainActivity] and drives it through
 * semantics and injected touches (no shell input: a Xiaomi phone refuses that without a security toggle). A scenario
 * asserts that the expected element is there and, where cheap, the outcome; a crash of the app ends the
 * instrumentation, which `scripts/android-smoke.sh` reports with the retraced stack.
 *
 * Words come from the app's string resources, so the suite runs in any of the app's locales; elements are found by
 * their accessible names, roles and test tags, never by position. The data is the smoke account's (`:seed`): its
 * fixtures ("Smoke …") sit at the top of the Inbox and are put back by the seeder before every run.
 */
abstract class SmokeTest {
    val rule: AndroidComposeTestRule<ActivityScenarioRule<MainActivity>, MainActivity> =
        createAndroidComposeRule<MainActivity>()

    protected val context: Context get() = InstrumentationRegistry.getInstrumentation().targetContext

    /** An app string (any module's `R.string`), in the device's locale. */
    protected fun s(id: Int, vararg args: Any): String = context.getString(id, *args)

    protected fun plural(id: Int, n: Int): String = context.resources.getQuantityString(id, n, n)

    /** On a failure, the semantics tree goes to logcat (tag `SmokeTree`; the script keeps it with the run's files). */
    private val dumpOnFailure: TestWatcher = object : TestWatcher() {
        override fun failed(e: Throwable?, description: Description) {
            Log.i(TREE_TAG, "---- ${description.methodName}")
            try {
                rule.onAllNodes(isRoot()).printToLog(TREE_TAG, maxDepth = Int.MAX_VALUE)
            } catch (t: Throwable) {
                Log.i(TREE_TAG, "no tree: $t")
            }
        }
    }

    /** The watcher inside the Compose rule, so the activity is still there when it dumps. */
    @get:Rule
    val rules: RuleChain = RuleChain.outerRule(rule).around(dumpOnFailure)

    @Before
    fun reachTheApp() {
        signInIfNeeded()
        waitFor(hasContentDescription(s(R.string.new_task)), STARTUP_MS)
    }

    private fun signInIfNeeded() {
        val email =
            hasContentDescription(s(com.todopia.feature.account.R.string.account_email)) and hasSetTextAction()
        val shell = hasContentDescription(s(R.string.new_task))
        rule.waitUntil(STARTUP_MS) { exists(email) || exists(shell) }
        if (!exists(email)) return
        val args = InstrumentationRegistry.getArguments()
        val user = checkNotNull(args.getString("tp.email")) { "pass the instrumentation argument tp.email" }
        val password = checkNotNull(args.getString("tp.password")) { "pass the instrumentation argument tp.password" }
        rule.onNode(email).performTextReplacement(user)
        val passwordLabel = s(com.todopia.feature.account.R.string.account_password)
        rule.onNode(hasContentDescription(passwordLabel) and hasSetTextAction()).performTextReplacement(password)
        // The heading and the button both read "Sign in": the button is the one that clicks.
        rule.onNode(
            hasText(s(com.todopia.feature.account.R.string.account_sign_in)) and hasClickAction()
        ).performClick()
    }

    // ---- finding ---------------------------------------------------------------------------------------------------

    protected fun exists(matcher: SemanticsMatcher): Boolean = rule.onAllNodes(
        matcher,
        useUnmergedTree = false
    ).fetchSemanticsNodes(atLeastOneRootRequired = false).isNotEmpty()

    protected fun waitFor(matcher: SemanticsMatcher, timeoutMs: Long = WAIT_MS): SemanticsNodeInteraction {
        rule.waitUntil(timeoutMs) { exists(matcher) }
        return rule.onAllNodes(matcher)[0]
    }

    protected fun waitGone(matcher: SemanticsMatcher, timeoutMs: Long = WAIT_MS) {
        rule.waitUntil(timeoutMs) { !exists(matcher) }
    }

    protected fun waitText(text: String, timeoutMs: Long = WAIT_MS): SemanticsNodeInteraction {
        rule.waitUntil(timeoutMs) { rule.onAllNodesWithText(text).fetchSemanticsNodes(false).isNotEmpty() }
        return rule.onAllNodesWithText(text)[0]
    }

    protected fun desc(label: String): SemanticsNodeInteraction = waitFor(hasContentDescription(label))

    protected fun tag(tag: String): SemanticsNodeInteraction = waitFor(hasTestTag(tag))

    /** A sheet or a screen named [label] for screen readers (the editor, the cover picker). */
    protected fun hasPaneTitle(label: String): SemanticsMatcher =
        SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, label)

    /** A node whose click is announced as [label] (`onClickLabel`, e.g. the calendar's view chip). */
    protected fun hasClickLabel(label: String): SemanticsMatcher = SemanticsMatcher("click label \"$label\"") {
        it.config.getOrNull(SemanticsActions.OnClick)?.label == label
    }

    /** A node that offers the custom accessibility action [label] (a calendar item's Open, the editor's Expand). */
    protected fun hasCustomAction(label: String): SemanticsMatcher = SemanticsMatcher("custom action \"$label\"") {
        it.config.getOrNull(SemanticsActions.CustomActions)?.any { a -> a.label == label } == true
    }

    protected fun SemanticsNodeInteraction.customAction(label: String) {
        val node = fetchSemanticsNode()
        rule.runOnIdle { node.config[SemanticsActions.CustomActions].first { it.label == label }.action() }
    }

    protected fun isCheckbox(): SemanticsMatcher =
        SemanticsMatcher.expectValue(SemanticsProperties.Role, androidx.compose.ui.semantics.Role.Checkbox)

    // ---- the shell -------------------------------------------------------------------------------------------------

    protected fun openTasks() {
        desc(s(R.string.tab_tasks)).performClick()
        tag(TAG_TASKS)
        waitFor(hasText(s(com.todopia.feature.tasks.R.string.tasks_title)))
    }

    protected fun openCalendar() {
        desc(s(R.string.tab_calendar)).performClick()
        tag(TAG_CALENDAR)
    }

    /** Opens a task's editor from its row on the Tasks screen (the fixtures sit at the top of the Inbox). */
    protected fun openTaskFromTasks(title: String) {
        openTasks()
        waitFor(hasText(title) and hasClickAction() and hasAnyAncestor(hasTestTag(TAG_TASKS))).performClick()
        waitFor(editorPane)
    }

    /** The task editor's sheet, and a node inside it. */
    protected val editorPane: SemanticsMatcher get() = hasPaneTitle(
        s(com.todopia.feature.editor.R.string.editor_label)
    )
    protected val inEditor: SemanticsMatcher get() = hasAnyAncestor(editorPane)

    protected fun back() {
        rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        rule.waitForIdle()
    }

    protected fun rotate(orientation: Int) {
        rule.activityRule.scenario.onActivity { it.requestedOrientation = orientation }
        rule.waitUntil(WAIT_MS) {
            var landscape = false
            rule.activityRule.scenario.onActivity {
                landscape =
                    it.resources.configuration.screenWidthDp > it.resources.configuration.screenHeightDp
            }
            landscape == (orientation == ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE)
        }
        rule.waitForIdle()
    }

    protected fun clipText(): String? {
        var text: String? = null
        rule.activityRule.scenario.onActivity {
            val clip = it.getSystemService(ClipboardManager::class.java).primaryClip
            text = clip?.takeIf { c -> c.itemCount > 0 }?.getItemAt(0)?.text?.toString()
        }
        return text
    }

    /** The Undo of the shell's notice that reads [message] (or starts with it), clicked. */
    protected fun undoNotice(message: String) {
        waitFor(hasText(message, substring = true))
        rule.onNode(hasText(s(R.string.undo)) and hasClickAction()).performClick()
        waitGone(hasText(s(R.string.undo)) and hasClickAction())
    }

    companion object {
        const val TAG_CALENDAR = "calendar"
        const val TAG_TASKS = "tasks"
        const val TAG_PLACING = "placing"
        const val TAG_PANEL_GRIP = "panel-grip"
        const val TREE_TAG = "SmokeTree"
        const val STARTUP_MS = 60_000L
        const val WAIT_MS = 15_000L
    }
}
