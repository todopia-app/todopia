import { isApplePlatform, type CommandId, type Commands } from "../../commands";
import { TaskStatus, type Task } from "../../core/pb/todopia/sync/v1/entities_pb";
import { englishOf, inEnglish, lang, t } from "../../core/i18n";
import { plainTitle } from "../../core/title-links";
import { hueOf } from "../../model/list";
import { listTitle } from "../../model/list-name";
import { isClosed, isNote, isWontDo } from "../../model/task";
import { matchQuery, type Match } from "../../search/fuzzy";
import type { SyncEngine } from "../../sync";
import { formatShortcut } from "../../widgets";
import { listEntries } from "../../widgets/list-filter";
import type { RecentItem } from "./recent";

// The palette's rows (spec M4a §5.2–§5.4), pure: the command snapshot taken at each open, the
// ranking of commands and lists per keystroke, the recent section, and the task rows built from the
// worker's hits. The component keeps only the query, the active row and the task answer.

export const MAX_COMMANDS = 8;
export const MAX_LISTS = 5;
export const MAX_TASKS = 20;
export const MAX_RECENT_SHOWN = 5;
/** A recent item scores as if it matched one word start better (`fuzzy.ts`'s word-start bonus). */
const RECENT_BOOST = 8;

export const PALETTE_GROUPS = ["Tasks", "Navigation", "Calendar", "Goals", "Sidebar", "General", "Settings"] as const;
export type PaletteGroup = (typeof PALETTE_GROUPS)[number];

const PREFIX_GROUP: Record<string, PaletteGroup> = {
  nav: "Navigation",
  goal: "Goals",
  calendar: "Calendar",
  sidebar: "Sidebar",
  task: "Tasks",
  list: "Tasks",
  tag: "Tasks",
  settings: "Settings",
  theme: "Settings",
  motto: "Settings",
  mascot: "Settings",
  weather: "Settings",
  calendars: "Settings",
  notifications: "Settings",
};

const GROUP_LABELS: Record<PaletteGroup, string> = {
  Tasks: t("Tasks"),
  Navigation: t("Navigation"),
  Calendar: t("Calendar"),
  Goals: t("Goals"),
  Sidebar: t("Sidebar"),
  General: t("General"),
  Settings: t("Settings"),
};

/** A group's name in the UI language (its key is the English one). */
export const groupLabel = (g: string): string => (Object.hasOwn(GROUP_LABELS, g) ? GROUP_LABELS[g as PaletteGroup] : g);

/** Domain group for the palette's browse sections and search context (keeps ShortcutSheet's 4 groups intact). */
export const paletteGroupOf = (id: string): PaletteGroup => PREFIX_GROUP[id.slice(0, id.indexOf("."))] ?? "General";

/** Partitions empty-query commands into non-empty domain sections in `PALETTE_GROUPS` order, preserving registry order within. */
export function groupCommands(rows: readonly PaletteRow[]): Array<{ key: string; label: string; rows: PaletteRow[] }> {
  const by: Partial<Record<PaletteGroup, PaletteRow[]>> = {};
  for (const r of rows) {
    const g = (r.kind === "command" && PALETTE_GROUPS.includes(r.context as PaletteGroup) ? r.context : "General") as PaletteGroup;
    (by[g] ??= []).push(r);
  }
  return PALETTE_GROUPS.flatMap((g) => (by[g] ? [{ key: `group:${g.toLowerCase()}`, label: groupLabel(g), rows: by[g] }] : []));
}

export type PaletteRow =
  | { kind: "command"; id: CommandId; args?: unknown; title: string; hint?: string; context: string; match?: Match }
  | { kind: "list"; id: string; title: string; color: string; context: string; match?: Match }
  | { kind: "task"; id: string; title: string; done: boolean; context: string; backlog?: true; note?: true; wontDo?: true };

/** One command row of the snapshot; `text` / `keywords` make it a `Matchable` (prepared at open). */
export interface CommandEntry {
  id: CommandId;
  args?: unknown;
  title: string;
  text: string;
  keywords: readonly string[];
  hint?: string;
  group: string;
  /** Only an answer to a typed query: left out of the empty palette's list (the command's `searchOnly`). */
  searchOnly?: true;
}

/** One live list; `text` is its name, `color` its hue's ink, `path` its ancestors' names. */
export interface ListSourceEntry {
  id: string;
  text: string;
  color: string;
  path: string;
}

