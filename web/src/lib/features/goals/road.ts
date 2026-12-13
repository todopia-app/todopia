import type { Goal } from "../../core/pb/todopia/sync/v1/entities_pb";
import { progress } from "../../model/goal-math";

// The road of the goal page (goals spec §6.2): one fixed winding path in a 1000 × 220 box; the start, the milestones,
// the target, the plan's ring and the user sit along its length by progress (0 the start, 1 the target).

/** The road's path, drawn three times (the bed, the dashed rest, the done part in the goal's colour). */
export const ROAD_D = "M 40 150 C 170 150, 190 60, 330 64 S 520 176, 650 150 S 820 40, 960 58";
export const ROAD_VIEWBOX = "0 0 1000 220";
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

/** Where the plan's ring sits (its progress), or undefined: no plan (no deadline), or within 1.5 % of the user. */
export function planMark(g: Goal, current: number, plan: number | undefined): number | undefined {
  if (plan === undefined) return undefined;
  const at = progress(g, plan);
  return Math.abs(at - progress(g, current)) > PLAN_HIDDEN_WITHIN ? at : undefined;
}
