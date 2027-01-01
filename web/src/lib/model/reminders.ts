import { create } from "@bufbuild/protobuf";
import { t as tr, tn } from "../core/i18n";
import {
  DayReminderSchema,
  ReminderSchema,
  ScheduleKind,
  type Reminder as PbReminder,
  type Task,
} from "../core/pb/todopia/sync/v1/entities_pb";
import { formatTime } from "../core/time";
import type { SyncEngine } from "../sync";

// Reminders (M5c spec §4.1, §6.1; ADR 0018): a task's list relative to its start, and the user's two
// defaults. A leaf of `model` (plan R18): `schedule`, `task` and `repeat` build on it, so it imports
// none of them (a `Schedule` fits `remindersFor`'s `next`). The rules mirror
// `server/internal/planner/reminder` (bounds, at most 5, one kind, the canonical order) and
// `planner/task.Normalize` (no schedule ⇒ none, the other kind dropped); the builders write the
// cleared or converted list explicitly so undo restores it (A2, O2).

export type Reminder = { kind: "timed"; beforeMin: number } | { kind: "allDay"; daysBefore: number; minute: number };
export type ReminderKind = Reminder["kind"];
export interface ReminderDefaults {
  timed: readonly Reminder[];
  allDay: readonly Reminder[];
}

export const MAX_REMINDERS = 5;
const MAX_BEFORE_MIN = 40_320;
const MAX_DAYS_BEFORE = 28;
const MAX_MINUTE = 1439;
const NINE_AM = 540;

/** Both defaults empty: the default "no reminder" (O3), also while the settings row is absent. */
export const NO_DEFAULTS: ReminderDefaults = Object.freeze({ timed: Object.freeze([]), allDay: Object.freeze([]) });

/** The reminder a kind change falls back to when the new kind's default is empty (A2): "At start" / "On the day · 09:00". */
export function basicReminder(kind: ReminderKind): Reminder {
  return kind === "timed" ? { kind, beforeMin: 0 } : { kind, daysBefore: 0, minute: NINE_AM };
}

/** The pb list as plain reminders; an entry with no arm set is skipped. */
export function remindersOf(list: readonly PbReminder[]): Reminder[] {
  const out: Reminder[] = [];
  for (const r of list) {
    if (r.kind.case === "beforeMin") out.push({ kind: "timed", beforeMin: r.kind.value });
    else if (r.kind.case === "day") out.push({ kind: "allDay", daysBefore: r.kind.value.daysBefore, minute: r.kind.value.minute });
  }
  return out;
}

export function toPb(list: readonly Reminder[]): PbReminder[] {
  return list.map((r) =>
    create(ReminderSchema, {
      kind:
        r.kind === "timed"
          ? { case: "beforeMin", value: r.beforeMin }
          : { case: "day", value: create(DayReminderSchema, { daysBefore: r.daysBefore, minute: r.minute }) },
    }),
  );
}

export function reminderCode(r: Reminder): string {
  return r.kind === "timed" ? `b${r.beforeMin}` : `d${r.daysBefore}m${r.minute}`;
}

/** Equal lists, order included (both canonical when they come from a row or `canonical`). */
export function sameReminders(a: readonly Reminder[], b: readonly Reminder[]): boolean {
  return a.length === b.length && a.every((r, i) => reminderCode(r) === reminderCode(b[i]!));
}

const within = (n: number, max: number) => Number.isInteger(n) && n >= 0 && n <= max;

function inBounds(r: Reminder): boolean {
  return r.kind === "timed" ? within(r.beforeMin, MAX_BEFORE_MIN) : within(r.daysBefore, MAX_DAYS_BEFORE) && within(r.minute, MAX_MINUTE);
}

/** Across kinds timed first, as the server's `reminder.Less`. */
const rank = (r: Reminder): [number, number, number] => (r.kind === "timed" ? [0, -r.beforeMin, 0] : [1, -r.daysBefore, r.minute]);

