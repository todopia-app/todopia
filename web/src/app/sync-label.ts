import { t, tn } from "../lib/core/i18n";
import type { SyncStatus } from "../lib/sync";

/**
 * The top bar's sync status (spec M1c §4.4) from `engine.status` and `engine.pending`. Sync is
 * automatic, so the bar stays quiet while it works (owner, 2026-11-17: no "Synced", no "Syncing…"
 * flashing on every edit): only being offline is shown, with the changes waiting for the connection.
 * The status itself stays readable on the element (`data-sync`, `data-pending`).
 */
export function syncLabel(status: SyncStatus, pending: number): string {
  if (status !== "offline") return "";
  return pending > 0 ? `${t("Offline")} · ${tn(pending, "{n} pending", "{n} pending")}` : t("Offline");
}
