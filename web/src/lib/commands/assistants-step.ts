import { t, tn } from "../core/i18n";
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
  const yes = await ctx.ui.confirm({ title: t("Disconnect {name}?", { name: a.name }), body: t("It will no longer see or change your plan."), confirmLabel: t("Disconnect"), danger: true });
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

/** What kept the person's later changes, by its kind. */
function keptText({ kept: n, keptKind }: UndoOutcome): string {
  switch (keptKind) {
    case "task":
      return tn(n, "{n} task kept the changes you made afterwards.", "{n} tasks kept the changes you made afterwards.");
    case "list":
      return tn(n, "{n} list kept the changes you made afterwards.", "{n} lists kept the changes you made afterwards.");
    case "tag":
      return tn(n, "{n} tag kept the changes you made afterwards.", "{n} tags kept the changes you made afterwards.");
    case "goal":
      return tn(n, "{n} goal kept the changes you made afterwards.", "{n} goals kept the changes you made afterwards.");
    default:
      return tn(n, "{n} item kept the changes you made afterwards.", "{n} items kept the changes you made afterwards.");
  }
}

/** "Undone." and, when something was kept, how many, named by their kind ("2 tasks", "1 list", "3 items" when mixed). */
function undoneText(o: UndoOutcome): string {
  if (o.kept === 0) return t("Undone.");
  const kept = keptText(o);
  return o.undone === 0 ? t("Nothing was undone: {kept}", { kept }) : t("Undone. {kept}", { kept });
}

/** The failure's sentence; a refused undo adds what blocked it, in the server's plain words. */
function failureText(r: Extract<AssistantResult<unknown>, { ok: false }>): string {
  const text = errorText(r.code);
  const reasons = r.reasons ?? [];
  if (reasons.length === 0) return text;
  const shown = reasons.slice(0, REASONS_SHOWN).map((x) => `${x.title || t("Untitled")}: ${x.reason}`);
  const more = reasons.length > REASONS_SHOWN ? [t("And {n} more.", { n: reasons.length - REASONS_SHOWN })] : [];
  return [text, ...shown, ...more].join(" ");
}
