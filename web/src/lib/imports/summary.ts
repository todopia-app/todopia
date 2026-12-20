import type { Issue, Named, Run, Summary, UndoResult } from "./client";

// The wording of the preview, the report and the undo (TickTick import spec §8, §5.7; Todoist import spec §5), pure and shared by the section
// and the undo command's step. An issue's code is the planner's (`imports/model`): a code this client does not know
// shows as itself, so a newer server never shows an empty line.

/** The app a run or a choice (`Run.source`, `ImportSource`) is of, as its people know it. */
export const appName = (source: string): string => (source.startsWith("todoist") ? "Todoist" : source.startsWith("microsoft") ? "Microsoft To Do" : "TickTick");

// [one, many]: the words after a count ("1 attachment left in TickTick", "6 attachments left in TickTick"); `{app}` is
// the source's name.
const LABELS: Record<string, readonly [string, string]> = {
  malformed_row: ["row that could not be read", "rows that could not be read"],
  custom_repeat: ["repeat on selected dates kept its date but not the repeat", "repeats on selected dates kept their date but not the repeat"],
  repeat_unsupported: ["repeat todopia cannot show kept its date but not the repeat", "repeats todopia cannot show kept their date but not the repeat"],
  reminder_dropped: ["reminder that could not be kept", "reminders that could not be kept"],
  attachment_left: ["attachment left in {app}", "attachments left in {app}"],
  note_date_dropped: ["date removed from a note", "dates removed from notes"],
  note_priority_dropped: ["priority removed from a note", "priorities removed from notes"],
  title_cut: ["title shortened to 500 characters", "titles shortened to 500 characters"],
  description_cut: ["description shortened to 100 KB", "descriptions shortened to 100 KB"],
  tag_renamed: ["tag renamed (spaces became hyphens)", "tags renamed (spaces became hyphens)"],
  tag_dropped: ["empty tag skipped", "empty tags skipped"],
  tag_cut: ["tag shortened to 64 characters", "tags shortened to 64 characters"],
  span_cut: ["task shortened to the longest span allowed", "tasks shortened to the longest span allowed"],
  parent_missing: ["subtask without its parent, placed at the top of its list", "subtasks without their parent, placed at the top of their list"],
  depth_capped: ["subtask nested deeper than 10 levels, moved up", "subtasks nested deeper than 10 levels, moved up"],
  no_zone: ["task without a time zone, placed in UTC", "tasks without a time zone, placed in UTC"],
  date_out_of_range: ["date out of range removed", "dates out of range removed"],
  list_renamed: ["list renamed", "lists renamed"],
  // Todoist's files (Todoist import spec §3-§5).
  unknown_row: ["row of a kind todopia does not know", "rows of a kind todopia does not know"],
  unreadable_file: ["file that could not be read as Todoist’s", "files that could not be read as Todoist’s"],
  older_file: ["older file of a project chosen twice (the newer one is read)", "older files of projects chosen twice (the newer ones are read)"],
  section_dropped: ["task taken out of its Inbox section", "tasks taken out of their Inbox sections"],
  uncompletable_task: ["task without a checkbox in Todoist has one here, to keep its date", "tasks without a checkbox in Todoist have one here, to keep their dates"],
  duration_dropped: ["duration that could not be kept", "durations that could not be kept"],
  date_assumed: ["date without a year or in words, read from the day of the file", "dates without a year or in words, read from the day of the file"],
  date_kept: ["date that could not be read, kept as text in the description", "dates that could not be read, kept as text in the description"],
  repeat_start_assumed: ["repeat starting at its first date after the backup", "repeats starting at their first date after the backup"],
  repeat_kept: ["repeat whose next date the file does not say, kept as text in the description", "repeats whose next date the file does not say, kept as text in the description"],
  reminder_left: ["reminder left in Todoist", "reminders left in Todoist"],
  deadline_kept: ["deadline kept as text in the description", "deadlines kept as text in the description"],
  assignee_kept: ["assignee kept as text in the description", "assignees kept as text in the description"],
  comments_kept: ["task with its comments moved to the description", "tasks with their comments moved to the description"],
  // Microsoft To Do (Microsoft To Do import spec §3-§5).
  unreadable_list: ["list Microsoft would not show", "lists Microsoft would not show"],
  details_lost: ["task Microsoft sent only a part of: check its steps and links", "tasks Microsoft sent only a part of: check their steps and links"],
  files_left: ["task with files, which stay in {app}", "tasks with files, which stay in {app}"],
  status_kept: ["status kept as text in the description", "statuses kept as text in the description"],
  start_kept: ["start date kept as text in the description", "start dates kept as text in the description"],
  date_from_reminder: ["task without a date, placed on its reminder’s day", "tasks without a date, placed on their reminder’s day"],
  repeat_as_text: ["repeat todopia cannot show, kept as text in the description", "repeats todopia cannot show, kept as text in the description"],
  short_month: ["repeat that skips the months without its day", "repeats that skip the months without their day"],
  "dropped.empty_lists": ["list without tasks (no list is made)", "lists without tasks (no lists are made)"],
  "dropped.flagged_emails": ["list of flagged emails (not read: they stay in Outlook)", "lists of flagged emails (not read: they stay in Outlook)"],
  "dropped.shared_lists": ["shared list (you get a copy of your own)", "shared lists (you get copies of your own)"],
  "dropped.empty_projects": ["project without tasks (no list is made)", "projects without tasks (no lists are made)"],
  "dropped.empty_sections": ["section without tasks (no list is made)", "sections without tasks (no lists are made)"],
  "dropped.other_files": ["other file in the backup (not imported)", "other files in the backup (not imported)"],
  "dropped.kanban_columns": ["row in a kanban column (the column is not imported)", "rows in kanban columns (the columns are not imported)"],
};

