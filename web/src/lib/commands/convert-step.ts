import { t as tr, tn } from "../core/i18n";
import { TaskStatus, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import { fromBacklog } from "../model/backlog";
import { noteFields } from "../model/note";
import { preferences } from "../model/settings";
import { project } from "../model/projection";
import { reopenUnder } from "../model/subtasks";
import { updateTask } from "../model/task-update";
import type { CommandContext, CommandResult, SubjectSet } from "./types";

// Convert's step (notes spec §5.1), a lazy chunk of its own (`assets/convert-[hash].js`, as duplicate tasks'
// copy step, ADR 0025 O1 = B): the shell keeps `task.toNote` / `task.toTask`'s tasks, titles and `when`, and
// loads this module through `convert-chunk.ts` (preloaded at idle) before the run builds anything. It imports
// nothing of `defs/` (which loads it: a cycle), only `model` and `./types` (types).

const UNDO = { label: tr("Undo"), command: "app.undo" } as const;

/**
 * The step over `tasks` (the command's: series-level, once per id, each one that changes), on a projection:
 * `toNote` takes every task to `noteFields` (a backlog task's backlog subtree leaves the backlog with it, so no
 * backlog task is left under a note); `toTask` takes every note to to-do, or backlog under a backlog parent
 * (`reopenUnder`: a done parent chain above it reopens, like every path that makes an open task there).
 * `toNote` also keys its notice on the surface the user is on (spec §5.1, below). Null without a mutation.
 */
export function convertStep(ctx: CommandContext, a: { id: string } | SubjectSet, tasks: readonly Task[], toNote: boolean): CommandResult | null {
  const p = project(ctx.engine);
  for (const { id } of tasks) {
    const t = p.tasks.get(id)!;
    if (toNote) {
      const { fields, mask } = noteFields(t);
      p.add([updateTask(t, fields, mask), ...(t.status === TaskStatus.BACKLOG ? fromBacklog(p, t, { includeSelf: false }) : [])]);
    } else {
      // A to-do under a done parent reopens the done chain like every path that makes one there.
      const up = reopenUnder(p, t.parentTaskId || null);
      // A pin is a note's; cleared here too, so that undo brings it back (the server clears it anyway, ADR 0102).
      p.add([updateTask(t, { status: up.status, pinned: false }, t.pinned ? ["status", "pinned"] : ["status"]), ...up.mutations]);
    }
  }
  if (p.mutations.length === 0) return null;
  if (toNote) {
    // The surface the user is on decides (notes spec §5.1): a task converted from the calendar (a card's menu,
    // `⌘K` on a calendar selection, the compact editor opened on a card, which leaves it selected there, A31)
    // or from the backlog panel (a backlog root) disappears from it, so a notice. Converting in the sidebar or
    // in the full editor shows none: the mark changes in place — unless "hide notes" is on (notes 2026-11-21):
    // then the row leaves the sidebar too, so a notice.
    const ids = new Set(tasks.map((t) => t.id));
    const fromCalendar = new Set((ctx.ui.selection()?.items ?? []).filter((i) => i.surface === "calendar" && ids.has(i.id)).map((i) => i.id));
    const leavesBacklog =
      ctx.ui.panel() === "backlog" && tasks.some((t) => t.status === TaskStatus.BACKLOG && ctx.engine.tasks.get(t.parentTaskId)?.status !== TaskStatus.BACKLOG);
    // A full editor open on a converted task (opened from a card or the backlog row, so the selection still names
    // that surface) stays on the note: the mark changes in place, no notice.
    const e = ctx.ui.editor();
    const inFullEditor = e?.mode === "full" && ids.has(e.id);
    const hidden = preferences(ctx.engine, ctx.account.account?.userId).hideNotes;
    if ((fromCalendar.size > 0 || leavesBacklog || hidden) && !inFullEditor) {
      const n = tasks.length;
      ctx.ui.notify({ message: !("items" in a) ? tr("Converted to a note") : tn(n, "{n} task converted to a note", "{n} tasks converted to notes"), action: UNDO });
    }
    if (fromCalendar.size > 0 || hidden) {
      // The card (or the hidden note's row) is gone: a compact editor hangs from it and closes (a full editor stays
      // on the note), and the selection must not keep acting on a note no surface shows.
      if (e?.mode === "compact" && (hidden ? ids.has(e.id) : fromCalendar.has(e.id))) ctx.ui.closeEditor();
      ctx.ui.clearSelection();
    }
  }
  return { kind: "data", mutations: [...p.mutations] };
}