/** The canonical order, earliest fire first (A1): timed by `beforeMin` descending; all-day by `daysBefore` descending, then `minute` ascending. */
function compare(a: Reminder, b: Reminder): number {
  const x = rank(a);
  const y = rank(b);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** Sorted canonically, unique, at most 5, one kind, in bounds (A1); null when invalid. */
export function canonical(list: readonly Reminder[]): Reminder[] | null {
  if (list.length > MAX_REMINDERS || !list.every(inBounds) || list.some((r) => r.kind !== list[0]!.kind)) return null;
  const sorted = [...list].sort(compare);
  for (let i = 1; i < sorted.length; i++) if (compare(sorted[i - 1]!, sorted[i]!) === 0) return null;
  return sorted;
}

/** R22: `At start`, `1 h 30 min before`, `2 days 3 h before`; `On the day · 09:00`, `The day before · 09:00`, `2 weeks before · 5:00 PM`. */
export function reminderLabel(r: Reminder, hour12: boolean): string {
  if (r.kind === "timed") {
    if (r.beforeMin === 0) return tr("At start");
    const days = Math.floor(r.beforeMin / 1440);
    const hours = Math.floor((r.beforeMin % 1440) / 60);
    const minutes = r.beforeMin % 60;
    const parts = [days > 0 ? tn(days, "{n} day", "{n} days") : "", hours > 0 ? tr("{h} h", { h: hours }) : "", minutes > 0 ? tr("{m} min", { m: minutes }) : ""];
    return tr("{duration} before", { duration: parts.filter(Boolean).join(" ") });
  }
  const n = r.daysBefore;
  const day = n === 0 ? tr("On the day") : n === 1 ? tr("The day before") : n % 7 === 0 ? tn(n / 7, "{n} week before", "{n} weeks before") : tn(n, "{n} day before", "{n} days before");
  return `${day} · ${formatTime(r.minute, hour12)}`;
}

const TIMED_PRESETS = [0, 5, 10, 15, 30, 60, 120, 1440];
const ALL_DAY_PRESETS = [0, 1, 2, 7];

/** The "+ Add reminder" menu and the palette's defaults (spec §4.1), in canonical order reversed (nearest first). */
export function presets(kind: ReminderKind): Reminder[] {
  return kind === "timed"
    ? TIMED_PRESETS.map((beforeMin) => ({ kind, beforeMin }))
    : ALL_DAY_PRESETS.map((daysBefore) => ({ kind, daysBefore, minute: NINE_AM }));
}

/** A stored list as a valid list of `kind`, else none (the server validates both defaults; a bad row reads as "no reminder"). */
function listOf(list: readonly PbReminder[], kind: ReminderKind): readonly Reminder[] {
  const c = canonical(remindersOf(list));
  return c !== null && c.every((r) => r.kind === kind) ? c : [];
}

/** The user's defaults; empty while the settings row is absent (or there is no user). */
export function reminderDefaults(engine: Pick<SyncEngine, "settingsOf">, userId: string | undefined): ReminderDefaults {
  const s = userId === undefined ? undefined : engine.settingsOf(userId);
  if (s === undefined) return NO_DEFAULTS;
  return { timed: listOf(s.defaultRemindersTimed, "timed"), allDay: listOf(s.defaultRemindersAllDay, "allDay") };
}

/** A2: [] → []; a list of `kind` → itself; else the kind's default, or the basic reminder when that is empty. */
export function convertReminders(list: readonly Reminder[], kind: ReminderKind, d: ReminderDefaults): Reminder[] {
  if (list.length === 0) return [];
  if (list.every((r) => r.kind === kind)) return [...list];
  return d[kind].length > 0 ? [...d[kind]] : [basicReminder(kind)];
}

/**
 * What a schedule change to `next` writes (A2, A3, O2); undefined = leave the reminders alone (and
 * unmasked, A28). No date: `[]` when the task has reminders. A task without reminders: the kind's
 * default on its first date (from no schedule), nothing on a move or a kind change. A task with
 * reminders: nothing within their kind, the conversion on a kind change.
 */
export function remindersFor(t: Task, next: { kind: "none" | "allDay" | "timed" }, d: ReminderDefaults): readonly Reminder[] | undefined {
  if (next.kind === "none") return t.reminders.length > 0 ? [] : undefined;
  const list = remindersOf(t.reminders);
  if (list.length === 0) {
    const firstDate = t.scheduleKind !== ScheduleKind.ALL_DAY && t.scheduleKind !== ScheduleKind.TIMED;
    return firstDate && d[next.kind].length > 0 ? [...d[next.kind]] : undefined;
  }
  return list.every((r) => r.kind === next.kind) ? undefined : convertReminders(list, next.kind, d);
}
