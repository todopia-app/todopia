import { t, tn, formatList } from "../core/i18n";
import type { ProviderName } from "../auth";
import type { List, Tag } from "../core/pb/todopia/sync/v1/entities_pb";
import { END_INDEX } from "../model/drop";
import { canMoveList, topmostLists } from "../model/list";
import { batchInfo, hasNested, rootName, type BatchInfo, type TrashRoot } from "../model/trash";
import { outcome } from "./auth-outcome";
import { loadRareSteps } from "./rare-steps-chunk";
import type { CommandContext, EffectOutcome } from "./types";

// The questions of the commands that always ask first (ADR 0005 effects), a lazy chunk of its own
// (`assets/questions-[hash].js`, as duplicate tasks' copy step, ADR 0025 O1 = B): Delete forever and Empty trash
// (M5a spec §5.1, A21-A23, ADR 0016), Delete list and Delete tag when something would go with them (M2b, M2c),
// Unlink and Sign out of all devices (M1c §5). The commands keep their titles, `when` and the decision whether
// to ask in the shell; their effect awaits this module (`questions-chunk.ts`, preloaded at idle) before it asks,
// and the confirm dialog is a lazy chunk of `app`'s already (`ConfirmHost`). Each asks, then runs the command's
// data half (`when` re-checked by the runner) or calls the account. It imports nothing of `defs/` (which loads
// it: a cycle), only `auth` (types), `core` (types), `model`, `./auth-outcome`, `./rare-steps-chunk` (the loader of the trash step) and `./types` (types).

const cancelled: EffectOutcome = { ok: false, error: "cancelled" };

const sublistsAndTasks = (lists: number, tasks: number): string =>
  formatList([...(lists > 0 ? [tn(lists, "{n} sublist", "{n} sublists")] : []), ...(tasks > 0 ? [tn(tasks, "{n} task", "{n} tasks")] : [])]);

/** The confirm's "what goes with it" sentence: a list's lists and tasks, a task's subtasks, nothing for a tag. */
function holds(info: BatchInfo, r: TrashRoot): string {
  if (r.kind === "list") {
    const parts = [
      ...(info.rows.lists.length > 1 ? [tn(info.rows.lists.length - 1, "{n} list", "{n} lists")] : []),
      ...(info.rows.tasks.length > 0 ? [tn(info.rows.tasks.length, "{n} task", "{n} tasks")] : []),
    ];
    return parts.length === 0 ? "" : `${t("It holds {what}.", { what: formatList(parts) })} `;
  }
  if (r.kind === "task" && info.rows.tasks.length > 1) return `${tn(info.rows.tasks.length - 1, "It has {n} subtask.", "It has {n} subtasks.")} `;
  return "";
}

/** `trash.purge`: `Delete “<root>” forever?` with what goes with it, then `trash.purgeNow`. */
export async function purge(ctx: CommandContext, a: TrashRoot): Promise<EffectOutcome> {
  // The step is a lazy chunk (preloaded at idle): loaded before the question, so a failed load asks nothing and the answer runs it at once.
  if (!(await loadRareSteps().then(() => true, () => false))) return cancelled;
  const info = batchInfo(ctx.engine, a.batch);
  const nested = hasNested(ctx.engine, a.batch) ? `${t("Items deleted from it before go too.")} ` : "";
  const body = `${holds(info, a)}${nested}${t("This cannot be undone.")}`;
  const yes = await ctx.ui.confirm({ title: t("Delete “{name}” forever?", { name: rootName(ctx.engine, a) }), body, confirmLabel: t("Delete forever"), danger: true });
  if (!yes) return cancelled;
  // `when` is re-checked: a batch restored or purged meanwhile is 'unavailable'.
  return ctx.run("trash.purgeNow", a) === "ran" ? { ok: true } : cancelled;
}

/** The entries the trash panel lists: batches with a single root whose container is not missing (A19, A20). */
function listedEntries(ctx: CommandContext): number {
  let n = 0;
  for (const b of ctx.engine.trashBatches()) {
    const info = batchInfo(ctx.engine, b);
    if (info.root !== undefined && info.container !== "missing") n++;
  }
  return n;
}