export interface TaskInfo {
  id: string;
  title: string;
  done: boolean;
  context: string;
  /** A backlog task (M5a A17): its row shows the "Backlog" mark before the context. */
  backlog?: true;
  /** A note (notes spec §5.2): its row shows the note mark in the checkbox's place; it is open, never done. */
  note?: true;
  /** A won't-do task (Won't do 2026-11-22): closed (`done` true), its row shows the ✕ in the box. */
  wontDo?: true;
}

export type SnapshotSource = Pick<Commands, "ids" | "variants" | "meta" | "keywords" | "available" | "title" | "keyFor">;

// The per-id argument types cannot be checked for a runtime row; `when` validates what it needs.
type Loose = { available(id: CommandId, a?: unknown): boolean; title(id: CommandId, a?: unknown): string };

/**
 * Every row the palette can offer right now, in registry order: each available variant of a
 * command with `variants`, or the command once when it is available without arguments. Internal
 * commands never show. An argful command without variants refuses (or throws on) a call without
 * arguments (guarded in `defs.test.ts`), so a throwing `available` or `title` drops the row. A
 * row's hint is the key that runs exactly it (`keyFor`, ADR 0015: `D` on "Day view").
 */
export function commandSnapshot(commands: SnapshotSource, apple: boolean = isApplePlatform()): CommandEntry[] {
  const loose = commands as unknown as Loose;
  const out: CommandEntry[] = [];
  for (const id of commands.ids()) {
    const { internal, searchOnly } = commands.meta(id);
    if (internal) continue;
    const group = paletteGroupOf(id);
    const variants = commands.variants(id);
    for (const args of variants ?? [undefined]) {
      try {
        if (!loose.available(id, args)) continue;
        const title = loose.title(id, args);
        const key = commands.keyFor(id, args);
        const hint = key === undefined ? undefined : formatShortcut(key, apple);
        // In another language the English title finds it too: a title made at module load is looked up, one made here is made again.
        const again = lang() === "en" ? title : inEnglish(() => loose.title(id, args));
        const english = again === title ? englishOf(title) : again;
        const keywords = commands.keywords(id, args);
        const entry: CommandEntry = { id, title, text: title, keywords: english === undefined ? keywords : [...keywords, english], hint, group };
        if (variants !== undefined) entry.args = args;
        if (searchOnly) entry.searchOnly = true;
        out.push(entry);
      } catch {
        // needs arguments it was not given
      }
    }
  }
  return out;
}

/** The live lists, the Inbox first, then tree order (the list picker's order). */
export function listSource(engine: Pick<SyncEngine, "lists" | "listsIn" | "tasksIn">): ListSourceEntry[] {
  return listEntries(engine).map((e) => ({
    id: e.id,
    text: e.name,
    color: `var(--pop-${hueOf(engine.lists.get(e.id)?.color ?? "")}-ink)`,
    path: e.path.join(" / "),
  }));
}

/** A live task as a row: its title, done flag (closed: done or won't do), context (its list; for a subtask, `List › Parent`),
 *  backlog mark, note mark and won't-do mark. */
export function taskInfo(engine: Pick<SyncEngine, "tasks" | "lists">, id: string): TaskInfo | undefined {
  const t: Task | undefined = engine.tasks.get(id);
  if (!t || t.deletedAt) return undefined;
  const list = engine.lists.get(t.listId);
  const listName = list === undefined ? "" : listTitle(list);
  const parent = t.parentTaskId ? engine.tasks.get(t.parentTaskId) : undefined;
  const context = parent ? `${listName} › ${plainTitle(parent.title)}` : listName;
  const info: TaskInfo = { id: t.id, title: plainTitle(t.title), done: isClosed(t), context };
  if (t.status === TaskStatus.BACKLOG) info.backlog = true;
  if (isNote(t)) info.note = true;
  if (isWontDo(t)) info.wontDo = true;
  return info;
}

/** The worker's open and done hits as rows: live tasks only, open before done (by the live task, so a
 *  task completed since the answer moves down), the worker's order within each, at most 20. */