/** "1 task", "3 tasks". */
export const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The words after a count `n`: "rows that could not be read" (the singular for 1; a code this client does not know is itself). */
export const issueLabel = (code: string, n = 2, app = "TickTick"): string => LABELS[code]?.[n === 1 ? 0 : 1].replace("{app}", app) ?? code;

/** One row of a reason: "Line 12: Pay rent", and for a source of several files "Work, line 12: Pay rent (Nov 26 → 2026-11-26)". */
export function issueLine(i: Issue): string {
  const title = i.title === "" ? "" : `: ${i.title}`;
  if (i.file === undefined) return `Line ${i.line}${title}`;
  return `${i.file}${i.line > 0 ? `, line ${i.line}` : ""}${title}${i.detail === "" ? "" : ` (${i.detail})`}`;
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
  const notes = Object.entries(s.dropped).map(([key, n]) => `${n} ${issueLabel(`dropped.${key}`, n)}`);
  if (s.unknown_columns.length > 0) notes.push(`Unknown columns ignored: ${s.unknown_columns.join(", ")}`);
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
  title: "Delete what this import created?",
  body: `${plural(c.tasks, "task", "tasks")}, ${plural(c.lists, "list", "lists")} and ${plural(c.tags, "tag", "tags")} will be deleted for good. Tasks you added to them since are kept.`,
});

export function undoDoneText(r: UndoResult): string {
  let text = `Import undone: ${plural(r.tasks, "task", "tasks")}, ${plural(r.lists, "list", "lists")} and ${plural(r.tags, "tag", "tags")} deleted for good.`;
  if (r.purged_from_trash > 0) text += ` ${r.purged_from_trash} of your items already in the Trash ${r.purged_from_trash === 1 ? "was" : "were"} deleted with them.`;
  if (r.kept > 0) text += ` ${r.kept} of your tasks ${r.kept === 1 ? "was" : "were"} kept.`;
  return text;
}

/** A run's row in the list: its date, the app unless it is TickTick, and how many tasks it created. */
export const runLine = (run: Run): string =>
  [
    new Date(run.started_at).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }),
    ...(appName(run.source) === "TickTick" ? [] : [appName(run.source)]),
    plural(taskTotal(run.summary), "task", "tasks"),
  ].join(" · ");

/** The report lists at most this many rows of one reason; the count above them is the whole. */
export const LINE_CAP = 100;

const some = (n: number, what: string): string[] => (n > 0 ? [`${n} ${what}`] : []);

/** The tasks as counted: "5 open · 3 done · 1 won't do · 2 notes", "none" when there are none. */
export function taskLine(s: Summary): string {
  const t = s.tasks;
  const parts = [...some(t.open, "open"), ...some(t.done, "done"), ...some(t.wont_do, "won't do"), ...some(t.notes, t.notes === 1 ? "note" : "notes")];
  return parts.length > 0 ? parts.join(" · ") : "none";
}

/** A list or tag as named: under its parent when it has one. */
const named = (n: Named): string => (n.parent === "" ? n.name : `${n.parent} › ${n.name}`);

/** The rows of the overview, in order; a row with nothing to say is left out. */
export function overview(s: Summary, app = "TickTick"): { label: string; text: string }[] {
  const t = s.tasks;
  const rows: { label: string; text: string }[] = [{ label: "Tasks", text: taskLine(s) }];
  if (t.subtasks > 0) {
    const [one, many] = app === "Microsoft To Do" ? ["step", "steps"] : ["checklist item", "checklist items"];
    const items = t.checklist_items > 0 ? ` (of them ${plural(t.checklist_items, one!, many!)})` : "";
    rows.push({ label: "Subtasks", text: `${t.subtasks}${items}` });
  }
  const add = (label: string, items: Named[], merged: boolean) => {
    const names = items.filter((i) => i.merged === merged).map(named);
    if (names.length > 0) rows.push({ label, text: names.join(", ") });
  };
  add("New lists", s.lists, false);
  add("Merged into lists", s.lists, true);
  add("New tags", s.tags, false);
  add("Merged into tags", s.tags, true);
  // Counted by the server, never listed among the skips (spec §7: said, not silent).
  if (s.already_imported > 0) {
    const text =
      app === "TickTick"
        ? `${plural(s.already_imported, "row", "rows")} older than your last import (later completions and changes of tasks imported before stay in TickTick)`
        : app === "Microsoft To Do"
          ? `${plural(s.already_imported, "task", "tasks")} imported before (later changes stay in ${app})`
          : `${plural(s.already_imported, "task", "tasks")} with the name and place of one imported before (later changes stay in ${app})`;
    rows.push({ label: "Already imported", text });
  }
  return rows;
}

/** The preview of a source without a task. */
export const emptyText = (app: string): string => `Nothing to import: this ${app === "Microsoft To Do" ? "account" : "backup"} has no tasks.`;

/** What a screen reader hears when the preview appears. */
export const previewHeadline = (s: Summary, app = "TickTick"): string =>
  s.rows === 0 ? emptyText(app) : `Preview ready: ${plural(taskTotal(s), "task", "tasks")} to import.`;

/** What a screen reader hears when the import is done. */
export const reportHeadline = (s: Summary): string => `Import finished: ${plural(taskTotal(s), "task", "tasks")} imported.`;
