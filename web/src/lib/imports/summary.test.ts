import { describe, expect, it } from "vitest";
import type { Run, Summary, UndoResult } from "./client";
import { appName, groupIssues, issueLabel, issueLine, overview, plural, previewHeadline, removedCounts, reportHeadline, runLine, summaryNotes, taskLine, taskTotal, undoConfirm, undoDoneText } from "./summary";

// The wording of the preview, the report and the undo (TickTick import spec §8, §5.7).

const base: Summary = {
  rows: 0,
  already_imported: 0,
  watermark: "",
  lists: [],
  tags: [],
  tasks: { open: 0, done: 0, wont_do: 0, notes: 0, subtasks: 0, checklist_items: 0 },
  skips: [],
  changes: [],
  dropped: {},
  unknown_columns: [],
};
const issue = (code: string, line = 1, title = "t") => ({ line, title, code, detail: "" });

describe("issueLabel", () => {
  it("words every code of the planner, and passes an unknown code on as it is", () => {
    expect(issueLabel("custom_repeat")).toBe("repeats on selected dates kept their date but not the repeat");
    expect(issueLabel("tag_renamed")).toBe("tags renamed (spaces became hyphens)");
    expect(issueLabel("list_renamed")).toBe("lists renamed");
    expect(issueLabel("dropped.kanban_columns")).toBe("rows in kanban columns (the columns are not imported)");
    expect(issueLabel("brand_new_code")).toBe("brand_new_code");
  });
});

describe("groupIssues", () => {
  it("groups by code in first-seen order, with the count and the issues", () => {
    const a = issue("malformed_row", 5);
    const b = issue("attachment_left", 6);
    const c = issue("malformed_row", 9);
    expect(groupIssues([a, b, c])).toEqual([
      { code: "malformed_row", label: "rows that could not be read", count: 2, issues: [a, c] },
      { code: "attachment_left", label: "attachment left in TickTick", count: 1, issues: [b] },
    ]);
    expect(groupIssues([])).toEqual([]);
  });
});

describe("summaryNotes", () => {
  it("lists the dropped counts and the unknown columns, nothing when there are none", () => {
    expect(summaryNotes(base)).toEqual([]);
    expect(summaryNotes({ ...base, dropped: { kanban_columns: 12 }, unknown_columns: ["Foo", "Bar"] })).toEqual([
      "12 rows in kanban columns (the columns are not imported)",
      "Unknown columns ignored: Foo, Bar",
    ]);
  });
});

describe("the undo's numbers and sentences", () => {
  const run: Run = {
    id: "r1",
    source: "ticktick_file",
    started_at: "2026-11-22T10:00:00Z",
    finished_at: "2026-11-22T10:00:05Z",
    undone_at: null,
    summary: {
      ...base,
      tasks: { open: 5, done: 3, wont_do: 1, notes: 2, subtasks: 4, checklist_items: 4 },
      lists: [
        { name: "Inbox", parent: "", merged: true },
        { name: "Work", parent: "", merged: false },
        { name: "Home", parent: "", merged: false },
      ],
      tags: [
        { name: "a", parent: "", merged: false },
        { name: "b", parent: "", merged: true },
      ],
    },
  };

  it("removedCounts: tasks of every status and the checklist items, the created lists and tags", () => {
    expect(removedCounts(run)).toEqual({ tasks: 15, lists: 2, tags: 1 });
  });

  it("undoConfirm is the owner's sentence with the numbers", () => {
    const { title, body } = undoConfirm({ tasks: 15, lists: 2, tags: 1 });
    expect(`${title} ${body}`).toBe(
      "Delete what this import created? 15 tasks, 2 lists and 1 tag will be deleted for good. Tasks you added to them since are kept.",
    );
  });

  it("undoDoneText adds the Trash and the kept sentences only when they apply", () => {
    const r: UndoResult = { tasks: 15, lists: 2, tags: 1, kept: 0, purged_from_trash: 0 };
    expect(undoDoneText(r)).toBe("Import undone: 15 tasks, 2 lists and 1 tag deleted for good.");
    expect(undoDoneText({ ...r, purged_from_trash: 3 })).toBe("Import undone: 15 tasks, 2 lists and 1 tag deleted for good. 3 of your items already in the Trash were deleted with them.");
    expect(undoDoneText({ ...r, kept: 2 })).toBe("Import undone: 15 tasks, 2 lists and 1 tag deleted for good. 2 of your tasks were kept.");
    expect(undoDoneText({ ...r, kept: 2, purged_from_trash: 3 })).toBe(
      "Import undone: 15 tasks, 2 lists and 1 tag deleted for good. 3 of your items already in the Trash were deleted with them. 2 of your tasks were kept.",
    );
  });

  it("runLine is the date and the created tasks", () => {
    const date = new Date(run.started_at).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
    expect(runLine(run)).toBe(`${date} · 15 tasks`);
  });
});

