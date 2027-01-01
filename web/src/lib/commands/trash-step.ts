import { t } from "../core/i18n";
import { isBatchRoot, purgeBatch, restoreStep, topRoots, type TrashRoot } from "../model/trash";
import type { CommandContext, CommandResult } from "./types";

// The trash commands' steps (M5a spec §5.1, A21-A23, ADR 0016), part of the lazy `rare-steps` chunk
// (`assets/rare-steps-[hash].js`, `rare-steps.ts`) with `model/trash`: the shell keeps `trash.restore`,
// `trash.purgeNow` and `trash.emptyNow`'s titles and arguments and loads this module through `rare-steps-chunk.ts`
// (preloaded at idle) before a run builds anything. Before it lands their `when` is the shell's cheap
// predicate (the panel, a lazy chunk, is the only caller with arguments); once loaded it is the exact check
// below. It imports nothing of `defs/` (which loads it: a cycle), only `model` and `./types` (types).

const RESTORED = { list: t("List restored"), task: t("Task restored"), tag: t("Tag restored"), goal: t("Goal restored") } as const;

const UNDO = { label: t("Undo"), command: "app.undo" } as const;

/** `trash.restore`'s check: the batch's root, whose container is live (a nested root waits for its container, A20). */
export const canRestore = (ctx: CommandContext, a: TrashRoot): boolean => restoreStep(ctx.engine, a) !== null;

/** `trash.purgeNow`'s check: a batch's root; a nested one may go (only its restore waits, A20), a non-root may not. */
export const canPurge = (ctx: CommandContext, a: TrashRoot): boolean => isBatchRoot(ctx.engine, a);

/** `trash.emptyNow`'s check: an entry that is not nested is left (a nested one goes with its container, A23). */
export const canEmpty = (ctx: CommandContext): boolean => topRoots(ctx.engine).length > 0;

/** `trash.restore`'s step: the batch RESTORE (and what reopening needs) with the notice; an ordinary undoable step. */
export function restore(ctx: CommandContext, a: TrashRoot): CommandResult | null {
  const mutations = restoreStep(ctx.engine, a);
  if (mutations === null) return null;
  ctx.ui.notify({ message: RESTORED[a.kind], action: UNDO });
  return { kind: "data", mutations };
}

/** `trash.purgeNow`'s step: one batch PURGE (the server takes the nested older batches too); no undo entry (ADR 0016). */
export function purgeNow(ctx: CommandContext, a: TrashRoot): CommandResult | null {
  return isBatchRoot(ctx.engine, a) ? { kind: "data", mutations: [purgeBatch(a)], undo: false } : null;
}

/** `trash.emptyNow`'s step: one batch PURGE per entry that is not nested, one step, no undo entry. */
export function emptyNow(ctx: CommandContext): CommandResult | null {
  const roots = topRoots(ctx.engine);
  return roots.length === 0 ? null : { kind: "data", mutations: roots.map(purgeBatch), undo: false };
}
