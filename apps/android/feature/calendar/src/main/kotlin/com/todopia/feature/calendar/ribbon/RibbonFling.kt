package com.todopia.feature.calendar.ribbon

import androidx.compose.animation.core.AnimationSpec
import androidx.compose.foundation.gestures.FlingBehavior
import androidx.compose.foundation.gestures.ScrollScope
import com.todopia.feature.calendar.CalendarController
import com.todopia.model.view.CalendarViewKind
import com.todopia.model.view.weekStartDay
import kotlinx.coroutines.CoroutineScope

/**
 * The ribbon's fling (spec §8.2): a flick turns one page in its direction (Day: a day, N days: the N days shown from
 * where the ribbon rested, Week: a week), animated there with the release velocity; a slow release settles on the
 * nearest edge (N days: the nearest day). With animations off it jumps. The animation runs in the controller
 * ([CalendarController.settleTo]), not in this fling, so the next touch is never held by the ribbon's scrollable.
 */
internal class RibbonFling(
    private val controller: CalendarController,
    private val spec: AnimationSpec<Float>?,
    private val scope: CoroutineScope,
    private val weekStart: () -> Int
) : FlingBehavior {
    override suspend fun ScrollScope.performFling(initialVelocity: Float): Float {
        val geo = controller.geometry ?: return initialVelocity
        val start = controller.scrollLeft.doubleValue
        val kind = controller.shownKind
        val anchor = when (kind) {
            CalendarViewKind.WEEK -> weekStartDay(controller.leftDay.intValue, weekStart())
            CalendarViewKind.DAY -> 0
            CalendarViewKind.DAYS -> controller.restDay
        }
        val page = when (kind) {
            CalendarViewKind.WEEK -> 7
            CalendarViewKind.DAY -> 1
            CalendarViewKind.DAYS -> controller.span
        }
        val target = geo.clampScrollLeft(
            geo.restingScroll(start, initialVelocity, anchor, page, slowToDay = kind == CalendarViewKind.DAYS)
        )
        controller.settleTo(target, initialVelocity, spec, scope)
        return 0f
    }
}
