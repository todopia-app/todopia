import { create } from "@bufbuild/protobuf";
import { t, tk } from "../../core/i18n";
import { uuidv7 } from "../../core/id";
import { EntityKind, Op, TaskStatus, type Task } from "../../core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema } from "../../core/pb/todopia/sync/v1/sync_pb";
import { notesList, setNotesList } from "../../life/preferences";
import { createList, nextHue } from "../../model/list";
import { isBlankNote } from "../../model/notes";
import { cleanTitle, createTask, endSortKey, fitsDescription, isNote } from "../../model/task";
import { updateTask } from "../../model/task-update";
import type { Mutation } from "../../sync";
import type { Command, CommandContext } from "../types";
import { leaveGoal } from "./goal";
import { forSubject } from "./task";

// The notes of the Notes page (spec 2027-01-01 one note, ADR 0102): todopia's own, a task with the status `note`. What the
// calendar does to one (rename, move, convert, delete) are the task commands.

const liveList = (ctx: CommandContext, id: string | undefined): boolean => {
  const list = id === undefined ? undefined : ctx.engine.lists.get(id);
  return list !== undefined && !list.deletedAt;
};

const liveNote = (ctx: CommandContext, id: string): Task | undefined => {
  const note = ctx.engine.tasks.get(id);
  return note !== undefined && !note.deletedAt && isNote(note) ? note : undefined;
};

/**
 * A new note in `listId`, or in the list "Notes", which is made in the same step when there is none: the first time, and
 * after it was deleted. Its id is kept among the life pages' records, so it may be renamed and moved.
 */
function noteStep(ctx: CommandContext, a: { id?: string; title: string; text?: string; listId?: string }): Mutation[] | undefined {
  // Before the account's rows are here nobody knows whether it has the list.
  if (ctx.inboxId() === undefined) return undefined;
  const made: Mutation[] = [];
  let listId = a.listId ?? notesList(ctx.engine);
  if (!liveList(ctx, listId)) {
    if (a.listId !== undefined) return undefined;
    const list = createList({ name: t("Notes"), parentId: null, color: nextHue(ctx.engine.lists.values()), sortKey: endSortKey(ctx.engine.listsIn(null)) });
    listId = list.id;
    const kept = setNotesList(ctx.engine, listId);
    made.push(list, ...(kept ? [kept] : []));
  }
  const note = createTask({ id: a.id, listId: listId!, title: cleanTitle(a.title), descriptionMd: a.text, status: TaskStatus.NOTE, sortKey: endSortKey(ctx.engine.tasksIn(listId!)) });
  return [...made, note];
}

export const newNote: Command<"note.new"> = {
  id: "note.new",
  server: true, // the demo has no pages
  input: true,
  title: t("New note"),
  keywords: tk("note, write"),
  searchOnly: true,
  when: (ctx, a) => ctx.ui.route().name !== "connect" && ctx.inboxId() !== undefined && (a?.listId === undefined || liveList(ctx, a.listId)),
  run(ctx, a) {
    const id = uuidv7();
    const mutations = noteStep(ctx, { id, title: "", listId: a?.listId });
    if (mutations === undefined) return null;
    if (!a?.stay) {
      leaveGoal(ctx);
      ctx.ui.navigate({ name: "page", page: "notes" });
    }
    ctx.ui.openEditor({ id, mode: "full" });
    return { kind: "data", mutations };
  },
};

export const createNote: Command<"note.create"> = {
  id: "note.create",
  title: t("New note"),
  internal: true,
  when: (ctx, a) => a !== undefined && (a.id === undefined || !ctx.engine.tasks.has(a.id)) && cleanTitle(a.title) !== "" && fitsDescription(a.text ?? ""),
  run(ctx, a) {
    const mutations = noteStep(ctx, a);
    return mutations === undefined ? null : { kind: "data", mutations };
  },
};

export const togglePin: Command<"note.togglePin"> = {
  id: "note.togglePin",
  server: true,
  title: (ctx, a) => (liveNote(ctx, a.id)?.pinned ? t("Unpin note") : t("Pin note")),
  keywords: tk("note, write"),
  searchOnly: true,
  variants: forSubject,
  when: (ctx, a) => liveNote(ctx, a.id) !== undefined,
  run(ctx, a) {
    const note = liveNote(ctx, a.id);
    return note === undefined ? null : { kind: "data", mutations: [updateTask(note, { pinned: !note.pinned }, ["pinned"])] };
  },
};

/**
 * A new note that was closed with nothing in it: as if it had never been there. The step that made it goes back whole, its
 * list with it unless something else is in there by now, and leaves nothing to undo.
 */
export const discardNote: Command<"note.discard"> = {
  id: "note.discard",
  title: t("New note"),
  internal: true,
  background: () => true,
  when(ctx, a) {
    const note = a && liveNote(ctx, a.id);
    return note !== undefined && isBlankNote(ctx.engine, note);
  },
  run(ctx, a) {
    const { engine } = ctx;
    const isAlone = (list: string) => engine.tasksIn(list).every((task) => task.id === a.id) && engine.listsIn(list).length === 0;
    const back = ctx.history.creationOf(a.id);
    const isWhole = back?.every((m) => m.id === a.id || m.entity === EntityKind.LIFE_RECORD || (m.entity === EntityKind.LIST && isAlone(m.id)));
    const mutations = back && isWhole ? [...back] : [create(MutationSchema, { clientMutId: "", id: a.id, entity: EntityKind.TASK, op: Op.PURGE })];
    return { kind: "data", mutations, undo: false };
  },
};
