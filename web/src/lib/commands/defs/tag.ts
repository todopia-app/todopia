import { t as tr } from "../../core/i18n";
import type { Tag, Task, TaskTag } from "../../core/pb/todopia/sync/v1/entities_pb";
import { compareOrder } from "../../core/order";
import { uuidv7 } from "../../core/id";
import { HUES, hueTitle } from "../../model/list";
import {
  cleanTagName,
  createTag,
  findTagByName,
  nextTagHue,
  renameTag,
  setTagColor,
  trashTag,
} from "../../model/tag";
import { endSortKey } from "../../model/task";
import { addTag, removeTag } from "../../model/task-tag";
import type { Mutation } from "../../sync";
import { loadQuestions } from "../questions-chunk";
import type { Command, CommandArgs, CommandContext, EffectOutcome } from "../types";

// Tag commands (M2c spec §6.1): tagging a task (`task.addTag`, `task.removeTag`, `task.retag`) and
// managing tags (`tag.*`). A link is only ever created or purged (ADR 0007). Data commands only
// describe mutations; the runner applies them.

const cancelled: EffectOutcome = { ok: false, error: "cancelled" };

function liveTask(ctx: CommandContext, id: string): Task | undefined {
  const t = ctx.engine.tasks.get(id);
  return t !== undefined && !t.deletedAt ? t : undefined;
}

function liveTag(ctx: CommandContext, id: string): Tag | undefined {
  const t = ctx.engine.tags.get(id);
  return t !== undefined && !t.deletedAt ? t : undefined;
}

/** The link between a task and a tag, if there is one. */
function linkOf(ctx: CommandContext, taskId: string, tagId: string): TaskTag | undefined {
  return ctx.engine.tagsOf(taskId).find((l) => l.tagId === tagId);
}

/** What `task.addTag` does: link a known tag, or create the named tag first. Undefined: nothing to do. */
function addTarget(
  ctx: CommandContext,
  a: { id: string; tagId: string } | { id: string; name: string },
): { tag: Tag } | { name: string } | undefined {
  if (liveTask(ctx, a.id) === undefined) return undefined;
  if ("tagId" in a) {
    const tag = liveTag(ctx, a.tagId);
    return tag !== undefined && linkOf(ctx, a.id, tag.id) === undefined ? { tag } : undefined;
  }
  const name = cleanTagName(a.name);
  if (name === null) return undefined;
  // A live tag of that name (any case) is reused, so typing "work" never makes a second one.
  const tag = findTagByName(ctx.engine, name);
  if (tag === undefined) return { name };
  return linkOf(ctx, a.id, tag.id) === undefined ? { tag } : undefined;
}

export const add: Command<"task.addTag"> = {
  id: "task.addTag",
  title: (ctx, a) => {
    if ("tagId" in a) return tr("Add tag {name}", { name: ctx.engine.tags.get(a.tagId)?.name ?? "" }).trimEnd();
    // The cleaned name, in the spelling of the live tag it would reuse.
    const name = cleanTagName(a.name);
    return tr('Add tag "{name}"', { name: name !== null ? (findTagByName(ctx.engine, name)?.name ?? name) : a.name });
  },
  when: (ctx, a) => addTarget(ctx, a) !== undefined,
  run: (ctx, a) => {
    const target = addTarget(ctx, a);
    if (target === undefined) return null;
    if ("tag" in target) return { kind: "data", mutations: [addTag(a.id, target.tag.id)] };
    // A new tag and its link in one step (the link id needs the tag id, so it is made here).
    const id = uuidv7();
    const sortKey = endSortKey([...ctx.engine.tags.values()].sort(compareOrder));
    return {
      kind: "data",
      mutations: [createTag({ id, name: target.name, color: nextTagHue(ctx.engine), sortKey }), addTag(a.id, id)],
    };
  },
};

export const unlink: Command<"task.removeTag"> = {
  id: "task.removeTag",
  title: (ctx, a) => tr("Remove tag {name}", { name: ctx.engine.tags.get(a.tagId)?.name ?? "" }).trimEnd(),
  when: (ctx, a) => liveTask(ctx, a.id) !== undefined && linkOf(ctx, a.id, a.tagId) !== undefined,
  run: (ctx, a) => {
    const link = liveTask(ctx, a.id) === undefined ? undefined : linkOf(ctx, a.id, a.tagId);
    return link === undefined ? null : { kind: "data", mutations: [removeTag(link)] };
  },
};

/** `task.retag`'s items: the single form as a set of one; each live task once, in order (ADR 0023). */
function retagItems(ctx: CommandContext, a: CommandArgs["task.retag"]): { id: string; from: string | null }[] {
  const seen = new Set<string>();
  const out: { id: string; from: string | null }[] = [];
  for (const i of "items" in a ? a.items : [a]) {
    if (seen.has(i.id) || liveTask(ctx, i.id) === undefined) continue;
    seen.add(i.id);
    out.push({ id: i.id, from: i.from });
  }
  return out;
}

/**
 * `task.retag`'s mutations (also `task.unscheduleTo`'s on a Tag group): undefined when it is unavailable (the task
 * or the target tag gone), empty when nothing would change.
 */
