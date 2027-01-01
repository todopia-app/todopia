import { uuidv7 } from "../../core/id";
import { t as tr, tn, tk } from "../../core/i18n"; // `t` names a task throughout this file
import { create as createMessage } from "@bufbuild/protobuf";
import { CoverSource, Op, RepeatMode, TaskCoverSchema, TaskStatus, type Task } from "../../core/pb/todopia/sync/v1/entities_pb";
import { dateOfEpochDay, deviceZone, epochDayOf as epochDayOfDate, epochDayOfIso, formatDay, instantOfMs, isoOfEpochDay, localDay, wallClock } from "../../core/time";
import { loadUuid5 } from "../../core/uuid5-chunk";
import { coversEqual, listCoverOf, shownCover } from "../../model/cover";
import { END_INDEX } from "../../model/drop";
import { fromBacklog, isScheduled, toBacklog } from "../../model/backlog";
import { groupAt, headerDropKeys, headerPlacer, setHeaderKey, startDayOf, type HeaderClock } from "../../model/header-order";
import { keyForDrop } from "../../model/order";
import { parseRule, repeatLabel } from "../../model/recurrence";
import { reminderDefaults, type ReminderDefaults } from "../../model/reminders";
import {
  closeOccurrence,
  currentOccurrence,
  detachOccurrence,
  isOccurrence,
  occurrenceDayIn,
  occurrenceSchedule,
  repeatPresets,
  seriesOf,
  seriesToday,
  setRepeat,
  skipOccurrence,
} from "../../model/repeat";
import { preset, sameSchedule, scheduleCtx, scheduleOf, setSchedule, shiftSchedule, validSchedule, wallOf, type Schedule } from "../../model/schedule";
import { isBySteps, listGoal, liveGoal, stampedGoal } from "../../model/goal";
import { leaveGoal, viaGoalStep } from "./goal";
import { preferences, type DeleteKeyChoice } from "../../model/settings";
import { subtasksKey } from "../../model/sidebar-view";
import { subtaskRows } from "../../model/subtask-list";
import { axisOf, hiddenWhole, isIdentity } from "../../model/time-axis";
import { hiddenInSidebar, placeable as placeableIn, priorityKey, shownOpen, tagGroupKey, underNote, type AddTarget } from "../../model/sidebar";
import { project, type TaskRepo } from "../../model/projection";
import { closeTree, reopenChain, reopenUnder, reopenUnderTask, subtreeListMoves, subtreeTrash, topmost, treeOrder } from "../../model/subtasks";
import { addTag as linkTag } from "../../model/task-tag";
import {
  canNest,
  cleanTitle,
  createTask,
  endSortKey,
  startSortKey,
  fitsDescription,
  isClosed,
  isNote,
  isOpenTask,
  isWontDo,
  moveTask,
  renameTask,
  setCover,
  setDescription,
  setPriority,
  setReminders,
  siblingsOf,
  taskDepth,
  trashTask,
  linkGoal,
  type ClosedStatus,
  type Priority,
} from "../../model/task";
import type { Mutation } from "../../sync";
import { loadConvert, loadedConvert } from "../convert-chunk";
import { loadDuplicate, loadedDuplicate } from "../duplicate-chunk";
import { loadedRareSteps, loadRareSteps } from "../rare-steps-chunk";
import type { CopiedRoot } from "../duplicate-step";
import type { Command, CommandArgs, CommandContext, CommandResult, CopyItem, EffectOutcome, SelectionItem, Subject, SubjectSet } from "../types";
import { expandAncestors } from "./app";
import { retagMutations } from "./tag";

// Task commands (spec M1c §2.4). Data commands only describe mutations; the runner applies them.

/** The live (not trashed) list, if any. */
function liveList(ctx: CommandContext, id: string) {
  const l = ctx.engine.lists.get(id);
  return l !== undefined && !l.deletedAt ? l : undefined;
}

/** The live (not trashed) task, if any. */
function liveTask(ctx: CommandContext, id: string): Task | undefined {
  const t = ctx.engine.tasks.get(id);
  return t !== undefined && !t.deletedAt ? t : undefined;
}

/** `{id}`, plus `occurrence` only when there is one (so a key's arguments shallow-equal a palette variant's). */
const subjectOf = (id: string, occurrence: string | undefined): Subject => (occurrence === undefined ? { id } : { id, occurrence });

/** A selection or an editor target while its task is live, its occurrence kept only while it is one (A21). */
function liveTarget(ctx: CommandContext, s: Subject | null): Subject | undefined {
  const t = s === null ? undefined : liveTask(ctx, s.id);
  if (s === null || t === undefined) return undefined;
  return subjectOf(t.id, s.occurrence !== undefined && isOccurrence(t, s.occurrence) ? s.occurrence : undefined);
}

/**
 * The task a key or a palette row acts on (ADR 0015, M4c spec §4.4): the selection while its task
 * is live, else the open editor's task while it is live (ADR 0013's source before M4c); with the
 * occurrence either names (M5b).
 */
function subject(ctx: CommandContext): Subject | undefined {
  return liveTarget(ctx, ctx.ui.selection()) ?? liveTarget(ctx, ctx.ui.editor());
}

/** Whether the selection is a multi-set (≥ 2 items, ADR 0023). */
const multiSet = (ctx: CommandContext) => (ctx.ui.selection()?.items.length ?? 0) >= 2;

/**
 * The subject of a single-only command (multi-selection D2): `subject(ctx)` unless a multi-set
 * exists — Open, Rename, Indent, Move up / down… never guess which member they mean.
 */
function sole(ctx: CommandContext): Subject | undefined {
  return multiSet(ctx) ? undefined : subject(ctx);
}

/** An identity (`id` + `occurrence`, ADR 0023) as one string, a `Set` key. */
const identity = (s: Subject) => `${s.id}\u0000${s.occurrence ?? ""}`;

/**
 * The subjects of a set-capable command (spec §4.3): every live item of a multi-set (each as
 * `liveTarget` reads it, once per identity, in selection order), else `[subject]` (or none).
 */
function subjects(ctx: CommandContext): Subject[] {
  const sel = ctx.ui.selection();
  if (sel === null || sel.items.length < 2) {
    const s = subject(ctx);
    return s === undefined ? [] : [s];
  }
  const seen = new Set<string>();
  const out: Subject[] = [];
  for (const item of sel.items) {
    const s = liveTarget(ctx, item);
    if (s === undefined || seen.has(identity(s))) continue;
    seen.add(identity(s));
    out.push(s);
  }
  return out;
}

/** The items of a set form, or the single form as a set of one. */
function itemsOf(a: Subject | SubjectSet): readonly Subject[] {
  return "items" in a ? a.items : [a];
}

/** Whether `a` is a set form (its wording counts: "Complete 2 tasks"); the single form keeps today's. */
const isSet = (a: object): a is SubjectSet => "items" in a;

/**
 * The argument of a set-capable command for the subjects (spec §4.3): `{items}` with ≥ 2, the single
 * form with one (`{id}` alone for a series-level command, `series`), none without.
 */
function subjectArgs(ctx: CommandContext, series: boolean): SubjectSet | Subject | undefined {
  const s = subjects(ctx);
  if (s.length >= 2) return { items: s };
  return s.length === 0 ? undefined : series ? { id: s[0]!.id } : s[0];
}

/** `variants` of an occurrence-acting set-capable command (complete, delete). */
const forSubjects = (ctx: CommandContext): (SubjectSet | Subject)[] => {
  const a = subjectArgs(ctx, false);
  return a === undefined ? [] : [a];
};

/** `variants` of a series-level set-capable command (backlog, pick list): `{id}` for one item. */
const forSeries = (ctx: CommandContext): (SubjectSet | { id: string })[] => {
  const a = subjectArgs(ctx, true);
  return a === undefined ? [] : [a];
};

/** A key binding's `args` of a set-capable command: the subjects' argument plus `extra`; none, the key is not handled. */
function onSubjects<E extends object = object>(extra?: E, o: { series?: boolean } = {}): (ctx: CommandContext) => ((SubjectSet | Subject) & E) | undefined {
  return (ctx) => {
    const a = subjectArgs(ctx, o.series ?? false);
    return a === undefined ? undefined : ({ ...a, ...extra } as (SubjectSet | Subject) & E);
  };
}

/** `variants` of a single-only command whose only argument is the subject's id. */
export const forSubject = (ctx: CommandContext): { id: string }[] => {
  const s = sole(ctx);
  return s === undefined ? [] : [{ id: s.id }];
};

/** `variants` of a single-only command that takes the subject's id and occurrence (M5b A13). */
const forOccurrence = (ctx: CommandContext): Subject[] => {
  const s = sole(ctx);
  return s === undefined ? [] : [s];
};

/** A single-only key binding's `args`: the subject's id plus `extra`; no subject (or a multi-set), the key is not handled. */
function onSubject<E extends object = object>(extra?: E): (ctx: CommandContext) => ({ id: string } & E) | undefined {
  return (ctx) => {
    const s = sole(ctx);
    return s === undefined ? undefined : ({ id: s.id, ...extra } as { id: string } & E);
  };
}

/** `onSubject` for a command that takes the occurrence too: a key on a calendar item acts on that occurrence (M5b). */
function onOccurrence<E extends object = object>(extra?: E): (ctx: CommandContext) => (Subject & E) | undefined {
  return (ctx) => {
    const s = sole(ctx);
    return s === undefined ? undefined : ({ ...s, ...extra } as Subject & E);
  };
}

/** The live task when `a.occurrence`, if given, is one of its occurrences now (a stale one is unavailable, A12). */
function liveSubject(ctx: CommandContext, a: Subject): Task | undefined {
  const t = liveTask(ctx, a.id);
  return t !== undefined && (a.occurrence === undefined || isOccurrence(t, a.occurrence)) ? t : undefined;
}

/** A set item as an occurrence-acting command reads it: the live task and, for a series, the occurrence it acts on. */
type OccurrenceItem = { t: Task; occurrence?: string };

/**
 * R4, occurrence-acting set forms (complete, delete, shift, presets, schedule): each live item with its
 * occurrence — a series item without one acts at its current occurrence, a stale one is left out (as
 * the single form is unavailable) — once per identity (the first wins), in order; `src` is the item as given.
 */
function occurrenceItems<S extends Subject>(ctx: CommandContext, items: readonly S[]): (OccurrenceItem & { src: S })[] {
  const seen = new Set<string>();
  const out: (OccurrenceItem & { src: S })[] = [];
  for (const a of items) {
    const t = liveSubject(ctx, a);
    if (t === undefined) continue;
    const occurrence = a.occurrence ?? currentOccurrence(t);
    const item = occurrence === undefined ? { t, src: a } : { t, occurrence, src: a };
    if (seen.has(identity({ id: t.id, occurrence }))) continue;
    seen.add(identity({ id: t.id, occurrence }));
    out.push(item);
  }
  return out;
}

/** R4, series-level set forms (priority, backlog, move, pick list): each live item's task — an occurrence stands for its series (D18) — once per id, in order. */
function seriesItems(ctx: CommandContext, items: readonly Subject[]): Task[] {
  const seen = new Set<string>();
  const out: Task[] = [];
  for (const a of items) {
    const t = liveTask(ctx, a.id);
    if (t === undefined || seen.has(t.id)) continue;
    seen.add(t.id);
    out.push(t);
  }
  return out;
}

/**
 * The items without an ancestor among the covering items (D4: a subtree action covers the selected
 * descendants). `covers` says whether an item's action takes its subtree along (task review I1): a
 * series acting at an occurrence does not (a copy and an exdate or advance, a skip, an end of the
 * rule leave its subtasks as they are), so a selected subtask under it acts by its own rules.
 */
function topmostOf<I extends { t: Task }>(ctx: CommandContext, items: readonly I[], covers: (i: I) => boolean = () => true): I[] {
  const kept = new Set(topmost(ctx.engine, items.map((i) => i.t.id), new Set(items.filter(covers).map((i) => i.t.id))));
  return items.filter((i) => kept.has(i.t.id));
}

/**
 * The items per task, in the order each task first appears, a series' occurrences latest first (R4,
 * as built): its virtual occurrences take their exdates before the current one advances past them,
 * so one series' items compose on the projection into what each would do alone.
 */
function perTask<I extends OccurrenceItem>(items: readonly I[]): I[][] {
  const groups = new Map<string, I[]>();
  for (const i of items) {
    const g = groups.get(i.t.id);
    if (g === undefined) groups.set(i.t.id, [i]);
    else g.push(i);
  }
  return [...groups.values()].map((g) => (g.length < 2 ? g : [...g].sort((x, y) => (x.occurrence! < y.occurrence! ? 1 : -1))));
}

type Follow = { from: Subject; to: Subject };

/**
 * Whether a selected item names the occurrence `date` of `t` (A21): that occurrence, or (no occurrence)
 * the calendar's item of its current one, e.g. a completion-mode series' card. A sidebar row is the
 * series: it never does — unless `rows`, which R4 read as that occurrence (a schedule set form: the
 * next press of a held key moves the copy, D15).
 */
const namesOccurrence = (i: SelectionItem | null, t: Task, date: string, rows = false): boolean =>
  i?.id === t.id && (i.occurrence !== undefined ? i.occurrence === date : (rows || i.surface === "calendar") && date === currentOccurrence(t));

/** A21 per item (ADR 0023): each selected item naming the occurrence `date` of `t` (`namesOccurrence`) moves to `to`. */
const followsOf = (ctx: CommandContext, t: Task, date: string, to: Subject, rows = false): Follow[] =>
  (ctx.ui.selection()?.items ?? []).filter((i) => namesOccurrence(i, t, date, rows)).map((i) => ({ from: subjectOf(i.id, i.occurrence), to }));

/** The selection follows the step's moves: a multi-set by `follow`, a single selection by `select` as before (A21). */
function follow(ctx: CommandContext, moves: readonly Follow[]): void {
  if (moves.length === 0) return;
  if (multiSet(ctx)) ctx.ui.follow(moves);
  else ctx.ui.select(moves[0]!.to);
}

/** The user's default reminders (M5c A3, O3): what a create or a first date writes, and A2's conversion on a kind change. */
const defaultsOf = (ctx: CommandContext): ReminderDefaults => reminderDefaults(ctx.engine, ctx.account.account?.userId);

/** A series' "today" for its steps (A9): the device's date for an all-day series, the date in `tz` for a timed one. */
/** Whether the task is a step of a goal that counts its steps (ADR 0100). */
const isCountedGoal = (ctx: CommandContext, t: Task): boolean => {
  const g = liveGoal(ctx.engine, t.goalId);
  return g !== undefined && isBySteps(g);
};

