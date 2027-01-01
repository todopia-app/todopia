import { clone, create } from "@bufbuild/protobuf";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import {
  EntityKind,
  ListKind,
  ListSchema,
  Op,
  TaskCoverSchema,
  type List,
  type TaskCover,
} from "../core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema, type Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { t } from "../core/i18n";
import { uuidv7 } from "../core/id";
import type { SyncEngine } from "../sync";

// List mutation builders and tree rules (M2b spec §4.2). Builders mirror
// `server/internal/sync/entity/list.go`: they send only client-settable fields and leave
// `clientMutId` (and, on a DELETE, `trashBatchId`) empty for the command runner. The tree rules
// mirror `planner.CheckAncestry` so the UI can grey out moves the server would reject; the
// server stays the authority.

export const HUES = ["blue", "green", "red", "orange", "purple", "pink", "amber", "neutral"] as const;
export type Hue = (typeof HUES)[number];

const HUE_TITLES: Record<Hue, string> = {
  blue: t("Blue"),
  green: t("Green"),
  red: t("Red"),
  orange: t("Orange"),
  purple: t("Purple"),
  pink: t("Pink"),
  amber: t("Amber"),
  neutral: t("Neutral"),
};

/** A hue's name in the UI language ("Blue"): the colour menus' rows. */
export const hueTitle = (hue: Hue): string => HUE_TITLES[hue];

/** The hue a stored colour renders as: `""` and unknown values are `neutral`. */
export function hueOf(color: string): Hue {
  return (HUES as readonly string[]).includes(color) ? (color as Hue) : "neutral";
}

/**
 * The hue after the most recently created custom list's, round robin. "Newest" is `createdAt`,
 * then id (uuidv7 is time-ordered); a list without `createdAt` (created here, delta not yet
 * arrived) is the newest of all. No custom list, or an unknown colour, gives `blue`.
 */
export function nextHue(lists: Iterable<List>): Hue {
  const at = (l: List) => (l.createdAt ? timestampMs(l.createdAt) : Infinity);
  let newest: List | undefined;
  for (const l of lists) {
    if (l.kind !== ListKind.CUSTOM) continue;
    if (!newest || at(l) > at(newest) || (at(l) === at(newest) && l.id > newest.id)) newest = l;
  }
  const i = newest ? (HUES as readonly string[]).indexOf(newest.color) : -1;
  return i < 0 ? "blue" : (HUES[(i + 1) % HUES.length] ?? "blue");
}

/** Trim and drop NUL (PostgreSQL text cannot hold U+0000). */
export function cleanName(s: string): string {
  return s.replaceAll("\u0000", "").trim();
}

/** The server's list-name limit, in runes. */
export const MAX_LIST_NAME = 200;

export function createList(o: {
  name: string;
  parentId: string | null;
  color: Hue;
  sortKey: string;
}): Mutation {
  const id = uuidv7();
  return create(MutationSchema, {
    clientMutId: "",
    id,
    entity: EntityKind.LIST,
    op: Op.CREATE,
    patch: {
      case: "list",
      value: create(ListSchema, {
        id,
        parentId: o.parentId ?? "",
        name: o.name,
        color: o.color,
        emoji: "",
        sortKey: o.sortKey,
        kind: ListKind.CUSTOM,
      }),
    },
    mask: { paths: ["name", "parent_id", "color", "emoji", "sort_key", "kind"] },
  });
}

type ListInit = Omit<Partial<List>, "$typeName" | "$unknown">;

function update(list: List, fields: ListInit, paths: string[]): Mutation {
  return create(MutationSchema, {
    clientMutId: "",
    id: list.id,
    entity: EntityKind.LIST,
    op: Op.UPDATE,
    patch: { case: "list", value: create(ListSchema, { id: list.id, ...fields }) },
    mask: { paths },
  });
}

export function renameList(list: List, name: string): Mutation {
  return update(list, { name }, ["name"]);
}

/** The list's cover as a whole (one mask path, `cover`); `undefined` removes it. Copied, never shared with the caller's (as `task.setCover`). */
export function setListCover(list: List, cover: TaskCover | undefined): Mutation {
  return update(list, { cover: cover === undefined ? undefined : clone(TaskCoverSchema, cover) }, ["cover"]);
}

export function setListColor(list: List, color: Hue): Mutation {
  return update(list, { color }, ["color"]);
}

/** Re-parent and reposition; within the same parent only `sort_key` is sent. */
export function moveList(list: List, parentId: string | null, sortKey: string): Mutation {
  const parent = parentId ?? "";
  return parent === list.parentId
    ? update(list, { sortKey }, ["sort_key"])
    : update(list, { parentId: parent, sortKey }, ["parent_id", "sort_key"]);
}

