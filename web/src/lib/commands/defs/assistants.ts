import { t } from "../../core/i18n";
import { loadAssistants } from "../assistants-chunk";
import { SETTINGS_SECTIONS } from "../settings-sections";
import type { Command, EffectOutcome } from "../types";

// The AI assistants' commands (AI assistants spec §1.1, §6; invariant 2). The screen is Settings → AI assistants (a lazy
// chunk); Disconnect's question and both server calls are the lazy `assistants-step` chunk's (`assistants-step.ts`).
// Neither call is an undo step (like `import.undo`): a connection and an assistant's change live on the server, and an
// undo's mutations reach the store through sync. Both need the section's arguments, so the palette never offers them.

const cancelled: EffectOutcome = { ok: false, error: "cancelled" };

export const open: Command<"assistants.open"> = {
  id: "assistants.open",
  server: true,
  title: t("Connect an AI assistant…"),
  // The section's own words: "claude" finds this row as well as "Settings: AI assistants".
  keywords: SETTINGS_SECTIONS.find((s) => s.id === "assistants")!.words,
  when: (ctx) => !!ctx.account.engine,
  run: (ctx) => {
    ctx.ui.navigate({ name: "settings", section: "assistants" });
    return { kind: "effect" };
  },
};

export const disconnect: Command<"assistants.disconnect"> = {
  id: "assistants.disconnect",
  server: true,
  danger: true,
  title: (_ctx, a) => t("Disconnect {name}…", { name: a.name }),
  when: (ctx, a) => !!(a && ctx.account.engine),
  // A failed load asks nothing and is cancelled, as the import's undo.
  run: (ctx, a) => ({ kind: "effect", done: loadAssistants().then((m) => m.disconnectStep(ctx, a), () => cancelled) }),
};

export const undo: Command<"assistants.undo"> = {
  id: "assistants.undo",
  server: true,
  title: (_ctx, a) => t("Undo: {summary}", { summary: a.summary }),
  when: (ctx, a) => !!(a && ctx.account.engine),
  run: (ctx, a) => ({ kind: "effect", done: loadAssistants().then((m) => m.undoStep(ctx, a), () => cancelled) }),
};
