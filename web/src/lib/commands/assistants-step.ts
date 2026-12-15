import { createAssistantsClient, errorText, type AssistantResult, type AssistantsClient, type UndoOutcome } from "../assistants/client";
import type { CommandArgs, CommandContext, EffectOutcome } from "./types";

// The AI assistants' server calls (AI assistants spec §1.1, §4, §6), a lazy chunk of its own (loaded by
// `assistants-chunk.ts`): a connection's Disconnect, which asks first, and the Undo of an assistant's change, which does
// not. Effects, never undo steps: a disconnect lives on the server, an undo's mutations reach every device through sync.
// Each says its outcome in a notice: the undo what was undone and kept (the server's own wording, `tools/undo.go`
// `undoSummary`), a failure its sentence from `errorText`, a refused undo also what blocked it. It imports nothing of
// `defs/` (which loads it: a cycle), only `lib/assistants`' client and `./types` (types).

const cancelled: EffectOutcome = { ok: false, error: "cancelled" };
const unavailable: EffectOutcome = { ok: false, error: "unavailable" };

/** A refused undo names at most this many blockers in its notice; the rest are counted. */
const REASONS_SHOWN = 3;

/** Asks, then ends the connection on the server; a connection gone already counts as done. */
export async function disconnectStep(ctx: CommandContext, a: CommandArgs["assistants.disconnect"], client: AssistantsClient = createAssistantsClient()): Promise<EffectOutcome> {
  const yes = await ctx.ui.confirm({ title: `Disconnect ${a.name}?`, body: "It will no longer see or change your plan.", confirmLabel: "Disconnect", danger: true });
  if (!yes) return cancelled;
  const r = await client.disconnect(a.grantId);
  if (r.ok || r.code === "not_found") return { ok: true };
  ctx.ui.notify({ tone: "error", message: errorText(r.code) });
  return unavailable;
}

/**
 * Undoes the change on the server and says what was undone and what kept the person's later changes. A change undone
 * already (by the assistant's `undo_change`, in another tab) counts as done, as a disconnect's `not_found` does: the
 * notice says so and the section's row reads "Undone" instead of offering an Undo that can only fail again.
 */
export async function undoStep(ctx: CommandContext, a: CommandArgs["assistants.undo"], client: AssistantsClient = createAssistantsClient()): Promise<EffectOutcome> {
  const r = await client.undo(a.actionId);
  if (r.ok) {
    ctx.ui.notify({ message: undoneText(r.value) });
    return { ok: true };
  }
  if (r.code === "already_undone") {
    ctx.ui.notify({ message: errorText(r.code) });
    return { ok: true };
  }
  ctx.ui.notify({ tone: "error", message: failureText(r) });
  return unavailable;
}

/** "Undone." and, when something was kept, how many, named by their kind ("2 tasks", "1 list", "3 items" when mixed). */
function undoneText(o: UndoOutcome): string {
  if (o.kept === 0) return "Undone.";
  const noun = (o.keptKind || "item") + (o.kept > 1 ? "s" : "");
  const kept = `${o.kept} ${noun} kept the changes you made afterwards.`;
  return o.undone === 0 ? `Nothing was undone: ${kept}` : `Undone. ${kept}`;
}

/** The failure's sentence; a refused undo adds what blocked it, in the server's plain words. */
function failureText(r: Extract<AssistantResult<unknown>, { ok: false }>): string {
  const text = errorText(r.code);
  const reasons = r.reasons ?? [];
  if (reasons.length === 0) return text;
  const shown = reasons.slice(0, REASONS_SHOWN).map((x) => `${x.title || "Untitled"}: ${x.reason}`);
  const more = reasons.length > REASONS_SHOWN ? [`And ${reasons.length - REASONS_SHOWN} more.`] : [];
  return [text, ...shown, ...more].join(" ");
}
