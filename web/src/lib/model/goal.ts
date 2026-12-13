import type { Goal } from "../core/pb/todopia/sync/v1/entities_pb";
import { compareOrder } from "../core/order";
import type { SyncEngine } from "../sync";
import type { Hue } from "./list";

// A goal's fields and the reads the shell's commands make (goals spec §4, ADR 0069). The builders and the read rule
// are `goal-edit.ts`'s: the lazy goal step's and the goal page's, never the shell's. The engine's `goals` holds live
// goals only.

/** A goal's editable fields (spec §4.1); the bounds are the server's (`planner/goal`) and the dialog's. */
export interface GoalFields {
  title: string;
  color: Hue;
  unit: string;
  prefix: string;
  startValue: number;
  startDate: string;
  targetValue: number;
  deadline: string;
  milestones: number[];
}

/** The live goals in their sidebar order: by sort key, then id. */
export function goalsInOrder(engine: Pick<SyncEngine, "goals">): Goal[] {
  return [...engine.goals.values()].sort(compareOrder);
}

/** The live goal of an id; undefined for "", a trashed or a missing goal (a dangling link reads as none). */
export function liveGoal(engine: Pick<SyncEngine, "goals">, id: string | undefined): Goal | undefined {
  return id ? engine.goals.get(id) : undefined;
}

/** A live check-in of a live goal: its goal and date (a check-in's day); undefined otherwise. */
export function checkinDay(engine: Pick<SyncEngine, "goals" | "checkins">, id: string): { goalId: string; date: string } | undefined {
  const c = engine.checkins.get(id);
  return c === undefined || c.deletedAt || liveGoal(engine, c.goalId) === undefined ? undefined : { goalId: c.goalId, date: c.date };
}
