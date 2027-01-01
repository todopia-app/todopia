import { addDays, dayOf } from '../../../life/domain/dates';
import type { DayWeather, HourWeather } from '../../../weather';

/** The step the clock is in: the last that began, or the first while none has. */
export const stepAt = (steps: readonly HourWeather[], now: Date): HourWeather | undefined =>
  steps.findLast(({ t }) => t * 1000 <= now.getTime()) ?? steps[0];

/** The days after today that have a forecast, in order. */
export const daysAfter = (now: Date, count: number, day: (date: string) => DayWeather | undefined): DayWeather[] =>
  Array.from({ length: count }, (_, i) => day(dayOf(addDays(now, i + 1)))).filter((one) => one !== undefined);
