import { t } from "../../core/i18n";
import { loadImport } from "../import-chunk";
import type { Command, EffectOutcome } from "../types";
import { leaveTo } from "./account";

// The import's commands (TickTick spec 2026-11-22 §10, Todoist spec 2026-12-20 §8; invariant 2: every action is a command). The screen is
// Settings → Import (a lazy chunk); the undo's question and call are the lazy `import` chunk's (`import-step.ts`).
// Both need the account's engine (the screen is the settings'), and neither is an undo step: an import changes
// the store through the server's reset, not through a mutation of this device.

const cancelled: EffectOutcome = { ok: false, error: "cancelled" };

export const open: Command<"import.open"> = {
  id: "import.open",
  server: true,
  title: t("Import from TickTick or Todoist…"),
  when: (ctx) => !!ctx.account.engine,
  run: (ctx) => {
    ctx.ui.navigate({ name: "settings", section: "import" });
    return { kind: "effect" };
  },
};

export const connectMicrosoft: Command<"import.connectMicrosoft"> = {
  id: "import.connectMicrosoft",
  server: true,
  title: t("Sign in with Microsoft"),
  // The Import section passes its workspace once the server says that it offers this; the palette has none.
  searchOnly: true,
  when: (ctx, a) => !!(a && ctx.account.engine),
  run: (_, a) => {
    leaveTo(`/api/import/microsoft-todo/connect?ws=${encodeURIComponent(a.ws)}`);
    return { kind: "effect" };
  },
};

export const undo: Command<"import.undo"> = {
  id: "import.undo",
  server: true,
  title: t("Undo import"),
  // The Import section's run rows pass the run and its numbers; the palette has neither.
  searchOnly: true,
  when: (ctx, a) => !!(a && ctx.account.engine),
  // A failed load asks nothing and is cancelled, as the trash's questions.
  run: (ctx, a) => ({ kind: "effect", done: loadImport().then((m) => m.undoStep(ctx, a), () => cancelled) }),
};
