// Repeat rules (M5b spec §4.1; ADR 0017): the canonical RRULE subset the server accepts (A1), and
// its dates as epoch days. Pure, integer arithmetic over `core/time`'s civil helpers; no Temporal
// object on the hot path (the calendar expands every series in the shell).
import { t, tn } from "../core/i18n";
import { civilOfEpochDay, daysInMonth, epochDayOfCivil, epochDayOfIso, weekdayOfEpochDay } from "../core/time";

export type Freq = "daily" | "weekly" | "monthly" | "yearly";
/** ISO weekday 1 Monday … 7 Sunday. */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export interface Rule {
  freq: Freq;
  /** 1–99. */
  interval: number;
  /** weekly: the weekdays, ascending, unique (at least one). */
  byDay?: readonly Weekday[];
  /** monthly: the n-th weekday of the month (n 1–4, or −1 = the last). */
  nth?: { n: 1 | 2 | 3 | 4 | -1; weekday: Weekday };
  /** monthly or yearly: the day of the month (1–31, or −1 = the last day; yearly 1–31 only). */
  monthDay?: number;
  /** yearly: the month (1–12). */
  month?: number;
  /** weekly, interval > 1, two or more days: the week start (A34). */
  wkst?: Weekday;
  /** 1–999 (A2). */
  count?: number;
  /** `YYYY-MM-DD`, inclusive (A3). */
  until?: string;
}

