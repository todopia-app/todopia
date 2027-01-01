import { t as tr, locale, tn } from "../../core/i18n";
import type { Goal, GoalCheckin, Task } from "../../core/pb/todopia/sync/v1/entities_pb";
import { TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { epochDayOfIso, wallClock } from "../../core/time";
import { crossed, formatCompact, formatFull, type GoalNumbers } from "../../model/goal-math";
import { openSteps } from "../../model/goal-edit";
import { isClosed } from "../../model/task";

// The goal page's words and lists (goals spec §6.2-§6.3), pure: the dates, the status, the three numbers, the log
// hint and the typed value, the steps. Numbers follow the value's sign (a goal that goes down has a negative pace);
// dates are the UI language's, as the rest of the app's (`core/time`).

const DAYS_PER_MONTH = 30.44;
const STEPS_DONE_DAYS = 7;
const NO_PACE = tr("Log progress a few times to see your pace");
/** A pace not known yet, said as the start of a climb rather than a dash (a dash reads as "nothing happens"). */
const WARMING_UP = tr("Warming up");

const utc = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
const MONTH_YEAR = new Intl.DateTimeFormat(locale(), { month: "short", year: "numeric", timeZone: "UTC" });
const DAY_MONTH = new Intl.DateTimeFormat(locale(), { month: "short", day: "numeric", timeZone: "UTC" });
const FULL_DATE = new Intl.DateTimeFormat(locale(), { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** "Sep 2025". */
export const monthYear = (iso: string): string => MONTH_YEAR.format(utc(iso));
/** "Dec 8". */
export const dayMonth = (iso: string): string => DAY_MONTH.format(utc(iso));
/** "Dec 31, 2027". */
export const fullDate = (iso: string): string => FULL_DATE.format(utc(iso));

/** A change with its sign: "+800", "−0.9", "+$1,234.5", "0". */
export function signed(v: number, prefix: string, locale: string): string {
  const s = formatFull(v, prefix, locale);
  return v > 0 && Math.round(v * 100) !== 0 ? `+${s}` : s;
}

/** The status chip's words; none without a deadline (a reached goal says so whatever its status). */
export function statusText(n: GoalNumbers): string | undefined {
  if (n.reached) return tr("Goal reached");
  const s = n.status;
  switch (s.kind) {
    case "none":
      return undefined;
    case "on-track":
      return tr("On track");
    case "deadline-passed":
      return tr("Deadline passed");
    default: {
      const { days, weeks } = s;
      if (s.kind === "behind") return days < 14 ? tn(days, "{n} day behind plan", "{n} days behind plan") : tn(weeks, "{n} week behind plan", "{n} weeks behind plan");
      return days < 14 ? tn(days, "{n} day ahead", "{n} days ahead") : tn(weeks, "{n} week ahead", "{n} weeks ahead");
    }
  }
}

/** One of the page's three numbers. */
export interface NumberCard {
  label: string;
  value: string;
  hint?: string;
}

/** Last 30 days; needed per month (or, with no deadline, the average per month since the start); the forecast. */
/**
 * A rate (per 30 days, per month) without false precision: whole from 100 up (1,828.57 subscribers reads 1,829), one
 * decimal from 10, two below (a weight's −0.9 kg, a slow goal's 0.25 stay).
 */
export function rate(v: number): number {
  const a = Math.abs(v);
  const f = a >= 100 ? 1 : a >= 10 ? 10 : 100;
  return Math.round(v * f) / f;
}

export function numberCards(g: Goal, n: GoalNumbers, locale: string): NumberCard[] {
  const unit = (v: string) => (g.unit === "" ? v : `${v} ${g.unit}`);
  // No pace yet (under a week of history): what is known instead of two dashes — how far is left and, with no
  // deadline, the next stop; the forecast's card alone says to log a few times.
  if (n.per30 === undefined && n.forecast === undefined && !n.reached) {
    const toGo: NumberCard = { label: tr("To go"), value: unit(formatFull(Math.abs(g.targetValue - n.current), g.prefix, locale)), hint: tr("{percent} of the way", { percent: percentLabel(n.progress) }) };
    return [toGo, g.deadline === "" ? nextStop(g, n, unit, locale) : need(g, n, unit, locale), forecast(g, n)];
  }
  const pace: NumberCard = n.per30 === undefined ? { label: tr("Last 30 days"), value: WARMING_UP, hint: NO_PACE } : { label: tr("Last 30 days"), value: unit(signed(rate(n.per30), g.prefix, locale)) };
  return [pace, need(g, n, unit, locale), forecast(g, n)];
}

/**
 * The next milestone ahead of the current value and how far it is; with every milestone passed, how many (the finish's
 * distance is "To go"'s already), and with none, when the goal started.
 */
function nextStop(g: Goal, n: GoalNumbers, unit: (v: string) => string, locale: string): NumberCard {
  const dir = Math.sign(g.targetValue - g.startValue);
  // The nearest milestone ahead, whatever order the goal keeps them in.
  const next = g.milestones.filter((m) => dir * (m - n.current) > 0).sort((a, b) => dir * (a - b))[0];
  if (next !== undefined) {
    return { label: tr("Next milestone"), value: unit(formatFull(next, g.prefix, locale)), hint: tr("{value} to go", { value: formatFull(Math.abs(next - n.current), g.prefix, locale) }) };
  }
  const all = g.milestones.length;
  if (all > 0) return { label: tr("Milestones"), value: tr("{n} of {total} passed", { n: all, total: all }), hint: tr("only the finish is left") };
  return { label: tr("Started"), value: fullDate(g.startDate) };
}

function need(g: Goal, n: GoalNumbers, unit: (v: string) => string, locale: string): NumberCard {
  if (g.deadline === "") {
    const label = tr("Average per month");
    const hint = tr("since {date}", { date: monthYear(g.startDate) });
    return n.avgPerMonth === undefined ? { label, value: "—", hint } : { label, value: unit(signed(rate(n.avgPerMonth), g.prefix, locale)), hint };
  }
  const label = tr("Needed per month");
  if (n.reached) return { label, value: "—", hint: tr("Goal reached") };
  if (n.neededPerMonth === undefined || n.monthsLeft === undefined) {
    return { label, value: "—", hint: n.monthsLeft === 0 ? tr("The deadline is today") : tr("Deadline passed") };
  }
  const months = Math.round(n.monthsLeft);
  const left = months < 1 ? tr("less than a month left") : tn(months, "{n} month left", "{n} months left");
  return { label, value: unit(signed(rate(n.neededPerMonth), g.prefix, locale)), hint: `${tr("to finish by {date}", { date: monthYear(g.deadline) })} · ${left}` };
}

function forecast(g: Goal, n: GoalNumbers): NumberCard {
  const label = tr("At this pace you finish");
  if (n.reached) return { label, value: "—", hint: tr("Goal reached") };
  if (n.forecast === null) return { label, value: "—", hint: tr("At this pace you don't get closer") };
  if (n.forecast === undefined) return { label, value: WARMING_UP, hint: NO_PACE };
  if (g.deadline === "") return { label, value: monthYear(n.forecast) };
  if (n.forecast <= g.deadline) return { label, value: monthYear(n.forecast), hint: tr("before the deadline") };
  // Days under a month, then months.
  const days = Math.round((utc(n.forecast) - utc(g.deadline)) / 86_400_000);
  const hint =
    days < DAYS_PER_MONTH
      ? tn(days, "{n} day after the deadline", "{n} days after the deadline")
      : tn(Math.round(days / DAYS_PER_MONTH), "{n} month after the deadline", "{n} months after the deadline");
  return { label, value: monthYear(n.forecast), hint };
}

/** The locale's group and decimal separators (cached per locale). */
const separatorCache = new Map<string, { group: string; decimal: string }>();
function separators(locale: string): { group: string; decimal: string } {
  let sep = separatorCache.get(locale);
  if (sep === undefined) {
    const parts = new Intl.NumberFormat(locale).formatToParts(12345.6);
    sep = { group: parts.find((p) => p.type === "group")?.value ?? "", decimal: parts.find((p) => p.type === "decimal")?.value ?? "." };
    separatorCache.set(locale, sep);
  }
  return sep;
}

const escape = (c: string): string => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * Spaces (U+00A0 and U+202F included: fr-FR, ru-RU group with them), apostrophes (de-CH), underscores and the bidi
 * marks (U+200E, U+200F, U+061C: ar-*, he-IL and fa-IR put one before a minus, so `editableValue` of a negative has it).
 */
const FILLER = /[\s'’_\u200e\u200f\u061c]/g;

/** A value as the Log field shows it to edit: the locale's decimal separator, no grouping, Latin digits. */
export function editableValue(v: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2, useGrouping: false, numberingSystem: "latn" }).format(v).replace(/−/g, "-");
}

/**
 * A typed value in `locale`: digits with a minus (`-` or `−`), the goal's prefix, spaces. The locale decides first: its
 * grouping ("25.100" is 25,100 in de-DE) and its decimal separator ("1,234" is 1.234 in ru-RU). Text that is neither
 * (the other convention) falls back: of a comma and a point the last is decimal, and a lone one is decimal unless it
 * groups thousands. `editableValue` and `formatFull` round-trip through it.
 */
export function parseValue(text: string, prefix: string, locale: string): number | undefined {
  let s = text.trim().replace(/−/g, "-");
  if (prefix !== "") s = s.replace(prefix, "");
  s = s.replace(FILLER, "");
  if (s === "") return undefined;
  const { group, decimal } = separators(locale);
  const g = group.replace(FILLER, "");
  const d = escape(decimal);
  if (g !== "" && new RegExp(`^-?\\d{1,3}(${escape(g)}\\d{3})+(${d}\\d+)?$`).test(s)) s = s.split(g).join("").replace(decimal, ".");
  else if (new RegExp(`^-?\\d*${d}\\d+$`).test(s)) s = s.replace(decimal, ".");
  else {
    const comma = s.lastIndexOf(",");
    const point = s.lastIndexOf(".");
    if (comma >= 0 && point >= 0) s = comma > point ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
    else if (comma >= 0) s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
    else if (point >= 0 && /^-?\d{1,3}(\.\d{3}){2,}$/.test(s)) s = s.replace(/\./g, "");
  }
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return undefined;
  const v = Number(s);
  return Number.isFinite(v) ? v : undefined;
}

/** The Log progress hint: the change since the last log, then what it passes or how far the next stop is. */
export interface LogHint {
  change: string;
  passes?: string;
  next?: string;
}

/** The hint for logging `v` on a goal at `current`, last logged (or started) on `since`; none for no value. */
export function logHint(g: Goal, current: number, since: string, v: number | undefined, locale: string): LogHint | undefined {
  if (v === undefined) return undefined;
  const diff = v - current;
  const change = diff === 0 ? tr("Same as now") : tr("{change} since {date}", { change: signed(diff, g.prefix, locale), date: dayMonth(since) });
  const passed = crossed(g, current, v);
  const furthest = passed[passed.length - 1];
  if (furthest !== undefined) return { change, passes: furthest === g.targetValue ? tr("reaches the goal!") : tr("passes {value}!", { value: formatCompact(furthest, g.prefix, locale) }) };
  const dir = Math.sign(g.targetValue - g.startValue);
  const stops = [...g.milestones, g.targetValue].filter((m) => dir * m > dir * current).sort((a, b) => dir * (a - b));
  const next = stops[0];
  return next === undefined ? { change } : { change, next: tr("{value} to {milestone}", { value: formatFull(Math.abs(next - v), g.prefix, locale), milestone: formatCompact(next, g.prefix, locale) }) };
}

/** The day a closed task was completed in `zone`; one completed here whose delta has not arrived is today's. */
/** A step's completion in whole milliseconds (the server stamps microseconds, and a fraction of one is no instant). */
export const completedMs = (at: { seconds: bigint; nanos: number }): number => Number(at.seconds) * 1000 + Math.floor(at.nanos / 1e6);

const completedDay = (t: Task, today: number, zone: string): number => (t.completedAt === undefined ? today : wallClock(completedMs(t.completedAt), zone).day);

/**
 * A task the step field may offer to link to goal `goalId` (a search hit): live, open (not done, won't do or a note) and
 * not already one of its steps.
 */
export function linkable(t: Task, goalId: string): boolean {
  return t.deletedAt === undefined && t.goalId !== goalId && !isClosed(t) && t.status !== TaskStatus.NOTE;
}

/** The goal's live steps: the open ones in their order (`model/goal-edit` `openSteps`), then those done, newest first: every one (`everyDone`), else those of the last 7 days. A note is no step. */
export function stepsOf(tasks: Iterable<Task>, goalId: string, today: number, zone: string, everyDone = false): { open: Task[]; done: Task[] } {
  const all = [...tasks];
  const done: { t: Task; day: number }[] = [];
  for (const t of all) {
    if (t.goalId !== goalId || t.deletedAt !== undefined) continue;
    if (t.status === TaskStatus.DONE) {
      const day = completedDay(t, today, zone);
      if (everyDone || day > today - STEPS_DONE_DAYS) done.push({ t, day: t.completedAt === undefined ? Infinity : Number(t.completedAt.seconds) });
    }
  }
  const byId = (a: Task, b: Task) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  done.sort((a, b) => b.day - a.day || byId(a.t, b.t));
  return { open: openSteps(all.filter((t) => t.status !== TaskStatus.NOTE), goalId, zone), done: done.map((o) => o.t) };
}

/** A short positive momentum label ("+17 today" or "+420 this week"), or undefined when there is no recent gain. */
export function recentMomentum(g: Goal, rows: readonly GoalCheckin[], today: string, locale: string): string | undefined {
  if (rows.length === 0) return undefined;
  const dir = Math.sign(g.targetValue - g.startValue) || 1;
  const last = rows[rows.length - 1]!;
  // The value the goal opened with (a check-in on its start day) is where the count begins, never a gain.
  const opening = rows[0]!.date === g.startDate ? rows[0]!.value : g.startValue;
  if (last.date === today) {
    const prev = rows.length > 1 ? rows[rows.length - 2]!.value : opening;
    const diff = last.value - prev;
    if (dir * diff > 0) return tr("{change} today", { change: signed(diff, g.prefix, locale) });
  }
  const todayDay = epochDayOfIso(today);
  const lastDay = epochDayOfIso(last.date);
  if (todayDay === undefined || lastDay === undefined || todayDay - lastDay > 6) return undefined;
  const cutoff = todayDay - 6;
  let baseline = opening;
  for (const r of rows) {
    const d = epochDayOfIso(r.date);
    if (d !== undefined && d < cutoff) baseline = r.value;
  }
  const diff = last.value - baseline;
  return dir * diff > 0 ? tr("{change} this week", { change: signed(diff, g.prefix, locale) }) : undefined;
}

/** The share of the way ("To go"'s hint): "<1%" for a start that moved but rounds to nothing ("0%" only scolds). */
export function percentLabel(progress: number): string {
  const pct = Math.round(progress * 100);
  return pct === 0 && progress > 0 ? "<1%" : `${pct}%`;
}