const seriesDay = (ctx: CommandContext, t: Task) => seriesToday(t, ctx.now().getTime(), deviceZone());

/** The device's date, `YYYY-MM-DD` (A8: a repeat on an undated task dates it today). */
const deviceToday = (ctx: CommandContext) => isoOfEpochDay(wallClock(ctx.now().getTime(), deviceZone()).day);

/** An occurrence date already checked by `isOccurrence`. */
const epochDayOf = (iso: string) => epochDayOfIso(iso)!;

/** "Mon 23 Nov" for the occurrence of series `t` on `day`, on the device's clock (a timed one's start there, M6). */
const chip = (t: Task, day: number) => {
  const s = seriesOf(t);
  return formatDay(dateOfEpochDay(s === undefined ? day : occurrenceDayIn(s, day, deviceZone())), "chip");
};

const UNDO = { label: tr("Undo"), command: "app.undo" } as const;


/** Whether the step creates the task `id` (a copy: the last occurrence has none, A14 / A16). */
const creates = (mutations: readonly { op: Op; id: string }[], id: string) => mutations.some((m) => m.op === Op.CREATE && m.id === id);

/**
 * A14: the occurrence `date` of `t` detached into a to-do copy at `schedule` (default its own) with a
 * fresh id; `holder` is the task that holds the occurrence afterwards: the copy, or `t` itself at the
 * last occurrence (which takes the change and drops its repeat).
 */
function detachStep(ctx: CommandContext, t: Task, date: string | undefined, schedule?: Schedule, headerSortKey?: string) {
  const copyId = uuidv7();
  const mutations = detachOccurrence(ctx.engine, t, { date, copyId, schedule, today: seriesDay(ctx, t), defaults: defaultsOf(ctx), headerSortKey });
  return mutations === null ? null : { mutations, holder: creates(mutations, copyId) ? copyId : t.id };
}

/** The occurrence's schedule after `change` (A14: a gesture, a key move, a preset), when it is a valid, different date. */
function occurrenceChange(
  ctx: CommandContext,
  a: { id: string; occurrence: string },
  change: (current: Schedule) => Schedule | null,
): { t: Task; next: Schedule } | undefined {
  const t = liveSubject(ctx, a);
  const s = t === undefined ? undefined : seriesOf(t);
  if (t === undefined || s === undefined) return undefined;
  const current = occurrenceSchedule(s, epochDayOf(a.occurrence));
  const next = change(current);
  return next !== null && next.kind !== "none" && validSchedule(next) && !sameSchedule(current, next) ? { t, next } : undefined;
}

/** The step of a detach by a schedule change (no coalescing: each its own step, A14); the selection follows to the holder (A21). */
function detachTo(ctx: CommandContext, c: { t: Task; next: Schedule }, date: string): CommandResult {
  const d = detachStep(ctx, c.t, date, c.next);
  if (d === null) return null;
  if (namesOccurrence(ctx.ui.selection(), c.t, date)) ctx.ui.select({ id: d.holder });
  return { kind: "data", mutations: d.mutations };
}

/** The live (not trashed) tag, if any. */
function liveTag(ctx: CommandContext, id: string) {
  const t = ctx.engine.tags.get(id);
  return t !== undefined && !t.deletedAt ? t : undefined;
}

/**
 * Where `c` creates (M4b spec §8.4), by grouping: List mode the target list while it is live, else
 * the Inbox; Priority mode the target priority; Tag mode the target tag while it is live, else "No tags".
 */
function targetGroup(ctx: CommandContext): AddTarget | undefined {
  if (ctx.view.groupBy === "priority") return { by: "priority", priority: ctx.view.targetPriority };
  if (ctx.view.groupBy === "tag") {
    const id = ctx.view.targetTagId;
    return { by: "tag", tagId: id !== null && liveTag(ctx, id) !== undefined ? id : null };
  }
  const target = ctx.view.targetListId;
  if (target !== undefined && liveList(ctx, target)) return { by: "list", listId: target };
  const inbox = ctx.inboxId();
  return inbox === undefined ? undefined : { by: "list", listId: inbox };
}

/** Opens the group: a list and its ancestors, or the priority or tag group. */
function expandGroup(ctx: CommandContext, g: AddTarget): void {
  if (g.by === "list") {
    expandAncestors(ctx, g.listId);
    ctx.view.expand(g.listId);
  } else {
    ctx.view.expand(g.by === "priority" ? priorityKey(g.priority) : tagGroupKey(g.tagId));
  }
}

export const newTask: Command<"task.new"> = {
  id: "task.new",
  input: true,
  title: tr("New task"),
  shortcut: "c",
  // No arguments (the palette, `c`): the target group; the sidebar opens its draft and focuses it.
  when: (ctx) => ctx.ui.route().name === "home" && ctx.inboxId() !== undefined,
  run: (ctx, a) => {
    const group = a?.group ?? targetGroup(ctx);
    if (group === undefined) return null;
    if (ctx.ui.layout().narrow) ctx.ui.showPane("lists");
    expandGroup(ctx, group);
    // `top` (UX polish 4, a list row's "+"): the draft at the top of the list, creating there.
    ctx.ui.focus(a?.top ? { kind: "newTask", group, top: true } : { kind: "newTask", group });
    return { kind: "effect" };
  },
};

const MAX_DEPTH = 10;

/**
 * "Add subtask" (add-subtask spec 2026-11-20): the sidebar's inline subtask draft at the end of the
 * task's subtasks, the task (the argument, else the selection's sole task) and its path expanded first.
 * A task selected anywhere but in the sidebar (a calendar card or bar, the open editor's) gets its new row in the
 * editor instead, at that occurrence (the subtask is the series'), and the sidebar stays as it is.
 * An effect, as `task.new`. Not on a closed task (done or won't do), nor below the depth limit.
 */
function subtaskParent(ctx: CommandContext, a: { id: string } | void): Task | undefined {
  const id = a?.id ?? sole(ctx)?.id;
  const t = id === undefined ? undefined : liveTask(ctx, id);
  return t !== undefined && !isClosed(t) && taskDepth(ctx.engine, t.id) < MAX_DEPTH ? t : undefined;
}

export const newSubtask: Command<"task.newSubtask"> = {
  id: "task.newSubtask",
  input: true,
  title: tr("Add subtask"),
  when: (ctx, a) => ctx.ui.route().name === "home" && subtaskParent(ctx, a) !== undefined,
  run: (ctx, a) => {
    const t = subtaskParent(ctx, a);
    if (t === undefined) return null;
    const s = ctx.ui.selection();
    if (s?.id === t.id && s.surface !== "sidebar") {
      ctx.view.expand(subtasksKey(t.id));
      // The open editor keeps its size, as for `task.pickCover`.
      const mode = ctx.ui.layout().narrow ? "full" : (ctx.ui.editor()?.mode ?? "compact");
      ctx.ui.openEditor({ ...subjectOf(t.id, s.occurrence), mode, subtask: true });
      return { kind: "effect" };
    }
    if (ctx.ui.layout().narrow) ctx.ui.showPane("lists");
    expandAncestors(ctx, t.listId);
    ctx.view.expand(t.listId);
    // `seen` guards against a cycle in corrupt data.
    const seen = new Set<string>();
    for (let p: Task | undefined = t; p !== undefined && !seen.has(p.id); p = p.parentTaskId ? ctx.engine.tasks.get(p.parentTaskId) : undefined) {
      seen.add(p.id);
      ctx.view.expand(p.id);
    }
    ctx.ui.focus({ kind: "newSubtask", parentId: t.id });
    return { kind: "effect" };
  },
};

/**
 * Where `task.create` puts a task: under `parentId` (that live task's list, no priority; a
 * `listId` or `group` argument is ignored, a subtask's list is its parent's), else the `group`
 * (a list: that live list; a priority group: the Inbox with that priority; a tag group: the Inbox,
 * plus `tagId` when the tag is live), else the `listId` argument
 * (that list, no priority), else in Priority mode the Inbox with the target priority, else the
 * target list if it is live, else the Inbox.
 */
function createTarget(
  ctx: CommandContext,
  a: { listId?: string; parentId?: string; group?: AddTarget },
): { listId: string; priority: Priority; parent?: Task; tagId?: string } | undefined {
  if (a.parentId !== undefined) {
    const parent = liveTask(ctx, a.parentId);
    return parent !== undefined && taskDepth(ctx.engine, parent.id) < MAX_DEPTH
      ? { listId: parent.listId, priority: 0, parent }
      : undefined;
  }
  const inbox = ctx.inboxId();
  const g = a.group;
  if (g !== undefined) {
    if (g.by === "list") return liveList(ctx, g.listId) ? { listId: g.listId, priority: 0 } : undefined;
    if (inbox === undefined) return undefined;
    if (g.by === "priority") return { listId: inbox, priority: g.priority };
    return g.tagId !== null && liveTag(ctx, g.tagId) !== undefined ? { listId: inbox, priority: 0, tagId: g.tagId } : { listId: inbox, priority: 0 };
  }
  if (a.listId !== undefined) return liveList(ctx, a.listId) ? { listId: a.listId, priority: 0 } : undefined;
  if (ctx.view.groupBy === "priority") return inbox === undefined ? undefined : { listId: inbox, priority: ctx.view.targetPriority };
  const target = ctx.view.targetListId;
  if (target !== undefined && liveList(ctx, target)) return { listId: target, priority: 0 };
  return inbox === undefined ? undefined : { listId: inbox, priority: 0 };
}

/**
 * What `task.create` writes besides the task: the target, the parent chain's reopen (a new open
 * subtask under a done parent reopens it, in the same step) and the new task's status: backlog when
 * asked (A16) or under a parent that is, or reopens as, backlog (A9, C2). `undefined` when nothing
 * can be created: no target, an empty title, a taken id, a `goalId` that is not a live goal, or a
 * schedule that is invalid or on a backlog task (a backlog task has no date).
 */
function createPlan(ctx: CommandContext, a: CommandArgs["task.create"]) {
  const target = createTarget(ctx, a);
  const title = cleanTitle(a.title);
  // A client-made `id` (M4c A20) must be new: the store holds every task it knows, trashed or done.
  if (target === undefined || title === "" || (a.id !== undefined && ctx.engine.tasks.has(a.id))) return undefined;
  // A step of a goal (the goal page's "+ Add a step") links to a live goal only.
  if (a.goalId !== undefined && liveGoal(ctx.engine, a.goalId) === undefined) return undefined;
  const up = target.parent ? reopenUnder(ctx.engine, target.parent.id) : undefined;
  const backlog = a.backlog === true || up?.status === TaskStatus.BACKLOG;
  if (a.schedule !== undefined && (backlog || !validSchedule(a.schedule))) return undefined;
  return { target, title, reopen: up?.mutations ?? [], backlog };
}

export const create: Command<"task.create"> = {
  id: "task.create",
  title: tr("Create task"),
  when: (ctx, a) => createPlan(ctx, a) !== undefined,
  run: (ctx, a) => {
    const plan = createPlan(ctx, a);
    if (plan === undefined) return null;
    const { target, title } = plan;
    // The whole index of the siblings (done and trashed rows included), so no key is repeated.
    const { parent } = target;
    const siblings = parent ? ctx.engine.childrenOf(parent.id) : ctx.engine.tasksIn(target.listId);
    const sortKey = a.top ? startSortKey(siblings) : endSortKey(siblings);
    const created = createTask({
      id: a.id,
      listId: target.listId,
      title,
      sortKey,
      priority: target.priority,
      parentTaskId: parent?.id,
      schedule: a.schedule,
      status: plan.backlog ? TaskStatus.BACKLOG : undefined,
      // A step of its list's goal unless given one (ADR 0076); a subtask's list is its parent's.
      goalId: a.goalId ?? (listGoal(ctx.engine, target.listId) || undefined),
      // O3: the default of the schedule's kind (`createTask` writes it only with a schedule).
      ...(a.schedule !== undefined && a.schedule.kind !== "none" ? { reminders: defaultsOf(ctx)[a.schedule.kind] } : {}),
    });
    return {
      kind: "data",
      mutations: [created, ...(target.tagId !== undefined ? [linkTag(created.id, target.tagId)] : []), ...plan.reopen],
    };
  },
};

export const startRename: Command<"task.startRename"> = {
  id: "task.startRename",
  input: true,
  title: tr("Rename"),
  variants: forSubject,
  when: (ctx, a) => liveTask(ctx, a.id) !== undefined,
  run: (ctx, a) => {
    // A task the sidebar hides (scheduled or under a note, the filter on) has no row to rename in: unless the editor
    // is already on it, open the compact editor with its title focused (review finding; an open of a titled task
    // moves no focus since 2026-11-18, so the open asks for it: the calendar's task menu, 2026-11-22).
    const t = liveTask(ctx, a.id)!;
    if (ctx.ui.editor()?.id !== a.id && ((ctx.view.hideScheduled && hiddenInSidebar(ctx.engine, t)) || (hideNotes(ctx) && underNote(ctx.engine, t)))) {
      ctx.ui.openEditor({ id: a.id, mode: "compact", focus: "title" });
      return { kind: "effect" };
    }
    ctx.ui.focus({ kind: "taskTitle", id: a.id });
    return { kind: "effect" };
  },
};

export const rename: Command<"task.rename"> = {
  id: "task.rename",
  title: tr("Rename task"),
  when: (ctx, a) => {
    const t = liveTask(ctx, a.id);
    const title = cleanTitle(a.title);
    return t !== undefined && title !== "" && title !== t.title;
  },
  run: (ctx, a) => {
    const t = liveTask(ctx, a.id);
    if (t === undefined) return null;
    return { kind: "data", mutations: [renameTask(t, cleanTitle(a.title))] };
  },
};

/** What `x` does (spec §5.1): complete the open items when any is open, else reopen every closed item; undefined without a live item. */
function donePlan(ctx: CommandContext, a: Subject | SubjectSet): { complete: boolean; items: OccurrenceItem[] } | undefined {
  // A note is never done (notes spec §5.3): a set form acts on its tasks.
  const items = occurrenceItems(ctx, itemsOf(a)).filter((i) => !isNote(i.t));
  if (items.length === 0) return undefined;
  // A won't-do task is closed: `x` reopens it (Won't do 2026-11-22), it never marks it done.
  const open = items.filter((i) => !isClosed(i.t));
  return open.length > 0 ? { complete: true, items: open } : { complete: false, items };
}