describe("overview", () => {
  it("says none for an empty backup and nothing else", () => {
    expect(taskLine(base)).toBe("none");
    expect(overview(base)).toEqual([{ label: "Tasks", text: "none" }]);
  });

  it("counts the tasks by status, the subtasks, the created and merged lists and tags, the rows already imported", () => {
    const s: Summary = {
      ...base,
      already_imported: 4,
      tasks: { open: 5, done: 3, wont_do: 1, notes: 2, subtasks: 6, checklist_items: 4 },
      lists: [
        { name: "Inbox", parent: "", merged: true },
        { name: "Work", parent: "", merged: false },
        { name: "Plans", parent: "Work", merged: false },
      ],
      tags: [{ name: "a", parent: "", merged: false }],
    };
    expect(overview(s)).toEqual([
      { label: "Tasks", text: "5 open · 3 done · 1 won't do · 2 notes" },
      { label: "Subtasks", text: "6 (of them 4 checklist items)" },
      { label: "New lists", text: "Work, Work › Plans" },
      { label: "Merged into lists", text: "Inbox" },
      { label: "New tags", text: "a" },
      { label: "Already imported", text: "4 rows older than your last import (later completions and changes of tasks imported before stay in TickTick)" },
    ]);
  });
});

describe("singular for one", () => {
  it("plural and issueLabel use the singular for 1 and the plural otherwise, for every code", () => {
    expect(plural(1, "task", "tasks")).toBe("1 task");
    expect(plural(0, "task", "tasks")).toBe("0 tasks");
    expect(issueLabel("malformed_row", 1)).toBe("row that could not be read");
    expect(issueLabel("malformed_row", 2)).toBe("rows that could not be read");
    expect(issueLabel("list_renamed", 1)).toBe("list renamed");
    expect(issueLabel("brand_new_code", 1)).toBe("brand_new_code");
    for (const code of ["custom_repeat", "repeat_unsupported", "reminder_dropped", "note_date_dropped", "note_priority_dropped", "title_cut", "description_cut", "tag_renamed", "tag_dropped", "tag_cut", "span_cut", "parent_missing", "depth_capped", "no_zone", "date_out_of_range", "dropped.kanban_columns"]) {
      expect(issueLabel(code, 1), code).not.toBe(issueLabel(code, 2));
      expect(issueLabel(code, 1), code).not.toBe(code);
    }
  });

  it("subtasks with no checklist item among them are only counted", () => {
    expect(overview({ ...base, tasks: { ...base.tasks, open: 1, subtasks: 3 } })).toContainEqual({ label: "Subtasks", text: "3" });
  });

  it("the overview, the notes, the run line and the sentences say 1 row, 1 note, 1 checklist item, 1 task, 1 tag", () => {
    const one: Summary = { ...base, rows: 3, already_imported: 1, dropped: { kanban_columns: 1 }, tasks: { open: 0, done: 0, wont_do: 0, notes: 1, subtasks: 1, checklist_items: 1 } };
    expect(overview(one)).toEqual([
      { label: "Tasks", text: "1 note" },
      { label: "Subtasks", text: "1 (of them 1 checklist item)" },
      { label: "Already imported", text: "1 row older than your last import (later completions and changes of tasks imported before stay in TickTick)" },
    ]);
    expect(summaryNotes(one)).toEqual(["1 row in a kanban column (the column is not imported)"]);
    expect(taskTotal(one)).toBe(2);
    expect(previewHeadline(one)).toBe("Preview ready: 2 tasks to import.");
    expect(previewHeadline({ ...base, rows: 3, tasks: { ...base.tasks, open: 1 } })).toBe("Preview ready: 1 task to import.");
    expect(previewHeadline(base)).toBe("Nothing to import: this backup has no tasks.");
    expect(reportHeadline({ ...base, tasks: { ...base.tasks, done: 1 } })).toBe("Import finished: 1 task imported.");
    expect(undoConfirm({ tasks: 1, lists: 1, tags: 1 }).body).toBe("1 task, 1 list and 1 tag will be deleted for good. Tasks you added to them since are kept.");
    const r: UndoResult = { tasks: 1, lists: 1, tags: 1, kept: 1, purged_from_trash: 1 };
    expect(undoDoneText(r)).toBe("Import undone: 1 task, 1 list and 1 tag deleted for good. 1 of your items already in the Trash was deleted with them. 1 of your tasks was kept.");
    const run: Run = { id: "r", source: "ticktick_file", started_at: "2026-11-22T10:00:00Z", finished_at: null, undone_at: null, summary: { ...base, tasks: { ...base.tasks, open: 1 } } };
    expect(runLine(run).endsWith("· 1 task")).toBe(true);
  });
});

