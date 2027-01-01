import { t } from "../lib/core/i18n";
import type { SyncEngine } from "../lib/sync";

/**
 * Calls `first` once, when the account's first task appears; never for an account that has one, in Trash too: it had its
 * moment. Nothing is remembered: an account has one first task. Ask only after the first catch-up, or a plan arriving
 * from the server would look like a first task. Returns what stops the watch.
 */
export function onFirstTask(engine: Pick<SyncEngine, "tasks" | "onChange">, first: () => void): () => void {
  if (engine.tasks.size > 0) return () => {};
  const stop = engine.onChange(() => {
    if (engine.tasks.size === 0) return;
    stop();
    first();
  });
  return stop;
}

/** What a phone says then: the same plan is on the computer. `host` is this site's own (a self-host's is not todopia.app). */
export const computerNotice = (host: string): string => t("Your plan is on your computer too: {host}", { host });