/** What `shift+x` does (Won't do 2026-11-22, spec §5.1): mark the items that are not won't do, else reopen every item; undefined without a live item (a note is none). */
function wontDoPlan(ctx: CommandContext, a: Subject | SubjectSet): { mark: boolean; items: OccurrenceItem[] } | undefined {
  const items = occurrenceItems(ctx, itemsOf(a)).filter((i) => !isNote(i.t));
  if (items.length === 0) return undefined;
  const rest = items.filter((i) => !isWontDo(i.t));
  return rest.length > 0 ? { mark: true, items: rest } : { mark: false, items };
}

/**
 * The closing of the items as `status` (done, or won't do) in one step (A16 per item): a task with its
 * subtree (only the topmost, D4), a series' occurrence by a closed copy and the series' advance or the
 * occurrence's exdate (A16), computed on a projection so several occurrences of one series compose. `ids`
 * are what a completion moment celebrates (`task.toggleDone` only; won't do never celebrates), `moves` the
 * selection's follows to the copies (A21), `notice` the single form's (the last series item's).
 */
function closeStep(ctx: CommandContext, items: readonly OccurrenceItem[], status: ClosedStatus) {
  const p = project(ctx.engine);
  const ids: string[] = [];
  const moves: Follow[] = [];
  const wontDo = status === TaskStatus.WONT_DO;
  let notice: string | undefined;
  // An occurrence's advance reopens the series' closed subtasks (A16), so the occurrences go first and a
  // selected subtask's own closing lands after it (a series covers no subtask here, I1).
  const acting = topmostOf(ctx, items, (i) => i.occurrence === undefined);
  const ordered = [...acting.filter((i) => i.occurrence !== undefined), ...acting.filter((i) => i.occurrence === undefined)];
  for (const group of perTask(ordered)) {
    for (const i of group) {
      const t = p.tasks.get(i.t.id)!;
      if (i.occurrence === undefined) {
        ids.push(t.id);
        p.add(closeTree(p, t, status));
        continue;
      }
      const copyId = uuidv7();
      const r = closeOccurrence(p, t, { date: i.occurrence, copyId, today: seriesDay(ctx, t), status, uncounted: isCountedGoal(ctx, t) });
      if (r === null) continue;
      p.add(r.mutations);
      const copied = creates(r.mutations, copyId);
      ids.push(t.id, ...(copied ? [copyId] : []));
      if (copied) moves.push(...followsOf(ctx, i.t, i.occurrence, { id: copyId }));
      // No next and no copy: the last occurrence closed the task itself.
      if (r.next !== undefined) {
        const date = chip(t, r.next);
        notice = wontDo ? tr("Won't do · next {date}", { date }) : tr("Completed · next {date}", { date });
      } else if (copied) notice = wontDo ? tr("Won't do") : tr("Completed");
      else notice = wontDo ? tr("Won't do · the series ended") : tr("Completed · the series ended");
    }
  }
  return { mutations: p.mutations, ids: [...new Set(ids)], moves, notice };
}

/**
 * The reopen of every closed item (done or won't do), each as `reopenChain` reopens it (A9, C6): under a
 * backlog parent as backlog with its day lost, otherwise to-do with its day kept; in the backlog panel (C1)
 * an undated task as backlog, so unchecking a mistaken completion keeps it there. On a projection, so an
 * item a previous one's chain already reopened is left as it is.
 */
function reopenStep(ctx: CommandContext, items: readonly OccurrenceItem[]): readonly Mutation[] {
  const p = project(ctx.engine);
  for (const i of items) {
    const t = p.tasks.get(i.t.id)!;
    if (!isClosed(t)) continue;
    p.add(reopenChain(p, t, { backlog: ctx.ui.panel() === "backlog" && scheduleOf(t).kind === "none" }));
  }
  return p.mutations;
}

export const toggleDone: Command<"task.toggleDone"> = {
  id: "task.toggleDone",
  title: (ctx, a) => {
    if (!isSet(a)) {
      const t = liveTask(ctx, a.id);
      return t !== undefined && isWontDo(t) ? tr("Reopen") : t !== undefined && isClosed(t) ? tr("Mark as not done") : tr("Complete");
    }
    const p = donePlan(ctx, a);
    const n = p?.items.length ?? a.items.length;
    if (p?.complete !== false) return tn(n, "Complete {n} task", "Complete {n} tasks");
    return p.items.every((i) => isWontDo(i.t)) ? tn(n, "Reopen {n} task", "Reopen {n} tasks") : tn(n, "Mark {n} task as not done", "Mark {n} tasks as not done");
  },
  variants: forSubjects,
  keys: [{ shortcut: "x", title: tr("Complete or reopen"), args: onSubjects() }],
  when: (ctx, a) => donePlan(ctx, a) !== undefined,
  run: (ctx, a) => {
    const plan = donePlan(ctx, a);
    if (plan === undefined) return null;
    if (!plan.complete) return { kind: "data", mutations: [...reopenStep(ctx, plan.items)] };
    const step = closeStep(ctx, plan.items, TaskStatus.DONE);
    if (step.mutations.length === 0) return null;
    follow(ctx, step.moves);
    // One completion moment for the set (spec §5.1); the single form's notice only for an occurrence (A22).
    if (isSet(a)) ctx.ui.notify({ message: tn(plan.items.length, "{n} task completed", "{n} tasks completed"), action: UNDO });
    else if (step.notice !== undefined) ctx.ui.notify({ message: step.notice, action: UNDO });
    ctx.ui.completed({ ids: step.ids });
    return { kind: "data", mutations: [...step.mutations] };
  },
};

/**
 * Won't do / Reopen (Won't do 2026-11-22, ADR 0035, spec §5.1–§5.3): the closing as won't do of what
 * `task.toggleDone` completes, an occurrence by a won't-do copy; on a won't-do task, its reopen. It
 * never celebrates: no `UiPorts.completed`, so no sparks, sound, flash or fanfare.
 */
export const toggleWontDo: Command<"task.toggleWontDo"> = {
  id: "task.toggleWontDo",
  title: (ctx, a) => {
    if (!isSet(a)) {
      const t = liveTask(ctx, a.id);
      return t !== undefined && isWontDo(t) ? tr("Reopen") : tr("Won't do");
    }
    const p = wontDoPlan(ctx, a);
    const n = p?.items.length ?? a.items.length;
    return p?.mark === false ? tn(n, "Reopen {n} task", "Reopen {n} tasks") : tn(n, "Mark {n} task won't do", "Mark {n} tasks won't do");
  },
  keywords: tk("won't do, wont, abandon"),
  variants: forSubjects,
  keys: [{ shortcut: "shift+x", title: tr("Won't do or reopen"), args: onSubjects() }],
  when: (ctx, a) => wontDoPlan(ctx, a) !== undefined,
  run: (ctx, a) => {
    const plan = wontDoPlan(ctx, a);
    if (plan === undefined) return null;
    if (!plan.mark) return { kind: "data", mutations: [...reopenStep(ctx, plan.items)] };
    const step = closeStep(ctx, plan.items, TaskStatus.WONT_DO);
    if (step.mutations.length === 0) return null;
    follow(ctx, step.moves);
    if (isSet(a)) ctx.ui.notify({ message: tn(plan.items.length, "{n} task marked won't do", "{n} tasks marked won't do"), action: UNDO });
    else if (step.notice !== undefined) ctx.ui.notify({ message: step.notice, action: UNDO });
    return { kind: "data", mutations: [...step.mutations] };
  },
};

/** An item `task.duplicate` copies (`duplicate-step` `CopyStepItem`): the live task, its occurrence, the copy's schedule and the original's. */
type DuplicateItem = OccurrenceItem & { schedule: Schedule; current: Schedule; from?: string | null };

/**
 * `task.duplicate`'s items (duplicate tasks spec §5.1, plan R3, R4), the topmost only (a copy takes its
 * subtree, D4). The plain forms and a calendar drop read occurrence-acting items (R4: a series item without
 * an occurrence acts at its current one, one per identity, a stale one left out); the copy takes the
 * occurrence's schedule (a one-off, D6) or the task's — a calendar drop the item's own, which leaves out an
 * item without a valid date and one whose copy would land under a backlog parent (F11, as C4 refuses its
 * move). A sidebar drop reads series-level items (an occurrence stands for its series, D18) and is refused
 * whole as its move is: an invalid index, an item that may not nest there (`canNest`), an unknown priority,
 * a gone tag; `unschedule` copies without a date. `copied`: the given items that get a copy, directly or
 * under a copied root; `left`: the others (the calendar's rules); `schedules`: a calendar drop's own
 * schedules of the selected descendants of copied roots. Undefined when nothing can be copied.
 */
function duplicatePlan(
  ctx: CommandContext,
  a: CommandArgs["task.duplicate"],
): { items: DuplicateItem[]; left: number; copied: number; schedules: ReadonlyMap<string, Schedule> } | undefined {
  const given: readonly CopyItem[] = itemsOf(a);
  const to = "to" in a ? a.to : undefined;
  const drop = to?.kind === "calendar" ? undefined : to;
  if (
    drop &&
    !(drop.kind === "task-move"
      ? validPlace(ctx, drop.listId, drop.parentTaskId, drop.index, drop.before)
      : drop.kind === "task-priority"
        ? PRIORITY_TITLES[drop.priority] !== undefined
        : drop.kind === "task-retag" && (drop.to === null || liveTag(ctx, drop.to) !== undefined))
  )
    return undefined;
  const all = drop ? seriesItems(ctx, given).map((t) => ({ t, src: given.find((i) => i.id === t.id)! }) as OccurrenceItem & { src: CopyItem }) : occurrenceItems(ctx, given);
  const ok = all.flatMap((i): DuplicateItem[] => {
    const s = i.occurrence === undefined ? undefined : seriesOf(i.t);
    const current = s === undefined ? scheduleOf(i.t) : occurrenceSchedule(s, epochDayOf(i.occurrence!));
    const schedule: Schedule | undefined = to?.kind === "calendar" ? i.src.schedule : drop?.unschedule ? { kind: "none" } : current;
    if (schedule === undefined || (to?.kind === "calendar" && (schedule.kind === "none" || !validSchedule(schedule) || reopenUnder(ctx.engine, i.t.parentTaskId || null).status === TaskStatus.BACKLOG)))
      return [];
    return [{ t: i.t, ...(i.occurrence === undefined ? {} : { occurrence: i.occurrence }), schedule, current, from: i.src.from }];
  });
  const items = topmostOf(ctx, ok);
  if (items.length === 0 || (drop?.kind === "task-move" && !items.every((i) => canNest(ctx.engine, i.t.id, drop.parentTaskId, drop.listId)))) return undefined;
  // A selected item under a copied root is copied with it (T3 ruling I1): it counts as copied and, in a
  // calendar drop, its copy takes its own schedule (a refused one keeps its original's).
  const roots = new Set(items);
  const free = new Set(topmost(ctx.engine, all.map((i) => i.t.id), new Set(items.map((i) => i.t.id))));
  const copied = items.length + all.filter((i) => !free.has(i.t.id)).length;
  const schedules = new Map(to?.kind === "calendar" ? ok.filter((i) => !roots.has(i)).map((i) => [i.t.id, i.schedule]) : []);
  return { items, left: all.length - copied, copied, schedules };
}

/**
 * R5: each selected item naming a copied original moves to its copy — a series item by `namesOccurrence`
 * (rows read as the current occurrence), any other by its task — and a selected descendant to its own copy.
 */
function duplicateFollows(ctx: CommandContext, roots: readonly CopiedRoot<DuplicateItem>[]): Follow[] {
  const moves: Follow[] = [];
  for (const i of ctx.ui.selection()?.items ?? []) {
    for (const { item, copy, ids } of roots) {
      const to = i.id !== item.t.id ? ids.get(i.id) : item.occurrence === undefined || namesOccurrence(i, item.t, item.occurrence, true) ? copy : undefined;
      if (to === undefined) continue;
      moves.push({ from: subjectOf(i.id, i.occurrence), to: { id: to } });
      break;
    }
  }
  return moves;
}

/** "Duplicate" for one item, "Duplicate 3 tasks" for a set (R6): `task.duplicate`'s title and `task.copy`'s. */
const duplicateTitle = (ctx: CommandContext, a: CommandArgs["task.duplicate"]) => {
  const n = duplicatePlan(ctx, a)?.items.length ?? ("items" in a ? a.items.length : 1);
  return n === 1 ? tr("Duplicate") : tn(n, "Duplicate {n} task", "Duplicate {n} tasks");
};

/**
 * Duplicate (spec §5, ADR 0025). Its plan, titles, `when` and key are the shell's; the copy step is a lazy
 * chunk preloaded at idle (O1 = B, pre-flight F1): the run awaits it (a microtask once loaded), then runs
 * the internal `task.copy` with the same arguments (ADR 0005). A failed load, or a step that throws, writes nothing (F4).
 */
export const duplicate: Command<"task.duplicate"> = {
  id: "task.duplicate",
  title: duplicateTitle,
  keywords: tk("copy, clone, duplicate"),
  variants: forSubjects,
  // No subject: not handled, so the browser keeps its own ⌘D (D9).
  keys: [{ shortcut: "mod+d", title: tr("Duplicate"), args: onSubjects() }],
  when: (ctx, a) => duplicatePlan(ctx, a) !== undefined,
  run: (ctx, a) => ({
    kind: "effect",
    done: (async (): Promise<EffectOutcome> => {
      // A failed load, or a step that throws after it, writes nothing and resolves cancelled: callers (keys,
      // drops) drop the promise, so a rejection would be unhandled.
      try {
        // The copy builds the tags' links: UUIDv5 is a lazy chunk too.
        await Promise.all([loadDuplicate(), loadUuid5()]);
        return ctx.run("task.copy", a) === "ran" ? { ok: true } : { ok: false, error: "cancelled" };
      } catch {
        return { ok: false, error: "cancelled" };
      }
    })(),
  }),
};

