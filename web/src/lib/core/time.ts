// Time, the only module that touches Temporal (spec M3a §5.1; a lint rule forbids the global
// elsewhere). Pure helpers over Temporal types. Temporal is used inside functions only, never at
// module load: `app/main.ts` installs the polyfill (where the browser has none) after the static
// imports have run and before the app mounts.
import { create } from "@bufbuild/protobuf";
import { type Timestamp, TimestampSchema } from "@bufbuild/protobuf/wkt";

export type Instant = Temporal.Instant;
export type PlainDate = Temporal.PlainDate;

const NS_PER_SECOND = 1_000_000_000n;

// An IANA name as the server accepts it (Go's `time.LoadLocation` knows it): never "Local", an
// offset such as "+01:00" or an empty id, all of which a browser may report for an unknown zone.
const IANA = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/;

/** The device's IANA time zone id (`Intl`'s resolved zone); "UTC" when the browser reports none the server knows. */
export function deviceZone(): string {
  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  return typeof zone === "string" && zone !== "Local" && IANA.test(zone) ? zone : "UTC";
}

/**
 * Whether `zone` is a name the server accepts for `user_settings.timezone` (M5c R23): the `IANA`
 * pattern, not `Local`, known to `Intl.DateTimeFormat`, and spelled as Intl spells it (Intl takes
 * `europe/berlin`, the server's case-sensitive `time.LoadLocation` does not; an alias Intl resolves to
 * another name is kept).
 */
export function isZoneName(zone: string): boolean {
  if (zone === "Local" || !IANA.test(zone)) return false;
  let resolved: string;
  try {
    resolved = new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return false;
  }
  return resolved === zone || resolved.toLowerCase() !== zone.toLowerCase();
}

/** The current instant (so callers need not name Temporal). */
export function nowInstant(): Instant {
  return Temporal.Now.instant();
}

/** The instant at `epochMs` (so callers holding a `Date` need not name Temporal). */
export function instantOfMs(epochMs: number): Instant {
  return Temporal.Instant.fromEpochMilliseconds(epochMs);
}

export function instantOf(t: Timestamp): Instant {
  return Temporal.Instant.fromEpochNanoseconds(t.seconds * NS_PER_SECOND + BigInt(t.nanos));
}

/** `nanos` is always in [0, 1e9), also before the epoch (floor division). */
export function timestampOf(i: Instant): Timestamp {
  const ns = i.epochNanoseconds;
  let seconds = ns / NS_PER_SECOND;
  let nanos = ns % NS_PER_SECOND;
  if (nanos < 0n) {
    seconds -= 1n;
    nanos += NS_PER_SECOND;
  }
  return create(TimestampSchema, { seconds, nanos: Number(nanos) });
}

// Days from civil and its inverse: integer arithmetic of the proleptic Gregorian calendar (H.
// Hinnant's algorithms), so a conversion allocates no Temporal object but the one it returns.
// The calendar layout converts per task per render; `model/recurrence` expands rules on them (M5b).

/**
 * The epoch day (days since 1970-01-01) of a civil date. No validation: the day is linear, so day 0
 * is the last day of the previous month and day 32 runs into the next one.
 */
export function epochDayOfCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** The civil date of an epoch day. */
export function civilOfEpochDay(n: number): { year: number; month: number; day: number } {
  const z = n + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  return { year: yoe + era * 400 + (month <= 2 ? 1 : 0), month, day };
}

