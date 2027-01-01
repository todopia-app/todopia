import { create } from "@bufbuild/protobuf";
import { CheckinSource, EntityKind, GoalCheckinSchema, GoalSchema, ListSchema, Op, TaskSchema, TaskStatus, type Goal, type GoalCheckin, type List, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema, type Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { uuidv7 } from "../core/id";
import type { SyncEngine } from "../sync";
import { liveGoal, outranks, type GoalFields } from "./goal";
import { startDayOf } from "./header-order";
import { orderDropKeys } from "./order";
import { scheduleOf } from "./schedule";
import { isClosed } from "./task";

// Goal and check-in builders and the read rule (goals spec §4, ADR 0069). Builders mirror
// `server/internal/sync/entity/goal.go` (mask paths `title, color, unit, prefix, start_value, start_date, target_value,
// deadline, milestones, sort_key, measure, why, area`) and `goal_checkin.go` (`goal_id` on CREATE only, then `date, value, source`), and leave
// `clientMutId` (and, on a DELETE, `trashBatchId`) empty for the command runner. A check-in is never trashed on its own:
// deleting one is a PURGE (as a link, ADR 0007); it goes to the trash and back with its goal's batch. Reached only through
// lazy chunks, never by the shell (`scripts/check-entry.mjs` `goalStepSources`): the goal commands' step
// (`commands/goal-step.ts`) and the goal page (`features/goals`, `goal-math.ts`), as `list-set.ts` is the list set step's.

/**
 * `v` with at most 2 decimals (spec §5: money, kilograms), rounded half away from zero on the number as written (its
 * shortest decimal form), not on its binary double: 1.2345 → 1.23, 1.005 → 1.01 (the double is 1.00499…), −1.005 → −1.01.
 * A value that is not finite is returned as it is (the commands refuse it).
 */
export function roundValue(v: number): number {
  const a = Math.abs(v);
  // `${a}e2` moves the decimal point in the text, exactly. A double prints in exponent form under 1e-6 (it rounds to 0)
  // and from 1e21 (it has no decimals).
  if (!Number.isFinite(v) || a >= 1e21) return v;
  const r = a < 1e-6 ? 0 : Math.round(Number(`${a}e2`)) / 100;
  return v < 0 && r !== 0 ? -r : r;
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
  ["measure", "measure"],
  ["why", "why"],
  ["area", "area"],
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

/**
 * The open tasks (to do or backlog, live) of list `listId` and of its sublists that take its goal (those without a live
 * goal of their own, down the tree) that setting the list's goal acts on (ADR 0076): with no `goalId`, those without a
 * live goal (a goal set: link them); with one, its steps (the goal cleared or changed: unlink or move them). Done and
 * won't-do tasks stay as they are (they count as the old goal's history), and a note is never a step.
 */
export function listGoalTasks(e: Pick<SyncEngine, "lists" | "goals" | "listsIn" | "tasks">, listId: string, goalId?: string): Task[] {
  const under = new Set<string>();
  const walk = (id: string, depth: number) => {
    under.add(id);
    if (depth >= 10) return;
    for (const c of e.listsIn(id)) if (!c.deletedAt && liveGoal(e, c.goalId) === undefined) walk(c.id, depth + 1);
  };
  walk(listId, 1);
  const out: Task[] = [];
  for (const t of e.tasks.values()) {
    const open = t.status === TaskStatus.TODO || t.status === TaskStatus.BACKLOG;
    const acted = goalId === undefined ? liveGoal(e, t.goalId) === undefined : t.goalId === goalId;
    if (open && !t.deletedAt && under.has(t.listId) && acted) out.push(t);
  }
  return out;
}

/** A list's goal, the default goal of its tasks (ADR 0076); "" clears. */
export function setListGoal(l: List, goalId: string): Mutation {
  return create(MutationSchema, {
    clientMutId: "",
    id: l.id,
    entity: EntityKind.LIST,
    op: Op.UPDATE,
    patch: { case: "list", value: create(ListSchema, { id: l.id, goalId }) },
    mask: { paths: ["goal_id"] },
  });
}

/** Links a task to a goal; "" unlinks. A steps' order key of the goal it leaves goes with it (ADR 0069). */
export function setTaskGoal(t: Task, goalId: string): Mutation {
  const keyed = t.goalSortKey !== "";
  return create(MutationSchema, {
    clientMutId: "",
    id: t.id,
    entity: EntityKind.TASK,
    op: Op.UPDATE,
    patch: { case: "task", value: create(TaskSchema, { id: t.id, goalId }) },
    mask: { paths: keyed ? ["goal_id", "goal_sort_key"] : ["goal_id"] },
  });
}

/** A step's place among its goal's open steps (ADR 0069). */
export function setStepKey(t: Task, key: string): Mutation {
  return create(MutationSchema, {
    clientMutId: "",
    id: t.id,
    entity: EntityKind.TASK,
    op: Op.UPDATE,
    patch: { case: "task", value: create(TaskSchema, { id: t.id, goalSortKey: key }) },
    mask: { paths: ["goal_sort_key"] },
  });
}

/**
 * How much one press of a goal's − or + moves its number: the round number (1, 2, 5 × 10^k) nearest to 1 % of the way (1 km
 * of 100, $50 of $4,200), never below 1 for a goal whose numbers are whole.
 */
export function pressSize(g: Goal, current: number): number {
  const want = Math.abs(g.targetValue - g.startValue) / 100;
  if (!(want > 0) || !Number.isFinite(want)) return 1;
  const k = 10 ** Math.floor(Math.log10(want));
  const size = [1, 2, 5, 10].map((n) => roundValue(n * k)).reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a));
  const isWhole = [g.startValue, g.targetValue, current, ...g.milestones].every(Number.isInteger);
  return Math.max(isWhole ? 1 : 0.01, size);
}