/** `task.duplicate`'s data step (internal): unavailable until the copy step's chunk has landed. */
export const copy: Command<"task.copy"> = {
  id: "task.copy",
  title: duplicateTitle,
  internal: true,
  when: (ctx, a) => loadedDuplicate() !== undefined && duplicatePlan(ctx, a) !== undefined,
  run: (ctx, a) => {
    const step = loadedDuplicate();
    const plan = duplicatePlan(ctx, a);
    if (step === undefined || plan === undefined) return null;
    const to = "to" in a ? a.to : undefined;
    const s = step.duplicateStep(ctx.engine, plan.items, {
      defaults: defaultsOf(ctx),
      to,
      clock: clockOf(ctx),
      ...placing(ctx),
      group: "to" in a && a.items.length > 1,
      schedules: plan.schedules,
    });
    follow(ctx, duplicateFollows(ctx, s.roots));
    // The editor and the selection stay one task (M4c A11): an editor on the original moves to its copy (D12).
    const e = ctx.ui.editor();
    const one = s.roots[0]!;
    if (!isSet(a) && e !== null && e.id === one.item.t.id) ctx.ui.openEditor({ id: one.copy, mode: e.mode, focus: false });
    // A copy looks like its original and stands next to it: the notice says it happened (D13); a drop's
    // copy lands under the pointer, so only one that left items out says so (R5, as "4 of 5 moved").
    const skipped = "to" in a && Number.isInteger(a.skipped) && a.skipped! > 0 ? a.skipped! : 0;
    const of = plan.copied + plan.left + skipped;
    if (!to || of > plan.copied)
      ctx.ui.notify({
        message: to
          ? tr("{n} of {total} duplicated", { n: plan.copied, total: of })
          : isSet(a)
            ? tn(s.roots.length, "{n} task duplicated", "{n} tasks duplicated")
            : tr("Task duplicated"),
        action: UNDO,
      });
    return { kind: "data", mutations: [...s.mutations] };
  },
};

/** What `b` does to a task (A14): into the backlog (not closed, not a note, not backlog: true), out (backlog, parent not backlog: false), or nothing. */
function backlogMove(e: TaskRepo, t: Task): boolean | undefined {
  // A note is never a backlog root (notes spec §5.3, §5.4): it travels with its subtree only.
  if (isClosed(t) || isNote(t)) return undefined;
  if (t.status !== TaskStatus.BACKLOG) return true;
  // A backlog subtask of a backlog parent cannot come out alone: its parent moves out first.
  const parent = t.parentTaskId ? e.tasks.get(t.parentTaskId) : undefined;
  return parent?.status === TaskStatus.BACKLOG ? undefined : false;
}

/**
 * `b`'s step (A14, spec §5.1): into the backlog when any item can go in, else out; the topmost items
 * that can go that way, each with its subtree (the schedules cleared on the way in), on a projection.
 * `moved` counts the items whose status the step changes.
 */
function backlogPlan(ctx: CommandContext, a: { id: string } | SubjectSet): { into: boolean; mutations: readonly Mutation[]; moved: number } | undefined {
  const items = seriesItems(ctx, itemsOf(a));
  const into = items.some((t) => backlogMove(ctx.engine, t) === true);
  const going = items.filter((t) => backlogMove(ctx.engine, t) === into);
  if (going.length === 0) return undefined;
  const p = project(ctx.engine);
  for (const { t: base } of topmostOf(ctx, going.map((t) => ({ t })))) {
    const t = p.tasks.get(base.id)!;
    if (backlogMove(p, t) === into) p.add(into ? toBacklog(p, t) : fromBacklog(p, t));
  }
  const moved = items.filter((t) => p.tasks.get(t.id)!.status !== t.status).length;
  return { into, mutations: p.mutations, moved };
}

export const toggleBacklog: Command<"task.toggleBacklog"> = {
  id: "task.toggleBacklog",
  title: (ctx, a) => {
    if (!isSet(a)) return liveTask(ctx, a.id)?.status === TaskStatus.BACKLOG ? tr("Move out of backlog") : tr("Move to backlog");
    const p = backlogPlan(ctx, a);
    const n = p?.moved ?? a.items.length;
    return p?.into === false ? tn(n, "Move {n} task out of backlog", "Move {n} tasks out of backlog") : tn(n, "Move {n} task to backlog", "Move {n} tasks to backlog");
  },
  keywords: tk("backlog, someday, later"),
  variants: forSeries,
  keys: [{ shortcut: "b", title: tr("Move to or out of backlog"), args: onSubjects({}, { series: true }) }],
  when: (ctx, a) => backlogPlan(ctx, a) !== undefined,
  run: (ctx, a) => {
    const p = backlogPlan(ctx, a);
    if (p === undefined || p.mutations.length === 0) return null;
    // The rows leave the view, so a notice.
    const message = isSet(a)
      ? p.into
        ? tn(p.moved, "{n} task moved to backlog", "{n} tasks moved to backlog")
        : tn(p.moved, "{n} task moved out of backlog", "{n} tasks moved out of backlog")
      : p.into
        ? tr("Moved to backlog")
        : tr("Moved out of backlog");
    ctx.ui.notify({ message, action: UNDO });
    return { kind: "data", mutations: [...p.mutations] };
  },
};

/** Convert's tasks (notes spec §5.1): series-level (an occurrence stands for its series), once per id, each one that changes. */
const converting = (ctx: CommandContext, a: { id: string } | SubjectSet, toNote: boolean) => seriesItems(ctx, itemsOf(a)).filter((t) => isNote(t) !== toNote);

/**
 * `task.toNote` (`toNote`) or `task.toTask`: its tasks, titles and `when` are the shell's; the step is the lazy
 * `convert` chunk (`convert-step.ts`, preloaded at idle). Loaded, the run is that data step (one undo step);
 * before, an effect that awaits the chunk and runs the command again (ADR 0005: after a real await, `when`
 * re-checked); a failed load, or a step that throws after it, writes nothing and resolves cancelled (callers
 * drop the promise, so a rejection would be unhandled).
 */
function convertCommand<I extends "task.toNote" | "task.toTask">(id: I, toNote: boolean, keywords: string[]): Command<I> {
  return {
    id,
    title: (ctx, a) => {
      if (!isSet(a)) return toNote ? tr("Convert to note") : tr("Convert to task");
      const n = converting(ctx, a, toNote).length || a.items.length;
      return toNote ? tn(n, "Convert {n} task to a note", "Convert {n} tasks to notes") : tn(n, "Convert {n} note to a task", "Convert {n} notes to tasks");
    },
    keywords,
    variants: forSubjects,
    when: (ctx, a) => converting(ctx, a, toNote).length > 0,
    run: (ctx, a) => {
      const step = loadedConvert();
      if (step !== undefined) return step.convertStep(ctx, a, converting(ctx, a, toNote), toNote);
      return {
        kind: "effect",
        done: loadConvert()
          // Both commands take `{id} | SubjectSet`: `I` only narrows the id.
          .then((): EffectOutcome => (ctx.run(id as "task.toNote", a) === "ran" ? { ok: true } : { ok: false, error: "cancelled" }))
          .catch((): EffectOutcome => ({ ok: false, error: "cancelled" })),
      };
    },
  };
}

export const toNote = convertCommand("task.toNote", true, tk("note, convert"));

export const toTask = convertCommand("task.toTask", false, tk("task, convert, checkbox"));

type DeleteScope = CommandArgs["task.deleteRepeat"]["scope"];

/** The delete question's answers, in order (A18; owner's wording). */
const DELETE_CHOICES: readonly { value: DeleteScope; label: string; danger?: boolean }[] = [
  { value: "this", label: tr("Only this recurrence") },
  { value: "future", label: tr("All future recurrences") },
  { value: "unfinished", label: tr("All unfinished recurrences"), danger: true },
];

/**
 * A task to the trash with its subtree (D4): its DELETE, which the server cascades to the live subtasks; in the live demo,
 * which has no server (ADR 0042), also one DELETE per live subtask, parents first. `e`: the state the step reads.
 */
const trashTree = (ctx: CommandContext, e: Pick<CommandContext["engine"], "childrenOf">, t: Task): Mutation[] =>
  ctx.demo ? [trashTask(t), ...subtreeTrash(e, t.id)] : [trashTask(t)];

/** "Delete task", with the count for a set (R6): `task.delete`'s title and `task.deleteRepeat`'s. */
const deleteTitle = (ctx: CommandContext, a: Subject | SubjectSet) =>
  isSet(a) ? tn(occurrenceItems(ctx, a.items).length || a.items.length, "Delete {n} task", "Delete {n} tasks") : tr("Delete task");

/** The user's delete key (`settings.deleteKey`), read from the row alone: a key press resolves it. */
function deleteKeyOf(ctx: CommandContext): DeleteKeyChoice {
  const userId = ctx.account.account?.userId;
  return userId !== undefined && ctx.engine.settingsOf(userId)?.deleteNeedsMod ? "mod" : "plain";
}

/** A delete key's arguments: the subjects while the user's delete key is `key` (`settings.deleteKey`), else none. */
const onDeleteKey =
  (key: DeleteKeyChoice) =>
  (ctx: CommandContext): Subject | SubjectSet | undefined =>
    deleteKeyOf(ctx) === key ? onSubjects()(ctx) : undefined;

export const remove: Command<"task.delete"> = {
  id: "task.delete",
  input: true,
  title: deleteTitle,
  danger: true,
  variants: forSubjects,
  // The bare Delete / Backspace by default, or with mod (owner 2026-12-11, `settings.deleteKey`); the other pair is not handled.
  keys: [
    { shortcut: "Backspace", title: tr("Delete task"), args: onDeleteKey("plain") },
    { shortcut: "Delete", title: tr("Delete task"), args: onDeleteKey("plain") },
    { shortcut: "mod+Backspace", title: tr("Delete task"), args: onDeleteKey("mod") },
    { shortcut: "mod+Delete", title: tr("Delete task"), args: onDeleteKey("mod") },
  ],
  when: (ctx, a) => occurrenceItems(ctx, itemsOf(a)).length > 0,
  run: (ctx, a) => {
    const items = occurrenceItems(ctx, itemsOf(a));
    if (items.length === 0) return null;
    const repeating = items.filter((i) => i.occurrence !== undefined).length;
    if (repeating === 0) {
      // Nothing to ask: every topmost item to the trash, one undoable step (D4: a subtree goes with its task).
      ctx.ui.notify({ message: isSet(a) ? tn(items.length, "{n} task deleted", "{n} tasks deleted") : tr("Task deleted"), action: UNDO });
      return { kind: "data", mutations: topmostOf(ctx, items).flatMap((i) => trashTree(ctx, ctx.engine, i.t)) };
    }
    // A repeating item asks which occurrences, once for the set (A18, A20, D5); `when` is re-checked by the runner.
    const question = isSet(a)
      ? { title: tn(items.length, "Delete {n} task?", "Delete {n} tasks?"), body: tn(repeating, "{n} of them repeats.", "{n} of them repeat.") }
      : { title: tr("Delete “{title}”?", { title: items[0]!.t.title }), body: tr("This task repeats.") };
    return {
      kind: "effect",
      done: (async (): Promise<EffectOutcome> => {
        // The step is a lazy chunk (preloaded at idle): its load starts with the question, so the answer finds it; a failed load is cancelled.
        const loading = loadRareSteps().then(
          () => true,
          () => false,
        );
        const scope = await ctx.ui.ask({ ...question, choices: DELETE_CHOICES });
        const chosen = DELETE_CHOICES.find((c) => c.value === scope)?.value;
        if (chosen === undefined || !(await loading)) return { ok: false, error: "cancelled" };
        // The step is built after the answer (a projection never lives across an await).
        const out = ctx.run("task.deleteRepeat", isSet(a) ? { items: a.items, scope: chosen } : { ...subjectOf(a.id, a.occurrence), scope: chosen });
        return out === "ran" ? { ok: true } : { ok: false, error: "cancelled" };
      })(),
    };
  },
};

/**
 * C9 (M5b Task 8 review): where a selection on a removed occurrence goes — the series' current card
 * after the step, WITH its occurrence in due mode (as a press on that card would select it, so the
 * guard keeps watching it and `shift+→` detaches rather than moving the series); completion-mode cards
 * carry none, and a series with no current occurrence left is the task.
 */
function seriesItem(t: Task, current: string | undefined): { id: string; occurrence?: string } {
  return current !== undefined && t.repeatMode !== RepeatMode.COMPLETION ? { id: t.id, occurrence: current } : { id: t.id };
}

/**
 * `task.deleteRepeat`'s step (A18; spec §5.1, D14) once the lazy `rare-steps` chunk has loaded (`repeat-delete-step.ts`;
 * `undefined` before it, so the command is unavailable until its question has awaited the chunk): the occurrence items of
 * the arguments, then every repeating item by its scope, every other item to the trash (a set only: the single form names
 * a series). Undefined when nothing would change.
 */
function deleteRepeatStep(ctx: CommandContext, a: CommandArgs["task.deleteRepeat"]) {
  const m = loadedRareSteps();
  if (m === undefined || !DELETE_CHOICES.some((c) => c.value === a.scope)) return undefined;
  const items = occurrenceItems(ctx, itemsOf(a));
  if (!isSet(a) && items[0]?.occurrence === undefined) return undefined;
  const s = m.deleteRepeatStep(ctx, a.scope, {
    groups: (covers) => perTask(topmostOf(ctx, items, covers)),
    follows: (t, date, to) => followsOf(ctx, t, date, to),
    seriesDay: (t) => seriesDay(ctx, t),
    chip,
    seriesItem,
    trash: (e, t) => trashTree(ctx, e, t),
  });
  return s === undefined ? undefined : { ...s, message: isSet(a) ? tn(items.length, "{n} task deleted", "{n} tasks deleted") : s.message };
}

export const deleteRepeat: Command<"task.deleteRepeat"> = {
  id: "task.deleteRepeat",
  title: deleteTitle,
  danger: true,
  internal: true,
  when: (ctx, a) => deleteRepeatStep(ctx, a) !== undefined,
  run: (ctx, a) => {
    const s = deleteRepeatStep(ctx, a);
    if (s === undefined) return null;
    follow(ctx, s.moves);
    ctx.ui.notify({ message: s.message, action: UNDO });
    return { kind: "data", mutations: [...s.mutations] };
  },
};

const validIndex = (n: number) => Number.isFinite(n) && n >= 0;

/**
 * Whether a `task-move` place is valid: its `before`, when given, is `null` or a live sibling under `parentId` of
 * `listId` that is not one of the moved tasks `moved` (a copy's originals stay: none); without one, a valid `index`.
 */
const validPlace = (ctx: CommandContext, listId: string, parentId: string | null, index: number, before: string | null | undefined, moved: ReadonlySet<string> = new Set()) =>
  before === undefined
    ? validIndex(index)
    : before === null || (!moved.has(before) && siblingsOf(ctx.engine, listId, parentId).some((x) => x.id === before));

