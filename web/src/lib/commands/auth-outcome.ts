import type { AuthErrorCode, Result } from "../auth";
import type { EffectOutcome } from "./types";

// An auth call's result as an effect's outcome: the account commands' (`defs/account.ts`) and the lazy
// `questions` chunk's (`questions.ts`, Unlink), which cannot import `defs/`.

/** `{ok: true}`, or the auth error's code (with its `retryAfter` when there is one). */
export function outcome<T>(r: Result<T>): EffectOutcome {
  if (r.ok) return { ok: true };
  const { code, retryAfter } = r.error;
  return retryAfter === undefined
    ? { ok: false, error: code satisfies AuthErrorCode }
    : { ok: false, error: code, retryAfter };
}
