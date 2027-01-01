import { ListKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { liveLists } from "../model/list";
import { listTitle } from "../model/list-name";
import type { SyncEngine } from "../sync";

// What the `ListPicker` shows (M2b spec §5.2): the live lists as a flat, ordered array, and the
// filter over it. Pure, so the component keeps only the typed text and the active row.

/** One pickable list: `path` is its ancestors' names (outermost first), `depth` 1 = top level. */
export interface ListEntry {
  id: string;
  name: string;
  path: string[];
  depth: number;
}

type Tree = Pick<SyncEngine, "lists" | "listsIn" | "tasksIn">;

/** The Inbox first, then the live lists depth-first in order. A `seen` set stops a transient cycle in the optimistic view. */
export function listEntries(e: Tree): ListEntry[] {
  const out: ListEntry[] = [];
  const inbox = e.listsIn(null).find((l) => l.kind === ListKind.INBOX && !l.deletedAt);
  if (inbox) out.push({ id: inbox.id, name: listTitle(inbox), path: [], depth: 1 });
  const seen = new Set<string>();
  const walk = (parentId: string | null, path: string[]) => {
    for (const l of liveLists(e, parentId)) {
      if (seen.has(l.id)) continue;
      seen.add(l.id);
      out.push({ id: l.id, name: l.name, path, depth: path.length + 1 });
      walk(l.id, [...path, l.name]);
    }
  };
  walk(null, []);
  return out;
}

/** Entries whose name contains the (trimmed) query, case-insensitively, in their order; an empty query keeps all. */
export function filterLists(entries: readonly ListEntry[], query: string): ListEntry[] {
  const q = query.trim().toLowerCase();
  if (q === "") return [...entries];
  return entries.filter((e) => e.name.toLowerCase().includes(q));
}
