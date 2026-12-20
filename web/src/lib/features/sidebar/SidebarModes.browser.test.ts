import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { ScheduleKind, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { isApplePlatform } from "../../commands";
import type { Task } from "../../sync";
import { COMPLETE_MS, celebrate } from "../../ui";
import { fakeView } from "../../../../test/commands-fixtures";
import { repeating, tag, task, taskTag } from "../../../../test/sync-fixtures";
import { draftInput, focusedKey, later, runsOf, setup, slot, target, todo, useSidebarHooks } from "../../../../test/sidebar-harness";

useSidebarHooks();

describe("Sidebar, a task at the top of a list (UX polish 4, the list row's +)", () => {
  const shownKeys = () =>
    [...target.querySelectorAll<HTMLElement>(".slot")].sort((a, b) => parseFloat(a.style.top) - parseFloat(b.style.top)).map((el) => el.dataset.key);
  const plus = (name: string) => target.querySelector<HTMLElement>(`[data-key="l:w"] [aria-label="Add task at the top of ${name}"]`);

  it("+ opens the draft under the list row; Enter creates first and keeps the field, a second one lands above; Esc focuses the list row", async () => {
    const s = await setup([todo("w1", "w", "a")]);
    await userEvent.hover(s.screen.getByRole("button", { name: "Work", exact: true }));
    await userEvent.click(s.screen.getByRole("button", { name: "Add task at the top of Work" }));
    expect(s.run).toHaveBeenCalledWith("task.new", { group: { by: "list", listId: "w" }, top: true });
    await expect.poll(() => document.activeElement === draftInput()).toBe(true);
    expect(draftInput()!.closest<HTMLElement>("[data-key]")!.dataset.key).toBe("o:w");
    expect(shownKeys().slice(2)).toEqual(["l:w", "o:w", "t:w1", "a:w", "new-list"]);
    // The list's "+ Add task" row stays: its name is still one element's.
    await expect.element(s.screen.getByRole("button", { name: "Add task to Work", exact: true })).toBeInTheDocument();

    await userEvent.type(draftInput()!, "First{Enter}");
    expect(s.run).toHaveBeenCalledWith("task.create", { title: "First", group: { by: "list", listId: "w" }, top: true });
    const id = (title: string) => [...s.engine.tasks.values()].find((t) => t.title === title)!.id;
    await expect.poll(() => shownKeys().slice(2)).toEqual(["l:w", "o:w", `t:${id("First")}`, "t:w1", "a:w", "new-list"]);
    expect(document.activeElement).toBe(draftInput());
    expect(draftInput()!.value).toBe("");
    await userEvent.type(draftInput()!, "Second{Enter}");
    await expect.poll(() => shownKeys().slice(2)).toEqual(["l:w", "o:w", `t:${id("Second")}`, `t:${id("First")}`, "t:w1", "a:w", "new-list"]);

    await userEvent.keyboard("{Escape}");
    await expect.poll(() => slot("o:w")).toBeNull();
    await expect.poll(focusedKey).toBe("l:w");
  });

  it("on a fine pointer the + replaces the count while the row is hovered; none while the list is renamed", async () => {
    const s = await setup([todo("w1", "w", "a")]);
    const count = () => target.querySelector<HTMLElement>('[data-key="l:w"] .count')!;
    await userEvent.hover(s.field);
    expect(getComputedStyle(count()).display).not.toBe("none");
    expect(getComputedStyle(plus("Work")!.parentElement!).display).toBe("none");
    await userEvent.hover(s.screen.getByRole("button", { name: "Work", exact: true }));
    await expect.poll(() => getComputedStyle(count()).display).toBe("none");
    expect(getComputedStyle(plus("Work")!.parentElement!).display).not.toBe("none");
    // A click on the name collapses; Rename is the menu's.
    await userEvent.click(s.screen.getByRole("button", { name: "Work", exact: true }), { button: "right" });
    await userEvent.click(s.screen.getByRole("menuitem", { name: "Rename" }));
    await expect.poll(() => target.querySelector('[data-key="l:w"] input[aria-label="List name"]')).not.toBeNull();
    expect(plus("Work")).toBeNull();
  });
});

describe("Sidebar, add subtask (add-subtask spec 2026-11-20)", () => {
  const sub = (id: string, parentTaskId: string, sortKey: string, status = TaskStatus.TODO) => task(id, { title: id, listId: "w", sortKey, parentTaskId, status });
  /** The mounted slots' keys in their visual order (they are placed by `top`). */
  const shownKeys = () =>
    [...target.querySelectorAll<HTMLElement>(".slot")].sort((a, b) => parseFloat(a.style.top) - parseFloat(b.style.top)).map((el) => el.dataset.key);
  const inputs = () => target.querySelectorAll('input[aria-label="New task"]').length;

  it("+ opens the draft after the task's subtasks; Enter creates the last child and keeps the field; Esc closes it and focuses the parent", async () => {
    const s = await setup([todo("p", "w", "a"), sub("c1", "p", "a"), sub("c2", "p", "b"), sub("g", "c2", "a"), todo("q", "w", "b")]);
    await userEvent.click(s.screen.getByRole("button", { name: "Add subtask to p" }));
    expect(s.run).toHaveBeenCalledWith("task.newSubtask", { id: "p" });
    await expect.poll(() => document.activeElement === draftInput()).toBe(true);
    expect(draftInput()!.placeholder).toBe("Add a subtask to p");
    expect(shownKeys().slice(0, 7)).toEqual(["l:inbox", "a:inbox", "l:w", "t:p", "t:c1", "t:c2", "t:g"]);
    expect(shownKeys().slice(7, 9)).toEqual(["s:p", "t:q"]);

    await userEvent.type(draftInput()!, "Fresh{Enter}");
    expect(s.run).toHaveBeenCalledWith("task.create", { title: "Fresh", parentId: "p" });
    const created = [...s.engine.tasks.values()].find((t) => t.title === "Fresh")!;
    expect(created).toMatchObject({ parentTaskId: "p", listId: "w", status: TaskStatus.TODO });
    await expect.poll(() => shownKeys().slice(6, 10)).toEqual(["t:g", `t:${created.id}`, "s:p", "t:q"]);
    expect(document.activeElement).toBe(draftInput());
    expect(draftInput()!.value).toBe("");

    await userEvent.keyboard("{Escape}");
    await expect.poll(() => slot("s:p")).toBeNull();
    await expect.poll(focusedKey).toBe("t:p");
    expect(inputs()).toBe(0);
  });

  // The command's expanding of a collapsed path is `defs.test.ts`'s (the fake view's sets are not reactive).
  it("opens the first subtask of a childless task; one draft at a time", async () => {
    const s = await setup([todo("p", "w", "a"), sub("c", "p", "a"), todo("leaf", "w", "b")]);
    s.sidebar.openTaskDraft({ by: "list", listId: "inbox" });
    await expect.poll(() => document.activeElement === draftInput()).toBe(true);
    s.commands.run("task.newSubtask", { id: "p" });
    await expect.poll(() => draftInput()?.placeholder).toBe("Add a subtask to p");
    expect(inputs()).toBe(1);
    expect(shownKeys().slice(3, 6)).toEqual(["t:p", "t:c", "s:p"]);
    await userEvent.click(s.screen.getByRole("button", { name: "Add subtask to leaf" }));
    await expect.poll(() => draftInput()?.placeholder).toBe("Add a subtask to leaf");
    expect(inputs()).toBe(1);
    expect(shownKeys().slice(5, 8)).toEqual(["t:leaf", "s:leaf", "a:w"]);
  });

  it("without a draft row (a scheduled task the sidebar hides, Priority mode) it opens the task's editor on a new subtask instead", async () => {
    const dated = task("d", { title: "d", listId: "w", sortKey: "a", status: TaskStatus.TODO, scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" });
    const s = await setup([dated, todo("q", "w", "b")]);
    expect(slot("t:d")).toBeNull();
    expect(s.commands.run("task.newSubtask", { id: "d" })).toBe("ran");
    await expect.poll(() => runsOf(s.run, "task.open")).toEqual([["task.open", { id: "d", subtask: true }]]);
    expect(s.ctx.ui.openEditor).toHaveBeenCalledWith({ id: "d", mode: "compact", subtask: true });
    expect(inputs()).toBe(0);
    await s.screen.unmount();

    const p = await setup([todo("a", "w", "a")], { view: fakeView({ groupBy: "priority" }) });
    await userEvent.click(p.screen.getByRole("button", { name: "Add subtask to a" }));
    await expect.poll(() => runsOf(p.run, "task.open")).toEqual([["task.open", { id: "a", subtask: true }]]);
    expect(inputs()).toBe(0);
  });

  it("in the backlog the draft creates a backlog subtask", async () => {
    const s = await setup([later("b1", "w", "a")], { mode: "backlog" });
    await userEvent.click(s.screen.getByRole("button", { name: "Add subtask to b1" }));
    await expect.poll(() => document.activeElement === draftInput()).toBe(true);
    expect(draftInput()!.placeholder).toBe("Add a backlog subtask to b1");
    await userEvent.type(draftInput()!, "Later{Enter}");
    expect(s.run).toHaveBeenCalledWith("task.create", { title: "Later", parentId: "b1", backlog: true });
    const created = [...s.engine.tasks.values()].find((t) => t.title === "Later");
    expect(created).toMatchObject({ parentTaskId: "b1", status: TaskStatus.BACKLOG });
  });
});

describe("Sidebar, hide scheduled", () => {
  const dated = (id: string, listId: string, sortKey: string, parentTaskId = "") =>
    task(id, { title: id, listId, sortKey, parentTaskId, status: TaskStatus.TODO, scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" });

  it("lists only the tasks without a schedule; a scheduled parent of an unscheduled subtask stays; the filter off lists all", async () => {
    const tasks = [todo("plain", "inbox", "a"), dated("dated", "inbox", "b"), dated("p", "inbox", "c"), task("s", { title: "s", listId: "inbox", sortKey: "a", parentTaskId: "p", status: TaskStatus.TODO })];
    const s = await setup(tasks);
    expect(["t:plain", "t:p", "t:s"].map((k) => slot(k) !== null)).toEqual([true, true, true]);
    expect(slot("t:dated")).toBeNull();
    await s.screen.unmount();
    const all = await setup(tasks, { view: fakeView({ hideScheduled: false }) });
    expect(slot("t:dated")).not.toBeNull();
    await all.screen.unmount();
  });

  it("the ⋯ menu offers the command first and runs it; the backlog panel does not offer it", async () => {
    const s = await setup([todo("a", "inbox", "a")]);
    await userEvent.click(s.screen.getByRole("button", { name: "More", exact: true }));
    const items = [...document.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent?.trim());
    // UX polish 2026-11-19: the groupings not shown come first ("Group by"), then this view's filters.
    expect(items.slice(0, 3)).toEqual(["Group by priority", "Group by tag", "Show scheduled tasks"]);
    await userEvent.click(s.screen.getByRole("menuitem", { name: "Show scheduled tasks" }));
    expect(s.run.mock.calls.map((c) => c[0])).toEqual(["sidebar.toggleScheduled"]);
    await s.screen.unmount();

    const b = await setup([later("b1", "w", "a")], { mode: "backlog" });
    await userEvent.click(b.screen.getByRole("button", { name: "More", exact: true }));
    await expect.element(b.screen.getByRole("menuitem", { name: "Go to trash" })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("scheduled tasks");
  });

  it("the backlog panel's list rows are no list-selection items (lists are no drag sources there); the lists panel's are", async () => {
    const lists = await setup([todo("w1", "w", "a")]);
    expect(slot("l:w")!.dataset.listItem).toBe("w");
    await lists.screen.unmount();

    await setup([later("b1", "w", "a")], { mode: "backlog" });
    expect(slot("l:w")).not.toBeNull();
    expect(slot("l:w")!.hasAttribute("data-list-item")).toBe(false);
  });
});


describe("Sidebar completion moment", () => {
  const box = (key: string) => slot(key)!.querySelector<HTMLElement>("label.box")!;
  const series = () => repeating("t1", "FREQ=DAILY;COUNT=3", "2026-11-18", { title: "Water", listId: "inbox", sortKey: "a" });
  const celebrating = async (tasks: Task[], view = fakeView({ hideScheduled: false }), o: { showCompleted?: true } = {}) => {
    const s = await setup(tasks, { view, ...o });
    s.ctx.ui.completed.mockImplementation(({ ids }) => celebrate(ids));
    return s;
  };

  it("completing a series flashes its row's box, which stays unchecked, and the series moves to its next date", async () => {
    const s = await celebrating([series()]);
    const input = box("t:t1").querySelector<HTMLInputElement>("input")!;
    input.click();
    await expect.poll(() => s.engine.tasks.get("t1")!.startDate).toBe("2026-11-19");
    expect(box("t:t1").classList.contains("completing")).toBe(true);
    expect(box("t:t1").classList.contains("flash")).toBe(true);
    expect(input.checked).toBe(false);
    await expect.poll(() => box("t:t1").classList.contains("completing"), { timeout: COMPLETE_MS + 1000 }).toBe(false);
    expect(input.checked).toBe(false);
  });

  it("the done copy's row in an expanded Completed section plays no second moment", async () => {
    const view = fakeView({ hideScheduled: false });
    view.doneOpen.add("inbox");
    const s = await celebrating([series()], view, { showCompleted: true });
    box("t:t1").querySelector<HTMLInputElement>("input")!.click();
    const copy = () => [...s.engine.tasks.values()].find((t) => t.id !== "t1")?.id;
    await expect.poll(copy).toBeDefined();
    await expect.poll(() => slot(`t:${copy()}`)).not.toBeNull();
    expect(slot(`t:${copy()}`)!.querySelector<HTMLInputElement>("input")!.checked).toBe(true);
    expect(box(`t:${copy()}`).classList.contains("completing")).toBe(false);
    expect(box(`t:${copy()}`).classList.contains("flash")).toBe(false);
  });

  it("a plain task's row plays the moment once", async () => {
    await celebrating([todo("t1", "inbox", "a", "Call")]);
    const el = box("t:t1");
    let starts = 0;
    el.addEventListener("animationstart", (e) => {
      if (e.target === el) starts++;
    });
    el.querySelector<HTMLInputElement>("input")!.click();
    await expect.poll(() => el.classList.contains("completing")).toBe(true);
    await new Promise((r) => setTimeout(r, COMPLETE_MS + 100));
    expect(starts).toBe(1);
  });
});

describe("Sidebar, ⌘D while a row is renamed (duplicate spec §5.4, anti-goal 1)", () => {
  const mod = isApplePlatform() ? "Meta" : "Control";

  it("a subtask row renamed inline and ⌘D: the copy carries the typed title, next to the original under the same parent", async () => {
    const s = await setup([todo("p", "w", "a", "Parent"), task("c", { title: "Child", listId: "w", parentTaskId: "p", sortKey: "a", status: TaskStatus.TODO })]);
    s.ctx.ui.setSelection({ id: "c", surface: "sidebar", key: "t:c" });
    // Shell's keymap: a window listener (the key reaches it from the rename input).
    const shell = (e: KeyboardEvent) => void s.commands.handleKey(e);
    window.addEventListener("keydown", shell);
    try {
      (s.screen.component as unknown as { focusTaskTitle(id: string): void }).focusTaskTitle("c");
      const field = () => slot("t:c")?.querySelector<HTMLInputElement>('input:not([type="checkbox"])') ?? null;
      await expect.poll(() => field() !== null && document.activeElement === field()).toBe(true);
      const input = field()!;
      await userEvent.clear(input);
      await userEvent.type(input, "Renamed child");
      await userEvent.keyboard(`{${mod}>}d{/${mod}}`);
      const copies = () => [...s.engine.tasks.values()].filter((t) => t.id !== "p" && t.id !== "c");
      await expect.poll(() => copies().length).toBe(1);
      expect(s.engine.tasks.get("c")!.title).toBe("Renamed child");
      expect(copies()[0]).toMatchObject({ title: "Renamed child", parentTaskId: "p", listId: "w" });
      expect(runsOf(s.run, "task.rename")).toEqual([["task.rename", { id: "c", title: "Renamed child" }]]);
    } finally {
      window.removeEventListener("keydown", shell);
    }
  });
});

describe("Sidebar, the keys on a focused note row (notes spec §5.3)", () => {
  /** Shell's keymap: a window listener, so a key pressed on the focused row takes the path the app's does. */
  const withKeymap = async (s: Awaited<ReturnType<typeof setup>>, body: () => Promise<void>) => {
    const shell = (e: KeyboardEvent) => void s.commands.handleKey(e);
    window.addEventListener("keydown", shell);
    try {
      await body();
    } finally {
      window.removeEventListener("keydown", shell);
    }
  };
  const focusTitle = async (s: Awaited<ReturnType<typeof setup>>, name: string) => {
    const title = s.screen.getByRole("button", { name });
    await expect.element(title).toBeVisible();
    (title.element() as HTMLElement).focus();
    await expect.element(title).toHaveFocus();
  };

  it("x, Space, 1 and 0 on a selected, focused note write nothing and leave it a note; the same x on a to-do completes it", async () => {
    const s = await setup([task("n", { title: "Ideas", listId: "w", sortKey: "a", status: TaskStatus.NOTE }), todo("t", "w", "b", "Chore")]);
    await withKeymap(s, async () => {
      s.ctx.ui.setSelection({ id: "n", surface: "sidebar", key: "t:n" });
      await focusTitle(s, "Ideas");
      await userEvent.keyboard("x");
      await userEvent.keyboard(" ");
      await userEvent.keyboard("1");
      await userEvent.keyboard("0");
      expect(s.engine.calls).toEqual([]);
      expect(s.engine.tasks.get("n")).toMatchObject({ status: TaskStatus.NOTE, priority: 0 });
      // The control: the same path completes a to-do, so the note's silence is the guard's.
      s.ctx.ui.setSelection({ id: "t", surface: "sidebar", key: "t:t" });
      await focusTitle(s, "Chore");
      await userEvent.keyboard("x");
      expect(s.engine.tasks.get("t")!.status).toBe(TaskStatus.DONE);
      expect(s.engine.calls).toHaveLength(1);
    });
  });
});

describe("Sidebar, Collapse all / Expand all (Android TasksScreen counterpart)", () => {
  const sub = (id: string, parentTaskId: string, sortKey: string) =>
    task(id, { title: id, listId: "w", sortKey, parentTaskId, status: TaskStatus.TODO });

  it("folds every list and task with subtasks, keeps parents folded when a list opens, then expands everything", async () => {
    const s = await setup([todo("a", "inbox", "a", "Buy milk"), todo("p", "w", "a", "Write the report"), sub("c", "p", "a")]);
    await userEvent.click(s.screen.getByRole("button", { name: "Collapse all", exact: true }));
    expect(s.run).toHaveBeenCalledWith("sidebar.toggleCollapseAll");
    await expect.poll(() => slot("t:a")).toBeNull();
    expect(slot("t:p")).toBeNull();
    expect(slot("l:w")).not.toBeNull();
    await expect.element(s.screen.getByRole("button", { name: "Expand all", exact: true })).toBeVisible();

    // Opening one list by hand shows its parent task still folded and returns the button to "Collapse all".
    await userEvent.click(s.screen.getByRole("button", { name: "Work", exact: true }));
    await expect.poll(() => slot("t:p")).not.toBeNull();
    expect(slot("t:c")).toBeNull();
    await expect.element(s.screen.getByRole("button", { name: "Collapse all", exact: true })).toBeVisible();

    await userEvent.click(s.screen.getByRole("button", { name: "Collapse all", exact: true }));
    await expect.element(s.screen.getByRole("button", { name: "Expand all", exact: true })).toBeVisible();
    await userEvent.click(s.screen.getByRole("button", { name: "Expand all", exact: true }));
    await expect.poll(() => slot("t:a")).not.toBeNull();
    expect(slot("t:c")).not.toBeNull();
    await expect.element(s.screen.getByRole("button", { name: "Collapse all", exact: true })).toBeVisible();
  });

  it("folds priority and tag groups in Priority / Tag mode and is absent in the backlog panel", async () => {
    const p = await setup([todo("a", "inbox", "a", "Task")], { view: fakeView({ groupBy: "priority", reactive: true }) });
    await userEvent.click(p.screen.getByRole("button", { name: "Collapse all", exact: true }));
    await expect.poll(() => slot("t:a")).toBeNull();
    await expect.element(p.screen.getByRole("button", { name: "Expand all", exact: true })).toBeVisible();
    await p.screen.unmount();

    const t = await setup([todo("a", "inbox", "a", "Tagged"), todo("b", "inbox", "b", "Plain")], {
      view: fakeView({ groupBy: "tag", reactive: true }),
      tags: [tag("g1", { name: "Home" })],
      taskTags: [taskTag("a", "g1")],
    });
    await expect.poll(() => slot("t:g1:a")).not.toBeNull();
    expect(slot("t:none:b")).not.toBeNull();
    await userEvent.click(t.screen.getByRole("button", { name: "Collapse all", exact: true }));
    await expect.poll(() => slot("t:g1:a")).toBeNull();
    expect(slot("t:none:b")).toBeNull();
    await expect.element(t.screen.getByRole("button", { name: "Expand all", exact: true })).toBeVisible();
    await userEvent.click(t.screen.getByRole("button", { name: "Expand all", exact: true }));
    await expect.poll(() => slot("t:g1:a")).not.toBeNull();
    expect(slot("t:none:b")).not.toBeNull();
    await t.screen.unmount();

    const b = await setup([later("b1", "w", "a")], { mode: "backlog" });
    expect(target.querySelector('[aria-label="Collapse all"], [aria-label="Expand all"]')).toBeNull();
    await b.screen.unmount();
  });
});
