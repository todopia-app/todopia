import type { Goal, GoalCheckin } from "../core/pb/todopia/sync/v1/entities_pb";
import { epochDayOfIso, isoOfEpochDay } from "../core/time";

// The numbers of a goal (goals spec §5): pure, over day numbers (`core/time`'s epoch days from
// `YYYY-MM-DD`, never a `Date` with a zone). `proto/testdata/goals/` is the corpus the phones' ports read.

/** One value on one day of the user's line (a check-in as read, or the goal's start). */
export interface Point {
  date: string; // YYYY-MM-DD
  value: number;
}

export type Status =
  | { kind: "none" }
  | { kind: "on-track" }
  | { kind: "behind" | "ahead"; days: number; weeks: number } // weeks = round(days / 7); the UI shows days under 14
  | { kind: "deadline-passed" };

export interface GoalNumbers {
  current: number;
  progress: number;
  reached: boolean;
  status: Status;
  plan?: number; // deadline only
  per30?: number; // undefined under 7 days of history
  neededPerMonth?: number; // deadline only, not after it, not on it, not once reached
  avgPerMonth?: number; // no deadline: since the start
  forecast?: string | null; // YYYY-MM-DD; null = pace zero or away from the target; undefined = no pace yet or reached
  monthsLeft?: number; // deadline only, not after it
}

/** Within this many days of the plan the user is "on track"; beyond it the status says how far. */
const ON_TRACK_DAYS = 3;
/** Fewer days of history give no pace. */
const MIN_HISTORY_DAYS = 7;
const PACE_WINDOW_DAYS = 30;
const DAYS_PER_MONTH = 30.44;

/** `iso` as a day number; a date the model never stores (a corrupt row) reads as `fallback`. */
const dayOf = (iso: string, fallback: number): number => epochDayOfIso(iso) ?? fallback;

const createdMillis = (c: GoalCheckin): number | undefined => (c.createdAt === undefined ? undefined : Number(c.createdAt.seconds) * 1000 + c.createdAt.nanos / 1e6);

/** Whether `a` outranks `b` for the same date (spec §4.2 read rule, R8a): a row not yet confirmed by the server (no
 * `createdAt`, a pending local one) is the latest; among confirmed rows the later `createdAt`; a tie by id. */
function outranks(a: GoalCheckin, b: GoalCheckin): boolean {
  const ta = createdMillis(a);
  const tb = createdMillis(b);
  if (ta !== tb) return ta === undefined || (tb !== undefined && ta > tb);
  return a.id > b.id;
}

