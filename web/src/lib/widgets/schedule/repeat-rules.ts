import { t, tn } from "../../core/i18n";
import { civilOfEpochDay, daysInMonth, epochDayOfIso, formatDate, formatDayOfYear, formatWeekday, formatWeekdayLong, parseIsoDate, weekdayOfEpochDay } from "../../core/time";
import { cadenceLabel, formatRule, type Freq, type Rule, type Weekday } from "../../model/recurrence";

// The repeat section's rule edits (M5b spec §6.2, plan R13): pure functions from a rule to the rule
// the user's choice makes, and the names the section shows. A rule is always the canonical subset of
// `model/recurrence` (`formatRule` of a result parses back to it); BY parts are optional there, a
// rule without them takes them from the series' start, which `fill` makes explicit for a comparison.

export interface PanelPreset {
  /** `daily`, `weekly`, `weekdays`, `monthly-day`, `monthly-nth`, `monthly-last`, `monthly-lastday`, `yearly`. */
  key: string;
  label: string;
  rule: Rule;
}

export type RuleEnd = { kind: "never" } | { kind: "on"; date: string } | { kind: "after"; n: number };

const WEEKDAYS: readonly Weekday[] = [1, 2, 3, 4, 5];
const BY_PARTS = ["byDay", "nth", "monthDay", "month", "wkst"] as const;

/** "Monday" … "Sunday". */
export const weekdayName = (d: Weekday): string => formatWeekdayLong(d);

type Nth = 1 | 2 | 3 | 4 | -1;

/** A weekday's place in the month: one text per ordinal, as its form follows the weekday in many languages. */
const MONTHLY_ON: Record<Nth, (weekday: string) => string> = {
  1: (weekday) => t("Monthly on the first {weekday}", { weekday }),
  2: (weekday) => t("Monthly on the second {weekday}", { weekday }),
  3: (weekday) => t("Monthly on the third {weekday}", { weekday }),
  4: (weekday) => t("Monthly on the fourth {weekday}", { weekday }),
  [-1]: (weekday) => t("Monthly on the last {weekday}", { weekday }),
};
const ON_THE: Record<Nth, (weekday: string) => string> = {
  1: (weekday) => t("On the first {weekday}", { weekday }),
  2: (weekday) => t("On the second {weekday}", { weekday }),
  3: (weekday) => t("On the third {weekday}", { weekday }),
  4: (weekday) => t("On the fourth {weekday}", { weekday }),
  [-1]: (weekday) => t("On the last {weekday}", { weekday }),
};
const EVERY_ON_THE: Record<Nth, (every: string, weekday: string) => string> = {
  1: (every, weekday) => t("{every} on the first {weekday}", { every, weekday }),
  2: (every, weekday) => t("{every} on the second {weekday}", { every, weekday }),
  3: (every, weekday) => t("{every} on the third {weekday}", { every, weekday }),
  4: (every, weekday) => t("{every} on the fourth {weekday}", { every, weekday }),
  [-1]: (every, weekday) => t("{every} on the last {weekday}", { every, weekday }),
};
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number.isFinite(n) ? n : lo)));

/** What the start says: its weekday, day of the month, month, and how far into the month the weekday falls. */
function startParts(start: string) {
  const day = epochDayOfIso(start);
  if (day === undefined) throw new RangeError(`invalid start date: ${start}`);
  const c = civilOfEpochDay(day);
  return {
    weekday: weekdayOfEpochDay(day),
    day: c.day,
    month: c.month,
    /** 1–5: the weekday's ordinal in its month. */
    ordinal: Math.ceil(c.day / 7),
    /** The weekday is the month's last one. */
    last: c.day + 7 > daysInMonth(c.year, c.month),
  };
}

