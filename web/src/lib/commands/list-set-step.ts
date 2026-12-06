import type { List } from "../core/pb/todopia/sync/v1/entities_pb";
import type { Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { liveLists, moveList, trashList } from "../model/list";
import { keysForGroupDrop, setTrashCounts } from "../model/list-set";
import { loadQuestions } from "./questions-chunk";
import type { CommandContext, CommandResult, EffectOutcome } from "./types";

// The list set forms' step (list multi-selection, ADR 0039), a lazy chunk of its own (`assets/list-set-[hash].js`,
// as convert's step): the shell keeps `list.move {ids}` / `list.delete {ids}` / `list.trash {ids}`'s arguments,
// titles and `when`, and loads this module through `list-set-chunk.ts` (preloaded at idle) before the run builds
// anything. It imports nothing of `defs/` (which loads it: a cycle), only `model`, the questions' loader and
// `./types` (types).

const cancelled: EffectOutcome = { ok: false, error: "cancelled" };

/** "1 list", "3 lists". */
const lists = (n: number) => `${n} ${n === 1 ? "list" : "lists"}`;

/** `list.trash {ids}`'s step: the DELETEs of `top` (the command's topmost lists) with one notice, "3 lists deleted" (Undo restores them all). */
export function trashSet(ctx: CommandContext, top: readonly List[], selected: number): CommandResult {
  ctx.ui.notify({ message: `${lists(selected)} deleted`, action: { label: "Undo", command: "app.undo" } });
  return { kind: "data", mutations: top.map(trashList) };
}

/**
 * `list.move {ids}`'s step over `top` (the command's topmost lists, in tree order, each allowed under `parentId`):
 * consecutively at `index` among the target's live lists without any of them (one `moveList` each, then the
 * siblings a rebalance re-keys, ADR 0006); null when they already sit there. Decided from the store, so a member
 * with no sidebar row counts too.
 */
export function moveSet(ctx: CommandContext, top: readonly List[], parentId: string | null, index: number): CommandResult | null {
  const siblings = liveLists(ctx.engine, parentId);
  const moved = new Set(top.map((l) => l.id));
  const others = siblings.filter((l) => !moved.has(l.id));
  const at = Math.min(index, others.length);
  const expected = [...others.slice(0, at), ...top, ...others.slice(at)];
  const there = top.every((l) => (l.parentId || null) === parentId) && expected.length === siblings.length && expected.every((l, i) => l.id === siblings[i]!.id);
  if (there) return null;
  const drop = keysForGroupDrop(others, top.length, index);
  const mutations: Mutation[] = top.map((l, i) => moveList(l, parentId, drop.keys[i]!));
  const byId = new Map(others.map((l) => [l.id, l]));
  for (const c of drop.changed) {
    const s = byId.get(c.id);
    if (s !== undefined) mutations.push(moveList(s, s.parentId || null, c.sortKey));
  }
  return { kind: "data", mutations };
}

/**
 * `list.delete {ids}`'s step over `top` (the command's topmost lists): when nothing but the selected lists goes,
 * their DELETEs at once (no question; ADR 0005 allows `ctx.run` only after an await); otherwise the question
 * (the lazy `questions` chunk's `deleteLists`, preloaded at idle), which runs `list.trash {ids}` on a yes.
 */
export function deleteSet(ctx: CommandContext, ids: readonly string[], top: readonly List[]): CommandResult {
  const counts = setTrashCounts(ctx.engine, ids);
  if (counts.lists === 0 && counts.tasks === 0) return trashSet(ctx, top, counts.selected);
  return { kind: "effect", done: loadQuestions().then((m) => m.deleteLists(ctx, ids, counts), () => cancelled) };
}