export function retagMutations(ctx: CommandContext, a: { id: string; from: string | null; to: string | null }): Mutation[] | undefined {
  if (liveTask(ctx, a.id) === undefined || (a.to !== null && liveTag(ctx, a.to) === undefined)) return undefined;
  const links = ctx.engine.tagsOf(a.id);
  const mutations: Mutation[] = [];
  if (a.to === null) {
    // "No tags": every tag the task shows (links to trashed tags stay, hidden, for a restore).
    for (const l of links) if (liveTag(ctx, l.tagId) !== undefined) mutations.push(removeTag(l));
  } else {
    const from = a.from === null || a.from === a.to ? undefined : links.find((l) => l.tagId === a.from);
    if (from !== undefined) mutations.push(removeTag(from));
    if (!links.some((l) => l.tagId === a.to)) mutations.push(addTag(a.id, a.to));
  }
  return mutations;
}

export const retag: Command<"task.retag"> = {
  id: "task.retag",
  title: tr("Change tag"),
  when: (ctx, a) => (a.to === null || liveTag(ctx, a.to) !== undefined) && retagItems(ctx, a).length > 0,
  run: (ctx, a) => {
    // One step for every item (a Tag-mode group drop, multi-selection spec §7): each from its own row's tag;
    // a rowless item (`from: null`) gains the tag and loses none.
    const mutations: Mutation[] = [];
    for (const { id, from } of retagItems(ctx, a)) {
      const m = retagMutations(ctx, { id, from, to: a.to });
      if (m === undefined) return null; // the target tag gone
      mutations.push(...m);
    }
    return mutations.length === 0 ? null : { kind: "data", mutations };
  },
};

export const startRename: Command<"tag.startRename"> = {
  id: "tag.startRename",
  input: true,
  title: tr("Rename tag"),
  when: (ctx, a) => liveTag(ctx, a.id) !== undefined,
  run: (ctx, a) => {
    ctx.ui.focus({ kind: "tagName", id: a.id });
    return { kind: "effect" };
  },
};

/** The cleaned new name when the tag may take it: valid, different, and not another live tag's (any case). */
function renameTo(ctx: CommandContext, id: string, name: string): string | undefined {
  const tag = liveTag(ctx, id);
  const clean = cleanTagName(name);
  if (tag === undefined || clean === null || clean === tag.name) return undefined;
  // Every other live tag counts: offline devices can leave duplicates, and `findTagByName` sees one.
  const lower = clean.toLowerCase();
  for (const t of ctx.engine.tags.values()) if (!t.deletedAt && t.id !== id && t.name.toLowerCase() === lower) return undefined;
  return clean;
}

export const rename: Command<"tag.rename"> = {
  id: "tag.rename",
  title: tr("Rename tag"),
  when: (ctx, a) => renameTo(ctx, a.id, a.name) !== undefined,
  run: (ctx, a) => {
    const tag = liveTag(ctx, a.id);
    const name = renameTo(ctx, a.id, a.name);
    return tag === undefined || name === undefined ? null : { kind: "data", mutations: [renameTag(tag, name)] };
  },
};

export const setColor: Command<"tag.setColor"> = {
  id: "tag.setColor",
  title: (_ctx, a) => hueTitle(a.color),
  // Available for the current hue too: the Colour menu shows all eight, the current one checked.
  when: (ctx, a) => liveTag(ctx, a.id) !== undefined && (HUES as readonly string[]).includes(a.color),
  run: (ctx, a) => {
    const tag = liveTag(ctx, a.id);
    return tag === undefined || tag.color === a.color ? null : { kind: "data", mutations: [setTagColor(tag, a.color)] };
  },
};

function trashed(ctx: CommandContext, tag: Tag) {
  ctx.ui.notify({ message: tr("Tag deleted"), action: { label: tr("Undo"), command: "app.undo" } });
  return { kind: "data" as const, mutations: [trashTag(tag)] };
}

/** How many live tasks carry the tag. */
function taggedCount(ctx: CommandContext, tagId: string): number {
  let n = 0;
  for (const l of ctx.engine.taggedWith(tagId)) if (liveTask(ctx, l.taskId) !== undefined) n++;
  return n;
}

export const remove: Command<"tag.delete"> = {
  id: "tag.delete",
  input: true,
  title: tr("Delete tag"),
  danger: true,
  when: (ctx, a) => liveTag(ctx, a.id) !== undefined,
  run: (ctx, a) => {
    const tag = liveTag(ctx, a.id);
    if (tag === undefined) return null;
    const n = taggedCount(ctx, a.id);
    // Nothing to lose: no question, so no effect (ADR 0005 allows `ctx.run` only after an await).
    if (n === 0) return trashed(ctx, tag);
    // The question is the lazy `questions` chunk's (preloaded at idle); a failed load asks nothing and is cancelled.
    return { kind: "effect", done: loadQuestions().then((m) => m.deleteTag(ctx, tag, n), () => cancelled) };
  },
};

export const trash: Command<"tag.trash"> = {
  id: "tag.trash",
  title: tr("Delete tag"),
  danger: true,
  internal: true,
  when: (ctx, a) => liveTag(ctx, a.id) !== undefined,
  run: (ctx, a) => {
    const tag = liveTag(ctx, a.id);
    return tag === undefined ? null : trashed(ctx, tag);
  },
};