/** The goal's check-in rows as read: per date the row that outranks the others, sorted by date. */
export function readRows(rows: readonly GoalCheckin[]): GoalCheckin[] {
  const byDate = new Map<string, GoalCheckin>();
  for (const r of rows) {
    const prev = byDate.get(r.date);
    if (prev === undefined || outranks(r, prev)) byDate.set(r.date, r);
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** The goal's check-in rows as points: one per date (`readRows`). */
export function readCheckins(rows: readonly GoalCheckin[]): Point[] {
  return readRows(rows).map((r) => ({ date: r.date, value: r.value }));
}

/** The last point's value, else the start. */
export function currentValue(g: Goal, pts: readonly Point[]): number {
  return pts.length === 0 ? g.startValue : pts[pts.length - 1]!.value;
}

/** How far from the start to the target `value` is, clamped to 0..1, in either direction. */
export function progress(g: Goal, value: number): number {
  const span = g.targetValue - g.startValue;
  if (span === 0) return 0;
  return Math.min(1, Math.max(0, (value - g.startValue) / span));
}

/** The user's line as (day, value) pairs: the start counts as a check-in (a check-in on its day replaces it). */
function line(g: Goal, pts: readonly Point[]): { day: number; value: number }[] {
  const startDay = dayOf(g.startDate, 0);
  const out: { day: number; value: number }[] = [];
  if (pts.length === 0 || dayOf(pts[0]!.date, startDay) > startDay) out.push({ day: startDay, value: g.startValue });
  for (const p of pts) out.push({ day: dayOf(p.date, startDay), value: p.value });
  return out;
}

/** The line's value on `day`: linear between two points, flat before the first and after the last. */
function valueAt(l: readonly { day: number; value: number }[], day: number): number {
  const first = l[0]!;
  if (day <= first.day) return first.value;
  const last = l[l.length - 1]!;
  if (day >= last.day) return last.value;
  let lo = 0;
  let hi = l.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (l[mid]!.day <= day) lo = mid;
    else hi = mid;
  }
  const a = l[lo]!;
  const b = l[hi]!;
  return b.day === a.day ? b.value : a.value + ((b.value - a.value) * (day - a.day)) / (b.day - a.day);
}

/** All of a goal's derived numbers on the user's local date `today` (spec §5). */
export function goalNumbers(g: Goal, pts: readonly Point[], today: string): GoalNumbers {
  const current = currentValue(g, pts);
  const prog = progress(g, current);
  const reached = prog >= 1;
  const todayDay = dayOf(today, dayOf(g.startDate, 0));
  const startDay = dayOf(g.startDate, todayDay);
  const hasDeadline = g.deadline !== "";
  const deadlineDay = hasDeadline ? dayOf(g.deadline, startDay) : startDay;
  const toTarget = g.targetValue - g.startValue;
  const out: GoalNumbers = { current, progress: prog, reached, status: { kind: "none" } };

  if (hasDeadline && deadlineDay > startDay) {
    const total = deadlineDay - startDay;
    const planFraction = Math.min(1, Math.max(0, (todayDay - startDay) / total));
    const plan = g.startValue + toTarget * planFraction;
    out.plan = plan;
    if (todayDay > deadlineDay && !reached) out.status = { kind: "deadline-passed" };
    else {
      // Days between the user and the plan along the plan's own rate: positive = behind, toward the target.
      const gap = ((plan - current) / toTarget) * total;
      if (Math.abs(gap) <= ON_TRACK_DAYS) out.status = { kind: "on-track" };
      else {
        const days = Math.round(Math.abs(gap));
        out.status = { kind: gap > 0 ? "behind" : "ahead", days, weeks: Math.round(days / 7) };
      }
    }
    if (todayDay <= deadlineDay) {
      out.monthsLeft = (deadlineDay - todayDay) / DAYS_PER_MONTH;
      if (out.monthsLeft > 0 && !reached) out.neededPerMonth = (g.targetValue - current) / out.monthsLeft;
    }
  }

  const l = line(g, pts);
  const endDay = Math.max(todayDay, l[l.length - 1]!.day);
  const history = endDay - startDay;
  if (history >= MIN_HISTORY_DAYS) {
    const window = Math.min(PACE_WINDOW_DAYS, history);
    // R9: `per30` is the literal change over the last 30 days; with 7-29 days of history, the change since the start.
    const change = valueAt(l, endDay) - valueAt(l, endDay - window);
    const perDay = change / window;
    out.per30 = change;
    if (!reached) {
      const remaining = g.targetValue - current;
      out.forecast = perDay * remaining <= 0 ? null : isoOfEpochDay(todayDay + Math.ceil(remaining / perDay));
    }
  }
  if (!hasDeadline && todayDay > startDay) out.avgPerMonth = ((current - g.startValue) / (todayDay - startDay)) * DAYS_PER_MONTH;
  return out;
}

/** The milestones and the target that moving the value from `from` to `to` passes toward the target, in order of
 * the road. Moving away from the target, or not moving, passes none. */
export function crossed(g: Goal, from: number, to: number): number[] {
  const dir = Math.sign(g.targetValue - g.startValue);
  if (dir === 0) return [];
  const stops = [...g.milestones, g.targetValue].sort((a, b) => dir * (a - b));
  return stops.filter((m) => dir * from < dir * m && dir * m <= dir * to);
}

const MAX_SUGGESTED = 4;
const round2 = (v: number): number => Math.round(v * 100) / 100;

/** Round numbers `{1, 2.5, 5} × 10^k` (as they are, else as a distance from `start`) that fall at a fraction f of the way
 * from `start` to `target` with 0.075 <= f < 0.925, at most four, evenly spread, in the order of the road. */
export function suggestMilestones(start: number, target: number): number[] {
  const span = target - start;
  if (span === 0 || !Number.isFinite(span)) return [];
  const inside = (v: number) => {
    const f = (v - start) / span;
    return f >= 0.075 && f < 0.925;
  };
  // k from max(-1, floor(log10(|span|)) - 1): a goal across zero is not offered 0.1 and 0.5.
  const minK = Math.max(-1, Math.floor(Math.log10(Math.abs(span))) - 1); // values keep two decimals
  const roundNumbers = (): number[] => {
    const out: number[] = [];
    for (let k = minK; k <= 15; k++) for (const m of [1, 2.5, 5]) out.push(round2(m * 10 ** k));
    return out;
  };
  const sign = Math.sign(span);
  let found = [...new Set(roundNumbers())].filter(inside);
  if (found.length === 0) found = [...new Set(roundNumbers().map((d) => round2(start + sign * d)))].filter(inside);
  found.sort((a, b) => sign * (a - b));
  if (found.length <= MAX_SUGGESTED) return found;
  return Array.from({ length: MAX_SUGGESTED }, (_, i) => found[Math.round((i * (found.length - 1)) / (MAX_SUGGESTED - 1))]!);
}

const MINUS = "−";
const SUFFIXES = ["", "k", "M", "B"];

function withSign(negative: boolean, prefix: string, body: string): string {
  return `${negative ? MINUS : ""}${prefix}${body}`;
}

/** A short form for the road, the sidebar and the pill: "23.4k", "$1.2k", "50k", "1.2M", "−3". */
export function formatCompact(v: number, prefix: string, locale: string): string {
  const abs = Math.abs(v);
  let tier = 0;
  // Round at the tier's own precision first, so 999 950 reads "1M" and not "1,000k".
  const digits = (t: number) => (t === 0 ? 2 : 1);
  const rounded = (t: number) => Math.round((abs / 1000 ** t) * 10 ** digits(t)) / 10 ** digits(t);
  while (tier < SUFFIXES.length - 1 && rounded(tier) >= 1000) tier++;
  const n = abs / 1000 ** tier;
  const fmt = new Intl.NumberFormat(locale, { maximumFractionDigits: digits(tier), useGrouping: tier === SUFFIXES.length - 1 });
  const body = fmt.format(n);
  return withSign(v < 0 && rounded(tier) !== 0, prefix, `${body}${SUFFIXES[tier]!}`);
}

/** The full form for the page: "23,400", "$1,234.5" (up to two decimals, trailing zeros trimmed). */
export function formatFull(v: number, prefix: string, locale: string): string {
  const body = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(Math.abs(v));
  return withSign(v < 0 && Math.round(Math.abs(v) * 100) !== 0, prefix, body);
}
