import { regionalLocale, t as tr, tn, tc, formatNumber } from "../core/i18n";
import type { Issue, Named, Run, Summary, UndoResult } from "./client";

// The wording of the preview, the report and the undo (TickTick import spec §8, §5.7; Todoist import spec §5), pure and shared by the section
// and the undo command's step. An issue's code is the planner's (`imports/model`): a code this client does not know
// shows as itself, so a newer server never shows an empty line.

/** The app a run or a choice (`Run.source`, `ImportSource`) is of, as its people know it. */
export const appName = (source: string): string => (source.startsWith("todoist") ? "Todoist" : source.startsWith("microsoft") ? "Microsoft To Do" : "TickTick");

// The words after a count ("1 attachment left in TickTick", "6 attachments left in TickTick"); `app` is the source's name.
const LABELS: Record<string, (n: number, app: string) => string> = {
  malformed_row: (n) => tn(n, "row that could not be read", "rows that could not be read"),
  custom_repeat: (n) => tn(n, "repeat on selected dates kept its date but not the repeat", "repeats on selected dates kept their date but not the repeat"),
  repeat_unsupported: (n) => tn(n, "repeat todopia cannot show kept its date but not the repeat", "repeats todopia cannot show kept their date but not the repeat"),
  reminder_dropped: (n) => tn(n, "reminder that could not be kept", "reminders that could not be kept"),
  attachment_left: (n, app) => tn(n, "attachment left in {app}", "attachments left in {app}", { app }),
  note_date_dropped: (n) => tn(n, "date removed from a note", "dates removed from notes"),
  note_priority_dropped: (n) => tn(n, "priority removed from a note", "priorities removed from notes"),
  title_cut: (n) => tn(n, "title shortened to 500 characters", "titles shortened to 500 characters"),
  description_cut: (n) => tn(n, "description shortened to 100 KB", "descriptions shortened to 100 KB"),
  tag_renamed: (n) => tn(n, "tag renamed (spaces became hyphens)", "tags renamed (spaces became hyphens)"),
  tag_dropped: (n) => tn(n, "empty tag skipped", "empty tags skipped"),
  tag_cut: (n) => tn(n, "tag shortened to 64 characters", "tags shortened to 64 characters"),
  span_cut: (n) => tn(n, "task shortened to the longest span allowed", "tasks shortened to the longest span allowed"),
  parent_missing: (n) => tn(n, "subtask without its parent, placed at the top of its list", "subtasks without their parent, placed at the top of their list"),
  depth_capped: (n) => tn(n, "subtask nested deeper than 10 levels, moved up", "subtasks nested deeper than 10 levels, moved up"),
  no_zone: (n) => tn(n, "task without a time zone, placed in UTC", "tasks without a time zone, placed in UTC"),
  date_out_of_range: (n) => tn(n, "date out of range removed", "dates out of range removed"),
  list_renamed: (n) => tn(n, "list renamed", "lists renamed"),
  // Todoist's files (Todoist import spec §3-§5).
  unknown_row: (n) => tn(n, "row of a kind todopia does not know", "rows of a kind todopia does not know"),
  unreadable_file: (n) => tn(n, "file that could not be read as Todoist’s", "files that could not be read as Todoist’s"),
  older_file: (n) => tn(n, "older file of a project chosen twice (the newer one is read)", "older files of projects chosen twice (the newer ones are read)"),
  section_dropped: (n) => tn(n, "task taken out of its Inbox section", "tasks taken out of their Inbox sections"),
  uncompletable_task: (n) => tn(n, "task without a checkbox in Todoist has one here, to keep its date", "tasks without a checkbox in Todoist have one here, to keep their dates"),
  duration_dropped: (n) => tn(n, "duration that could not be kept", "durations that could not be kept"),
  date_assumed: (n) => tn(n, "date without a year or in words, read from the day of the file", "dates without a year or in words, read from the day of the file"),
  date_kept: (n) => tn(n, "date that could not be read, kept as text in the description", "dates that could not be read, kept as text in the description"),
  repeat_start_assumed: (n) => tn(n, "repeat starting at its first date after the backup", "repeats starting at their first date after the backup"),
  repeat_kept: (n) => tn(n, "repeat whose next date the file does not say, kept as text in the description", "repeats whose next date the file does not say, kept as text in the description"),
  reminder_left: (n) => tn(n, "reminder left in Todoist", "reminders left in Todoist"),
  deadline_kept: (n) => tn(n, "deadline kept as text in the description", "deadlines kept as text in the description"),
  assignee_kept: (n) => tn(n, "assignee kept as text in the description", "assignees kept as text in the description"),
  comments_kept: (n) => tn(n, "task with its comments moved to the description", "tasks with their comments moved to the description"),
  // Microsoft To Do (Microsoft To Do import spec §3-§5).
  unreadable_list: (n) => tn(n, "list Microsoft would not show", "lists Microsoft would not show"),
  details_lost: (n) => tn(n, "task Microsoft sent only a part of: check its steps and links", "tasks Microsoft sent only a part of: check their steps and links"),
  files_left: (n, app) => tn(n, "task with files, which stay in {app}", "tasks with files, which stay in {app}", { app }),
  status_kept: (n) => tn(n, "status kept as text in the description", "statuses kept as text in the description"),
  start_kept: (n) => tn(n, "start date kept as text in the description", "start dates kept as text in the description"),
  date_from_reminder: (n) => tn(n, "task without a date, placed on its reminder’s day", "tasks without a date, placed on their reminder’s day"),
  repeat_as_text: (n) => tn(n, "repeat todopia cannot show, kept as text in the description", "repeats todopia cannot show, kept as text in the description"),
  short_month: (n) => tn(n, "repeat that skips the months without its day", "repeats that skip the months without their day"),
  "dropped.empty_lists": (n) => tn(n, "list without tasks (no list is made)", "lists without tasks (no lists are made)"),
  "dropped.flagged_emails": (n) => tn(n, "list of flagged emails (not read: they stay in Outlook)", "lists of flagged emails (not read: they stay in Outlook)"),
  "dropped.shared_lists": (n) => tn(n, "shared list (you get a copy of your own)", "shared lists (you get copies of your own)"),
  "dropped.empty_projects": (n) => tn(n, "project without tasks (no list is made)", "projects without tasks (no lists are made)"),
  "dropped.empty_sections": (n) => tn(n, "section without tasks (no list is made)", "sections without tasks (no lists are made)"),
  "dropped.other_files": (n) => tn(n, "other file in the backup (not imported)", "other files in the backup (not imported)"),
  "dropped.kanban_columns": (n) => tn(n, "row in a kanban column (the column is not imported)", "rows in kanban columns (the columns are not imported)"),
};