/** `model/sidebar` `shownOpen` under the view's "hide scheduled" and the synced "hide notes" (notes 2026-11-21). */
const shown = (ctx: CommandContext, except?: string) => shownOpen(ctx.engine, ctx.view.hideScheduled, except, hideNotes(ctx));
const hideNotes = (ctx: CommandContext) => preferences(ctx.engine, ctx.account.account?.userId).hideNotes;
/** The sidebar's filters a position counts under (`model/sidebar` `placeable`): the view's and the synced ones. */
const placing = (ctx: CommandContext) => ({
  hideScheduled: ctx.view.hideScheduled,
  hideNotes: hideNotes(ctx),
  hideCompletedSubtasks: preferences(ctx.engine, ctx.account.account?.userId).hideCompletedSubtasks,
});

/**
 * The siblings a position counts under `parentId` (`model/sidebar` `placeable`: the shown open ones and the closed
 * subtasks the sidebar shows), so an index is a place among the rows the user sees (`model/drop` counts the same rows).
 */
const placeable = (ctx: CommandContext, parentId: string | null, except?: string) => placeableIn(ctx.engine, placing(ctx), parentId, except);

/**
 * The step that puts `t` under `parentId` (`null` = top level) of `listId` at position `at` of
 * `siblings` without it (ADR 0006: a rebalance rewrites the changed live siblings in the same
 * step). A done parent chain above the new parent is reopened (an open child of a done parent is
 * a state the UI avoids), and a task that changes list takes its live subtree along locally: the
 * server cascades it, the optimistic view only applies what is sent (M2c R7-1). `e` is what it reads:
 * the engine, or a set step's projection (plan R5).
 */
function placeTask(e: TaskRepo, t: Task, listId: string, parentId: string | null, siblings: readonly Task[], at: number): Mutation[] {
  const drop = keyForDrop(siblings, t.id, at);
  // Into another list without a live goal: a step of that list's goal (ADR 0076), a link of its own beside the move, so
  // a link the server refuses (the goal trashed elsewhere) never takes the move with it.
  const goal = stampedGoal(e, t, listId);
  const mutations = [moveTask(t, { listId, parentTaskId: parentId, sortKey: drop.sortKey }), ...(goal === undefined ? [] : [linkGoal(t, goal)])];
  if (drop.kind === "rebalance") {
    const byId = new Map(siblings.map((x) => [x.id, x]));
    for (const c of drop.changed) {
      const s = byId.get(c.id);
      if (s !== undefined) mutations.push(moveTask(s, { listId: s.listId, parentTaskId: s.parentTaskId || null, sortKey: c.sortKey }));
    }
  }
  // Only an unfinished task reopens the chain above it: a closed task under a closed parent is consistent, and so
  // is a note (it reopens nothing, notes spec §5.4; `reopenUnderTask`).
  // Under a parent that is (or reopens as) backlog, it goes into the backlog with its subtree (A9, C2).
  if (!isClosed(t)) {
    const up = reopenUnderTask(e, t, parentId);
    mutations.push(...up.mutations);
    if (up.status === TaskStatus.BACKLOG && t.status !== TaskStatus.BACKLOG) mutations.push(...toBacklog(e, t));
  }
  if (t.listId !== listId) mutations.push(...subtreeListMoves(e, t.id, listId));
  return mutations;
}

/**
 * The step that moves `tasks`, in order, under `parentId` of `listId` to open position `index` (M2c
 * R1: `index` counts the new parent's, or the list's, live open tasks without the moved ones; the
 * keys' neighbours are the live rows, open or done, around that point): each goes right before the
 * task found there (or to the end), so they land consecutively (ADR 0023). On a projection, so each
 * key sits after the previous one's. A task already in its place writes nothing (same list, same
 * parent, same neighbours: nothing to write, nothing to undo). `task.move` and Move up / down share it.
 */
function moveStep(ctx: CommandContext, moving: readonly Task[], listId: string, parentId: string | null, index: number, anchor?: string | null): readonly Mutation[] {
  const ids = new Set(moving.map((t) => t.id));
  // `anchor` (a `before` of `task.move`): the sibling given, `null` the end; else the placeable row at `index`.
  const before =
    anchor !== undefined
      ? (anchor ?? undefined)
      : siblingsOf(ctx.engine, listId, parentId)
          .filter((x) => !ids.has(x.id))
          .filter(placeable(ctx, parentId))[index]?.id;
  const p = project(ctx.engine);
  for (const { id } of moving) {
    const t = p.tasks.get(id)!;
    const siblings = siblingsOf(p, listId, parentId);
    const others = siblings.filter((x) => x.id !== id);
    const at = before === undefined ? others.length : others.findIndex((x) => x.id === before);
    if (t.listId === listId && (t.parentTaskId || null) === parentId && siblings.findIndex((x) => x.id === id) === at) continue;
    p.add(placeTask(p, t, listId, parentId, siblings, at));
  }
  return p.mutations;
}

/** `task.move`'s tasks (series-level, R4; the topmost only, D4) when each may go there (`canNest`: depth ≤ 10, no cycle). */
function moveTasks(ctx: CommandContext, a: CommandArgs["task.move"]): Task[] | undefined {
  if (a.before === undefined && !validIndex(a.index)) return undefined;
  const items = seriesItems(ctx, itemsOf(a));
  const top = topmostOf(ctx, items.map((t) => ({ t }))).map((i) => i.t);
  if (!validPlace(ctx, a.listId, a.parentId, a.index, a.before, new Set(top.map((t) => t.id)))) return undefined;
  return top.length > 0 && top.every((t) => canNest(ctx.engine, t.id, a.parentId, a.listId)) ? top : undefined;
}

export const move: Command<"task.move"> = {
  id: "task.move",
  title: (ctx, a) => (isSet(a) ? tn(seriesItems(ctx, a.items).length || a.items.length, "Move {n} task", "Move {n} tasks") : tr("Move task")),
  when: (ctx, a) => moveTasks(ctx, a) !== undefined,
  run: (ctx, a) => {
    const moving = moveTasks(ctx, a);
    const mutations = moving === undefined ? [] : moveStep(ctx, moving, a.listId, a.parentId, a.index, a.before);
    return mutations.length === 0 ? null : { kind: "data", mutations: [...mutations] };
  },
};

/**
 * Move up / down (M4c A15): an open task and its open position among its open siblings (same list,
 * same parent) after a step of `by`; `undefined` for a done, backlog, trashed or missing task and
 * past either end.
 */
function orderStep(ctx: CommandContext, id: string, by: -1 | 1): { t: Task; parentId: string | null; index: number } | undefined {
  const t = liveTask(ctx, id);
  if (t === undefined || !isOpenTask(t)) return undefined;
  const parentId = t.parentTaskId || null;
  const open = siblingsOf(ctx.engine, t.listId, parentId).filter(placeable(ctx, parentId, id));
  const index = open.findIndex((x) => x.id === id) + by;
  return index >= 0 && index < open.length ? { t, parentId, index } : undefined;
}

/** The header's clock (ADR 0021): the device's zone, the context's now. */
const clockOf = (ctx: CommandContext): HeaderClock => ({ zone: deviceZone(), now: ctx.now().getTime() });

/** The start group of epoch day `day` on the device's clock (ADR 0021). */
const groupOf = (ctx: CommandContext, day: number) => groupAt(ctx.engine, day, clockOf(ctx));

/** The UPDATEs of a drop's header keys (task id → key; every id names a live task: a group's bars). */
function headerKeyUpdates(ctx: CommandContext, writes: ReadonlyMap<string, string>): Mutation[] {
  return [...writes].map(([id, key]) => setHeaderKey(ctx.engine.tasks.get(id)!, key));
}

/** A schedule UPDATE that also writes the moved task's header key (one mutation per task in a step). */
function withHeaderKey(m: Mutation, key: string): Mutation {
  if (m.patch.case === "task") m.patch.value.headerSortKey = key;
  m.mask!.paths.push("header_sort_key"); // a fresh UPDATE of `setSchedule`, always masked
  return m;
}

/** A sentinel id for a copy that does not exist yet (task ids are UUIDs, never empty). */
const NEW_COPY = "";

/**
 * `task.headerMove`'s step: a detach to a copy at the place (an occurrence dragged to another day), a
 * schedule change with the moved task's key (a task dragged to another day), or the keys of a reorder
 * in place (an occurrence's reorder writes the series). `null` when nothing would change.
 */
function headerMoveStep(ctx: CommandContext, a: CommandArgs["task.headerMove"]): { mutations: Mutation[]; holder?: { t: Task; date: string } } | null {
  const t = liveTask(ctx, a.id);
  if (t === undefined || isNote(t) || a.session === "" || !Number.isInteger(a.day)) return null;
  const group = groupOf(ctx, a.day);
  if (a.schedule !== undefined && a.occurrence !== undefined) {
    const c = occurrenceChange(ctx, { id: a.id, occurrence: a.occurrence }, () => a.schedule!);
    if (c !== undefined) {
      const writes = headerDropKeys(group, NEW_COPY, a.after)!;
      const key = writes.get(NEW_COPY)!;
      writes.delete(NEW_COPY);
      const d = detachStep(ctx, c.t, a.occurrence, c.next, key);
      return d === null ? null : { mutations: [...d.mutations, ...headerKeyUpdates(ctx, writes)], holder: { t: c.t, date: a.occurrence } };
    }
  } else if (a.schedule !== undefined) {
    const moved = scheduleChange(ctx, { id: a.id, schedule: a.schedule, session: a.session });
    const m = moved === undefined ? null : setSchedule(moved, a.schedule);
    if (moved !== undefined && m !== null) {
      const writes = headerDropKeys(group, moved.id, a.after)!;
      const key = writes.get(moved.id)!;
      writes.delete(moved.id);
      return { mutations: [withHeaderKey(m, key), ...leavingBacklog(ctx.engine, moved, a.schedule), ...headerKeyUpdates(ctx, writes)] };
    }
  }
  const writes = headerDropKeys(group, t.id, a.after);
  return writes === null || !group.some((i) => i.task === t.id) ? null : { mutations: headerKeyUpdates(ctx, writes) };
}

export const headerMove: Command<"task.headerMove"> = {
  id: "task.headerMove",
  title: tr("Move in all-day row"),
  when: (ctx, a) => headerMoveStep(ctx, a) !== null,
  run: (ctx, a) => {
    const step = headerMoveStep(ctx, a);
    if (step === null) return null;
    // A21: the selection follows a detached occurrence to the task that holds it now.
    if (step.holder !== undefined && namesOccurrence(ctx.ui.selection(), step.holder.t, step.holder.date)) {
      const copy = step.mutations.find((m) => m.op === Op.CREATE && m.patch.case === "task");
      ctx.ui.select({ id: copy?.id ?? step.holder.t.id });
    }
    return { kind: "data", mutations: step.mutations };
  },
};

/**
 * `task.unscheduleTo`'s step (calendar-to-sidebar spec): the schedule cleared (its reminders with it, M5c) and
 * the sidebar's target applied to the task as it was; a target that changes nothing leaves the clearing
 * alone. `null` for a trashed, missing, unscheduled or repeating task (owner: unscheduling a series would
 * delete its rule) and for a refused target.
 */
function unscheduleStep(ctx: CommandContext, a: CommandArgs["task.unscheduleTo"]): Mutation[] | null {
  const t = liveTask(ctx, a.id);
  if (t === undefined || t.rrule !== "") return null;
  const clear = setSchedule(t, { kind: "none" });
  if (clear === null) return null;
  const place = placeStep(ctx, t, a.to);
  return place === null ? null : [clear, ...place];
}

/**
 * A sidebar task target applied to `t` as it is (`task.unscheduleTo`, `task.unlinkGoalTo`): a move, a priority or a
 * retag; none when it changes nothing; `null` for a refused target.
 */
function placeStep(ctx: CommandContext, t: Task, to: CommandArgs["task.unscheduleTo"]["to"]): Mutation[] | null {
  let place: Mutation[] | null | undefined;
  if (to.kind === "task-move") {
    if (!validPlace(ctx, to.listId, to.parentTaskId, to.index, to.before, new Set([t.id])) || !canNest(ctx.engine, t.id, to.parentTaskId, to.listId)) return null;
    place = [...moveStep(ctx, [t], to.listId, to.parentTaskId, to.index, to.before)];
  } else if (to.kind === "task-priority") {
    if (PRIORITY_TITLES[to.priority] === undefined) return null;
    place = t.priority === to.priority ? [] : [setPriority(t, to.priority)];
  } else if (to.kind === "task-retag") {
    place = retagMutations(ctx, { id: t.id, from: to.from, to: to.to });
    if (place === undefined) return null;
  } else {
    return null;
  }
  return place ?? [];
}

/**
 * `task.unlinkGoalTo`'s step (owner 2026-12-14: a step dragged from the goal page's steps onto the sidebar, as a
 * calendar task dropped there loses its date): the goal link cleared (or set to the target list's goal, ADR 0076) and
 * the sidebar's target applied; a target that changes nothing leaves the unlinking alone. `null` for a trashed, missing or unlinked task and for a refused target.
 */
function unlinkGoalStep(ctx: CommandContext, a: CommandArgs["task.unlinkGoalTo"]): Mutation[] | null {
  const t = liveTask(ctx, a.id);
  if (t === undefined || t.goalId === "") return null;
  const place = placeStep(ctx, t, a.to);
  if (place === null) return null;
  // Onto a list with a goal it leaves its goal for that one; onto its own goal's list it stays (ADR 0076).
  const next = a.to.kind === "task-move" ? listGoal(ctx.engine, a.to.listId) : "";
  if (next !== t.goalId) return [linkGoal(t, next), ...place];
  return place.length > 0 ? place : null;
}

export const unlinkGoalTo: Command<"task.unlinkGoalTo"> = {
  id: "task.unlinkGoalTo",
  title: tr("Remove from goal and move"),
  when: (ctx, a) => unlinkGoalStep(ctx, a) !== null,
  run: (ctx, a) => {
    const mutations = unlinkGoalStep(ctx, a);
    return mutations === null ? null : { kind: "data", mutations };
  },
};

export const unscheduleTo: Command<"task.unscheduleTo"> = {
  id: "task.unscheduleTo",
  title: tr("Remove date and move"),
  when: (ctx, a) => unscheduleStep(ctx, a) !== null,
  run: (ctx, a) => {
    const mutations = unscheduleStep(ctx, a);
    return mutations === null ? null : { kind: "data", mutations };
  },
};

