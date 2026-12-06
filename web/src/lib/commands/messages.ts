import type { AuthErrorCode } from "../auth";
import { RejectCode } from "../core/pb/todopia/sync/v1/entities_pb";
import { SHELL_MESSAGES, type NotifyErrorCode, type OAuthErrorCode, type ShellErrorCode } from "./notice-messages";

// The full table of English error copy (M5d R-S3): the shell keeps only `notice-messages.ts`, so this
// module is a lazy chunk, reached by the settings screen, the sign-in screens, `CodeStep` (all by
// path: the commands' barrel does not export it), `account.unlink`'s failure notice and the reject notices (`app/reject.ts`; both dynamic imports).
// What `notice-messages.ts` words is re-exported, so one import has everything.
export { isOAuthErrorCode, providerName } from "./notice-messages";
export type { NotifyErrorCode, OAuthErrorCode } from "./notice-messages";

// Record: a code added to the auth union without a message is a compile error (the rest are `SHELL_MESSAGES`').
const AUTH_MESSAGES: Record<Exclude<AuthErrorCode, ShellErrorCode>, string> = {
  invalid_request: "Something is wrong with that request. Check what you entered and try again.",
  invalid_email: "That email address does not look right.",
  weak_password: "Choose a password of 10 to 128 characters.",
  invalid_code: "That code is not right. Check the email and try again.",
  code_expired: "This code has expired. Send a new one.",
  invalid_credentials: "Wrong email or password.",
  forbidden_origin: "This request was blocked. Reload the page and try again.",
  account_exists: "An account with this email already exists. Sign in instead.",
  no_password: "This account has no password. Use Forgot password to set one.",
  last_method: "You cannot remove your only way to sign in. Add a password or link another provider first.",
  mail_failed: "We could not send the email. Try again in a moment.",
  not_found: "This feature is not available.",
  method_not_allowed: "That action is not supported.",
};

const MESSAGES: Record<AuthErrorCode | OAuthErrorCode | NotifyErrorCode, string> = { ...SHELL_MESSAGES, ...AUTH_MESSAGES };

/** One English sentence for an error code; `retryAfter` (seconds) names the wait of `rate_limited`. */
export function messageFor(code: AuthErrorCode | OAuthErrorCode | NotifyErrorCode, retryAfter?: number): string {
  if (code === "rate_limited" && retryAfter !== undefined) {
    return `Too many attempts. Try again in ${retryAfter} ${retryAfter === 1 ? "second" : "seconds"}.`;
  }
  return MESSAGES[code];
}

// Record: a code added to the enum without a message is a compile error.
const REJECT_MESSAGES: Record<RejectCode, string> = {
  [RejectCode.UNSPECIFIED]: "The server rejected a change.",
  [RejectCode.DELETED]: "That item was deleted on another device.",
  [RejectCode.NOT_FOUND]: "That item no longer exists.",
  [RejectCode.INVALID]: "That change is not valid.",
  [RejectCode.DEPTH_EXCEEDED]: "Items cannot be nested that deeply.",
  [RejectCode.CYCLE]: "An item cannot be moved into itself.",
  [RejectCode.INBOX_IMMUTABLE]: "The Inbox cannot be changed.",
  [RejectCode.HAS_CHILDREN]: "That item still has items inside it.",
  [RejectCode.FORBIDDEN]: "You are not allowed to change that item.",
  [RejectCode.QUOTA_EXCEEDED]: "Not enough space for this file.",
  [RejectCode.PAYMENT_REQUIRED]: "Your access has ended. Choose a plan to keep editing.",
};

/** One English sentence for a code of a rejected mutation (the text of a reject notice). */
export function rejectMessage(code: RejectCode): string {
  return REJECT_MESSAGES[code];
}