export function taskRows(
  hits: { open: readonly { id: string }[]; done: readonly { id: string }[] },
  info: (id: string) => TaskInfo | undefined,
): Extract<PaletteRow, { kind: "task" }>[] {
  const open: TaskInfo[] = [];
  const done: TaskInfo[] = [];
  for (const h of [...hits.open, ...hits.done]) {
    const t = info(h.id);
    if (t) (t.done ? done : open).push(t);
  }
  return [...open, ...done].slice(0, MAX_TASKS).map((t) => ({ kind: "task", ...t }));
}

const commandKey = (id: string, args: unknown) => `${id}\u0000${JSON.stringify(args)}`;

function commandRow(e: CommandEntry, match?: Match): PaletteRow {
  const row: PaletteRow = { kind: "command", id: e.id, title: e.title, hint: e.hint, context: e.group, match };
  if (e.args !== undefined) row.args = e.args;
  return row;
}

function listRow(e: ListSourceEntry, match?: Match): PaletteRow {
  return { kind: "list", id: e.id, title: e.text, color: e.color, context: e.path, match };
}

/** The best matches, at most `cap`, score descending, ties in source order. */
function ranked<T extends { text: string; keywords?: readonly string[] }>(
  query: string,
  rows: readonly T[],
  boosted: (row: T) => boolean,
  cap: number,
): Array<{ row: T; match: Match }> {
  const hits: Array<{ row: T; match: Match; score: number }> = [];
  for (const row of rows) {
    const match = matchQuery(query, row);
    if (match) hits.push({ row, match, score: match.score + (boosted(row) ? RECENT_BOOST : 0) });
  }
  hits.sort((a, b) => b.score - a.score); // stable: ties keep the source order
  return hits.slice(0, cap);
}

/**
 * The rows above the tasks. Empty query: "Recent" (up to 5 still-valid items, most recent first:
 * a command still in the snapshot with those args, a live list, a live task), then every command
 * row in registry order but the search-only ones, no lists. With a query: no recent section; at most 8 commands and 5 lists,
 * a recent item boosted.
 */
export function rankRows(
  query: string,
  snapshot: readonly CommandEntry[],
  lists: readonly ListSourceEntry[],
  recent: readonly RecentItem[],
  task: (id: string) => TaskInfo | undefined,
): { recent: PaletteRow[]; commands: PaletteRow[]; lists: PaletteRow[] } {
  if (query.trim() === "") {
    const byKey = new Map(snapshot.map((e) => [commandKey(e.id, e.args), e]));
    const listById = new Map(lists.map((l) => [l.id, l]));
    const rows: PaletteRow[] = [];
    for (const item of recent) {
      if (rows.length === MAX_RECENT_SHOWN) break;
      if (item.type === "command") {
        const e = byKey.get(commandKey(item.id, item.args));
        if (e) rows.push(commandRow(e));
      } else if (item.type === "list") {
        const l = listById.get(item.id);
        if (l) rows.push(listRow(l));
      } else {
        const t = task(item.id);
        if (t) rows.push({ kind: "task", id: t.id, title: t.title, done: t.done, context: t.context, ...(t.note ? { note: true as const } : {}), ...(t.wontDo ? { wontDo: true as const } : {}) });
      }
    }
    return { recent: rows, commands: snapshot.filter((e) => !e.searchOnly).map((e) => commandRow(e)), lists: [] };
  }
  const recentCommands = new Set<string>();
  const recentLists = new Set<string>();
  for (const item of recent) {
    if (item.type === "command") recentCommands.add(commandKey(item.id, item.args));
    else if (item.type === "list") recentLists.add(item.id);
  }
  return {
    recent: [],
    commands: ranked(query, snapshot, (e) => recentCommands.has(commandKey(e.id, e.args)), MAX_COMMANDS).map((h) => commandRow(h.row, h.match)),
    lists: ranked(query, lists, (l) => recentLists.has(l.id), MAX_LISTS).map((h) => listRow(h.row, h.match)),
  };
}

/** A title split at the matched ranges (`Match.ranges`, sorted, non-overlapping) for bold rendering. */
export function highlight(text: string, ranges: Match["ranges"] | undefined): Array<{ text: string; bold: boolean }> {
  const out: Array<{ text: string; bold: boolean }> = [];
  let at = 0;
  for (const [a, b] of ranges ?? []) {
    if (a > at) out.push({ text: text.slice(at, a), bold: false });
    if (b > a) out.push({ text: text.slice(a, b), bold: true });
    at = b;
  }
  if (at < text.length || out.length === 0) out.push({ text: text.slice(at), bold: false });
  return out;
}