/** Soft delete (trash). `trashBatchId` stays "": the runner fills it with a fresh uuidv7. */
export function trashList(list: List): Mutation {
  return create(MutationSchema, {
    clientMutId: "",
    id: list.id,
    entity: EntityKind.LIST,
    op: Op.DELETE,
    trashBatchId: "",
  });
}

export type ListTree = Pick<SyncEngine, "lists" | "listsIn" | "tasksIn">;

const MAX_DEPTH = 10;

/** Depth of a list, 1 = top level. A missing ancestor ends the walk. */
export function listDepth(e: ListTree, id: string): number {
  let depth = 1;
  let cur = e.lists.get(id);
  // `depth <= MAX_DEPTH * 10` only guards against a cycle in corrupt data.
  while (cur?.parentId && depth <= MAX_DEPTH * 10) {
    cur = e.lists.get(cur.parentId);
    if (cur) depth++;
  }
  return depth;
}

/**
 * Height of the live subtree rooted at a list, 1 = a leaf. A `seen` set keeps a transient cycle
 * in the optimistic view (a pending local move over a confirmed remote one) from recursing forever.
 */
export function subtreeHeight(e: ListTree, id: string, seen: Set<string> = new Set()): number {
  seen.add(id);
  let deepest = 0;
  for (const child of e.listsIn(id)) {
    if (child.deletedAt || seen.has(child.id)) continue;
    deepest = Math.max(deepest, subtreeHeight(e, child.id, seen));
  }
  return deepest + 1;
}

/** Whether the list may be placed under `parentId` (`null` = top level): the client mirror of the server's list rules. */
export function canMoveList(e: ListTree, id: string, parentId: string | null): boolean {
  const l = e.lists.get(id);
  if (!l || l.kind === ListKind.INBOX || l.deletedAt) return false;
  if (parentId === null) return subtreeHeight(e, id) <= MAX_DEPTH;
  if (parentId === id) return false;
  const p = e.lists.get(parentId);
  if (!p || p.deletedAt || p.kind === ListKind.INBOX) return false;
  for (let cur: List | undefined = p, n = 0; cur?.parentId && n <= MAX_DEPTH * 10; n++) {
    if (cur.parentId === id) return false;
    cur = e.lists.get(cur.parentId);
  }
  return listDepth(e, parentId) + subtreeHeight(e, id) <= MAX_DEPTH;
}

/**
 * Live descendant lists, and live tasks (subtasks included) of the list and its live descendants.
 * Cycle-safe like `subtreeHeight`.
 */
export function trashCounts(
  e: ListTree,
  id: string,
  seen: Set<string> = new Set(),
): { lists: number; tasks: number } {
  seen.add(id);
  let lists = 0;
  let tasks = e.tasksIn(id).filter((t) => !t.deletedAt).length;
  for (const child of e.listsIn(id)) {
    if (child.deletedAt || seen.has(child.id)) continue;
    const sub = trashCounts(e, child.id, seen);
    lists += 1 + sub.lists;
    tasks += sub.tasks;
  }
  return { lists, tasks };
}

/** Live lists under a parent in order; the top level excludes the Inbox. */
export function liveLists(e: ListTree, parentId: string | null): List[] {
  return e.listsIn(parentId).filter((l) => !l.deletedAt && l.kind !== ListKind.INBOX);
}

/**
 * The live custom lists among `ids` (the Inbox, trashed and unknown ids dropped, each once) in the sidebar's
 * order: depth-first over `liveLists`. A `seen` set stops a transient cycle in the optimistic view.
 */
export function listTreeOrder(e: ListTree, ids: readonly string[]): List[] {
  const want = new Set(ids);
  const out: List[] = [];
  const seen = new Set<string>();
  const walk = (parentId: string | null) => {
    for (const l of liveLists(e, parentId)) {
      if (out.length === want.size) return;
      if (seen.has(l.id)) continue;
      seen.add(l.id);
      if (want.has(l.id)) out.push(l);
      walk(l.id);
    }
  };
  walk(null);
  return out;
}

/** `listTreeOrder` without the lists that have an ancestor among `ids`: those travel inside it. */
export function topmostLists(e: ListTree, ids: readonly string[]): List[] {
  const set = listTreeOrder(e, ids);
  const chosen = new Set(set.map((l) => l.id));
  return set.filter((l) => {
    let cur = l.parentId ? e.lists.get(l.parentId) : undefined;
    for (let n = 0; cur && n <= MAX_DEPTH * 10; n++) {
      if (chosen.has(cur.id)) return false;
      cur = cur.parentId ? e.lists.get(cur.parentId) : undefined;
    }
    return true;
  });
}