/** `trash.empty`: `Empty the trash?` counting the listed entries, then `trash.emptyNow`. */
export async function empty(ctx: CommandContext): Promise<EffectOutcome> {
  if (!(await loadRareSteps().then(() => true, () => false))) return cancelled;
  const n = listedEntries(ctx);
  const body = tn(n, "{n} item is deleted forever. This cannot be undone.", "{n} items are deleted forever. This cannot be undone.");
  const yes = await ctx.ui.confirm({ title: t("Empty the trash?"), body, confirmLabel: t("Empty trash"), danger: true });
  if (!yes) return cancelled;
  return ctx.run("trash.emptyNow") === "ran" ? { ok: true } : cancelled;
}

/** `list.delete` of a list with sublists or tasks (`lists`, `tasks`: what goes to the trash with it), then `list.trash`. */
export async function deleteList(ctx: CommandContext, l: List, lists: number, tasks: number): Promise<EffectOutcome> {
  const yes = await ctx.ui.confirm({
    title: t("Delete \"{name}\"?", { name: l.name }),
    body: tn(lists + tasks, "Its {what} goes to the trash.", "Its {what} go to the trash.", { what: sublistsAndTasks(lists, tasks) }),
    confirmLabel: t("Delete"),
    danger: true,
  });
  if (!yes) return cancelled;
  return ctx.run("list.trash", { id: l.id }) === "ran" ? { ok: true } : cancelled;
}

/**
 * `list.delete` of a list set when more than the selected lists goes (`counts` from `setTrashCounts`: `selected` lists,
 * `lists` sublists that are not selected themselves, `tasks`), then `list.trash` for the set.
 */
export async function deleteLists(ctx: CommandContext, ids: readonly string[], counts: { selected: number; lists: number; tasks: number }): Promise<EffectOutcome> {
  const what = sublistsAndTasks(counts.lists, counts.tasks);
  const n = counts.lists + counts.tasks;
  const yes = await ctx.ui.confirm({
    title: tn(counts.selected, "Delete {n} list?", "Delete {n} lists?"),
    body: counts.selected === 1 ? tn(n, "Its {what} goes to the trash.", "Its {what} go to the trash.", { what }) : tn(n, "Their {what} goes to the trash.", "Their {what} go to the trash.", { what }),
    confirmLabel: t("Delete"),
    danger: true,
  });
  if (!yes) return cancelled;
  // `when` is re-checked by the runner: lists trashed meanwhile that leave none are 'unavailable'.
  return ctx.run("list.trash", { ids }) === "ran" ? { ok: true } : cancelled;
}

/** `tag.delete` of a tag on `n` live tasks, then `tag.trash`. */
export async function deleteTag(ctx: CommandContext, tag: Tag, n: number): Promise<EffectOutcome> {
  const yes = await ctx.ui.confirm({
    title: t("Delete tag \"{name}\"?", { name: tag.name }),
    body: tn(n, "It is removed from {n} task.", "It is removed from {n} tasks."),
    confirmLabel: t("Delete"),
    danger: true,
  });
  if (!yes) return cancelled;
  // `when` is re-checked by the runner: a tag trashed meanwhile is 'unavailable'.
  return ctx.run("tag.trash", { id: tag.id }) === "ran" ? { ok: true } : cancelled;
}

/** `account.unlink`: asks, unlinks (a failure's notice from the lazy `messages`), then refreshes `Me`. */
export async function unlink(ctx: CommandContext, provider: ProviderName, name: string): Promise<EffectOutcome> {
  const yes = await ctx.ui.confirm({
    title: t("Unlink {name}?", { name }),
    body: t("You will no longer be able to sign in with {name}.", { name }),
    confirmLabel: t("Unlink"),
    danger: true,
  });
  if (!yes) return cancelled;
  const r = await ctx.auth.unlink(provider);
  if (!r.ok) {
    ctx.ui.notify({ tone: "error", message: (await import("./messages")).messageFor(r.error.code, r.error.retryAfter) });
    return outcome(r);
  }
  ctx.ui.notify({ message: t("{name} unlinked", { name }) });
  await ctx.account.refreshMe();
  return { ok: true };
}