/** "1 task", "3 tasks". */
export const tasksText = (n: number): string => tn(n, "{n} task", "{n} tasks");
const created = (c: { tasks: number; lists: number; tags: number }) => ({ tasks: tasksText(c.tasks), lists: tn(c.lists, "{n} list", "{n} lists"), tags: tn(c.tags, "{n} tag", "{n} tags") });

/** The words after a count `n`: "rows that could not be read" (the singular for 1; a code this client does not know is itself). */
export const issueLabel = (code: string, n = 2, app = "TickTick"): string => LABELS[code]?.(n, app) ?? code;

/** One row of a reason: "Line 12: Pay rent", and for a source of several files "Work, line 12: Pay rent (Nov 26 → 2026-11-26)". */
export function issueLine(i: Issue): string {
  const title = i.title === "" ? "" : `: ${i.title}`;
  if (i.file === undefined) return `${tr("Line {n}", { n: i.line })}${title}`;
  return `${i.line > 0 ? tr("{file}, line {n}", { file: i.file, n: i.line }) : i.file}${title}${i.detail === "" ? "" : ` (${i.detail})`}`;
}

export interface IssueGroup {
  code: string;
  label: string;
  count: number;
  issues: Issue[];
}

/** Issues grouped by code, in the order each code first appears. */
export function groupIssues(issues: readonly Issue[], app?: string): IssueGroup[] {
  const groups = new Map<string, IssueGroup>();
  for (const i of issues) {
    const g = groups.get(i.code) ?? { code: i.code, label: "", count: 0, issues: [] };
    g.count++;
    g.issues.push(i);
    groups.set(i.code, g);
  }
  return [...groups.values()].map((g) => ({ ...g, label: issueLabel(g.code, g.count, app) }));
}

/** What the source had that this app has no place for, and the columns it ignored, one sentence each. */
export function summaryNotes(s: Summary): string[] {
  const notes = Object.entries(s.dropped).map(([key, n]) => `${formatNumber(n)} ${issueLabel(`dropped.${key}`, n)}`);
  if (s.unknown_columns.length > 0) notes.push(tr("Unknown columns ignored: {columns}", { columns: s.unknown_columns.join(", ") }));
  return notes;
}

/** The tasks a run creates: those of every status and the checklist items. */
export const taskTotal = (s: Summary): number => s.tasks.open + s.tasks.done + s.tasks.wont_do + s.tasks.notes + s.tasks.checklist_items;

/** What an undo deletes: the run's tasks (checklist items among them) and the lists and tags it created, not merged ones. */
export function removedCounts(run: Run): { tasks: number; lists: number; tags: number } {
  return {
    tasks: taskTotal(run.summary),
    lists: run.summary.lists.filter((l) => !l.merged).length,
    tags: run.summary.tags.filter((g) => !g.merged).length,
  };
}

