import type { Task } from "../core/pb/todopia/sync/v1/entities_pb";
import type { ArchiveKind, ArchiveRow, Persistence } from "./persistence";

/** The archive reads `gather` needs (a `Persistence`, or a test double). */
export type ArchivePort = Pick<Persistence, "archiveGet" | "archiveByOwner">;

/** Subtasks nest at most 10 levels deep (spec §3), so no chain or subtree is longer. */
const MAX_DEPTH = 10;

/**
 * The archived rows an admission or a promotion brings into the store (ADR 0014; plan R4): the
 * archived tasks among `ids`; their archived parent chain (at most 10 levels; it stops at a held or
 * missing parent); the archived subtree of every id, breadth-first (it does not descend below a
 * held subtask); and the archived links of every gathered task and of every id. Each row once; rows
 * `held` (already in the store as the caller counts it) are skipped. A held id has no archive row to
 * read its parent from: `parentOf` names it (the caller's own copy), so a promoted task brings its
 * archived ancestors too. Reads the archive only, never the network.
 */
export async function gather(
  port: ArchivePort,
  ws: string,
  ids: readonly string[],
  held: (kind: ArchiveKind, id: string) => boolean,
  parentOf?: (id: string) => string | undefined,
): Promise<ArchiveRow[]> {
  const asked = [...new Set(ids)];
  if (asked.length === 0) return [];
  const out = new Map<string, ArchiveRow>();
  const key = (kind: ArchiveKind, id: string) => `${kind}:${id}`;
  const take = (r: ArchiveRow): void => {
    const k = key(r.kind, r.row.id);
    if (!out.has(k) && !held(r.kind, r.row.id)) out.set(k, r);
  };
  const archivedTask = (id: string) => out.has(key("task", id));

  const roots = await port.archiveGet(
    ws,
    asked.filter((id) => !held("task", id)).map((id) => ({ kind: "task" as const, id })),
  );
  for (const r of roots) take(r);

  // The parent chain and the subtree are independent reads; run them side by side. They share
  // `out`, so neither may depend on which of them took a row first: a task can be both an asked
  // task's ancestor and another asked task's subtask.
  const ancestors = async () => {
    const chain: ArchiveRow[] = [];
    let parents = asked.map((id) => (archivedTask(id) ? (out.get(key("task", id))!.row as Task).parentTaskId : parentOf?.(id)));
    for (let depth = 0; depth < MAX_DEPTH; depth++) {
      const want = [...new Set(parents.filter((p): p is string => !!p && !held("task", p) && !archivedTask(p)))];
      if (want.length === 0) break;
      const found = await port.archiveGet(ws, want.map((id) => ({ kind: "task" as const, id })));
      const next: string[] = [];
      for (const r of found) {
        if (held(r.kind, r.row.id)) continue;
        take(r);
        chain.push(r);
        next.push((r.row as Task).parentTaskId);
      }
      parents = next;
    }
    // The chain's links; their other subtasks (the asked tasks' siblings) stay archived.
    if (chain.length > 0) {
      for (const r of await port.archiveByOwner(ws, chain.map((c) => c.row.id))) {
        if (r.kind === "task_tag") take(r);
      }
    }
  };

  const subtree = async () => {
    // One `byOwner` read per level answers the level's links and its direct subtasks. It descends
    // below every archived subtask it meets once, whoever took the row (never below a held one).
    const expanded = new Set(asked);
    let owners = asked;
    for (let depth = 0; depth <= MAX_DEPTH && owners.length > 0; depth++) {
      const next: string[] = [];
      for (const r of await port.archiveByOwner(ws, owners)) {
        take(r);
        if (r.kind !== "task" || held("task", r.row.id) || expanded.has(r.row.id)) continue;
        expanded.add(r.row.id);
        next.push(r.row.id);
      }
      owners = next;
    }
  };

  await Promise.all([ancestors(), subtree()]);
  return [...out.values()];
}