function unsyncedSentence(n: number): string {
  return tn(
    n,
    "{n} change hasn't synced yet and will be lost. Stay online until they sync to keep them.",
    "{n} changes haven't synced yet and will be lost. Stay online until they sync to keep them.",
  );
}

/**
 * What sign-out would lose: unsynced changes, and files on this device that have not uploaded yet
 * (sign-out deletes the device store, M5d A17; counted from the device store, which a sign-out right
 * after a reload has not read yet); empty when nothing.
 */
async function lossSentence(ctx: CommandContext): Promise<string> {
  const n = ctx.account.pendingChanges();
  const files = await ctx.attachments.pendingUploads();
  const parts = n > 0 ? [unsyncedSentence(n)] : [];
  if (files > 0) parts.push(tn(files, "{n} file has not uploaded yet and will be lost.", "{n} files have not uploaded yet and will be lost."));
  return parts.join(" ");
}

/** `account.signOut`: asks when unsynced changes or uploads would be lost, then signs out. */
export async function signOut(ctx: CommandContext): Promise<EffectOutcome> {
  const loss = await lossSentence(ctx);
  if (
    loss !== "" &&
    !(await ctx.ui.confirm({
      title: t("Sign out?"),
      body: loss,
      confirmLabel: t("Sign out anyway"),
      danger: true,
    }))
  ) {
    return cancelled;
  }
  await ctx.account.signOut();
  return { ok: true };
}

/** `account.signOutAll`: asks (with what sign-out would lose, if anything), then signs out everywhere. */
export async function signOutAll(ctx: CommandContext): Promise<EffectOutcome> {
  const loss = await lossSentence(ctx);
  const base = t("You will be signed out on every device, and AI assistants will be disconnected.");
  const yes = await ctx.ui.confirm({
    title: t("Sign out of all devices?"),
    body: loss !== "" ? `${base} ${loss}` : base,
    confirmLabel: t("Sign out everywhere"),
    danger: true,
  });
  if (!yes) return cancelled;
  await ctx.account.signOutAll();
  return { ok: true };
}

/** `list.pickParent`: picks a target parent list, then runs `list.move`. */
export async function pickParent(ctx: CommandContext, id: string): Promise<EffectOutcome> {
  const parentId = await ctx.ui.pickList({
    title: t("Move list to…"),
    disabled: (target) => !canMoveList(ctx.engine, id, target),
    allowTop: true,
    current: ctx.engine.lists.get(id)?.parentId || null,
  });
  if (parentId === undefined) return cancelled;
  // `when` is re-checked by the runner: a list trashed meanwhile is 'unavailable'.
  return ctx.run("list.move", { id, parentId, index: END_INDEX }) === "ran" ? { ok: true } : cancelled;
}

/** The parent every list shares (`null`: the top level), `undefined` when they have several. */
function sharedParent(lists: readonly List[]): string | null | undefined {
  const parents = new Set(lists.map((l) => l.parentId || null));
  return parents.size === 1 ? [...parents][0] : undefined;
}

/** `list.pickParent` of a list set (`title`: the command's, "Move 3 lists to…"): a target is disabled when any topmost list cannot go there, then `list.move` to its end. */
export async function pickParents(ctx: CommandContext, ids: readonly string[], title: string): Promise<EffectOutcome> {
  const parentId = await ctx.ui.pickList({
    title,
    // Read on each call: the lists may change while the picker is open.
    disabled: (target) => topmostLists(ctx.engine, ids).some((l) => !canMoveList(ctx.engine, l.id, target)),
    allowTop: true,
    current: sharedParent(topmostLists(ctx.engine, ids)),
  });
  if (parentId === undefined) return cancelled;
  // `when` is re-checked by the runner: lists trashed meanwhile that leave none are 'unavailable'.
  return ctx.run("list.move", { ids, parentId, index: END_INDEX }) === "ran" ? { ok: true } : cancelled;
}
