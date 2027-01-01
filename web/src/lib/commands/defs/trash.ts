import { t, tk } from "../../core/i18n";
import { loadedRareSteps, loadRareSteps, type RareSteps } from "../rare-steps-chunk";
import { loadQuestions } from "../questions-chunk";
import type { Command, CommandContext, CommandResult, EffectOutcome, RunOutcome } from "../types";

// The trash commands (M5a spec §5.1, A21-A23, ADR 0016): Restore is an ordinary undoable step;
// Delete forever and Empty trash ask first and then run their internal data half with `undo: false`
// (no undo entry, redo kept: "forever" is not undone). They act on a batch's root (`model/trash`),
// so only the trash panel offers them with arguments; no variants. The questions are the lazy
// `questions` chunk's (`questions.ts`) and the steps with `model/trash` the lazy `rare-steps` chunk's
// (`trash-step.ts`, preloaded at idle): before it has landed `when` is a cheap shell predicate (a
// root was passed; a batch is in the trash), exact once loaded, and a run is an effect that loads
// the chunk and runs the command again (ADR 0005).

const cancelled: EffectOutcome = { ok: false, error: "cancelled" };

/** Whether the trash has an entry to empty: before the step lands, a batch exists (a nested one alone does not count: the step's check is exact). */
const canEmpty = (ctx: CommandContext) => loadedRareSteps()?.canEmpty(ctx) ?? ctx.engine.trashBatches().length > 0;

/**
 * `step` of the loaded chunk, or, before it has landed, an effect that loads it and runs `again` (the same
 * command; one command, one undo step, `when` re-checked). A failed load writes nothing and resolves
 * cancelled, and so does a run that throws after it (callers drop the promise: a rejection would be unhandled).
 */
function viaTrashStep(step: (m: RareSteps) => CommandResult | null, again: () => RunOutcome): CommandResult | null {
  const m = loadedRareSteps();
  if (m !== undefined) return step(m);
  const outcome = (o: RunOutcome): EffectOutcome | Promise<EffectOutcome> => (o === "ran" ? { ok: true } : o === "unavailable" || o === "paywall" ? cancelled : o);
  return { kind: "effect", done: loadRareSteps().then(() => outcome(again()), () => cancelled).catch(() => cancelled) };
}

export const restore: Command<"trash.restore"> = {
  id: "trash.restore",
  server: true,
  title: t("Restore"),
  // No arguments (the palette): unavailable.
  when: (ctx, a) => a !== undefined && (loadedRareSteps()?.canRestore(ctx, a) ?? true),
  run: (ctx, a) =>
    viaTrashStep(
      (m) => m.restore(ctx, a),
      () => ctx.run("trash.restore", a),
    ),
};

export const purge: Command<"trash.purge"> = {
  id: "trash.purge",
  input: true,
  server: true,
  title: t("Delete forever"),
  danger: true,
  // A nested entry may go (only its restore waits for its container, A20); a non-root may not.
  when: (ctx, a) => a !== undefined && (loadedRareSteps()?.canPurge(ctx, a) ?? true),
  // The question is the lazy `questions` chunk's (preloaded at idle); a failed load asks nothing and is cancelled.
  run: (ctx, a) => ({ kind: "effect", done: loadQuestions().then((m) => m.purge(ctx, a), () => cancelled) }),
};

export const purgeNow: Command<"trash.purgeNow"> = {
  id: "trash.purgeNow",
  server: true,
  title: t("Delete forever"),
  internal: true,
  danger: true,
  when: (ctx, a) => a !== undefined && (loadedRareSteps()?.canPurge(ctx, a) ?? true),
  // The question loaded the step before it asked, so this runs it at once; a direct run before that loads it first.
  run: (ctx, a) =>
    viaTrashStep(
      (m) => m.purgeNow(ctx, a),
      () => ctx.run("trash.purgeNow", a),
    ),
};

export const empty: Command<"trash.empty"> = {
  id: "trash.empty",
  input: true,
  server: true,
  title: t("Empty trash"),
  keywords: tk("trash, delete forever, clear"),
  danger: true,
  when: (ctx) => canEmpty(ctx),
  // The question is the lazy `questions` chunk's, as `trash.purge`'s.
  run: (ctx) => ({ kind: "effect", done: loadQuestions().then((m) => m.empty(ctx), () => cancelled) }),
};

export const emptyNow: Command<"trash.emptyNow"> = {
  id: "trash.emptyNow",
  server: true,
  title: t("Empty trash"),
  internal: true,
  danger: true,
  when: (ctx) => canEmpty(ctx),
  // One batch PURGE per entry that is not nested (the nested ones go with their container, A23), one step, no undo entry.
  run: (ctx) =>
    viaTrashStep(
      (m) => m.emptyNow(ctx),
      () => ctx.run("trash.emptyNow"),
    ),
};
