import { t } from "../core/i18n";
import { archivePages, buildExport, download, exportFileName, type ArchivePageLike } from "../billing/export";
import { PROTOCOL_VERSION } from "../sync/transport";
import type { CommandContext, EffectOutcome } from "./types";

// `data.export`'s step (billing spec §5.4), a lazy chunk of its own, imported only by `billing-chunk.ts`: `exportData`
// writes `todopia-export-YYYY-MM-DD.json`. A failure is said in a notice (never swallowed); the outcome is then not ok.

const cancelled: EffectOutcome = { ok: false, error: "cancelled" };

const none = async (): Promise<ArchivePageLike> => ({ tasks: [], taskTags: [], nextCursor: "" });

export async function exportData(ctx: CommandContext): Promise<EffectOutcome> {
  const ws = ctx.account.account?.workspaceId;
  // The demo has no server: its store is all there is.
  const pages = ctx.demo || ws === undefined ? none : archivePages(ws, PROTOCOL_VERSION);
  const now = ctx.now();
  try {
    const r = await buildExport(ctx.engine, pages, now);
    download(r.blob, exportFileName(now));
    if (!r.complete) ctx.ui.notify({ message: t("Exported, but older completed tasks could not be read. Export again when you are online to include them.") });
    return { ok: true };
  } catch (e) {
    console.error("export: the file could not be written", e);
    ctx.ui.notify({ message: t("Couldn't export your data. Try again."), tone: "error" });
    return cancelled;
  }
}