/** The confirm before an undo: its question and the numbers, the owner's sentence in two parts. */
export const undoConfirm = (c: { tasks: number; lists: number; tags: number }): { title: string; body: string } => ({
  title: tr("Delete what this import created?"),
  body: tr("{tasks}, {lists} and {tags} will be deleted for good. Tasks you added to them since are kept.", created(c)),
});

export function undoDoneText(r: UndoResult): string {
  const text = [tr("Import undone: {tasks}, {lists} and {tags} deleted for good.", created(r))];
  if (r.purged_from_trash > 0)
    text.push(tn(r.purged_from_trash, "{n} of your items already in the Trash was deleted with them.", "{n} of your items already in the Trash were deleted with them."));
  if (r.kept > 0) text.push(tn(r.kept, "{n} of your tasks was kept.", "{n} of your tasks were kept."));
  return text.join(" ");
}

/** A run's row in the list: its date, the app unless it is TickTick, and how many tasks it created. */
export const runLine = (run: Run): string =>
  [
    new Date(run.started_at).toLocaleDateString(regionalLocale(), { year: "numeric", month: "short", day: "numeric" }),
    ...(appName(run.source) === "TickTick" ? [] : [appName(run.source)]),
    tasksText(taskTotal(run.summary)),
  ].join(" · ");

/** The report lists at most this many rows of one reason; the count above them is the whole. */
export const LINE_CAP = 100;


/** The tasks as counted: "5 open · 3 done · 1 won't do · 2 notes", "none" when there are none. */
export function taskLine(s: Summary): string {
  const t = s.tasks;
  const parts = [
    t.open > 0 ? tn(t.open, "{n} open", "{n} open") : "",
    t.done > 0 ? tn(t.done, "{n} done", "{n} done") : "",
    t.wont_do > 0 ? tn(t.wont_do, "{n} won't do", "{n} won't do") : "",
    t.notes > 0 ? tn(t.notes, "{n} note", "{n} notes") : "",
  ].filter((p) => p !== "");
  return parts.length > 0 ? parts.join(" · ") : tc("tasks", "none");
}

/** A list or tag as named: under its parent when it has one. */
const named = (n: Named): string => (n.parent === "" ? n.name : `${n.parent} › ${n.name}`);

/** The rows of the overview, in order; a row with nothing to say is left out. */
export function overview(s: Summary, app = "TickTick"): { label: string; text: string }[] {
  const t = s.tasks;
  const rows: { label: string; text: string }[] = [{ label: tr("Tasks"), text: taskLine(s) }];
  if (t.subtasks > 0) {
    const n = t.checklist_items;
    const text =
      n === 0
        ? formatNumber(t.subtasks)
        : app === "Microsoft To Do"
          ? tn(n, "{subtasks} (of them {n} step)", "{subtasks} (of them {n} steps)", { subtasks: t.subtasks })
          : tn(n, "{subtasks} (of them {n} checklist item)", "{subtasks} (of them {n} checklist items)", { subtasks: t.subtasks });
    rows.push({ label: tr("Subtasks"), text });
  }
  const add = (label: string, items: Named[], merged: boolean) => {
    const names = items.filter((i) => i.merged === merged).map(named);
    if (names.length > 0) rows.push({ label, text: names.join(", ") });
  };
  add(tr("New lists"), s.lists, false);
  add(tr("Merged into lists"), s.lists, true);
  add(tr("New tags"), s.tags, false);
  add(tr("Merged into tags"), s.tags, true);
  // Counted by the server, never listed among the skips (spec §7: said, not silent).
  const n = s.already_imported;
  if (n > 0) {
    const text =
      app === "TickTick"
        ? tn(
            n,
            "{n} row older than your last import (later completions and changes of tasks imported before stay in TickTick)",
            "{n} rows older than your last import (later completions and changes of tasks imported before stay in TickTick)",
          )
        : app === "Microsoft To Do"
          ? tn(n, "{n} task imported before (later changes stay in {app})", "{n} tasks imported before (later changes stay in {app})", { app })
          : tn(
              n,
              "{n} task with the name and place of one imported before (later changes stay in {app})",
              "{n} tasks with the name and place of one imported before (later changes stay in {app})",
              { app },
            );
    rows.push({ label: tr("Already imported"), text });
  }
  return rows;
}

/** The preview of a source without a task. */
export const emptyText = (app: string): string => (app === "Microsoft To Do" ? tr("Nothing to import: this account has no tasks.") : tr("Nothing to import: this backup has no tasks."));

/** What a screen reader hears when the preview appears. */
export const previewHeadline = (s: Summary, app = "TickTick"): string =>
  s.rows === 0 ? emptyText(app) : tn(taskTotal(s), "Preview ready: {n} task to import.", "Preview ready: {n} tasks to import.");

/** What a screen reader hears when the import is done. */
export const reportHeadline = (s: Summary): string => tn(taskTotal(s), "Import finished: {n} task imported.", "Import finished: {n} tasks imported.");