/** The presets the date panel offers for a start (`YYYY-MM-DD`): the palette's, plus the monthly choices the start allows. */
export function panelPresets(start: string): PanelPreset[] {
  const s = startParts(start);
  const weekday = weekdayName(s.weekday);
  const out: PanelPreset[] = [
    { key: "daily", label: t("Daily"), rule: { freq: "daily", interval: 1 } },
    { key: "weekly", label: t("Weekly on {weekday}", { weekday }), rule: { freq: "weekly", interval: 1, byDay: [s.weekday] } },
    { key: "weekdays", label: t("Every weekday (Mon–Fri)"), rule: { freq: "weekly", interval: 1, byDay: WEEKDAYS } },
    { key: "monthly-day", label: t("Monthly on day {day}", { day: s.day }), rule: { freq: "monthly", interval: 1, monthDay: s.day } },
  ];
  if (s.ordinal <= 4) {
    const n = s.ordinal as 1 | 2 | 3 | 4;
    out.push({ key: "monthly-nth", label: MONTHLY_ON[n](weekday), rule: { freq: "monthly", interval: 1, nth: { n, weekday: s.weekday } } });
  }
  if (s.last) {
    out.push({ key: "monthly-last", label: MONTHLY_ON[-1](weekday), rule: { freq: "monthly", interval: 1, nth: { n: -1, weekday: s.weekday } } });
  }
  if (s.day >= 29) out.push({ key: "monthly-lastday", label: t("Monthly on the last day"), rule: { freq: "monthly", interval: 1, monthDay: -1 } });
  out.push({
    key: "yearly",
    label: t("Yearly on {date}", { date: formatDayOfYear(s.month, s.day) }),
    rule: { freq: "yearly", interval: 1, month: s.month, monthDay: s.day },
  });
  return out;
}

/**
 * The rule with the BY parts a simple one leaves to the start written out (RFC 5545 takes them from
 * DTSTART): what a due-mode rule carries (A1), and what a comparison needs.
 */
export function explicit(r: Rule, start: string): Rule {
  const s = startParts(start);
  switch (r.freq) {
    case "weekly":
      return r.byDay === undefined ? { ...r, byDay: [s.weekday] } : r;
    case "monthly":
      return r.nth === undefined && r.monthDay === undefined ? { ...r, monthDay: s.day } : r;
    case "yearly":
      return r.month === undefined ? { ...r, month: s.month, monthDay: s.day } : r;
    default:
      return r;
  }
}

/** The end dropped: a preset is a cadence, a rule with an end is still on it. */
const cadence = (r: Rule): string => {
  const { count: _c, until: _u, ...rest } = r;
  return formatRule(rest);
};

/** The key of the preset the rule is (its end ignored), `custom` when it is none. */
export function presetKeyOf(rule: Rule, start: string): string {
  const own = cadence(explicit(rule, start));
  return panelPresets(start).find((p) => cadence(p.rule) === own)?.key ?? "custom";
}

/**
 * "Every 2 weeks on Mon, Thu, 3 times": the rule in words, its end included. A due-mode rule names
 * the BY parts it takes from the start; a completion-mode one has none ("Every 2 weeks").
 */
export function describe(rule: Rule, start: string, mode: "due" | "completion" = "due"): string {
  const r = mode === "completion" ? rule : explicit(rule, start);
  const every = r.interval > 1;
  const per = cadenceLabel(r.freq, r.interval);
  let text = per;
  if (r.freq === "weekly" && r.byDay !== undefined) {
    if (!every && r.byDay.join() === WEEKDAYS.join()) text = t("Every weekday");
    else text = t("{every} on {days}", { every: per, days: r.byDay.map(formatWeekday).join(", ") });
  } else if (r.freq === "monthly") {
    if (r.nth !== undefined) text = EVERY_ON_THE[r.nth.n](per, weekdayName(r.nth.weekday));
    else if (r.monthDay !== undefined) text = r.monthDay === -1 ? t("{every} on the last day", { every: per }) : t("{every} on day {day}", { every: per, day: r.monthDay });
  } else if (r.freq === "yearly" && r.month !== undefined) {
    text = t("{every} on {date}", { every: per, date: formatDayOfYear(r.month, r.monthDay ?? 1, "short") });
  }
  if (r.count !== undefined) text = tn(r.count, "{rule}, {n} time", "{rule}, {n} times", { rule: text });
  if (r.until !== undefined) text = t("{rule}, until {date}", { rule: text, date: formatDate(parseIsoDate(r.until)) });
  return text;
}

