import { t as tr, tk, tc } from "../../core/i18n";
import type { Command, CommandContext, ImageSize } from "../types";

// Attachment commands (M5d spec §6.5, ADR 0022). `attachment.create` is the CREATE of the row, made
// by the attachments controller when a file is pasted, dropped or recorded: a data result with
// `undo: false` (A22), so the undoable step of adding a picture is the description edit; undoing it
// only drops the reference, the row turns unreferenced and the server purges it after the grace.
// Every other attachment action is an effect through `ctx.attachments` or a `UiPorts` call. The
// mutation is built by `ctx.attachments.mutation` (`model/attachment-create.ts`, in the lazy
// `attachments-effects` chunk, R-S1): the controller's `ingest` is the only caller, and it runs with
// that chunk loaded.

export const create: Command<"attachment.create"> = {
  id: "attachment.create",
  server: true,
  title: tr("Attach file"),
  internal: true,
  // A live task owns it, and the id is new (the store holds every row this device knows).
  when: (ctx, a) => {
    const t = ctx.engine.tasks.get(a.attachment.taskId);
    return t !== undefined && !t.deletedAt && ctx.engine.attachment(a.attachment.id) === undefined;
  },
  run: (ctx, a) => ({ kind: "data", mutations: [ctx.attachments.mutation(a.attachment)], undo: false }),
};

const SIZE_TITLES: Record<ImageSize, string> = { small: tr("Small"), medium: tc("size", "Medium"), full: tr("Full width"), default: tr("Default") };

/**
 * A39: the size of the image block selected in the open editor ("Image size: Small / Medium / Full
 * width / Default" in `⌘K`). The editor rewrites the reference's `?w=` (`ui.selectedImage`), so the
 * step belongs to the field's own undo history, not the app's: an effect.
 */
export const setSize: Command<"attachment.setSize"> = {
  id: "attachment.setSize",
  title: (_, a) => tr("Image size: {size}", { size: SIZE_TITLES[a.size] }),
  keywords: tk("resize, width, picture, image"),
  // Without access (billing spec §5.4) the description reads only: a resize would edit it and save a refused step.
  when: (ctx) => ctx.access.current.canEdit && ctx.ui.selectedImage() !== null,
  variants: () => (["small", "medium", "full", "default"] as const).map((size) => ({ size })),
  run(ctx, a) {
    ctx.ui.selectedImage()?.setSize(a.size);
    return { kind: "effect" };
  },
};

// M5d A33: the selected attachment block of the open editor (`ui.selectedAttachment`). Opening and
// downloading are the editor's (the viewer, the player, the original in a tab); retrying is the
// controller's. None is a mutation or an undo step.
const selected = (ctx: CommandContext) => ctx.ui.selectedAttachment();

export const open: Command<"attachment.open"> = {
  id: "attachment.open",
  title: tr("Open attachment"),
  when: (ctx) => selected(ctx) !== null,
  run: (ctx) => (selected(ctx)?.open(), { kind: "effect" }),
};

export const download: Command<"attachment.download"> = {
  id: "attachment.download",
  title: tr("Download attachment"),
  when: (ctx) => selected(ctx) !== null,
  run: (ctx) => (selected(ctx)?.download(), { kind: "effect" }),
};

export const retry: Command<"attachment.retry"> = {
  id: "attachment.retry",
  server: true,
  title: tr("Retry upload"),
  when(ctx) {
    const id = selected(ctx)?.id;
    return id !== undefined && ctx.attachments.local(id)?.state === "failed";
  },
  run(ctx) {
    const id = selected(ctx)?.id;
    if (id !== undefined) ctx.attachments.retry(id);
    return { kind: "effect" };
  },
};