/**
 * Move up / down on a header bar selected in the calendar (ADR 0021): its start group and the `after`
 * of one step by `by`; `"end"` at either end of the group; undefined when the selection is not a
 * calendar header bar of `id` (then the list order applies).
 */
function headerOrderStep(ctx: CommandContext, id: string, by: -1 | 1): { day: number; after: string | null } | "end" | undefined {
  const sel = ctx.ui.selection();
  if (sel?.surface !== "calendar" || sel.id !== id) return undefined;
  const t = liveSubject(ctx, { id, occurrence: sel.occurrence });
  if (t === undefined) return undefined;
  const series = sel.occurrence === undefined ? undefined : seriesOf(t);
  const day = startDayOf(series === undefined ? scheduleOf(t) : occurrenceSchedule(series, epochDayOf(sel.occurrence!)), deviceZone());
  if (day === undefined) return undefined;
  const group = groupOf(ctx, day);
  const i = group.findIndex((item) => item.task === id);
  if (i < 0) return undefined;
  if (i + by < 0 || i + by >= group.length) return "end";
  return { day, after: by < 0 ? (group[i - 2]?.task ?? null) : group[i + 1]!.task };
}

/**
 * One press: the step `task.move` would write for that position (a rebalance included, ADR 0006).
 * Coalesced per task (ADR 0008): a run of presses is one undo step; a press that rebalances touches
 * other tasks, so it falls outside the entry's footprint and is its own step.
 */
function orderParts(by: -1 | 1) {
  return {
    repeat: true as const,
    variants: forSubject,
    when: (ctx: CommandContext, a: { id: string }) => {
      const h = headerOrderStep(ctx, a.id, by);
      return h !== undefined ? h !== "end" : orderStep(ctx, a.id, by) !== undefined;
    },
    run: (ctx: CommandContext, a: { id: string }): CommandResult => {
      const h = headerOrderStep(ctx, a.id, by);
      if (h !== undefined) {
        const writes = h === "end" ? null : headerDropKeys(groupOf(ctx, h.day), a.id, h.after);
        return writes === null ? null : { kind: "data", mutations: headerKeyUpdates(ctx, writes), coalesce: `order:${a.id}` };
      }
      const s = orderStep(ctx, a.id, by);
      const mutations = s === undefined ? [] : moveStep(ctx, [s.t], s.t.listId, s.parentId, s.index);
      return mutations.length === 0 ? null : { kind: "data", mutations: [...mutations], coalesce: `order:${a.id}` };
    },
  };
}

export const moveUp: Command<"task.moveUp"> = {
  id: "task.moveUp",
  title: tr("Move up"),
  keys: [{ shortcut: "alt+ArrowUp", title: tr("Move up"), args: onSubject() }],
  ...orderParts(-1),
};

export const moveDown: Command<"task.moveDown"> = {
  id: "task.moveDown",
  title: tr("Move down"),
  keys: [{ shortcut: "alt+ArrowDown", title: tr("Move down"), args: onSubject() }],
  ...orderParts(1),
};

/** "Move to list…", with the count for a set (R6): the command's title and the picker's. */
const pickListTitle = (ctx: CommandContext, a: CommandArgs["task.pickList"]) =>
  isSet(a) ? tn(seriesItems(ctx, a.items).length || a.items.length, "Move {n} task to list…", "Move {n} tasks to list…") : tr("Move to list…");

export const pickList: Command<"task.pickList"> = {
  id: "task.pickList",
  input: true,
  title: pickListTitle,
  variants: forSeries,
  when: (ctx, a) => seriesItems(ctx, itemsOf(a)).length > 0,
  run: (ctx, a) => {
    const title = pickListTitle(ctx, a);
    return {
      kind: "effect",
      done: (async (): Promise<EffectOutcome> => {
        // The current list is marked when every task is a top-level task of one list (a subtask picked there moves
        // out of its parent, so its parent's list is no "already here").
        const picked = seriesItems(ctx, itemsOf(a));
        const where = new Set(picked.map((t) => t.listId));
        const top = picked.every((t) => t.parentTaskId === "");
        const listId = await ctx.ui.pickList({ title, current: top && where.size === 1 ? [...where][0] : undefined });
        if (listId === undefined || listId === null) return { ok: false, error: "cancelled" };
        // A subtask lands top-level in the chosen list; a set's topmost items in the sidebar's tree
        // order (R7), read after the pick. `when` is re-checked by the runner: a list or task trashed
        // meanwhile is 'unavailable'.
        const target = { listId, parentId: null, index: END_INDEX };
        const order = isSet(a) ? treeOrder(ctx.engine, topmost(ctx.engine, seriesItems(ctx, a.items).map((t) => t.id))) : [];
        const out = ctx.run("task.move", isSet(a) ? { items: order.map((id) => ({ id })), ...target } : { id: a.id, ...target });
        return out === "ran" ? { ok: true } : { ok: false, error: "cancelled" };
      })(),
    };
  },
};

/** The previous open sibling of a task that it may become a subtask of (R2), if the tree rules allow it. */
function indentTarget(ctx: CommandContext, id: string): { t: Task; into: Task } | undefined {
  const t = liveTask(ctx, id);
  // Not for a backlog task (A13): the order commands assume open = to-do.
  if (t === undefined || t.status === TaskStatus.BACKLOG) return undefined;
  const siblings = siblingsOf(ctx.engine, t.listId, t.parentTaskId || null);
  const i = siblings.findIndex((x) => x.id === id);
  // The previous open sibling the user sees: in the sidebar (the task selected there) one that it
  // shows, skipping scheduled siblings it hides (review: else the task nests under an invisible one);
  // elsewhere (the editor's subtask list shows every subtask, the palette over a calendar card) any.
  const sel = ctx.ui.selection();
  const visible = sel?.surface === "sidebar" && sel.id === id ? shown(ctx, id) : isOpenTask;
  const into = siblings.slice(0, Math.max(i, 0)).reverse().find(visible);
  return into !== undefined && canNest(ctx.engine, id, into.id, into.listId) ? { t, into } : undefined;
}

export const indent: Command<"task.indent"> = {
  id: "task.indent",
  title: tr("Make subtask"),
  variants: forSubject,
  when: (ctx, a) => indentTarget(ctx, a.id) !== undefined,
  run: (ctx, a) => {
    const target = indentTarget(ctx, a.id);
    if (target === undefined) return null;
    const { t, into } = target;
    // The end of the new parent's children (done and open alike).
    const siblings = siblingsOf(ctx.engine, into.listId, into.id);
    return { kind: "data", mutations: placeTask(ctx.engine, t, into.listId, into.id, siblings, siblings.length) };
  },
};

/** Where a subtask goes when it moves out: right after its parent among the parent's siblings (R2). */
function outdentTarget(ctx: CommandContext, id: string): { t: Task; parent: Task; grand: string | null; siblings: Task[] } | undefined {
  const t = liveTask(ctx, id);
  const parent = t?.parentTaskId ? liveTask(ctx, t.parentTaskId) : undefined;
  if (t === undefined || parent === undefined || t.status === TaskStatus.BACKLOG) return undefined;
  const grand = parent.parentTaskId || null;
  const siblings = siblingsOf(ctx.engine, parent.listId, grand);
  return siblings.some((x) => x.id === parent.id) && canNest(ctx.engine, id, grand, parent.listId)
    ? { t, parent, grand, siblings }
    : undefined;
}

export const outdent: Command<"task.outdent"> = {
  id: "task.outdent",
  title: tr("Move out"),
  variants: forSubject,
  when: (ctx, a) => outdentTarget(ctx, a.id) !== undefined,
  run: (ctx, a) => {
    const target = outdentTarget(ctx, a.id);
    if (target === undefined) return null;
    const { t, parent, grand, siblings } = target;
    const at = siblings.findIndex((x) => x.id === parent.id) + 1;
    return { kind: "data", mutations: placeTask(ctx.engine, t, parent.listId, grand, siblings, at) };
  },
};

const PRIORITY_TITLES = [tr("Priority: None"), tr("Priority: Low"), tr("Priority: Medium"), tr("Priority: High")] as const;

/** `task.setPriority`'s tasks (series-level, R4): each live item's but a note's (notes spec §5.3); none for an unknown priority. */
const priorityTasks = (ctx: CommandContext, a: CommandArgs["task.setPriority"]): Task[] =>
  PRIORITY_TITLES[a.priority] === undefined ? [] : seriesItems(ctx, itemsOf(a)).filter((t) => !isNote(t));

export const priority: Command<"task.setPriority"> = {
  id: "task.setPriority",
  title: (ctx, a) => {
    const name = PRIORITY_TITLES[a.priority] ?? PRIORITY_TITLES[0];
    return isSet(a) ? `${name} (${priorityTasks(ctx, a).length || a.items.length})` : name;
  },
  // Available for every live task (R2): the current priority is a no-op, not an unavailable item.
  variants: (ctx) => {
    const a = subjectArgs(ctx, true);
    return a === undefined ? [] : ([3, 2, 1, 0] as const).map((priority) => ({ ...a, priority }));
  },
  keys: [
    { shortcut: "1", title: PRIORITY_TITLES[3], args: onSubjects({ priority: 3 as Priority }, { series: true }) },
    { shortcut: "2", title: PRIORITY_TITLES[2], args: onSubjects({ priority: 2 as Priority }, { series: true }) },
    { shortcut: "3", title: PRIORITY_TITLES[1], args: onSubjects({ priority: 1 as Priority }, { series: true }) },
    { shortcut: "0", title: PRIORITY_TITLES[0], args: onSubjects({ priority: 0 as Priority }, { series: true }) },
  ],
  when: (ctx, a) => priorityTasks(ctx, a).length > 0,
  run: (ctx, a) => {
    // An item that already has it writes nothing; none changes: nothing happened.
    const mutations = priorityTasks(ctx, a)
      .filter((t) => t.priority !== a.priority)
      .map((t) => setPriority(t, a.priority));
    return mutations.length === 0 ? null : { kind: "data", mutations };
  },
};

export const pickCover: Command<"task.pickCover"> = {
  id: "task.pickCover",
  input: true,
  server: true,
  title: (ctx, a) => {
    const t = liveTask(ctx, a.id);
    return t !== undefined && shownCover(t, ctx.engine.lists.get(t.listId)) !== undefined ? tr("Change cover…") : tr("Set cover…");
  },
  variants: forSubject,
  when: (ctx, a) => liveTask(ctx, a.id) !== undefined,
  run: (ctx, a) => {
    // The picker lives in the editor (A16): the open one keeps its size (below the breakpoint it is always the sheet, as `task.open`).
    const e = ctx.ui.editor();
    const mode = ctx.ui.layout().narrow ? "full" : (e?.mode ?? "compact");
    // The open editor's occurrence stays when it is this task's (the editor is not re-targeted).
    ctx.ui.openEditor({ ...subjectOf(a.id, e?.id === a.id ? e.occurrence : undefined), mode, cover: true });
    return { kind: "effect" };
  },
};

// M5d A33: the open editor's task takes a file or a voice note at its caret; the editor does the work
// (the picker, the recorder), so both are effects. Hidden with no editor open or attachments off (A35),
// and single-only with a multi-set (multi-selection D2: the open editor is no fallback while a set exists).
const attachWhen = (ctx: CommandContext) => ctx.ui.editor() !== null && ctx.attachments.enabled && !multiSet(ctx);

export const attachFile: Command<"task.attachFile"> = {
  id: "task.attachFile",
  input: true,
  server: true,
  title: tr("Attach file…"),
  keywords: tk("upload, image"),
  when: attachWhen,
  run: (ctx) => (ctx.ui.attach("file"), { kind: "effect" }),
};

export const recordVoice: Command<"task.recordVoice"> = {
  id: "task.recordVoice",
  input: true,
  server: true,
  title: tr("Record voice note"),
  keywords: tk("audio, microphone"),
  when: attachWhen,
  run: (ctx) => (ctx.ui.attach("voice"), { kind: "effect" }),
};

export const setCoverCmd: Command<"task.setCover"> = {
  id: "task.setCover",
  server: true,
  title: tr("Set cover"),
  internal: true,
  when: (ctx, a) => liveTask(ctx, a.id) !== undefined,
  run: (ctx, a) => {
    const t = liveTask(ctx, a.id);
    if (t === undefined || coversEqual(t.cover, a.cover)) return null;
    // One UPDATE of one field: a reposition session's runs coalesce into one undo step (ADR 0008).
    return { kind: "data", mutations: [setCover(t, a.cover)], ...(a.session ? { coalesce: `cover:${a.id}:${a.session}` } : {}) };
  },
};

export const removeCover: Command<"task.removeCover"> = {
  id: "task.removeCover",
  title: tr("Remove cover"),
  variants: forSubject,
  when: (ctx, a) => {
    const t = liveTask(ctx, a.id);
    return t !== undefined && shownCover(t, ctx.engine.lists.get(t.listId)) !== undefined;
  },
  run: (ctx, a) => {
    const t = liveTask(ctx, a.id);
    if (t === undefined || shownCover(t, ctx.engine.lists.get(t.listId)) === undefined) return null;
    // Under a list cover, removing writes NONE (it hides the list's); else the field is cleared.
    const next = listCoverOf(t, ctx.engine.lists) !== undefined ? createMessage(TaskCoverSchema, { source: CoverSource.NONE }) : undefined;
    return { kind: "data", mutations: [setCover(t, next)] };
  },
};

/** The task's cover field is set (any source) and its list has a cover to fall back on. */
export const useListCover: Command<"task.useListCover"> = {
  id: "task.useListCover",
  server: true,
  title: tr("Use list cover"),
  variants: forSubject,
  when: (ctx, a) => {
    const t = liveTask(ctx, a.id);
    return t?.cover !== undefined && listCoverOf(t, ctx.engine.lists) !== undefined;
  },
  run: (ctx, a) => {
    const t = liveTask(ctx, a.id);
    return t?.cover === undefined || listCoverOf(t, ctx.engine.lists) === undefined ? null : { kind: "data", mutations: [setCover(t, undefined)] };
  },
};

export const open: Command<"task.open"> = {
  id: "task.open",
  title: tr("Open"),
  // `Enter` / `Space` on a focused control are the control's own unless it is a task's open control (A8).
  keys: [
    { shortcut: "Enter", title: tr("Open"), args: onOccurrence({ mode: "compact" as const }) },
    { shortcut: "Space", title: tr("Open full screen"), args: onOccurrence({ mode: "full" as const }) },
  ],
  when: (ctx, a) => liveSubject(ctx, a) !== undefined,
  run: (ctx, a) => {
    // Below the breakpoint the editor is always the full-screen sheet (spec §6.2).
    const mode = ctx.ui.layout().narrow ? "full" : (a.mode ?? "compact");
    // An occurrence (A38): the editor shows that one of the series.
    ctx.ui.openEditor({ ...subjectOf(a.id, a.occurrence), mode, ...(a.subtask && { subtask: true }) });
    return { kind: "effect" };
  },
};

