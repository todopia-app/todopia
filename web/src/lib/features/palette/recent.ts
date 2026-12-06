// The palette's recent history (spec M4a §5.4, R14): per device, in `localStorage` under
// `tp.palette.recent`, at most 20 entries, most recent first; a repeat moves to the top. Every
// access is guarded: a private window, blocked storage or a quota error leaves the palette working
// without history. Whether an entry is still valid (a command available with those args, a live
// list or task) is decided where it is shown (`rankRows`).

export const RECENT_KEY = "tp.palette.recent";
export const MAX_RECENT = 20;

export type RecentItem = { type: "command"; id: string; args?: unknown } | { type: "list"; id: string } | { type: "task"; id: string };

type Reader = Pick<Storage, "getItem">;
type ReaderWriter = Pick<Storage, "getItem" | "setItem">;

/** The same entry: the type, the id and (for a command) the arguments. */
export function sameItem(a: RecentItem, b: RecentItem): boolean {
  if (a.type !== b.type || a.id !== b.id) return false;
  if (a.type !== "command" || b.type !== "command") return true;
  return JSON.stringify(a.args) === JSON.stringify(b.args);
}

/** A command run on a set (args with `items`, ADR 0023): never history, a recent row must not act on an old set (multi-selection R14). */
const onSet = (args: unknown) => typeof args === "object" && args !== null && Object.hasOwn(args, "items");

function parseItem(v: unknown): RecentItem | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "string") return undefined;
  if (o.type === "list" || o.type === "task") return { type: o.type, id: o.id };
  if (o.type === "command" && !onSet(o.args)) return o.args === undefined ? { type: "command", id: o.id } : { type: "command", id: o.id, args: o.args };
  return undefined;
}

/** The stored history; unknown or malformed entries are skipped, anything unreadable is `[]`. */
export function readRecent(s: Reader | undefined): RecentItem[] {
  try {
    const raw = s?.getItem(RECENT_KEY);
    if (!raw) return [];
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    const out: RecentItem[] = [];
    for (const v of data) {
      const item = parseItem(v);
      if (item) out.push(item);
      if (out.length === MAX_RECENT) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** Puts `item` at the top (removing an equal entry) and keeps the newest 20; a command run on a set is not stored. */
export function pushRecent(s: ReaderWriter | undefined, item: RecentItem): void {
  if (!s || (item.type === "command" && onSet(item.args))) return;
  try {
    const next = [item, ...readRecent(s).filter((r) => !sameItem(r, item))].slice(0, MAX_RECENT);
    s.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // no history on this device
  }
}
