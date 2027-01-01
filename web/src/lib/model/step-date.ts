import { locale, regionalLocale } from "../core/i18n";
import type { Task } from "../core/pb/todopia/sync/v1/entities_pb";
import { dateOfEpochDay, wallClock } from "../core/time";
import { startDayOf } from "./header-order";
import { scheduleOf } from "./schedule";

// A step's date as a goal shows it, quietly at the end of the row (ADR 0100): the card on the goals' page and the goal's own
// page write it the same.

/** Within two weeks the weekday says more than the date. */
const NEAR_DAYS = 14;

const dates = new Intl.DateTimeFormat(locale(), { day: "numeric", month: "short" });
const weekdays = new Intl.DateTimeFormat(locale(), { weekday: "short", day: "numeric", month: "short" });
const clock = new Intl.DateTimeFormat(regionalLocale(), { hour: "numeric", minute: "2-digit" });

const written = (day: number, zone: string, format: Intl.DateTimeFormat) => format.format(dateOfEpochDay(day).toZonedDateTime(zone).epochMilliseconds);

/** "Tue, Jan 5, 11:00", "Jan 20"; undefined without a date. `today` is the day in `zone` as an epoch day. */
export function stepDate(t: Task, today: number, zone: string): string | undefined {
  const day = startDayOf(scheduleOf(t), zone);
  if (day === undefined) return undefined;
  const date = written(day, zone, day >= today && day - today < NEAR_DAYS ? weekdays : dates);
  return t.startAt === undefined ? date : `${date}, ${clock.format(Number(t.startAt.seconds) * 1000)}`;
}

/** The day a done step was finished; undefined until the server has said when. */
export const doneDate = (t: Task, zone: string): string | undefined =>
  t.completedAt === undefined ? undefined : written(wallClock(Number(t.completedAt.seconds) * 1000, zone).day, zone, dates);