/** The day a reveal scrolls to (A21): the occurrence's (a series' current one without it), else the start's, on the device's clock. */
function revealDay(t: Task, occurrence: string | undefined): number | undefined {
  const s = seriesOf(t);
  if (s !== undefined) return occurrenceDayIn(s, epochDayOf(occurrence ?? currentOccurrence(t)!), deviceZone());
  const when = scheduleOf(t);
  if (when.kind === "allDay") return epochDayOfIso(when.start);
  return when.kind === "timed" ? epochDayOfDate(localDay(when.startAt, deviceZone())) : undefined;
}

/**
 * Hide the night (spec 2026-11-30 §6, the reveal rule): the task's (or the occurrence's) card lies wholly inside the
 * collapsed night on the device's clock, so a reveal opens the night first.
 */
function inCollapsedNight(ctx: CommandContext, t: Task, occurrence: string | undefined): boolean {
  const axis = axisOf(preferences(ctx.engine, ctx.account.account?.userId).night, ctx.calendar.nightOpen);
  if (isIdentity(axis)) return false;
  // `occurrence` is one of the series' (checked by the caller), so its series and day are there.
  const s = occurrence === undefined ? scheduleOf(t) : occurrenceSchedule(seriesOf(t)!, epochDayOfIso(occurrence)!);
  if (s.kind !== "timed") return false;
  const w = wallOf(s, deviceZone());
  return w.startDay.equals(w.endDay) && hiddenWhole(axis, w.startMinute, w.endMinute) !== null;
}

/**
 * M5c A21: a notification's click — the home route (narrow: the calendar pane), the calendar at the
 * task's day and the full editor on it (the compact one needs a card to anchor to).
 * A stale occurrence is dropped; a missing or trashed task is a notice and nothing else. A card
 * wholly inside the collapsed night opens it first (hide the night, the reveal rule; it stays open).
 */
export const reveal: Command<"task.reveal"> = {
  id: "task.reveal",
  title: tr("Open task"),
  internal: true,
  when: (_ctx, a) => a !== undefined,
  run: (ctx, a) => {
    const t = liveTask(ctx, a.id);
    if (t === undefined) {
      ctx.ui.notify({ message: tr("This task is no longer here") });
      return { kind: "effect" };
    }
    leaveGoal(ctx);
    if (ctx.ui.route().name !== "home") ctx.ui.navigate({ name: "home" });
    if (ctx.ui.layout().narrow) ctx.ui.showPane("calendar");
    const occurrence = a.occurrence !== undefined && isOccurrence(t, a.occurrence) ? a.occurrence : undefined;
    const day = revealDay(t, occurrence);
    if (day !== undefined && inCollapsedNight(ctx, t, occurrence)) ctx.calendar.setNightOpen(true);
    if (day !== undefined) ctx.calendar.scrollTo({ day });
    ctx.ui.openEditor({ ...subjectOf(t.id, occurrence), mode: "full" });
    return { kind: "effect" };
  },
};

/** The task whose editor list `task.toggleSubtasks` folds: live, with a row in that list. */
function foldable(ctx: CommandContext, a: { id: string } | void): string | undefined {
  const id = a?.id ?? ctx.ui.editor()?.id;
  return id !== undefined && liveTask(ctx, id) && subtaskRows(ctx.engine, id).length > 0 ? id : undefined;
}

// The editor's subtask list folded to its heading (subtask list fold spec 2026-12-23): per-device view state, no undo step (ADR 0011).
export const toggleSubtasks: Command<"task.toggleSubtasks"> = {
  id: "task.toggleSubtasks",
  title: (ctx, a) => (ctx.view.isCollapsed(subtasksKey(foldable(ctx, a) ?? "")) ? tr("Expand subtasks") : tr("Collapse subtasks")),
  keywords: tk("fold, unfold, hide, show"),
  when: (ctx, a) => foldable(ctx, a) !== undefined,
  run: (ctx, a) => {
    ctx.view.toggleCollapsed(subtasksKey(foldable(ctx, a)!));
    return { kind: "effect" };
  },
};

export const expandEditor: Command<"task.expandEditor"> = {
  id: "task.expandEditor",
  title: tr("Expand"),
  when: (ctx) => ctx.ui.editor()?.mode === "compact",
  run: (ctx) => {
    const e = ctx.ui.editor();
    if (e?.mode !== "compact") return null;
    ctx.ui.openEditor({ ...subjectOf(e.id, e.occurrence), mode: "full" });
    return { kind: "effect" };
  },
};

export const closeEditor: Command<"task.closeEditor"> = {
  id: "task.closeEditor",
  title: tr("Close"),
  when: (ctx) => ctx.ui.editor() !== null,
  run: (ctx) => {
    ctx.ui.closeEditor();
    return { kind: "effect" };
  },
};

function descriptionChange(ctx: CommandContext, a: { id: string; md: string; session: string }): Task | undefined {
  const t = liveTask(ctx, a.id);
  return t !== undefined && a.session !== "" && a.md !== t.descriptionMd && fitsDescription(a.md) ? t : undefined;
}

export const description: Command<"task.setDescription"> = {
  id: "task.setDescription",
  title: tr("Edit description"),
  when: (ctx, a) => descriptionChange(ctx, a) !== undefined,
  run: (ctx, a) => {
    const t = descriptionChange(ctx, a);
    if (t === undefined) return null;
    // One UPDATE of one field, so the saves of an editor session coalesce into one undo step (ADR 0008).
    return { kind: "data", mutations: [setDescription(t, a.md)], coalesce: `desc:${a.id}:${a.session}` };
  },
};

/**
 * C4 (with A14): a backlog subtask of a backlog parent cannot leave alone, so it takes no date (any
 * schedule but `none`): its parent moves out first. The calendar drop runs `task.setSchedule`, so it is
 * refused there too.
 */
function dateRefused(ctx: CommandContext, t: Task, next: Schedule): boolean {
  if (t.status !== TaskStatus.BACKLOG || next.kind === "none" || !t.parentTaskId) return false;
  return ctx.engine.tasks.get(t.parentTaskId)?.status === TaskStatus.BACKLOG;
}

function scheduleChange(ctx: CommandContext, a: { id: string; schedule: Schedule; session: string }): Task | undefined {
  const t = liveTask(ctx, a.id);
  return t !== undefined && !isNote(t) && a.session !== "" && validSchedule(a.schedule) && !sameSchedule(scheduleOf(t), a.schedule) && !dateRefused(ctx, t, a.schedule)
    ? t
    : undefined;
}

type ScheduleOne = Extract<CommandArgs["task.setSchedule"], { id: string }>;
type ScheduleSet = Extract<CommandArgs["task.setSchedule"], SubjectSet>;

/** A calendar gesture on an occurrence (A14): it detaches to the new schedule; no date there is unavailable. */
function gestureChange(ctx: CommandContext, a: ScheduleOne & { occurrence: string }) {
  return a.session === "" ? undefined : occurrenceChange(ctx, a, () => a.schedule);
}

/** A set item's schedule change (R4: occurrence-acting): its schedule now (an occurrence's own) and the next. */
type ScheduleItem = OccurrenceItem & { current: Schedule; next: Schedule };

/**
 * The schedule set forms (shift, presets, set schedule; spec §5.2 "skip, don't fail"): the items that
 * `change` gives a valid, different schedule — an occurrence never "no date" (A14), a task as its single
 * form checks it (C4) — and `of`, how many items R4's normalising left.
 */
function schedulePlan<S extends Subject>(ctx: CommandContext, items: readonly S[], change: (current: Schedule, src: S) => Schedule | null) {
  // A note has no date (notes spec §5.3): the set forms leave it out.
  const all = occurrenceItems(ctx, items).filter((i) => !isNote(i.t));
  const out: ScheduleItem[] = [];
  for (const i of all) {
    const s = i.occurrence === undefined ? undefined : seriesOf(i.t);
    const current = s === undefined ? scheduleOf(i.t) : occurrenceSchedule(s, epochDayOf(i.occurrence!));
    const next = change(current, i.src);
    if (next === null || !validSchedule(next) || sameSchedule(current, next) || (s !== undefined ? next.kind === "none" : dateRefused(ctx, i.t, next))) continue;
    out.push({ ...i, current, next });
  }
  return { items: out, of: all.length };
}

/**
 * A schedule plan's step on a projection: each task's UPDATE (a backlog task leaving by its date takes
 * its backlog subtree out, A15), each occurrence detached into a copy at its schedule (A14; a series'
 * occurrences latest first, so they compose); with `header`, the bars' keys (F3). `moves`: the
 * selection's follows to the copies (A21 per item).
 */
function scheduleStep(ctx: CommandContext, items: readonly ScheduleItem[], header: boolean) {
  const p = project(ctx.engine);
  const moves: Follow[] = [];
  const place = header ? headerPlacer(ctx.engine, clockOf(ctx), items) : undefined;
  for (const group of perTask(items)) {
    for (const i of group) {
      const t = p.tasks.get(i.t.id)!;
      const copyId = i.occurrence === undefined ? t.id : uuidv7();
      const h = place?.(i, copyId);
      let holder = t.id;
      if (i.occurrence === undefined) {
        const m = setSchedule(t, i.next, defaultsOf(ctx));
        if (m === null) continue;
        p.add([h === undefined ? m : withHeaderKey(m, h.key), ...leavingBacklog(p, t, i.next)]);
      } else {
        const ms = detachOccurrence(p, t, { date: i.occurrence, copyId, schedule: i.next, today: seriesDay(ctx, t), defaults: defaultsOf(ctx), headerSortKey: h?.key });
        if (ms === null) continue;
        p.add(ms);
        // The copy holds the occurrence, or the series itself at its last one (A14).
        if (creates(ms, copyId)) holder = copyId;
        moves.push(...followsOf(ctx, i.t, i.occurrence, { id: holder }, true));
      }
      if (h !== undefined) p.add(h.done(p, holder));
    }
  }
  return { mutations: p.mutations, moves };
}

/**
 * A schedule set form's run: the step, the selection's follows, "4 of 5 moved" when items stayed as they
 * were (R6, D17; a preset says "changed", controller ruling).
 */
function scheduleSetRun(
  ctx: CommandContext,
  plan: { items: ScheduleItem[]; of: number },
  o: { header?: boolean; skipped?: number; coalesce?: string; changed?: true } = {},
): CommandResult {
  if (plan.items.length === 0) return null;
  const s = scheduleStep(ctx, plan.items, o.header ?? false);
  if (s.mutations.length === 0) return null;
  follow(ctx, s.moves);
  const of = plan.of + (o.skipped ?? 0);
  if (plan.items.length < of) {
    const n = plan.items.length;
    ctx.ui.notify({ message: o.changed ? tr("{n} of {total} changed", { n, total: of }) : tr("{n} of {total} moved", { n, total: of }), action: UNDO });
  }
  return { kind: "data", mutations: [...s.mutations], ...(o.coalesce === undefined ? {} : { coalesce: o.coalesce }) };
}

/** `task.setSchedule {items}`'s plan: each item to its own schedule; none without a session. */
const setPlan = (ctx: CommandContext, a: ScheduleSet) => (a.session === "" ? { items: [], of: 0 } : schedulePlan(ctx, a.items, (_s, src) => src.schedule));

export const schedule: Command<"task.setSchedule"> = {
  id: "task.setSchedule",
  title: tr("Set schedule"),
  keywords: tk("date, time, due, all day, calendar, clear"),
  when: (ctx, a) => {
    if (isSet(a)) return setPlan(ctx, a).items.length > 0;
    return (a.occurrence !== undefined ? gestureChange(ctx, { ...a, occurrence: a.occurrence }) : scheduleChange(ctx, a)) !== undefined;
  },
  run: (ctx, a) => {
    // A group drag or drop (ADR 0023): one step, never coalesced; `skipped` counts the members left out (D17).
    if (isSet(a)) return scheduleSetRun(ctx, setPlan(ctx, a), { header: true, skipped: Number.isInteger(a.skipped) && a.skipped! > 0 ? a.skipped : 0 });
    if (a.occurrence !== undefined) {
      const c = gestureChange(ctx, { ...a, occurrence: a.occurrence });
      return c === undefined ? null : detachTo(ctx, c, a.occurrence);
    }
    const t = scheduleChange(ctx, a);
    const m = t === undefined ? null : setSchedule(t, a.schedule, defaultsOf(ctx));
    if (t === undefined || m === null) return null;
    // One UPDATE of the schedule fields (and the status of a backlog task), so the changes of a
    // panel session coalesce into one undo step (ADR 0008); a backlog task leaving by its first
    // date takes its backlog subtree out in that step (A15), the later changes stay in its footprint.
    // A step that also writes reminders (a first date, a kind change: M5c A28) masks them, so it is a
    // step of its own when the session's first step did not.
    return { kind: "data", mutations: [m, ...leavingBacklog(ctx.engine, t, a.schedule)], coalesce: `sched:${a.id}:${a.session}` };
  },
};

/** A15: a backlog task given a date takes its backlog descendants out too (its own status is in `setSchedule`'s UPDATE). */
function leavingBacklog(e: TaskRepo, t: Task, next: Schedule) {
  return t.status === TaskStatus.BACKLOG && next.kind !== "none" ? fromBacklog(e, t, { includeSelf: false }) : [];
}

const PRESET_TITLES = {
  today: tr("Date: Today"),
  tomorrow: tr("Date: Tomorrow"),
  nextWeek: tr("Date: Next week"),
  clear: tr("Remove date"),
} as const;

type Preset = keyof typeof PRESET_TITLES;

/** The same context as the date panel's quick buttons (`SchedulePanel`). */
const presetCtx = (ctx: CommandContext) => scheduleCtx(preferences(ctx.engine, ctx.account.account?.userId), instantOfMs(ctx.now().getTime()), deviceZone());

/**
 * The task and the schedule a preset would give it, when that differs from what it has and is valid.
 * With `occurrence` the preset starts from that occurrence's schedule (A14; "clear" is refused there).
 */
