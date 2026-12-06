// No web twin: a drawable cannot take a corner radius at runtime, so a theme's radii round to the nearest of a few
// pre-made shapes (spec §9: "3 radius buckets if needed"; the sizes here are the ones the fifteen themes actually use).
package com.todopia.feature.appwidget

import androidx.annotation.DrawableRes
import kotlin.math.abs

internal object ShapeBuckets {
    private val RECT_DP = intArrayOf(2, 4, 6, 8, 12, 20, 28)
    private const val PILL_FROM_DP = 100f
    private const val ROUND_CHECK_FROM_DP = 9f

    /** The corner (dp) of the pre-made rectangle nearest to [radiusDp], or [PILL] for a pill theme's. */
    fun rect(radiusDp: Float): Int {
        if (radiusDp >= PILL_FROM_DP) return PILL
        var best = RECT_DP[0]
        for (r in RECT_DP) if (abs(r - radiusDp) < abs(best - radiusDp)) best = r
        return best
    }

    /** The checkbox's corner family: 2, 4 and 6 dp squares, or a circle for Sakura's pill checkbox. */
    fun check(radiusDp: Float): Check = when {
        radiusDp >= ROUND_CHECK_FROM_DP -> Check.ROUND
        radiusDp < CHECK_FOUR_FROM_DP -> Check.TWO
        radiusDp < CHECK_SIX_FROM_DP -> Check.FOUR
        else -> Check.SIX
    }

    const val PILL = 999
    private const val CHECK_FOUR_FROM_DP = 3f
    private const val CHECK_SIX_FROM_DP = 5f

    @DrawableRes
    fun rectDrawable(bucket: Int): Int = when (bucket) {
        2 -> R.drawable.widget_rect_2
        4 -> R.drawable.widget_rect_4
        6 -> R.drawable.widget_rect_6
        8 -> R.drawable.widget_rect_8
        12 -> R.drawable.widget_rect_12
        20 -> R.drawable.widget_rect_20
        28 -> R.drawable.widget_rect_28
        else -> R.drawable.widget_rect_pill
    }

    /** The drawables of one checkbox corner family: the agenda row's selector and the calendar card's smaller one. */
    internal enum class Check(
        @param:DrawableRes val off: Int,
        @param:DrawableRes val on: Int,
        @param:DrawableRes val cross: Int,
        @param:DrawableRes val selector: Int,
        @param:DrawableRes val cardSelector: Int
    ) {
        TWO(
            R.drawable.widget_check_off_2,
            R.drawable.widget_check_on_2,
            R.drawable.widget_check_cross_2,
            R.drawable.widget_check_2,
            R.drawable.widget_cal_check_2
        ),
        FOUR(
            R.drawable.widget_check_off_4,
            R.drawable.widget_check_on_4,
            R.drawable.widget_check_cross_4,
            R.drawable.widget_check_4,
            R.drawable.widget_cal_check_4
        ),
        SIX(
            R.drawable.widget_check_off_6,
            R.drawable.widget_check_on_6,
            R.drawable.widget_check_cross_6,
            R.drawable.widget_check_6,
            R.drawable.widget_cal_check_6
        ),
        ROUND(
            R.drawable.widget_check_off_round,
            R.drawable.widget_check_on_round,
            R.drawable.widget_check_cross_round,
            R.drawable.widget_check_round,
            R.drawable.widget_cal_check_round
        )
    }
}
