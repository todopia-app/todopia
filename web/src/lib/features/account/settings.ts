import type { AuthErrorCode, Result, ProviderName } from "../../auth";
import { providerName, type EffectOutcome, type RunOutcome } from "../../commands";

// Pure helpers of the settings screen (spec M1c §5): the provider rows and the plumbing between
// a command's outcome and the forms that show its error.

export interface ProviderRow {
  provider: ProviderName;
  name: string;
  linked: boolean;
}

/**
 * The providers the server enables, then any linked provider it no longer lists (it must stay
 * unlinkable), each with its state from `Me`.
 */
export function providerRows(enabled: readonly ProviderName[], linked: readonly ProviderName[]): ProviderRow[] {
  const all = [...enabled, ...linked.filter((p) => !enabled.includes(p))];
  return all.map((provider) => ({ provider, name: providerName(provider), linked: linked.includes(provider) }));
}

/** "Google", "Google and GitHub", "Google, GitHub and LinkedIn". */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The outcome of `commands.run`: a command without an effect promise (or not run) is a success with nothing to show. */
export function settle(r: RunOutcome): Promise<EffectOutcome> {
  return typeof r === "string" ? Promise.resolve({ ok: true }) : r;
}

/** An outcome as the `Result` that `CodeStep` expects. */
export function toResult(o: EffectOutcome): Result<void> {
  if (o.ok) return { ok: true, value: undefined };
  // `cancelled` comes only from confirmations, which the code and password commands do not have; they
  // fail with auth codes only (the notifications' codes, M5c, are `notifications.*`'s).
  const code = o.error === "cancelled" ? "unavailable" : (o.error as AuthErrorCode);
  return { ok: false, error: o.retryAfter === undefined ? { code } : { code, retryAfter: o.retryAfter } };
}
