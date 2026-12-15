import type { Goal } from "../../core/pb/todopia/sync/v1/entities_pb";
import { progress } from "../../model/goal-math";

// The road of the goal page (goals spec §6.2), pure: where the start, the milestones, the target, the plan's ring and the
// user sit along the trail by progress (0 the start, 1 the target), and the goal's value on a day (a done step's place).

/** The plan's ring hides within this share of the road of the user (it would sit on the mascot). */
const PLAN_HIDDEN_WITHIN = 0.015;

/** The point at fraction `f` (clamped to 0..1) of `path`'s length. */
export function roadPoint(path: Pick<SVGPathElement, "getTotalLength" | "getPointAtLength">, f: number): { x: number; y: number } {
  const t = Number.isNaN(f) ? 0 : Math.min(1, Math.max(0, f));
  const p = path.getPointAtLength(path.getTotalLength() * t);
  return { x: p.x, y: p.y };
}

/** A milestone or the target on the road: `at` its progress, `passed` once `value` is at or past it. */
export interface RoadStop {
  value: number;
  at: number;
  passed: boolean;
  finish: boolean;
}

/** The goal's milestones and its target in road order (toward the target), as of `value`. */
export function roadStops(g: Goal, value: number): RoadStop[] {
  const now = progress(g, value);
  const stops = [...g.milestones.map((m) => ({ value: m, finish: false })), { value: g.targetValue, finish: true }];
  return stops
    .map((s) => {
      const at = progress(g, s.value);
      return { ...s, at, passed: now >= at };
    })
    .sort((a, b) => a.at - b.at);
}

/**
 * The goal's value as of day `iso` (`YYYY-MM-DD`): its latest check-in on or before that day, else its start value
 * (where the road puts a step done that day). The rows need not be sorted.
 */
export function valueOnDay(g: Pick<Goal, "startValue">, rows: readonly { date: string; value: number }[], iso: string): number {
  let best: { date: string; value: number } | undefined;
  for (const r of rows) if (r.date <= iso && (best === undefined || r.date >= best.date)) best = r;
  return best?.value ?? g.startValue;
}

/** Where the plan's ring sits (its progress), or undefined: no plan (no deadline), or within 1.5 % of the user. */
export function planMark(g: Goal, current: number, plan: number | undefined): number | undefined {
  if (plan === undefined) return undefined;
  const at = progress(g, plan);
  return Math.abs(at - progress(g, current)) > PLAN_HIDDEN_WITHIN ? at : undefined;
}