const CODES = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
const FREQS: Record<string, Freq> = { DAILY: "daily", WEEKLY: "weekly", MONTHLY: "monthly", YEARLY: "yearly" };
const PARTS = new Set(["FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "BYMONTH", "WKST", "COUNT", "UNTIL"]);
/** Give up after this many periods (only 29 Feb with a large interval or a far UNTIL gets near it). */
const MAX_PERIODS = 1000;

const code = (d: Weekday) => CODES[d - 1]!;
const weekdayOf = (s: string): Weekday | undefined => {
  const i = (CODES as readonly string[]).indexOf(s);
  return i < 0 ? undefined : ((i + 1) as Weekday);
};
/** An integer as written (sign and digits only); the canonical check rejects leading zeros. */
const int = (s: string | undefined): number => (s !== undefined && /^-?\d{1,4}$/.test(s) ? Number(s) : NaN);
const mod = (a: number, n: number) => ((a % n) + n) % n;
/** The weekly days as written: sorted and unique. */
const daysOf = (r: Rule): Weekday[] => [...new Set(r.byDay ?? [])].sort((a, b) => a - b);
/** WKST is written only where it changes the dates (A1, A34): weekly, interval > 1, two or more days, not Monday. */
const wkstApplies = (r: Rule) => (r.wkst ?? 1) !== 1 && r.freq === "weekly" && r.interval > 1 && daysOf(r).length >= 2;

/**
 * The canonical string's rule, or null when it is not in the subset or not canonical (§4.1 grammar:
 * parts in order, upper case, no spaces, no leading zeros, no default written out: no `INTERVAL=1`,
 * no `WKST=MO`, A34). `BY` parts are
 * optional (a simple rule, completion mode A9); when given, weekly takes weekdays, monthly one of a
 * month day or an ordinal weekday, yearly a month and a month day together (a day the month has in
 * some year: 29 February yes, 30 February or 31 April no).
 */
export function parseRule(s: string): Rule | null {
  const p = new Map<string, string>();
  for (const part of s.split(";")) {
    const eq = part.indexOf("=");
    const key = part.slice(0, eq);
    if (eq <= 0 || !PARTS.has(key) || p.has(key)) return null;
    p.set(key, part.slice(eq + 1));
  }
  const freq = FREQS[p.get("FREQ") ?? ""];
  if (freq === undefined) return null;
  const r: Rule = { freq, interval: 1 };
  if (p.has("INTERVAL")) {
    r.interval = int(p.get("INTERVAL"));
    if (!(r.interval >= 1 && r.interval <= 99)) return null;
  }
  const byDay = p.get("BYDAY");
  const monthDay = p.has("BYMONTHDAY") ? int(p.get("BYMONTHDAY")) : undefined;
  const month = p.has("BYMONTH") ? int(p.get("BYMONTH")) : undefined;
  switch (freq) {
    case "daily":
      if (byDay !== undefined || monthDay !== undefined || month !== undefined) return null;
      break;
    case "weekly": {
      if (monthDay !== undefined || month !== undefined) return null;
      if (byDay !== undefined) {
        const days: Weekday[] = [];
        for (const c of byDay.split(",")) {
          const d = weekdayOf(c);
          if (d === undefined || (days.length > 0 && d <= days.at(-1)!)) return null;
          days.push(d);
        }
        r.byDay = days;
      }
      break;
    }
    case "monthly": {
      if (month !== undefined || (byDay !== undefined && monthDay !== undefined)) return null;
      if (byDay !== undefined) {
        const m = /^(-1|[1-4])(MO|TU|WE|TH|FR|SA|SU)$/.exec(byDay);
        if (m === null) return null;
        r.nth = { n: Number(m[1]) as 1 | 2 | 3 | 4 | -1, weekday: weekdayOf(m[2]!)! };
      } else if (monthDay !== undefined) {
        if (!((monthDay >= 1 && monthDay <= 31) || monthDay === -1)) return null;
        r.monthDay = monthDay;
      }
      break;
    }
    case "yearly":
      if (byDay !== undefined || (monthDay === undefined) !== (month === undefined)) return null;
      if (month !== undefined && monthDay !== undefined) {
        if (!(month >= 1 && month <= 12 && monthDay >= 1 && monthDay <= daysInMonth(2000, month))) return null;
        r.month = month;
        r.monthDay = monthDay;
      }
      break;
  }
  if (p.has("WKST")) {
    const w = weekdayOf(p.get("WKST")!);
    if (w === undefined) return null;
    r.wkst = w;
  }
  if (p.has("COUNT")) {
    r.count = int(p.get("COUNT"));
    if (!(r.count >= 1 && r.count <= 999) || p.has("UNTIL")) return null;
  }
  if (p.has("UNTIL")) {
    const m = /^(\d{4})(\d{2})(\d{2})$/.exec(p.get("UNTIL")!);
    const until = m === null ? "" : `${m[1]}-${m[2]}-${m[3]}`;
    if (epochDayOfIso(until) === undefined) return null;
    r.until = until;
  }
  return formatRule(r) === s ? r : null;
}

/**
 * The canonical string (§4.1 grammar): weekdays sorted and unique, WKST only where it applies (never
 * Monday). Expects a valid `Rule` (a non-empty `byDay`, fields in range): `parseRule` of the
 * result is then the same rule.
 */
export function formatRule(r: Rule): string {
  let s = `FREQ=${r.freq.toUpperCase()}`;
  if (r.interval > 1) s += `;INTERVAL=${r.interval}`;
  if (r.byDay !== undefined) s += `;BYDAY=${daysOf(r).map(code).join(",")}`;
  if (r.nth !== undefined) s += `;BYDAY=${r.nth.n}${code(r.nth.weekday)}`;
  if (r.monthDay !== undefined) s += `;BYMONTHDAY=${r.monthDay}`;
  if (r.month !== undefined) s += `;BYMONTH=${r.month}`;
  if (wkstApplies(r)) s += `;WKST=${code(r.wkst!)}`;
  if (r.count !== undefined) s += `;COUNT=${r.count}`;
  if (r.until !== undefined) s += `;UNTIL=${r.until.replaceAll("-", "")}`;
  return s;
}

/** Whether completion mode accepts it: no `byDay` / `nth` / `monthDay` / `month` (A9). */
export function isSimple(r: Rule): boolean {
  return r.byDay === undefined && r.nth === undefined && r.monthDay === undefined && r.month === undefined;
}

// A rule without its BY parts takes them from the anchor, as RFC 5545 takes them from DTSTART:
// weekly on the anchor's weekday, monthly on its day, yearly on its month and day.

/** The epoch day of the first day of `n`'s week, weeks starting on `wkst`. */
const weekStart = (n: number, wkst: number) => n - mod(weekdayOfEpochDay(n) - wkst, 7);

/** The rule's date in a month (epoch day of the 1st, its length), undefined when the month has none (A35). */
function dayInMonth(r: Rule, first: number, dim: number, anchorDay: number): number | undefined {
  if (r.nth !== undefined) {
    const { n, weekday } = r.nth;
    if (n > 0) return first + mod(weekday - weekdayOfEpochDay(first), 7) + (n - 1) * 7;
    const last = first + dim - 1;
    return last - mod(weekdayOfEpochDay(last) - weekday, 7);
  }
  const md = r.monthDay ?? anchorDay;
  if (md === -1) return first + dim - 1;
  return md <= dim ? first + md - 1 : undefined;
}

/** Whether epoch day `day` is a date of the rule whose phase is anchored at `anchor` (COUNT / UNTIL / exdates ignored). */
export function matches(r: Rule, anchor: number, day: number): boolean {
  switch (r.freq) {
    case "daily":
      return mod(day - anchor, r.interval) === 0;
    case "weekly": {
      const wd = weekdayOfEpochDay(day);
      if (r.byDay === undefined ? wd !== weekdayOfEpochDay(anchor) : !r.byDay.includes(wd)) return false;
      const wkst = r.wkst ?? 1;
      return mod((weekStart(day, wkst) - weekStart(anchor, wkst)) / 7, r.interval) === 0;
    }
    case "monthly": {
      const c = civilOfEpochDay(day);
      const a = civilOfEpochDay(anchor);
      if (mod(c.year * 12 + c.month - (a.year * 12 + a.month), r.interval) !== 0) return false;
      return dayInMonth(r, day - c.day + 1, daysInMonth(c.year, c.month), a.day) === day;
    }
    case "yearly": {
      const c = civilOfEpochDay(day);
      const a = civilOfEpochDay(anchor);
      return mod(c.year - a.year, r.interval) === 0 && c.month === (r.month ?? a.month) && c.day === (r.monthDay ?? a.day);
    }
  }
}

/**
 * The first rule date strictly after `after` (phase anchored at `anchor`, UNTIL applied, COUNT and
 * exdates ignored); undefined when none. Steps by periods (days, weeks, months, years by the
 * interval), checking each period's candidates; gives up after 1 000 periods.
 */
export function nextDate(r: Rule, anchor: number, after: number): number | undefined {
  const until = r.until === undefined ? Infinity : epochDayOfIso(r.until)!;
  const iv = r.interval;
  const within = (d: number) => (d <= until ? d : undefined);
  switch (r.freq) {
    case "daily":
      return within(after + 1 + mod(anchor - after - 1, iv));
    case "weekly": {
      const wkst = r.wkst ?? 1;
      const days = r.byDay ?? [weekdayOfEpochDay(anchor)];
      // Offsets from the week's first day, in week order.
      const offsets = days.map((d) => mod(d - wkst, 7)).sort((a, b) => a - b);
      let w = weekStart(after + 1, wkst);
      w += mod(weekStart(anchor, wkst) - w, 7 * iv);
      for (let i = 0; i < MAX_PERIODS && w <= until; i++, w += 7 * iv) {
        for (const o of offsets) if (w + o > after) return within(w + o);
      }
      return undefined;
    }
    case "monthly": {
      const a = civilOfEpochDay(anchor);
      const c = civilOfEpochDay(after);
      let mi = c.year * 12 + c.month - 1;
      mi += mod(a.year * 12 + a.month - 1 - mi, iv);
      for (let i = 0; i < MAX_PERIODS; i++, mi += iv) {
        const year = Math.floor(mi / 12);
        const month = mi - year * 12 + 1;
        const first = epochDayOfCivil(year, month, 1);
        if (first > until) return undefined;
        const d = dayInMonth(r, first, daysInMonth(year, month), a.day);
        if (d !== undefined && d > after) return within(d);
      }
      return undefined;
    }
    case "yearly": {
      const a = civilOfEpochDay(anchor);
      const month = r.month ?? a.month;
      const md = r.monthDay ?? a.day;
      // Years are compared with UNTIL's year, so a period that has no date costs no epoch day.
      const untilYear = until === Infinity ? Infinity : civilOfEpochDay(until).year;
      let year = civilOfEpochDay(after).year;
      year += mod(a.year - year, iv);
      for (let i = 0; i < MAX_PERIODS && year <= untilYear; i++, year += iv) {
        if (md > daysInMonth(year, month)) continue; // 29 February in a common year (A35)
        const d = epochDayOfCivil(year, month, md);
        if (d > after) return within(d);
      }
      return undefined;
    }
  }
}

/** The completion-mode next start: `day` plus the interval, months / years clamped to the month's end (A9). */
export function addInterval(r: Rule, day: number): number {
  switch (r.freq) {
    case "daily":
      return day + r.interval;
    case "weekly":
      return day + 7 * r.interval;
    case "monthly":
    case "yearly": {
      const c = civilOfEpochDay(day);
      const mi = c.year * 12 + c.month - 1 + (r.freq === "monthly" ? r.interval : 12 * r.interval);
      const year = Math.floor(mi / 12);
      const month = mi - year * 12 + 1;
      return epochDayOfCivil(year, month, Math.min(c.day, daysInMonth(year, month)));
    }
  }
}

const NAMES: Record<Freq, string> = {
  daily: t("Daily"),
  weekly: t("Weekly"),
  monthly: t("Monthly"),
  yearly: t("Yearly"),
};

/** "Weekly", "Every 2 weeks": how often, without the days. */
export function cadenceLabel(freq: Freq, n: number): string {
  if (n <= 1) return NAMES[freq];
  switch (freq) {
    case "daily":
      return tn(n, "Every {n} day", "Every {n} days");
    case "weekly":
      return tn(n, "Every {n} week", "Every {n} weeks");
    case "monthly":
      return tn(n, "Every {n} month", "Every {n} months");
    case "yearly":
      return tn(n, "Every {n} year", "Every {n} years");
  }
}

/** A short label for chips and palette titles: "Daily", "Weekly", "Every weekday", "Monthly", "Yearly", "Every 2 weeks". */
export function repeatLabel(r: Rule): string {
  if (r.interval === 1 && r.freq === "weekly" && r.byDay?.join() === "1,2,3,4,5") return t("Every weekday");
  return cadenceLabel(r.freq, r.interval);
}
