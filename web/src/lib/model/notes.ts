import { timestampMs } from "@bufbuild/protobuf/wkt";
import { TaskStatus, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import type { SyncEngine } from "../sync";
import { isNote } from "./task";

// The notes of every list together (spec 2027-01-01 one note, ADR 0102): the Notes page's order, and what an empty one is.

/** When a note was last changed, in ms; one the server has not answered for yet is the newest of all. */
export const changedMs = (t: Task): number => (t.updatedAt ? timestampMs(t.updatedAt) : Infinity);

const MAX_STEPS = 100; // against a cycle in corrupt data

/** In no trash, nor under anything that is: a list or a task takes what it holds along once the server has answered. */
function isKept(e: Pick<SyncEngine, "tasks" | "lists">, t: Task): boolean {
  for (let task: Task | undefined = t, n = 0; task !== undefined && n < MAX_STEPS; n++) {
    if (task.deletedAt) return false;
    task = task.parentTaskId ? e.tasks.get(task.parentTaskId) : undefined;
  }
  let list = e.lists.get(t.listId);
  if (list === undefined) return false;
  for (let n = 0; list !== undefined && n < MAX_STEPS; n++) {
    if (list.deletedAt) return false;
    list = list.parentId ? e.lists.get(list.parentId) : undefined;
  }
  return true;
}

/** Every note of every list, nested ones too: the pinned ones first, then the one changed last. */
export function notesInOrder(e: Pick<SyncEngine, "tasks" | "lists">): Task[] {
  const notes: { t: Task; at: number }[] = [];
  for (const t of e.tasks.values()) if (t.status === TaskStatus.NOTE && isKept(e, t)) notes.push({ t, at: changedMs(t) });
  return notes
    .sort((a, b) => Number(b.t.pinned) - Number(a.t.pinned) || (a.at === b.at ? (a.t.id < b.t.id ? 1 : -1) : b.at - a.at))
    .map(({ t }) => t);
}

/** A note with nothing in it: no title, no text, no cover and nothing under it. */
export const isBlankNote = (e: Pick<SyncEngine, "childrenOf">, t: Task): boolean =>
  isNote(t) && !t.deletedAt && t.title.trim() === "" && t.descriptionMd.trim() === "" && t.cover === undefined && e.childrenOf(t.id).every((c) => c.deletedAt !== undefined);
