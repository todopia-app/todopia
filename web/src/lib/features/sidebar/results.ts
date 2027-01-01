import { timestampMs } from "@bufbuild/protobuf/wkt";
import { TaskStatus, type List, type Task } from "../../core/pb/todopia/sync/v1/entities_pb";
import { t } from "../../core/i18n";
import { formatDay, instantOfMs, localDay } from "../../core/time";
import { plainTitle } from "../../core/title-links";
import { hueOf, type Hue } from "../../model/list";
import { listDisplayName } from "../../model/list-name";
import { scheduleLabel, scheduleOf } from "../../model/schedule";
import { isClosed, isWontDo } from "../../model/task";
import type { SearchHit, SearchResult } from "../../search";
import { scanRows } from "./rows";

// The sidebar's search results as rows (M4b spec §7.2–§7.5), pure: what `SearchResults.svelte`
// renders windowed, the second line of a result, and the order the arrow keys walk.

export type ResultRow =
  /** A hit whose task the store holds, not trashed. Key `o:<id>` (open section) or `c:<id>` (Completed). */
  | { kind: "task"; key: string; id: string; hit: SearchHit }
  /** "Completed (N)": `count` is the answer's `doneTotal`. */
  | { kind: "toggle"; key: "toggle"; count: number; open: boolean }
  /** "N more — refine the search": hits past the caps that are not shown. */
  | { kind: "more"; key: "more"; count: number };

/**
 * The rows of an answer: the open hits, then "Completed (N)" when any done task matches, then the
 * done hits when it is open, then a footer when a shown section is capped. A hit whose task is not
 * `live` (gone or trashed by now) is skipped. While "Completed" is open but the answer was asked
 * without done hits (the re-ask is on its way), the section is empty and counts nothing as more.
 */
export function resultRows(r: SearchResult, doneOpen: boolean, live: (id: string) => boolean): ResultRow[] {
  const rows: ResultRow[] = [];
  for (const hit of r.open) if (live(hit.id)) rows.push({ kind: "task", key: `o:${hit.id}`, id: hit.id, hit });
  let more = r.openTotal - r.open.length;
  if (r.doneTotal > 0) {
    rows.push({ kind: "toggle", key: "toggle", count: r.doneTotal, open: doneOpen });
    if (doneOpen) {
      for (const hit of r.done) if (live(hit.id)) rows.push({ kind: "task", key: `c:${hit.id}`, id: hit.id, hit });
      if (r.done.length > 0) more += r.doneTotal - r.done.length;
    }
  }
  if (more > 0) rows.push({ kind: "more", key: "more", count: more });
  return rows;
}

/**
 * The second line of a result (A33): the list's hue, then the snippet or "List · date · in Parent";
 * `backlog` (a backlog task, M5a A17) puts the "Backlog" mark first.
 */
export type Meta = ({ hue: Hue; snippet: NonNullable<SearchHit["snippet"]> } | { hue: Hue; text: string }) & { backlog?: true };

/**
 * A result's meta line. A description-only hit (`!inTitle`) with a snippet shows the snippet; any
 * other shows the list's name, the date (the schedule's label as the editor's date chip shows it;
 * a closed task without a schedule: its closing date, "Done 3 Mar 2025" or "Won't do 3 Mar 2025") and "in <parent>" for a
 * subtask whose parent the store holds. A backlog task's meta carries `backlog: true` either way. The list's name is its
 * display name (`inbox`: the Inbox's id, shown in the UI language).
 */
export function resultMeta(
  task: Task,
  hit: SearchHit,
  e: { lists: ReadonlyMap<string, List>; tasks: ReadonlyMap<string, Task> },
  zone: string,
  hour12: boolean,
  inbox?: string,
): Meta {
  const list = e.lists.get(task.listId);
  const hue = hueOf(list && !list.deletedAt ? list.color : "");
  const mark = task.status === TaskStatus.BACKLOG ? { backlog: true as const } : {};
  if (!hit.inTitle && hit.snippet) return { hue, snippet: hit.snippet, ...mark };
  const parts: string[] = [];
  if (list && !list.deletedAt) parts.push(listDisplayName(list, inbox));
  const s = scheduleOf(task);
  if (s.kind !== "none") parts.push(scheduleLabel(s, zone, hour12));
  else if (isClosed(task) && task.completedAt) {
    const d = localDay(instantOfMs(timestampMs(task.completedAt)), zone);
    const date = `${formatDay(d, "date")} ${d.year}`;
    parts.push(isWontDo(task) ? t("Won't do {date}", { date }) : t("Done {date}", { date }));
  }
  const parent = task.parentTaskId ? e.tasks.get(task.parentTaskId) : undefined;
  if (parent && !parent.deletedAt) {
    const pt = plainTitle(parent.title);
    parts.push(t("in {title}", { title: pt.trim() === "" ? t("Untitled task") : pt }));
  }
  return { hue, text: parts.join(" · "), ...mark };
}

/**
 * Where `↓` / `↑` go from the row `key` (A19): the next or previous task row or the "Completed"
 * toggle (the footer is no stop); `"field"` above the first; `undefined` past the last or for a key
 * that is not a stop.
 */
export function nextStop(rows: readonly ResultRow[], key: string, dir: 1 | -1): string | "field" | undefined {
  const stops = rows.filter((r) => r.kind !== "more").map((r) => r.key);
  const i = stops.indexOf(key);
  if (i < 0) return undefined;
  if (i + dir < 0) return "field";
  return stops[i + dir];
}

/**
 * Where `j` / `k` go from row `from` (M4c spec §6.2, A10; -1 or `rows.length` start at either end,
 * a start past an end counts as that end):
 * the index of the next (1) / previous (-1) task row, `undefined` at the end. The toggle and the
 * footer are no task items.
 */
export const nextTaskStop = (rows: readonly ResultRow[], from: number, by: 1 | -1) => scanRows(rows, from, by, (r) => r.kind === "task");

/**
 * Where focus goes when the row `key` that held it left the results (A30): the row itself if it is
 * still there, else the next stop of `prev` still in `next`, else the previous one; `undefined`
 * when none survives (the field takes it).
 */
export function survivingStop(prev: readonly ResultRow[], next: readonly ResultRow[], key: string): string | undefined {
  const alive = new Set(next.filter((r) => r.kind !== "more").map((r) => r.key));
  if (alive.has(key)) return key;
  const stops = prev.filter((r) => r.kind !== "more").map((r) => r.key);
  const at = stops.indexOf(key);
  if (at < 0) return undefined;
  for (let i = at + 1; i < stops.length; i++) if (alive.has(stops[i]!)) return stops[i];
  for (let i = at - 1; i >= 0; i--) if (alive.has(stops[i]!)) return stops[i];
  return undefined;
}
