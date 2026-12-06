package com.todopia.feature.appwidget

import android.app.Application
import android.appwidget.AppWidgetHostView
import android.appwidget.AppWidgetManager
import android.view.View
import android.widget.RemoteViews
import com.todopia.core.Clock
import com.todopia.model.repeat.DeleteScope
import com.todopia.model.schedule.Schedule
import com.todopia.model.store.PlannerReader
import java.time.ZoneId
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import org.junit.After
import org.junit.Before
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

/** One call of the fake [WidgetActions]. */
internal data class Toggle(val taskId: String, val occurrence: String?, val done: Boolean)

internal data class Reschedule(val taskId: String, val occurrence: String?, val schedule: Schedule)

internal data class Create(val title: String, val schedule: Schedule)

internal data class Delete(val taskId: String, val occurrence: String?, val scope: DeleteScope?)

/** [WidgetActions] that record their calls; [holder] answers a reschedule (the task that holds it: the same by default). */
internal class FakeActions(
    private val onToggle: suspend (String, String?, Boolean) -> Unit = { _, _, _ -> },
    var holder: (String) -> String? = { it }
) : WidgetActions {
    val toggles = mutableListOf<Toggle>()
    val reschedules = mutableListOf<Reschedule>()
    val creates = mutableListOf<Create>()
    val deletes = mutableListOf<Delete>()

    override suspend fun toggleDone(taskId: String, occurrenceDate: String?, done: Boolean): String? {
        toggles += Toggle(taskId, occurrenceDate, done)
        onToggle(taskId, occurrenceDate, done)
        return taskId
    }

    override suspend fun reschedule(taskId: String, occurrenceDate: String?, schedule: Schedule): String? {
        reschedules += Reschedule(taskId, occurrenceDate, schedule)
        return holder(taskId)
    }

    override suspend fun create(title: String, schedule: Schedule) {
        creates += Create(title, schedule)
    }

    override suspend fun delete(taskId: String, occurrenceDate: String?, scope: DeleteScope?): Boolean {
        deletes += Delete(taskId, occurrenceDate, scope)
        return true
    }

    /** False: editing is paused on the account. */
    var editable = true

    override suspend fun canEdit(): Boolean = editable
}

/** The app wiring the widgets need, faked: a data source over a swappable reader, and a recording action. */
@OptIn(ExperimentalCoroutinesApi::class)
internal abstract class WidgetTestBase {
    protected val app: Application get() = RuntimeEnvironment.getApplication()

    protected var reader: PlannerReader = reader(emptyList())
    protected var settings = H12
    protected var now = NOW
    protected var loads = 0
    protected val actions = FakeActions()
    protected val toggles: List<Toggle> get() = actions.toggles

    protected val manager: AppWidgetManager get() = AppWidgetManager.getInstance(app)

    @Before
    fun installTheApp() {
        WidgetIntents.reset()
        WidgetHost.install(
            dataSource = {
                loads++
                WidgetData(reader, prefs(settings), ZoneId.of("Europe/Berlin"))
            },
            actions = actions,
            clock = Clock { at(now) },
            dispatcher = UnconfinedTestDispatcher(),
            renderDispatcher = UnconfinedTestDispatcher()
        )
    }

    @After
    fun forgetTheApp() {
        WidgetHost.reset()
        WidgetIntents.reset()
    }

    protected fun place(provider: Class<out WidgetProvider>): Int =
        shadowOf(manager).createWidget(provider, R.layout.widget_loading)

    /** Applies [views] the way a launcher does: under an AppWidgetHostView (a collection's adapter needs one). */
    protected fun inflate(views: RemoteViews): View = views.apply(app, AppWidgetHostView(app))
}