/** Completion mode takes only the interval and the end (A9): the BY parts go. */
export function simplify(rule: Rule): Rule {
  const out: Rule = { ...rule };
  for (const k of BY_PARTS) delete out[k];
  return out;
}

/** One end at a time (a COUNT and an UNTIL do not go together, A2); a count stays in 1..999. */
export function withEnd(rule: Rule, end: RuleEnd): Rule {
  const { count: _c, until: _u, ...rest } = rule;
  switch (end.kind) {
    case "never":
      return rest;
    case "on":
      return { ...rest, until: end.date };
    case "after":
      return { ...rest, count: clamp(end.n, 1, 999) };
  }
}

/** The interval (1..99) and, optionally, the unit; another unit drops the parts of the old one (the start gives the new ones). */
export function withInterval(rule: Rule, n: number, freq?: Freq): Rule {
  const interval = clamp(n, 1, 99);
  return freq === undefined || freq === rule.freq ? { ...rule, interval } : { ...simplify(rule), freq, interval };
}

/** The weekly days (sorted, unique; none keeps the rule). `wkst` is written only where it matters and is not Monday (A34). */
export function withWeekdays(rule: Rule, days: readonly Weekday[], weekStart: number): Rule {
  const byDay = [...new Set(days)].sort((a, b) => a - b);
  if (byDay.length === 0) return rule;
  const { wkst: _w, ...rest } = rule;
  const out: Rule = { ...rest, byDay };
  if (rule.interval > 1 && byDay.length >= 2 && weekStart !== 1) out.wkst = clamp(weekStart, 1, 7) as Weekday;
  return out;
}

/**
 * The monthly choice from the start: `day` its day of the month, `nth` its weekday's ordinal (the
 * last one for a fifth), `lastWeekday` its weekday's last one, `last` the month's last day.
 */
export function withMonthly(rule: Rule, kind: "day" | "nth" | "lastWeekday" | "last", start: string): Rule {
  const s = startParts(start);
  const { nth: _n, monthDay: _m, ...rest } = rule;
  switch (kind) {
    case "day":
      return { ...rest, monthDay: s.day };
    case "nth":
      return { ...rest, nth: { n: s.ordinal <= 4 ? (s.ordinal as 1 | 2 | 3 | 4) : -1, weekday: s.weekday } };
    case "lastWeekday":
      return { ...rest, nth: { n: -1, weekday: s.weekday } };
    case "last":
      return { ...rest, monthDay: -1 };
  }
}

export interface MonthlyChoice {
  kind: "day" | "nth" | "lastWeekday" | "last";
  label: string;
  checked: boolean;
}

/**
 * The custom form's monthly radios. The chosen one is labelled from the rule (a start the rule moved
 * does not rename it); the others from the start, each offered when the start allows it: the weekday's
 * ordinal up to the fourth, its last one when it is the month's last (so a start that is both the
 * fourth and the last has both), the last day.
 */
export function monthlyChoices(rule: Rule, start: string): MonthlyChoice[] {
  const s = startParts(start);
  const n = rule.nth?.n;
  const out: MonthlyChoice[] = [];
  out.push({ kind: "day", label: t("On day {day}", { day: rule.monthDay !== undefined && rule.monthDay > 0 ? rule.monthDay : s.day }), checked: rule.nth === undefined && rule.monthDay !== -1 });
  if (n !== undefined && n > 0) out.push({ kind: "nth", label: ON_THE[n](weekdayName(rule.nth!.weekday)), checked: true });
  else if (s.ordinal <= 4) out.push({ kind: "nth", label: ON_THE[s.ordinal as 1 | 2 | 3 | 4](weekdayName(s.weekday)), checked: false });
  if (n === -1) out.push({ kind: "lastWeekday", label: ON_THE[-1](weekdayName(rule.nth!.weekday)), checked: true });
  else if (s.last) out.push({ kind: "lastWeekday", label: ON_THE[-1](weekdayName(s.weekday)), checked: false });
  out.push({ kind: "last", label: t("On the last day"), checked: rule.monthDay === -1 });
  return out;
}