// Todoist's files (Todoist import spec §5): the same report, with the app's own name and each issue's file.
describe("another app than TickTick", () => {
  it("appName reads a run's source and a choice", () => {
    expect(["ticktick_file", "ticktick", "todoist_file", "todoist"].map(appName)).toEqual(["TickTick", "TickTick", "Todoist", "Todoist"]);
  });

  it("issueLine names the line, and for several files the file and the detail", () => {
    expect(issueLine(issue("malformed_row", 9, ""))).toBe("Line 9");
    expect(issueLine({ ...issue("malformed_row", 9, "Broken"), detail: "not shown" })).toBe("Line 9: Broken");
    const pay = { ...issue("date_assumed", 12, "Pay rent"), file: "Work" };
    expect(issueLine(pay)).toBe("Work, line 12: Pay rent");
    expect(issueLine({ ...pay, detail: "Nov 26 → 2026-11-26" })).toBe("Work, line 12: Pay rent (Nov 26 → 2026-11-26)");
    expect(issueLine({ ...issue("unreadable_file", 0, ""), file: "notes.csv" })).toBe("notes.csv");
  });

  it("the labels, the rows already imported and the run line name it", () => {
    expect(issueLabel("attachment_left", 1, "Todoist")).toBe("attachment left in Todoist");
    expect(groupIssues([issue("attachment_left"), issue("attachment_left")], "Todoist")[0]!.label).toBe("attachments left in Todoist");
    const already = (n: number) => overview({ ...base, already_imported: n }, "Todoist").at(-1);
    expect(already(4)).toEqual({ label: "Already imported", text: "4 tasks with the name and place of one imported before (later changes stay in Todoist)" });
    expect(already(1)!.text).toMatch(/^1 task with /);
    const run: Run = { id: "r", source: "todoist_file", started_at: "2026-12-20T10:00:00Z", finished_at: null, undone_at: null, summary: { ...base, tasks: { ...base.tasks, open: 2 } } };
    expect(runLine(run)).toMatch(/ · Todoist · 2 tasks$/);
  });

  it("words every code of the Todoist reader, one and many", () => {
    for (const code of [
      "unknown_row", "unreadable_file", "older_file", "section_dropped", "uncompletable_task", "duration_dropped", "date_assumed", "date_kept", "repeat_start_assumed", "repeat_kept", "reminder_left",
      "deadline_kept", "assignee_kept", "comments_kept", "dropped.empty_projects", "dropped.empty_sections", "dropped.other_files",
    ]) {
      expect(issueLabel(code, 1), code).not.toBe(code);
      expect(issueLabel(code, 1), code).not.toBe(issueLabel(code, 2));
    }
  });
});

describe("Microsoft To Do", () => {
  const APP = "Microsoft To Do";
  const account = (over: Partial<Summary["tasks"]> = {}, rest: Partial<Summary> = {}): Summary => ({
    rows: 2, already_imported: 0, watermark: "", lists: [], tags: [], skips: [], changes: [], dropped: {}, unknown_columns: [],
    tasks: { open: 2, done: 0, wont_do: 0, notes: 0, subtasks: 0, checklist_items: 0, ...over }, ...rest,
  });

  it("its name, its steps, what was imported before and an empty account", () => {
    expect(appName("microsoft_todo")).toBe(APP);
    expect(appName("microsoft-todo")).toBe(APP);
    expect(overview(account({ subtasks: 3, checklist_items: 3 }, { already_imported: 1 }), APP)).toEqual([
      { label: "Tasks", text: "2 open" },
      { label: "Subtasks", text: "3 (of them 3 steps)" },
      { label: "Already imported", text: "1 task imported before (later changes stay in Microsoft To Do)" },
    ]);
    expect(previewHeadline(account({}, { rows: 0 }), APP)).toBe("Nothing to import: this account has no tasks.");
  });

  it("words every code of the reader, one and many", () => {
    const codes = ["unreadable_list", "details_lost", "files_left", "status_kept", "start_kept", "date_from_reminder", "repeat_as_text", "short_month", "dropped.empty_lists", "dropped.flagged_emails", "dropped.shared_lists"];
    for (const code of codes) {
      expect(issueLabel(code, 1, APP)).not.toBe(code);
      expect(issueLabel(code, 2, APP)).not.toBe(issueLabel(code, 1, APP));
    }
    expect(issueLabel("files_left", 2, APP)).toBe("tasks with files, which stay in Microsoft To Do");
  });

  it("a row is named by its list and title: an account has no lines", () => {
    expect(issueLine({ file: "Home", line: 0, title: "Paint", code: "start_kept", detail: "2026-04-11" })).toBe("Home: Paint (2026-04-11)");
    expect(issueLine({ file: "Gone", line: 0, title: "", code: "unreadable_list", detail: "" })).toBe("Gone");
  });
});
