import { t } from "../core/i18n";
import type { ProviderName } from "../auth";
import type { NotifyError } from "../model/notifications.svelte";

// The messages the shell itself shows (M5d R-S3: the rest, `messages.ts`, is a lazy chunk, the reject notices' texts too): the OAuth
// redirect errors (`linkResult`), and the failures of `notifications.*`. The auth
// codes the settings screen and the sign-in screens show live in `messages.ts` with the full `messageFor`.

/** The `?error=` codes of the OAuth redirects (M1b spec §2.4). */
export type OAuthErrorCode = "oauth_failed" | "oauth_email_unverified" | "oauth_identity_taken" | "oauth_cancelled";

const OAUTH_CODES: ReadonlySet<string> = new Set<OAuthErrorCode>([
  "oauth_failed",
  "oauth_email_unverified",
  "oauth_identity_taken",
  "oauth_cancelled",
]);

export function isOAuthErrorCode(v: string | null): v is OAuthErrorCode {
  return v !== null && OAUTH_CODES.has(v);
}

/** The failures of `notifications.*` (M5c R20): a refusal is `cancelled`, which has no message. */
export type NotifyErrorCode = Exclude<NotifyError, "cancelled">;

/** The codes this module words: the OAuth redirect errors and the notifications' failures (a superset of the push client's). */
export type ShellErrorCode = OAuthErrorCode | NotifyErrorCode;

// Record: a code added to either union without a message is a compile error.
export const SHELL_MESSAGES: Record<ShellErrorCode, string> = {
  rate_limited: t("Too many attempts. Try again in a moment."),
  unauthenticated: t("You are signed out. Sign in again."),
  unavailable: t("The server is unavailable. Try again in a moment."),
  network: t("Cannot reach the server. Check your connection and try again."),
  oauth_failed: t("Signing in with that provider failed. Try again or use another method."),
  oauth_email_unverified: t("That provider has no verified email for you. Verify it there, or use another method."),
  oauth_identity_taken: t("That account is already linked to another user."),
  oauth_cancelled: t("Sign-in was cancelled."),
  push_disabled: t("Notifications aren't set up on this server."),
  bad_subscription: t("This browser's push service isn't supported."),
  permission_denied: t("Notifications are off in this browser."),
  push_unsupported: t("This browser can't show notifications."),
};

/**
 * One English sentence for an OAuth or notifications code. The full `messageFor` (every auth code,
 * `retryAfter`) is `messages.ts`'s, for the lazy screens; the commands' barrel exports only this one.
 */
export function messageFor(code: ShellErrorCode): string {
  return SHELL_MESSAGES[code];
}

const PROVIDER_NAMES: Record<ProviderName, string> = {
  google: "Google",
  github: "GitHub",
  linkedin: "LinkedIn",
};

/** The display name of an OAuth provider (command titles, notices, the settings screen). */
export function providerName(provider: ProviderName): string {
  return PROVIDER_NAMES[provider];
}