function presetChange(ctx: CommandContext, a: Subject & { preset: Preset }): { t: Task; next: Schedule } | undefined {
  if (!Object.hasOwn(PRESET_TITLES, a.preset)) return undefined;
  if (a.occurrence !== undefined) return occurrenceChange(ctx, { id: a.id, occurrence: a.occurrence }, (current) => preset(a.preset, current, presetCtx(ctx)));
  const t = liveTask(ctx, a.id);
  if (t === undefined || isNote(t)) return undefined;
  const current = scheduleOf(t);
  const next = preset(a.preset, current, presetCtx(ctx));
  return !sameSchedule(current, next) && validSchedule(next) && !dateRefused(ctx, t, next) ? { t, next } : undefined;
}

/** A preset over a set (spec §5.1): every item it changes, an occurrence detaching (A14), "clear" skipping occurrences. */
function presetPlan(ctx: CommandContext, a: SubjectSet & { preset: Preset }) {
  if (!Object.hasOwn(PRESET_TITLES, a.preset)) return { items: [], of: 0 };
  const c = presetCtx(ctx);
  return schedulePlan(ctx, a.items, (s) => preset(a.preset, s, c));
}

export const schedulePreset: Command<"task.schedulePreset"> = {
  id: "task.schedulePreset",
  // "Date: Today (5)" for a set, counting the items that change (R6).
  title: (ctx, a) => {
    const name = PRESET_TITLES[a.preset] ?? tr("Set date");
    return isSet(a) ? `${name} (${presetPlan(ctx, a).items.length || a.items.length})` : name;
  },
  keywords: tk("schedule, due, date, today, tomorrow, next week, clear, calendar"),
  variants: (ctx) => {
    const s = subjectArgs(ctx, false);
    return s === undefined ? [] : (["today", "tomorrow", "nextWeek", "clear"] as const).map((p) => ({ ...s, preset: p }));
  },
  when: (ctx, a) => (isSet(a) ? presetPlan(ctx, a).items.length > 0 : presetChange(ctx, a) !== undefined),
  run: (ctx, a) => {
    if (isSet(a)) return scheduleSetRun(ctx, presetPlan(ctx, a), { changed: true });
    const c = presetChange(ctx, a);
    if (c !== undefined && a.occurrence !== undefined) return detachTo(ctx, c, a.occurrence);
    const m = c === undefined ? null : setSchedule(c.t, c.next, defaultsOf(ctx));
    // One normal undo step per choice: no `coalesce`.
    return c === undefined || m === null ? null : { kind: "data", mutations: [m, ...leavingBacklog(ctx.engine, c.t, c.next)] };
  },
};

type ShiftBy = { minutes?: number; days?: number };

/** The task and its schedule after the shift, when that is valid and differs (M4c A16). */
function shiftChange(ctx: CommandContext, a: Subject & ShiftBy): { t: Task; next: Schedule } | undefined {
  // An occurrence moves from its own schedule and detaches (A14).
  if (a.occurrence !== undefined) return occurrenceChange(ctx, { id: a.id, occurrence: a.occurrence }, (s) => shiftSchedule(s, { minutes: a.minutes, days: a.days }, deviceZone()));
  const t = liveTask(ctx, a.id);
  if (t === undefined || isNote(t)) return undefined;
  const current = scheduleOf(t);
  const next = shiftSchedule(current, { minutes: a.minutes, days: a.days }, deviceZone());
  return next !== null && validSchedule(next) && !sameSchedule(current, next) ? { t, next } : undefined;
}

/** "Move 15 minutes later", "Move to the next day"; with `n` (a set, R6) "Move 5 tasks 15 minutes later". */
function shiftTitle(a: ShiftBy, n?: number): string {
  const m = Math.abs(a.minutes ?? 0);
  const earlier = (a.minutes ?? 0) < 0;
  if (m !== 0) {
    if (n === undefined) return earlier ? tr("Move {m} minutes earlier", { m }) : tr("Move {m} minutes later", { m });
    return earlier ? tn(n, "Move {n} task {m} minutes earlier", "Move {n} tasks {m} minutes earlier", { m }) : tn(n, "Move {n} task {m} minutes later", "Move {n} tasks {m} minutes later", { m });
  }
  const previous = (a.days ?? 0) < 0;
  if (n === undefined) return previous ? tr("Move to the previous day") : tr("Move to the next day");
  return previous ? tn(n, "Move {n} task to the previous day", "Move {n} tasks to the previous day") : tn(n, "Move {n} task to the next day", "Move {n} tasks to the next day");
}

/**
 * A shift over a set (spec §5.2): every item that can take the move, each snapped as one task is; the rest stay. The
 * zone is read once per plan, not per item (`deviceZone` builds an `Intl.DateTimeFormat`: ≈ 1.7 ms over 50 items).
 */
const shiftPlan = (ctx: CommandContext, a: SubjectSet & ShiftBy) => {
  const zone = deviceZone();
  return schedulePlan(ctx, a.items, (s) => shiftSchedule(s, { minutes: a.minutes, days: a.days }, zone));
};

export const shift: Command<"task.shift"> = {
  id: "task.shift",
  title: (ctx, a) => shiftTitle(a, isSet(a) ? shiftPlan(ctx, a).items.length || a.items.length : undefined),
  repeat: true,
  // Variants only for a multi-set (the selection bar's day moves, R13); one task's keys carry the step, the date panel picks any time.
  variants: (ctx) => {
    const a = subjectArgs(ctx, false);
    return a === undefined || !isSet(a) ? [] : [{ ...a, days: 1 }, { ...a, days: -1 }];
  },
  keys: [
    { shortcut: "shift+ArrowUp", title: shiftTitle({ minutes: -15 }), args: onSubjects({ minutes: -15 }) },
    { shortcut: "shift+ArrowDown", title: shiftTitle({ minutes: 15 }), args: onSubjects({ minutes: 15 }) },
    { shortcut: "shift+ArrowLeft", title: shiftTitle({ days: -1 }), args: onSubjects({ days: -1 }) },
    { shortcut: "shift+ArrowRight", title: shiftTitle({ days: 1 }), args: onSubjects({ days: 1 }) },
  ],
  // No arguments (the palette offers an argful command without variants only if `when` takes none): unavailable.
  when: (ctx, a) => a !== undefined && (isSet(a) ? shiftPlan(ctx, a).items.length > 0 : shiftChange(ctx, a) !== undefined),
  run: (ctx, a) => {
    if (isSet(a)) {
      const plan = shiftPlan(ctx, a);
      // A held key over a set is one undo step (spec §5.1); a press that detaches an occurrence is its own (D15).
      const detaches = plan.items.some((i) => i.occurrence !== undefined);
      return scheduleSetRun(ctx, plan, { coalesce: detaches ? undefined : `shift:${[...new Set(a.items.map((i) => i.id))].sort().join(",")}` });
    }
    const c = shiftChange(ctx, a);
    // The detach is its own step; the selection then names the copy, whose moves coalesce (A21).
    if (c !== undefined && a.occurrence !== undefined) return detachTo(ctx, c, a.occurrence);
    const m = c === undefined ? null : setSchedule(c.t, c.next, defaultsOf(ctx));
    // One UPDATE of the schedule fields: a run of presses (a held key) is one undo step (ADR 0008).
    return m === null ? null : { kind: "data", mutations: [m], coalesce: `shift:${a.id}` };
  },
};

/**
 * A7 / A8 / A23: the repeat UPDATE for a live, not closed task (a subtask too, ADR 0068); `mode` omitted keeps the
 * task's own. A rule dates an undated task today (A8), so a backlog subtask of a backlog parent takes none (C4).
 */
function repeatChange(ctx: CommandContext, a: CommandArgs["task.setRepeat"]): { t: Task; m: Mutation } | undefined {
  const t = liveTask(ctx, a.id);
  if (t === undefined || isClosed(t) || isNote(t)) return undefined;
  const today = deviceToday(ctx);
  if (a.rrule !== "" && scheduleOf(t).kind === "none" && dateRefused(ctx, t, { kind: "allDay", start: today, end: today })) return undefined;
  const mode = a.mode ?? (t.repeatMode === RepeatMode.COMPLETION ? "completion" : "due");
  const m = setRepeat(t, { rrule: a.rrule, mode, today, defaults: defaultsOf(ctx) });
  return m === null ? undefined : { t, m };
}

function repeatTitle(rrule: string): string {
  if (rrule === "") return tr("Don't repeat");
  const r = parseRule(rrule);
  return r === null ? tr("Repeat") : tr("Repeat: {rule}", { rule: repeatLabel(r) });
}

export const setRepeatCmd: Command<"task.setRepeat"> = {
  id: "task.setRepeat",
  title: (_ctx, a) => repeatTitle(a.rrule),
  keywords: tk("repeat, recurring, every, daily, weekly, monthly, yearly"),
  // The presets from the subject's start (today when undated), "Don't repeat" when it repeats (A23).
  variants: (ctx) => {
    const t = liveTask(ctx, sole(ctx)?.id ?? "");
    return t === undefined ? [] : repeatPresets(t, deviceToday(ctx)).map((p) => ({ id: t.id, rrule: p.rrule }));
  },
  when: (ctx, a) => repeatChange(ctx, a) !== undefined,
  run: (ctx, a) => {
    const c = repeatChange(ctx, a);
    if (c === undefined) return null;
    // A backlog task is undated: the repeat dates it, so it leaves the backlog with its backlog subtree (A8, M5a A15).
    const out = c.t.status === TaskStatus.BACKLOG ? fromBacklog(ctx.engine, c.t, { includeSelf: false }) : [];
    // A date panel session's repeat changes coalesce among themselves (A27).
    return { kind: "data", mutations: [c.m, ...out], ...(a.session ? { coalesce: `repeat:${a.id}:${a.session}` } : {}) };
  },
};

/** M5c A27: the live, scheduled task and its reminders UPDATE (`setReminders`: canonical, of the schedule's kind, changed). */
function remindersChange(ctx: CommandContext, a: CommandArgs["task.setReminders"] | undefined): Mutation | undefined {
  const t = a === undefined || !Array.isArray(a.reminders) ? undefined : liveTask(ctx, a.id);
  // Reminders only for a task on the calendar (O2), never a note.
  return (t === undefined || isNote(t) || !isScheduled(t) ? null : setReminders(t, a!.reminders)) ?? undefined;
}

export const setRemindersCmd: Command<"task.setReminders"> = {
  id: "task.setReminders",
  title: tr("Set reminders"),
  // No variants (A27): a task's reminders are set in the date panel.
  when: (ctx, a) => remindersChange(ctx, a) !== undefined,
  run: (ctx, a) => {
    const m = remindersChange(ctx, a);
    if (m === undefined) return null;
    // The changes of one date-panel session coalesce into one undo step (ADR 0008). Never an
    // occurrence: reminders are the series' field (A26), so an occurrence's editor edits the series.
    return { kind: "data", mutations: [m], ...(a.session ? { coalesce: `remind:${a.id}:${a.session}` } : {}) };
  },
};

/** The series' current occurrence after skipping `date` (`next` = the skip's next start). */
const currentAfterSkip = (t: Task, date: string, next: number | undefined) =>
  date === currentOccurrence(t) ? (next === undefined ? undefined : isoOfEpochDay(next)) : currentOccurrence(t);

export const skipOccurrenceCmd: Command<"task.skipOccurrence"> = {
  id: "task.skipOccurrence",
  title: tr("Skip this occurrence"),
  variants: forOccurrence,
  when: (ctx, a) => {
    const t = liveSubject(ctx, a);
    return t !== undefined && skipOccurrence(ctx.engine, t, { date: a.occurrence, today: seriesDay(ctx, t) }) !== null;
  },
  run: (ctx, a) => {
    const t = liveSubject(ctx, a);
    const r = t === undefined ? null : skipOccurrence(ctx.engine, t, { date: a.occurrence, today: seriesDay(ctx, t) });
    if (t === undefined || r === null) return null;
    // The skipped item is gone: a selection on it moves to the series' current one (A21, C9).
    const date = a.occurrence ?? currentOccurrence(t)!;
    if (namesOccurrence(ctx.ui.selection(), t, date)) ctx.ui.select(seriesItem(t, currentAfterSkip(t, date, r.next)));
    ctx.ui.notify({ message: r.next === undefined ? tr("Skipped") : tr("Skipped · next {date}", { date: chip(t, r.next) }), action: UNDO });
    return { kind: "data", mutations: r.mutations };
  },
};

export const detachOccurrenceCmd: Command<"task.detachOccurrence"> = {
  id: "task.detachOccurrence",
  title: tr("Edit this occurrence separately"),
  variants: forOccurrence,
  when: (ctx, a) => {
    const t = liveSubject(ctx, a);
    return t !== undefined && seriesOf(t) !== undefined;
  },
  run: (ctx, a) => {
    const t = liveSubject(ctx, a);
    const d = t === undefined ? null : detachStep(ctx, t, a.occurrence);
    if (d === null) return null;
    // A15: the copy is the way to change one occurrence's fields, so it opens and is selected.
    ctx.ui.openEditor({ id: d.holder, mode: ctx.ui.layout().narrow ? "full" : "compact" });
    ctx.ui.select({ id: d.holder });
    return { kind: "data", mutations: d.mutations };
  },
};

/** Linking tasks to a goal (goals spec §6.8); the editor's Goal chip and the page's "Add a step" use it. */
export const setGoal: Command<"task.setGoal"> = {
  id: "task.setGoal",
  title: (ctx, a) => (a.goalId === "" ? tr("Unlink from goal") : tr("Link to goal: {title}", { title: liveGoal(ctx.engine, a.goalId)?.title ?? "" }).trimEnd()),
  keywords: tk("goal, step"),
  when: (ctx, a) => (a.goalId === "" || liveGoal(ctx.engine, a.goalId) !== undefined) && a.taskIds.some((id) => liveTask(ctx, id) !== undefined),
  // The step is the lazy `goal-step` chunk's.
  run: viaGoalStep("task.setGoal"),
};

/** A step moved in its goal's own order (ADR 0069): the goal page's drag. */
export const orderGoalStep: Command<"task.orderStep"> = {
  id: "task.orderStep",
  title: tr("Move step"),
  internal: true,
  when: (ctx, a) => {
    const open = (id: string) => {
      const t = liveTask(ctx, id);
      return t !== undefined && t.goalId === a.goalId && !isClosed(t);
    };
    return liveGoal(ctx.engine, a.goalId) !== undefined && a.id !== a.after && open(a.id) && (a.after === null || open(a.after));
  },
  run: viaGoalStep("task.orderStep"),
};
