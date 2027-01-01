import { t } from "../core/i18n";
import { createImportClient, errorText, type ImportClient } from "../imports/client";
import { undoConfirm, undoDoneText } from "../imports/summary";
import type { CommandArgs, CommandContext, EffectOutcome } from "./types";

// The undo of an import (TickTick import spec §5.7, §10), a lazy chunk of its own (`assets/import-step-[hash].js`, loaded by
// `import-chunk.ts`): ask first with the run's numbers, then call the server, which deletes the run's entities for
// good. An effect, never an undo step (nothing to restore, like Delete forever); the devices pick the result up
// through the server's reset. A failure is a notice with the failure's sentence; the section reloads its list when
// the outcome settles, whatever it was (an `already_undone` means the list was stale). It imports nothing of `defs/`
// (which loads it: a cycle), only `lib/imports` and `./types` (types).

const cancelled: EffectOutcome = { ok: false, error: "cancelled" };

export async function undoStep(ctx: CommandContext, a: CommandArgs["import.undo"], client: ImportClient = createImportClient()): Promise<EffectOutcome> {
  // Read before the question: a sign-out while it is open must not leave the call without a workspace.
  const ws = ctx.account.account?.workspaceId;
  if (ws === undefined) return { ok: false, error: "unavailable" };
  const { title, body } = undoConfirm(a.counts);
  if (!(await ctx.ui.confirm({ title, body, confirmLabel: t("Delete for good"), danger: true }))) return cancelled;
  const r = await client.undo(ws, a.runId);
  if (r.ok) {
    ctx.ui.notify({ message: undoDoneText(r.value) });
    return { ok: true };
  }
  ctx.ui.notify({ tone: "error", message: errorText(r.code, r.version) });
  return { ok: false, error: "unavailable" };
}