/** The ISO weekday (1 Monday … 7 Sunday) of an epoch day; 1970-01-01 is a Thursday (4). */
export function weekdayOfEpochDay(n: number): 1 | 2 | 3 | 4 | 5 | 6 | 7 {
  return (((((n + 3) % 7) + 7) % 7) + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
}

/** `YYYY-MM-DD` of an epoch day (years 0–9999), without a Temporal object. */
export function isoOfEpochDay(n: number): string {
  const c = civilOfEpochDay(n);
  return `${String(c.year).padStart(4, "0")}-${c.month < 10 ? "0" : ""}${c.month}-${c.day < 10 ? "0" : ""}${c.day}`;
}

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** The number of days of a month (1–12) of the proleptic Gregorian calendar. */
export function daysInMonth(year: number, month: number): number {
  if (month !== 2) return MONTH_DAYS[month - 1]!;
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
}

/** Days since 1970-01-01 of an ISO calendar date (negative before it). */
export function epochDayOf(d: PlainDate): number {
  return epochDayOfCivil(d.year, d.month, d.day);
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * `epochDayOf(parseIsoDate(s))` as plain arithmetic, for hot paths (no Temporal object); undefined
 * when `s` is not a real `YYYY-MM-DD` date (`2026-02-31` is not February 3rd).
 */
export function epochDayOfIso(s: string): number | undefined {
  const m = ISO_DATE.exec(s);
  if (m === null) return undefined;
  const year = +m[1]!;
  const month = +m[2]!;
  const day = +m[3]!;
  const n = epochDayOfCivil(year, month, day);
  const c = civilOfEpochDay(n);
  return c.year === year && c.month === month && c.day === day ? n : undefined;
}

export function dateOfEpochDay(n: number): PlainDate {
  return Temporal.PlainDate.from(civilOfEpochDay(n));
}

/** `YYYY-MM-DD`; throws `RangeError` on anything else. */
export function parseIsoDate(s: string): PlainDate {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new RangeError(`invalid ISO date: ${s}`);
  return Temporal.PlainDate.from(s, { overflow: "reject" });
}

export function isoDate(d: PlainDate): string {
  return d.toString();
}

/** The calendar day of an instant on the wall clock of `zone`. */
export function localDay(i: Instant, zone: string): PlainDate {
  return i.toZonedDateTimeISO(zone).toPlainDate();
}

/** Minutes since local midnight on the wall clock of `zone`, 0–1439. */
export function minuteOfDay(i: Instant, zone: string): number {
  const z = i.toZonedDateTimeISO(zone);
  return z.hour * 60 + z.minute;
}

/**
 * The wall clock of `zone` at `epochMs`: the epoch day and the minute of that day (0–1439). One
 * Temporal object per call, for the calendar layout that reads two per card.
 */
export function wallClock(epochMs: number, zone: string): { day: number; minute: number } {
  const z = Temporal.Instant.fromEpochMilliseconds(epochMs).toZonedDateTimeISO(zone);
  return { day: epochDayOfCivil(z.year, z.month, z.day), minute: z.hour * 60 + z.minute };
}

/**
 * The instant at which the wall clock of `zone` shows `minute` (0–1440) on day `d`. A time in a
 * spring-forward gap moves forward, a repeated one takes the earlier instant (`"compatible"`).
 */
export function atWallTime(d: PlainDate, minute: number, zone: string): Instant {
  const wall = d.toPlainDateTime().add({ minutes: minute });
  return wall.toZonedDateTime(zone, { disambiguation: "compatible" }).toInstant();
}

/**
 * The default locale's answers, each read once: the browser's locale holds for the page's life (a `languagechange`
 * drops them), while `preferences()` asks for them on every read of the settings, from some forty derived places, and
 * each `Intl.Locale` / `Intl.DateTimeFormat` costs ~0.1 ms (a few ms of the calendar's first paint, spec §12.1). An
 * explicit locale is never cached.
 */
let defaults: { locale: string; weekStart?: number; hour12?: boolean } | undefined;
globalThis.addEventListener?.("languagechange", () => (defaults = undefined));

const defaultLocale = () => (defaults ??= { locale: new Intl.DateTimeFormat().resolvedOptions().locale });

function weekStartOf(locale: string): number {
  const l = new Intl.Locale(locale) as Intl.Locale & {
    getWeekInfo?: () => { firstDay: number };
    weekInfo?: { firstDay: number };
  };
  const day = (l.getWeekInfo?.() ?? l.weekInfo)?.firstDay;
  return day !== undefined && day >= 1 && day <= 7 ? day : 1;
}

function hour12Of(locale: string): boolean {
  const cycle = new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hourCycle;
  return cycle === "h11" || cycle === "h12";
}

/** First day of the week of the locale (the default one when absent) as an ISO weekday (1 Monday … 7 Sunday); Monday when unknown. */
export function localeWeekStart(locale?: string): number {
  if (locale !== undefined) return weekStartOf(locale);
  const d = defaultLocale();
  return (d.weekStart ??= weekStartOf(d.locale));
}

/** Whether the locale (the default one when absent) shows a 12-hour clock. */
export function localeHour12(locale?: string): boolean {
  if (locale !== undefined) return hour12Of(locale);
  const d = defaultLocale();
  return (d.hour12 ??= hour12Of(d.locale));
}

/**
 * A typed time as a minute of day: `9`, `930`, `9:30`, `21:30`, `9:30pm`, `12am`. Null when it is
 * not a time of day (`24:00`, `abc`, `9:60`, `13pm`).
 */
export function parseTime(s: string): number | null {
  const m = /^(\d{1,2})(?::(\d{2})|(\d{2}))?\s*(am|pm)?$/.exec(s.trim().toLowerCase());
  if (!m) return null;
  let hour = Number(m[1]);
  const min = Number(m[2] ?? m[3] ?? 0);
  const meridiem = m[4];
  if (min > 59) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (meridiem === "pm" ? 12 : 0);
  } else if (hour > 23) {
    return null;
  }
  return hour * 60 + min;
}

const two = (n: number) => String(n).padStart(2, "0");

/**
 * `09:30` or `9:30 AM`, for a whole minute of day 0–1440; throws `RangeError` outside it. 1440 is
 * the end of the day (a time-range end): `24:00`, or `12:00 AM` on a 12-hour clock (which has no 24).
 */
export function formatTime(minute: number, hour12: boolean): string {
  if (!Number.isInteger(minute) || minute < 0 || minute > 1440) throw new RangeError(`invalid minute of day: ${minute}`);
  const h = Math.floor(minute / 60);
  const mm = two(minute % 60);
  if (!hour12) return `${two(h)}:${mm}`;
  return `${h % 12 === 0 ? 12 : h % 12}:${mm} ${h % 24 < 12 ? "AM" : "PM"}`;
}

/**
 * A time range's two ends as a calendar card shows them: on a 12-hour clock the start drops its AM / PM when the end
 * has the same one ("2:00–10:15 AM", as Google and Apple Calendar), so a narrow card fits it on one line (owner,
 * theme font round 2026-11-22); "11:00 AM–1:00 PM" keeps both. A 24-hour clock has nothing to drop.
 */
export function formatTimeRange(start: number, end: number, hour12: boolean): { start: string; end: string } {
  const from = formatTime(start, hour12);
  const to = formatTime(end, hour12);
  if (!hour12 || from.slice(-2) !== to.slice(-2)) return { start: from, end: to };
  return { start: from.slice(0, -3), end: to };
}

/** An hour line's label (the calendar's gutter): "1 AM" / "12 PM" on a 12-hour clock, "09" / "13" on a 24-hour one, two figures without ":00" (owner 2026-11-30). */
export function formatHour(hour: number, hour12: boolean): string {
  if (!Number.isInteger(hour) || hour < 0 || hour > 24) throw new RangeError(`invalid hour: ${hour}`);
  if (!hour12) return two(hour);
  return `${hour % 12 === 0 ? 12 : hour % 12} ${hour % 24 < 12 ? "AM" : "PM"}`;
}

// English weekday (index = ISO weekday - 1) and month (index = month - 1) abbreviations and full month names, from Intl
// once. The formatters are on native Dates, not on Temporal objects, which a polyfilled
// `Intl.DateTimeFormat` could not take.
const names = (() => {
  let cache: { weekdays: string[]; months: string[]; longMonths: string[] } | undefined;
  return () => {
    if (!cache) {
      const weekday = new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" });
      const month = new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" });
      const longMonth = new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" });
      // 2024-01-01 is a Monday.
      cache = {
        weekdays: Array.from({ length: 7 }, (_, i) => weekday.format(Date.UTC(2024, 0, 1 + i))),
        months: Array.from({ length: 12 }, (_, i) => month.format(Date.UTC(2024, i, 1))),
        longMonths: Array.from({ length: 12 }, (_, i) => longMonth.format(Date.UTC(2024, i, 1))),
      };
    }
    return cache;
  };
})();

/** `short` "16", `date` "16 Nov", `chip` "Mon 16 Nov", `header` "Mon 16" (English names, from Intl). */
export function formatDay(d: PlainDate, style: "short" | "date" | "chip" | "header"): string {
  if (style === "short") return String(d.day);
  const n = names();
  const weekday = n.weekdays[d.dayOfWeek - 1];
  if (style === "header") return `${weekday} ${d.day}`;
  if (style === "date") return `${d.day} ${n.months[d.month - 1]}`;
  return `${weekday} ${d.day} ${n.months[d.month - 1]}`;
}

/** `Mon` … `Sun` for an ISO weekday (1 Monday … 7 Sunday); throws `RangeError` outside it. */
export function formatWeekday(isoWeekday: number): string {
  if (!Number.isInteger(isoWeekday) || isoWeekday < 1 || isoWeekday > 7) throw new RangeError(`invalid ISO weekday: ${isoWeekday}`);
  return names().weekdays[isoWeekday - 1]!;
}

/** `November 2026`, from the full English month name; `month` is 1–12, else `RangeError`. */
export function formatMonth(year: number, month: number): string {
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new RangeError(`invalid month: ${month}`);
  return `${names().longMonths[month - 1]} ${year}`;
}

/**
 * The months of the epoch days `from` … `to` (inclusive), for the calendar's toolbar: `November
 * 2026`, `November – December 2026`, or `December 2026 – January 2027` across a year. Only the first
 * and the last month are named. Integer arithmetic, no Temporal.
 */
export function formatMonthSpan(from: number, to: number): string {
  const a = civilOfEpochDay(from);
  const b = civilOfEpochDay(Math.max(from, to));
  const long = names().longMonths;
  if (a.year === b.year && a.month === b.month) return formatMonth(a.year, a.month);
  if (a.year === b.year) return `${long[a.month - 1]} – ${formatMonth(b.year, b.month)}`;
  return `${formatMonth(a.year, a.month)} – ${formatMonth(b.year, b.month)}`;
}
