import { t } from "../../core/i18n";
import { outcome } from "../auth-outcome";
import { providerName } from "../notice-messages";
import { loadQuestions } from "../questions-chunk";
import type { Command, EffectOutcome } from "../types";

// Account commands (spec M1c §5). They are effects: they call the account controller or the
// AuthClient and never touch the store. The settings screen decides which buttons apply to the
// `Me` it loaded, so link, unlink and changePassword check no state in `when`, only that they have
// arguments (the server refuses the rest).

const cancelled: EffectOutcome = { ok: false, error: "cancelled" };

let assign: (url: string) => void = (url) => window.location.assign(url);

/** A full-page navigation to a server route (an OAuth start): `account.link`, `calendars.connect`. */
export function leaveTo(url: string): void {
  assign(url);
}

/** Test-only: replaces the full-page navigation of `account.link` and `calendars.connect` (`undefined` restores it). */
export function setAssignForTest(fn: ((url: string) => void) | undefined): void {
  assign = fn ?? ((url) => window.location.assign(url));
}

export const signOut: Command<"account.signOut"> = {
  id: "account.signOut",
  server: true,
  title: t("Sign out"),
  // The question is the lazy `questions` chunk's (preloaded at idle); a failed load asks nothing and is cancelled.
  run: (ctx) => ({ kind: "effect", done: loadQuestions().then((m) => m.signOut(ctx), () => cancelled) }),
};

export const signOutAll: Command<"account.signOutAll"> = {
  id: "account.signOutAll",
  server: true,
  title: t("Sign out of all devices"),
  // The question is the lazy `questions` chunk's (preloaded at idle); a failed load asks nothing and is cancelled.
  run: (ctx) => ({ kind: "effect", done: loadQuestions().then((m) => m.signOutAll(ctx), () => cancelled) }),
};

export const changePassword: Command<"account.changePassword"> = {
  id: "account.changePassword",
  server: true,
  title: t("Change password"),
  // Refuses a call without arguments: the palette offers a command without `variants` when it is
  // available with none (spec M4a §4.1; guarded in defs.test.ts).
  when: (_ctx, a) => a !== undefined,
  run: (ctx, a) => ({
    kind: "effect",
    done: ctx.auth.changePassword(a.current, a.password).then((r) => {
      if (r.ok) ctx.ui.notify({ message: t("Password changed. Other devices were signed out.") });
      return outcome(r);
    }),
  }),
};

export const link: Command<"account.link"> = {
  id: "account.link",
  server: true,
  title: (_ctx, a) => t("Link {provider}", { provider: providerName(a.provider) }),
  // Refuses a call without arguments: the palette offers a command without `variants` when it is
  // available with none (spec M4a §4.1; guarded in defs.test.ts).
  when: (_ctx, a) => a !== undefined,
  run: (ctx, a) => {
    assign(ctx.auth.oauthStartUrl(a.provider, "link"));
    return { kind: "effect" };
  },
};

export const unlink: Command<"account.unlink"> = {
  id: "account.unlink",
  server: true,
  title: (_ctx, a) => t("Unlink {provider}", { provider: providerName(a.provider) }),
  // Refuses a call without arguments: the palette offers a command without `variants` when it is
  // available with none (spec M4a §4.1; guarded in defs.test.ts).
  when: (_ctx, a) => a !== undefined,
  // The question and the unlink are the lazy `questions` chunk's (preloaded at idle).
  run: (ctx, a) => ({ kind: "effect", done: loadQuestions().then((m) => m.unlink(ctx, a.provider, providerName(a.provider)), () => cancelled) }),
};

export const requestDelete: Command<"account.requestDelete"> = {
  id: "account.requestDelete",
  server: true,
  title: t("Delete account…"),
  run: (ctx) => {
    ctx.ui.navigate({ name: "settings", dialog: "deleteAccount" });
    return { kind: "effect" };
  },
};

export const sendDeleteCode: Command<"account.sendDeleteCode"> = {
  id: "account.sendDeleteCode",
  server: true,
  title: t("Send code"),
  run: (ctx) => ({ kind: "effect", done: ctx.auth.requestDelete().then(outcome) }),
};

export const confirmDelete: Command<"account.confirmDelete"> = {
  id: "account.confirmDelete",
  server: true,
  title: t("Delete account"),
  // Refuses a call without arguments: the palette offers a command without `variants` when it is
  // available with none (spec M4a §4.1; guarded in defs.test.ts).
  when: (_ctx, a) => a !== undefined,
  run: (ctx, a) => ({
    kind: "effect",
    done: ctx.account.deleteAccount(a.code).then((r) => {
      // A35: a deleted account leaves no subscription behind in this browser (the server's rows went
      // with the account). Not awaited: the browser's unsubscribe never holds the dialog.
      if (r.ok) void ctx.notifications.forget().catch(() => {});
      return outcome(r);
    }),
  }),
};
