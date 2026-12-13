import { create } from "@bufbuild/protobuf";
import { CheckinSource, EntityKind, GoalCheckinSchema, GoalSchema, Op, TaskSchema, type Goal, type GoalCheckin, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema, type Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { uuidv7 } from "../core/id";
import { compareOrder } from "../core/order";
import type { SyncEngine } from "../sync";
import type { Hue } from "./list";

// Goal and check-in builders and reads (goals spec §4, ADR 0069). Builders mirror `server/internal/sync/entity/goal.go`
// (mask paths `title, color, unit, prefix, start_value, start_date, target_value, deadline, milestones, sort_key`) and
// `goal_checkin.go` (`goal_id` on CREATE only, then `date, value, source`), and leave `clientMutId` (and, on a DELETE,
// `trashBatchId`) empty for the command runner. A check-in is never trashed on its own: deleting one is a PURGE (as a
// link, ADR 0007); it goes to the trash and back with its goal's batch. The engine's `goals` holds live goals only.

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

type GoalPatch = Partial<GoalFields> & { sortKey?: string };

/** Each field's mask path, in the order a mask lists them. */
const PATHS: readonly (readonly [keyof GoalPatch, string])[] = [
  ["title", "title"],
  ["color", "color"],
  ["unit", "unit"],
  ["prefix", "prefix"],
  ["startValue", "start_value"],
  ["startDate", "start_date"],
  ["targetValue", "target_value"],
  ["deadline", "deadline"],
  ["milestones", "milestones"],
  ["sortKey", "sort_key"],
];

/** The patch value and mask of the goal fields `p` gives (a milestones array is copied: the caller's stays its own). */
function goalPatch(id: string, p: GoalPatch): { value: Goal; paths: string[] } {
  const init: Record<string, unknown> = { id };
  const paths: string[] = [];
  for (const [k, path] of PATHS) {
    const v = p[k];
    if (v === undefined) continue;
    init[k] = Array.isArray(v) ? [...v] : v;
    paths.push(path);
  }
  return { value: create(GoalSchema, init as Omit<Partial<Goal>, "$typeName" | "$unknown">), paths };
}

/** `id` is optional so a command can create a goal and act on it in one step (pin it, link a task). */
export function createGoal(o: GoalFields & { id?: string; sortKey: string }): Mutation {
  const id = o.id ?? uuidv7();
  const { value, paths } = goalPatch(id, o);
  return create(MutationSchema, { clientMutId: "", id, entity: EntityKind.GOAL, op: Op.CREATE, patch: { case: "goal", value }, mask: { paths } });
}

/** An UPDATE masking exactly the fields given. */
export function updateGoal(g: Goal, fields: GoalPatch): Mutation {
  const { value, paths } = goalPatch(g.id, fields);
  return create(MutationSchema, { clientMutId: "", id: g.id, entity: EntityKind.GOAL, op: Op.UPDATE, patch: { case: "goal", value }, mask: { paths } });
}

/** Soft delete (trash, with its check-ins on the server). `trashBatchId` stays "": the runner fills it with a fresh uuidv7. */
export function trashGoal(g: Goal): Mutation {
  return create(MutationSchema, { clientMutId: "", id: g.id, entity: EntityKind.GOAL, op: Op.DELETE, trashBatchId: "" });
}

/** A check-in logged by hand. `id` is optional so a test or a command can name it. */
export function createCheckin(o: { id?: string; goalId: string; date: string; value: number }): Mutation {
  const id = o.id ?? uuidv7();
  const value = create(GoalCheckinSchema, { id, goalId: o.goalId, date: o.date, value: o.value, source: CheckinSource.MANUAL });
  return create(MutationSchema, {
    clientMutId: "",
    id,
    entity: EntityKind.GOAL_CHECKIN,
    op: Op.CREATE,
    patch: { case: "goalCheckin", value },
    mask: { paths: ["goal_id", "date", "value", "source"] },
  });
}

/** A new value for a logged day; `goal_id` is create-only, never masked. */
export function updateCheckin(c: GoalCheckin, value: number): Mutation {
  return create(MutationSchema, {
    clientMutId: "",
    id: c.id,
    entity: EntityKind.GOAL_CHECKIN,
    op: Op.UPDATE,
    patch: { case: "goalCheckin", value: create(GoalCheckinSchema, { id: c.id, value }) },
    mask: { paths: ["value"] },
  });
}

/** A hard delete of one check-in (never the trash); undo re-creates it with the same id and values. */
export function purgeCheckin(c: GoalCheckin): Mutation {
  return create(MutationSchema, { clientMutId: "", id: c.id, entity: EntityKind.GOAL_CHECKIN, op: Op.PURGE });
}

/** Links a task to a goal; "" unlinks. */
export function setTaskGoal(t: Task, goalId: string): Mutation {
  return create(MutationSchema, {
    clientMutId: "",
    id: t.id,
    entity: EntityKind.TASK,
    op: Op.UPDATE,
    patch: { case: "task", value: create(TaskSchema, { id: t.id, goalId }) },
    mask: { paths: ["goal_id"] },
  });
}

/** The live goals in their sidebar order: by sort key, then id. */
export function goalsInOrder(engine: Pick<SyncEngine, "goals">): Goal[] {
  return [...engine.goals.values()].sort(compareOrder);
}

/** The live goal of an id; undefined for "", a trashed or a missing goal (a dangling link reads as none). */
export function liveGoal(engine: Pick<SyncEngine, "goals">, id: string | undefined): Goal | undefined {
  return id ? engine.goals.get(id) : undefined;
}

// The read rule (spec §4.2) lives here, not in `goal-math`: the shell's commands read it, and `goal-math` (the page's
// numbers) stays in the lazy `goals` chunk.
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