/** The goal's number after one press (`by`: 1 toward the target, −1 back), stopping at the target and at the start. */
export function pressed(g: Goal, current: number, by: 1 | -1): number {
  const dir = Math.sign(g.targetValue - g.startValue) || 1;
  const next = roundValue(current + dir * by * pressSize(g, current));
  const end = by === 1 ? g.targetValue : g.startValue;
  return dir * by * (next - end) > 0 ? end : next;
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The goal's live open steps in their order (goals spec §6.2, ADR 0069): those the user ordered, by `goal_sort_key`;
 * then the never-ordered ones by start day in `zone` (unscheduled last), list order, id.
 */
export function openSteps(tasks: Iterable<Task>, goalId: string, zone: string): Task[] {
  const open: { t: Task; day: number }[] = [];
  for (const t of tasks) {
    if (t.goalId === goalId && t.deletedAt === undefined && !isClosed(t)) open.push({ t, day: startDayOf(scheduleOf(t), zone) ?? Infinity });
  }
  open.sort((a, b) => {
    const ka = a.t.goalSortKey;
    const kb = b.t.goalSortKey;
    if (ka !== "" || kb !== "") return ka === "" ? 1 : kb === "" ? -1 : cmp(ka, kb) || cmp(a.t.id, b.t.id);
    return a.day - b.day || cmp(a.t.sortKey, b.t.sortKey) || cmp(a.t.id, b.t.id);
  });
  return open.map((o) => o.t);
}

/**
 * The keys (task id → key) that put open step `moved` right after open step `after` (`null`: first) among `open` (the
 * goal's open steps in their order, `openSteps`): `model/order` `orderDropKeys`. Null when it is there already, or
 * `moved` or `after` is no open step.
 */
export function stepDropKeys(open: readonly Task[], moved: string, after: string | null): Map<string, string> | null {
  if (!open.some((t) => t.id === moved) || (after !== null && !open.some((t) => t.id === after))) return null;
  return orderDropKeys(
    open.map((t) => ({ id: t.id, key: t.goalSortKey === "" ? undefined : t.goalSortKey })),
    moved,
    after,
  );
}

// The read rule (spec §4.2) lives here, not in `goal-math`: the goal step picks the row it edits by it, and `goal-math`
// (the page's numbers) stays in the lazy `goals` chunk.
/** The goal's check-in rows as read: per date the row that outranks the others, sorted by date. */
export function readRows(rows: readonly GoalCheckin[]): GoalCheckin[] {
  const byDate = new Map<string, GoalCheckin>();
  for (const r of rows) {
    const prev = byDate.get(r.date);
    if (prev === undefined || outranks(r, prev)) byDate.set(r.date, r);
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
