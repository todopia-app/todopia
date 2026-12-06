// The repeat section's names, from string resources (the web's `describe` in repeat-rules.ts, `repeatLabel` in
// recurrence.ts): composables because words and plurals come from the resources of the user's language, and month and
// weekday names from the locale.
package com.todopia.feature.editor.schedule

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import com.todopia.core.DayStyle
import com.todopia.core.formatDay
import com.todopia.core.formatWeekday
import com.todopia.feature.editor.R
import com.todopia.model.recurrence.Freq
import com.todopia.model.recurrence.Nth
import com.todopia.model.recurrence.Rule
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.format.TextStyle
import java.util.Locale

private val WEEKDAYS = listOf(
    DayOfWeek.MONDAY,
    DayOfWeek.TUESDAY,
    DayOfWeek.WEDNESDAY,
    DayOfWeek.THURSDAY,
    DayOfWeek.FRIDAY
)

/** "Monday". */
internal fun weekdayName(d: DayOfWeek, locale: Locale): String = d.getDisplayName(TextStyle.FULL_STANDALONE, locale)

/** "first", "second", "third", "fourth", "last". */
@Composable
internal fun ordinalName(n: Int): String = stringResource(
    when (n) {
        1 -> R.string.ordinal_first
        2 -> R.string.ordinal_second
        3 -> R.string.ordinal_third
        4 -> R.string.ordinal_fourth
        else -> R.string.ordinal_last
    }
)

/** "2 days", "3 weeks": an amount of the unit of [freq]. */
@Composable
internal fun unitAmount(freq: Freq, n: Int): String = pluralStringResource(
    when (freq) {
        Freq.DAILY -> R.plurals.unit_days
        Freq.WEEKLY -> R.plurals.unit_weeks
        Freq.MONTHLY -> R.plurals.unit_months
        Freq.YEARLY -> R.plurals.unit_years
    },
    n,
    n
)

/** The label of a preset of the repeat menu. */
@Composable
internal fun presetLabel(key: PresetKey, start: LocalDate, completion: Boolean, locale: Locale): String {
    val s = startParts(start)
    val weekday = weekdayName(s.weekday, locale)
    return when (key) {
        PresetKey.NONE -> stringResource(R.string.repeat_none)

        PresetKey.DAILY -> stringResource(R.string.repeat_daily)

        PresetKey.WEEKLY ->
            if (completion) {
                stringResource(
                    R.string.repeat_weekly
                )
            } else {
                stringResource(R.string.repeat_weekly_on, weekday)
            }

        PresetKey.WEEKDAYS -> stringResource(R.string.repeat_weekdays)

        PresetKey.MONTHLY_DAY ->
            if (completion) {
                stringResource(
                    R.string.repeat_monthly
                )
            } else {
                stringResource(R.string.repeat_monthly_day, s.day)
            }

        PresetKey.MONTHLY_NTH -> stringResource(R.string.repeat_monthly_nth, ordinalName(s.ordinal), weekday)

        PresetKey.MONTHLY_LAST -> stringResource(R.string.repeat_monthly_last, weekday)

        PresetKey.MONTHLY_LASTDAY -> stringResource(R.string.repeat_monthly_last_day)

        PresetKey.YEARLY ->
            if (completion) {
                stringResource(R.string.repeat_yearly)
            } else {
                stringResource(R.string.repeat_yearly_on, formatDay(start, DayStyle.DATE, locale))
            }

        PresetKey.CUSTOM -> stringResource(R.string.repeat_custom)
    }
}

/** The label of a monthly radio of the custom form. */
@Composable
internal fun monthlyChoiceLabel(c: MonthlyChoice, locale: Locale): String = when (c.kind) {
    MonthlyKind.DAY -> stringResource(R.string.repeat_on_day, c.day ?: 1)

    MonthlyKind.NTH -> c.nth?.let {
        stringResource(R.string.repeat_on_nth, ordinalName(it.n), weekdayName(it.weekday, locale))
    }
        .orEmpty()

    MonthlyKind.LAST_WEEKDAY -> c.nth?.let {
        stringResource(R.string.repeat_on_last, weekdayName(it.weekday, locale))
    }.orEmpty()

    MonthlyKind.LAST -> stringResource(R.string.repeat_on_last_day)
}

/**
 * "Every 2 weeks on Mon, Thu, 3 times": the rule in words, its end included. A due-mode rule names the BY parts it takes
 * from the start; a completion-mode one has none ("Every 2 weeks").
 */
@Composable
internal fun ruleDescription(rule: Rule, start: LocalDate, completion: Boolean, locale: Locale): String {
    val r = if (completion) rule else explicit(rule, start)
    val every = r.interval > 1
    val base = if (every) {
        stringResource(R.string.repeat_every, unitAmount(r.freq, r.interval))
    } else {
        stringResource(
            when (r.freq) {
                Freq.DAILY -> R.string.repeat_daily
                Freq.WEEKLY -> R.string.repeat_weekly
                Freq.MONTHLY -> R.string.repeat_monthly
                Freq.YEARLY -> R.string.repeat_yearly
            }
        )
    }
    var text = base
    val days = r.byDay
    val nth: Nth? = r.nth
    val monthDay = r.monthDay
    val month = r.month
    if (r.freq == Freq.WEEKLY && days != null) {
        text = if (!every && days == WEEKDAYS) {
            stringResource(R.string.repeat_weekdays_short)
        } else {
            val names = days.joinToString(", ") { formatWeekday(it.value, locale) }
            "$base ${stringResource(R.string.repeat_on_weekdays, names)}"
        }
    } else if (r.freq == Freq.MONTHLY) {
        text = when {
            nth != null ->
                "$base ${stringResource(
                    R.string.repeat_on_nth_lower,
                    ordinalName(nth.n),
                    weekdayName(nth.weekday, locale)
                )}"

            monthDay == -1 -> "$base ${stringResource(R.string.repeat_on_last_day_lower)}"

            monthDay != null -> "$base ${stringResource(R.string.repeat_on_day_lower, monthDay)}"

            else -> base
        }
    } else if (r.freq == Freq.YEARLY && month != null && monthDay != null) {
        val date = LocalDate.of(2000, month, monthDay)
        text = "$base ${stringResource(R.string.repeat_on_date, formatDay(date, DayStyle.DATE, locale))}"
    }
    r.count?.let { text += ", " + pluralStringResource(R.plurals.repeat_times, it, it) }
    r.until?.let {
        text +=
            ", " + stringResource(R.string.repeat_until, formatDay(it, DayStyle.DATE, locale) + " " + it.year)
    }
    return text
}

/** The chip's short label: "Daily", "Weekly", "Every weekday", "Monthly", "Yearly", "Every 2 weeks". */
@Composable
internal fun repeatChipText(r: Rule): String = when {
    r.interval > 1 -> stringResource(R.string.repeat_every, unitAmount(r.freq, r.interval))

    r.freq == Freq.WEEKLY && r.byDay == WEEKDAYS -> stringResource(R.string.repeat_weekdays_short)

    else -> stringResource(
        when (r.freq) {
            Freq.DAILY -> R.string.repeat_daily
            Freq.WEEKLY -> R.string.repeat_weekly
            Freq.MONTHLY -> R.string.repeat_monthly
            Freq.YEARLY -> R.string.repeat_yearly
        }
    )
}
