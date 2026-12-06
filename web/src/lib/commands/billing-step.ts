import { createBillingApi, type BillingApi } from "../billing/api";
import { archivePages, buildExport, download, exportFileName, type ArchivePageLike } from "../billing/export";
import { PROTOCOL_VERSION } from "../sync/transport";
import type { CommandContext, EffectOutcome } from "./types";

// The billing commands' steps (billing spec §5.4), a lazy chunk of its own, imported only by `billing-chunk.ts`:
// `manage` sends the tab its command opened to the Paddle customer portal (this tab when the browser gave none),
// `exportData` writes `todopia-export-YYYY-MM-DD.json`. A
// failure is said in a notice (never swallowed); the outcome is then not ok.

const cancelled: EffectOutcome = { ok: false, error: "cancelled" };

let api: BillingApi = createBillingApi();
let assign: (url: string) => void = (url) => window.location.assign(url);

/** Tests: the billing client and the navigation. */
export function setBillingStepForTest(o: { api?: BillingApi; assign?: (url: string) => void } = {}): void {
  api = o.api ?? createBillingApi();
  assign = o.assign ?? ((url) => window.location.assign(url));
}

/** The portal in `tab` (opened blank by the command, in the click), or in this tab when it was blocked or closed. */
export async function manage(ctx: CommandContext, tab: Window | null = null): Promise<EffectOutcome> {
  const r = await api.portal();
  const open = tab && !tab.closed ? tab : null;
  if (r.ok) {
    if (open) {
      open.opener = null; // the portal never reaches back into the app
      open.location.href = r.value;
    } else assign(r.value);
    return { ok: true };
  }
  open?.close();
  ctx.ui.notify({
    message:
      r.error === "network"
        ? "Managing your subscription needs a connection."
        : r.error === "no_customer" || r.error === "no_subscription"
          ? "There is no subscription to manage on this account."
          : "Couldn't open the subscription page. Try again in a minute.",
    tone: "error",
  });
  return cancelled;
}

const none = async (): Promise<ArchivePageLike> => ({ tasks: [], taskTags: [], nextCursor: "" });

export async function exportData(ctx: CommandContext): Promise<EffectOutcome> {
  const ws = ctx.account.account?.workspaceId;
  // The demo has no server: its store is all there is.
  const pages = ctx.demo || ws === undefined ? none : archivePages(ws, PROTOCOL_VERSION);
  const now = ctx.now();
  try {
    const r = await buildExport(ctx.engine, pages, now);
    download(r.blob, exportFileName(now));
    if (!r.complete) ctx.ui.notify({ message: "Exported, but older completed tasks could not be read. Export again when you are online to include them." });
    return { ok: true };
  } catch (e) {
    console.error("export: the file could not be written", e);
    ctx.ui.notify({ message: "Couldn't export your data. Try again.", tone: "error" });
    return cancelled;
  }
}
