import { plainTitle } from "../../core/title-links";
import { isNote, isWontDo } from "../../model/task";
import type { Goal, List, Tag, Task } from "../../core/pb/todopia/sync/v1/entities_pb";
import { batchInfo, type TrashRoot, type TrashTree } from "../../model/trash";

// The trash panel's entries (M5a spec §7.1, A19, A20, A35): one per batch with a single root and a
// container that is not missing, newest deletion first. Pure over the engine's batch index and a
// clock; titles, counts and day labels live here, in the lazy chunk, not in the command layer.

export interface TrashEntry {
  root: TrashRoot;
  /** `List “Work”, 2 lists and 12 tasks` (A19). */
  title: string;
  /** "Deleted 3 days ago · 27 days left" (A19, A35). */
  meta: string;
  /** The trashed container's display name when nested (A20): Restore is unavailable. */
  blockedBy?: string;
  /** The root is a note (notes spec §5.2): its entry shows the note mark in the task icon's place. */
  note?: true;
  /** The root is a won't-do task (Won't do 2026-11-22): its entry shows the ✕ in the task icon's place. */
  wontDo?: true;
  deletedAt: number;
}

/** The server purges a batch this many days after its deletion (the worker's `trash-purge`). */
export const TRASH_DAYS = 30;

const DAY = 86_400_000;

/** Whole days left before the purge: `ceil((deletedAt + 30 d − now) / 1 d)`, within 0 … 30. */
export function daysLeft(deletedAtMs: number, nowMs: number): number {
  return Math.min(TRASH_DAYS, Math.max(0, Math.ceil((deletedAtMs + TRASH_DAYS * DAY - nowMs) / DAY)));
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** A name as the texts quote it: `“Work”`, or "Untitled list" for an empty one. */
const quoted = (name: string, kind: TrashRoot["kind"]) => (name === "" ? `Untitled ${kind}` : `“${name}”`);

/** The entry's title from the root's own row (`BatchInfo.row`, the store's object: nothing is looked up again). */
function title(r: TrashRoot, row: List | Task | Tag | Goal, rows: { lists: number; tasks: number; checkins: number }): string {
  if (r.kind === "tag") {
    const name = (row as Tag).name;
    return name === "" ? "Untitled tag" : `Tag ${quoted(name, "tag")}`;
  }
  if (r.kind === "goal") {
    // Goals spec §4.4: `Goal “Run”` and N check-ins (none named while the delete is pending: the server trashes them).
    const name = (row as Goal).title;
    const base = name === "" ? "Untitled goal" : `Goal ${quoted(name, "goal")}`;
    return rows.checkins > 0 ? `${base} and ${plural(rows.checkins, "check-in", "check-ins")}` : base;
  }
  if (r.kind === "task") {
    const base = quoted(plainTitle((row as Task).title), "task");
    return rows.tasks > 1 ? `${base} and ${plural(rows.tasks - 1, "subtask", "subtasks")}` : base;
  }
  const name = (row as List).name;
  const base = name === "" ? "Untitled list" : `List ${quoted(name, "list")}`;
  // The batch holds its root and what went with it; a pending DELETE holds the root alone until the
  // server answers (the client does not cascade), so only the counts that are known are named.
  const parts = [
    ...(rows.lists > 1 ? [plural(rows.lists - 1, "list", "lists")] : []),
    ...(rows.tasks > 0 ? [plural(rows.tasks, "task", "tasks")] : []),
  ];
  return parts.length === 0 ? base : parts.length === 1 ? `${base} and ${parts[0]}` : `${base}, ${parts[0]} and ${parts[1]}`;
}

function deleted(deletedAt: number, nowMs: number): string {
  const ago = Math.max(0, Math.floor((nowMs - deletedAt) / DAY));
  return ago === 0 ? "Deleted today" : ago === 1 ? "Deleted yesterday" : `Deleted ${ago} days ago`;
}

export function trashEntries(e: TrashTree, nowMs: number): TrashEntry[] {
  const out: TrashEntry[] = [];
  for (const batch of e.trashBatches()) {
    const info = batchInfo(e, batch);
    if (info.root === undefined || info.row === undefined || info.container === "missing") continue;
    let blockedBy: string | undefined;
    let tail: string;
    if (info.container === "trashed" && info.containerRow !== undefined) {
      const c = info.containerRow;
      blockedBy = c.kind === "list" ? quoted(c.row.name, "list") : quoted(plainTitle(c.row.title), "task");
      tail = `In ${blockedBy}, which is in the trash`;
    } else {
      const left = daysLeft(info.deletedAt, nowMs);
      tail = left === 0 ? "Deleted for good today" : `${plural(left, "day", "days")} left`;
    }
    const rootTask = info.root.kind === "task" ? (info.row as Task) : undefined;
    out.push({
      root: info.root,
      title: title(info.root, info.row, { lists: info.rows.lists.length, tasks: info.rows.tasks.length, checkins: info.rows.goalCheckins.length }),
      meta: `${deleted(info.deletedAt, nowMs)} · ${tail}`,
      ...(blockedBy === undefined ? {} : { blockedBy }),
      ...(rootTask !== undefined && isNote(rootTask) ? { note: true as const } : {}),
      ...(rootTask !== undefined && isWontDo(rootTask) ? { wontDo: true as const } : {}),
      deletedAt: info.deletedAt,
    });
  }
  // Ties by batch id, newest first too (UUIDv7 ids sort by time).
  return out.sort((a, b) => b.deletedAt - a.deletedAt || (a.root.batch < b.root.batch ? 1 : a.root.batch > b.root.batch ? -1 : 0));
}
