import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../lib/ui/tokens.css";
import { ListKind, ScheduleKind, TaskStatus } from "../lib/core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry, isApplePlatform } from "../lib/commands";
import { formatShortcut } from "../lib/widgets";
import { fakeContext, fakeEngine } from "../../test/commands-fixtures";
import { list, task, ts } from "../../test/sync-fixtures";
import type { Task } from "../lib/sync";
import SelectionBar from "./SelectionBar.svelte";

// The selection bar (multi-selection spec §8, R13): a view of registry commands over a multi-set. A real
// registry and a fake engine; the set is the fake ports' selection, set before the bar mounts.

let target: HTMLElement;
beforeEach(async () => {
  await page.viewport(1280, 800);
  target = document.body.appendChild(document.createElement("div"));
});
afterEach(() => {
  target.remove();
  vi.restoreAllMocks();
});

const dated = (id: string, over: Partial<Task> = {}) =>
  task(id, { title: id, listId: "w", status: TaskStatus.TODO, scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16", ...over });
const undated = (id: string, over: Partial<Task> = {}) => task(id, { title: id, listId: "w", status: TaskStatus.TODO, ...over });

async function setup(tasks: Task[], ids: string[] = tasks.map((t) => t.id), extra: { onlift?: (px: number) => void } = {}) {
  const engine = fakeEngine({
    reactive: true,
    lists: [list("inbox", { kind: ListKind.INBOX, name: "Inbox", sortKey: "a" }), list("w", { name: "Work", sortKey: "b" }), list("w2", { name: "Home", sortKey: "c" })],
    tasks,
  });
  const ctx = fakeContext(engine, { inboxId: () => "inbox" });
  const items = ids.map((id) => ({ id, surface: "sidebar" as const, key: `t:${id}` }));
  ctx.ui.setSelection({ ...items[0]!, items });
  const commands = createCommands(ctx, createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const screen = await render(SelectionBar, { props: { commands, engine, count: items.length, ...extra }, target });
  const bar = screen.getByRole("toolbar", { name: "Selection", includeHidden: true });
  const button = (name: string) => screen.getByRole("button", { name, exact: true });
  return { engine, ctx, commands, run, screen, bar, button };
}

async function setupLists(ids: string[] = ["w", "w2", "w3"], extra: { onlift?: (px: number) => void } = {}) {
  const engine = fakeEngine({
    reactive: true,
    lists: [
      list("inbox", { kind: ListKind.INBOX, name: "Inbox", sortKey: "a" }),
      list("w", { name: "Work", sortKey: "b" }),
      list("w2", { name: "Home", sortKey: "c" }),
      list("w3", { name: "Play", sortKey: "d" }),
    ],
    tasks: [],
  });
  const ctx = fakeContext(engine, { inboxId: () => "inbox" });
  ctx.ui.selectLists(ids);
  const commands = createCommands(ctx, createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const screen = await render(SelectionBar, { props: { commands, engine, count: ids.length, kind: "lists" as const, ...extra }, target });
  const bar = screen.getByRole("toolbar", { name: "Selection", includeHidden: true });
  const button = (name: string) => screen.getByRole("button", { name, exact: true });
  return { engine, ctx, commands, run, screen, bar, button };
}

const key = (shortcut: string) => formatShortcut(shortcut, isApplePlatform());
const menuRows = () => [...document.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent?.replace(/\s+/g, " ").trim() ?? "");

describe("SelectionBar", () => {
  it('shows "3 selected" and runs task.toggleDone {items} as one step', async () => {
    const f = await setup([dated("a"), dated("b"), dated("c")]);
    await expect.element(f.screen.getByText("3 selected")).toBeVisible();
    await f.button("Complete").click();
    expect(f.run).toHaveBeenCalledWith("task.toggleDone", { items: [{ id: "a" }, { id: "b" }, { id: "c" }] });
    expect(f.engine.calls).toHaveLength(1);
    expect([..."abc"].map((id) => f.engine.tasks.get(id)!.status)).toEqual([TaskStatus.DONE, TaskStatus.DONE, TaskStatus.DONE]);
    // The label follows the toggle's title: every item is done, the action reopens.
    await expect.element(f.button("Reopen")).toBeVisible();
  });

  it("Complete while any member is open (a done one included), Reopen when every member is done", async () => {
    const mixed = await setup([dated("a", { status: TaskStatus.DONE }), dated("b")]);
    await expect.element(mixed.button("Complete")).toBeVisible();
    mixed.screen.unmount();
    const f = await setup([dated("a", { status: TaskStatus.DONE }), dated("b", { status: TaskStatus.DONE })]);
    await expect.element(f.button("Reopen")).toBeVisible();
    await f.button("Reopen").click();
    expect(f.run).toHaveBeenCalledWith("task.toggleDone", { items: [{ id: "a" }, { id: "b" }] });
    expect([..."ab"].map((id) => f.engine.tasks.get(id)!.status)).toEqual([TaskStatus.TODO, TaskStatus.TODO]);
  });

  it("a selection of won't-do tasks says Reopen and reopens them; one to-do among them says Complete (Won't do 2026-11-22)", async () => {
    const f = await setup([dated("a", { status: TaskStatus.WONT_DO }), dated("b", { status: TaskStatus.WONT_DO })]);
    await expect.element(f.button("Reopen")).toBeVisible();
    await f.button("Reopen").click();
    expect([..."ab"].map((id) => f.engine.tasks.get(id)!.status)).toEqual([TaskStatus.TODO, TaskStatus.TODO]);
    f.screen.unmount();
    const mixed = await setup([dated("a", { status: TaskStatus.WONT_DO }), dated("b")]);
    await expect.element(mixed.button("Complete")).toBeVisible();
  });

  it("a note does not make the bar say Complete: a done task and a note Reopen, only notes disable it (notes spec §5.3)", async () => {
    const f = await setup([dated("a", { status: TaskStatus.DONE }), undated("n", { status: TaskStatus.NOTE })]);
    await expect.element(f.button("Reopen")).toBeVisible();
    await f.button("Reopen").click();
    expect(f.run).toHaveBeenCalledWith("task.toggleDone", { items: [{ id: "a" }, { id: "n" }] });
    expect([..."an"].map((id) => f.engine.tasks.get(id)!.status)).toEqual([TaskStatus.TODO, TaskStatus.NOTE]);
    f.screen.unmount();
    const only = await setup([undated("n", { status: TaskStatus.NOTE }), undated("m", { status: TaskStatus.NOTE })]);
    await expect.element(only.button("Complete")).toBeDisabled();
  });

  it("Date ▾ → the next day runs task.shift {items, days: 1}", async () => {
    const f = await setup([dated("a"), dated("b")]);
    await f.button("Date").click();
    await page.getByRole("menuitem", { name: "Move 2 tasks to the next day" }).click();
    expect(f.run).toHaveBeenCalledWith("task.shift", { items: [{ id: "a" }, { id: "b" }], days: 1 });
    expect(f.engine.tasks.get("a")!.startDate).toBe("2026-11-17");
    expect(f.engine.calls).toHaveLength(1);
  });

  it("Date ▾ offers the next day, the previous day, today, tomorrow, next week and no date, in that order", async () => {
    const f = await setup([dated("a"), dated("b")]);
    await f.button("Date").click();
    const rows = menuRows();
    expect(rows).toHaveLength(6);
    ["next day", "previous day", "Today", "Tomorrow", "Next week", "Remove date"].forEach((part, i) => expect(rows[i]).toContain(part));
  });

  it("Date ▾ drops No date and the day moves when no member has a date", async () => {
    const f = await setup([undated("a"), undated("b")]);
    await f.button("Date").click();
    const rows = menuRows();
    expect(rows).toHaveLength(3);
    expect(rows.join("|")).not.toMatch(/Remove date|next day|previous day/);
  });

  it("Date ▾ is disabled with a reason when every date action is unavailable", async () => {
    // Backlog subtasks of a backlog parent take no date (C4): every preset and move is refused.
    const f = await setup(
      [undated("p", { status: TaskStatus.BACKLOG }), undated("a", { status: TaskStatus.BACKLOG, parentTaskId: "p" }), undated("b", { status: TaskStatus.BACKLOG, parentTaskId: "p" })],
      ["a", "b"],
    );
    const date = f.button("Date");
    await expect.element(date).toBeDisabled();
    await expect.element(date).toHaveAttribute("title", "Not available for these tasks");
  });

  it("Priority ▾ → High runs task.setPriority {items, priority: 3}", async () => {
    const f = await setup([dated("a"), dated("b")]);
    await f.button("Priority").click();
    await page.getByRole("menuitem", { name: "Priority: High (2)" }).click();
    expect(f.run).toHaveBeenCalledWith("task.setPriority", { items: [{ id: "a" }, { id: "b" }], priority: 3 });
    expect(f.engine.tasks.get("a")!.priority).toBe(3);
    expect(f.engine.tasks.get("b")!.priority).toBe(3);
    expect(f.engine.calls).toHaveLength(1);
  });

  it("List… asks once and moves every task", async () => {
    const f = await setup([dated("a"), dated("b")]);
    f.ctx.ui.pickList.mockResolvedValue("w2");
    await f.button("List…").click();
    await vi.waitFor(() => expect(f.engine.tasks.get("b")!.listId).toBe("w2"));
    expect(f.ctx.ui.pickList).toHaveBeenCalledTimes(1);
    expect(f.engine.tasks.get("a")!.listId).toBe("w2");
  });

  it("Delete runs task.delete {items}", async () => {
    const f = await setup([dated("a"), dated("b")]);
    await f.screen.getByRole("button", { name: "Delete 2 tasks" }).click();
    expect(f.run).toHaveBeenCalledWith("task.delete", { items: [{ id: "a" }, { id: "b" }] });
    await vi.waitFor(() => expect(f.engine.tasks.get("b")!.deletedAt).toBeDefined());
    expect(f.engine.tasks.get("a")!.deletedAt).toBeDefined();
  });

  it("✕ clears the set through selection.clear", async () => {
    const f = await setup([dated("a"), dated("b")]);
    await f.screen.getByRole("button", { name: "Clear selection" }).click();
    expect(f.run).toHaveBeenCalledWith("selection.clear", undefined);
    expect(f.ctx.ui.clearSelection).toHaveBeenCalledTimes(1);
  });

  it("each button's tooltip names the command and its key", async () => {
    const f = await setup([dated("a"), dated("b")]);
    await expect.element(f.button("Complete")).toHaveAttribute("title", `Complete 2 tasks (${key("x")})`);
    await expect.element(f.screen.getByRole("button", { name: "Delete 2 tasks" })).toHaveAttribute("title", `Delete 2 tasks (${key("Backspace")})`);
    await expect.element(f.screen.getByRole("button", { name: "Clear selection" })).toHaveAttribute("title", `Clear selection (${key("Escape")})`);
    expect(key("Escape")).toBe("Esc");
  });

  it("a menu row carries its key too (a day move: shift+→)", async () => {
    const f = await setup([dated("a"), dated("b")]);
    await f.button("Date").click();
    await expect.element(page.getByRole("menuitem", { name: "Move 2 tasks to the next day" })).toHaveAttribute("aria-keyshortcuts", "Shift+ArrowRight");
  });

  it("a top-level action with nothing to act on is disabled with the reason", async () => {
    // Both tasks were trashed since the set was made: no action applies.
    const gone = { deletedAt: ts(1000) };
    const f = await setup([dated("a", gone), dated("b", gone)]);
    for (const name of ["Complete", "List…", "Priority"]) {
      await expect.element(f.button(name)).toBeDisabled();
      await expect.element(f.button(name)).toHaveAttribute("title", "Not available for these tasks");
    }
  });

  it("hides below two items: at once inert (no focus, no click, no command), the focus handed back", async () => {
    const f = await setup([dated("a"), dated("b")]);
    const outside = target.appendChild(document.createElement("button"));
    outside.focus();
    const clear = f.screen.getByRole("button", { name: "Clear selection" }).element() as HTMLElement;
    clear.focus();
    expect(document.activeElement).toBe(clear);
    await expect.element(f.bar).toBeVisible();
    f.run.mockClear();
    await f.screen.rerender({ commands: f.commands, engine: f.engine, count: 1 });
    // Right after the count drops, while it still fades: the old set's buttons do nothing.
    const bar = f.bar.element() as HTMLElement;
    expect(bar.inert).toBe(true);
    expect(document.activeElement).toBe(outside);
    const remove = bar.querySelector<HTMLButtonElement>('button[aria-label^="Delete"]')!;
    remove.focus();
    expect(document.activeElement).not.toBe(remove);
    await expect(page.elementLocator(remove).click({ timeout: 500 })).rejects.toThrow();
    expect(f.run).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(getComputedStyle(bar).visibility).toBe("hidden"));
  });

  it.each([
    ["a fine pointer", ""],
    ["a coarse pointer's 44px buttons", "[role=toolbar] button { height: 2.75rem !important; } [role=toolbar] button.icon { width: 2.75rem !important; }"],
  ])("keeps every action inside a 375px screen (%s)", async (_name, css) => {
    const style = document.head.appendChild(document.createElement("style"));
    style.textContent = css;
    try {
      const f = await setup([dated("a"), dated("b")]);
      await page.viewport(375, 700);
      for (const name of ["Complete", "Date", "List…", "Priority", "Delete 2 tasks", "Clear selection"]) {
        const r = f.button(name).element().getBoundingClientRect();
        expect(r.left, name).toBeGreaterThanOrEqual(0);
        expect(r.right, name).toBeLessThanOrEqual(375);
        expect(r.top, name).toBeGreaterThanOrEqual(0);
        expect(r.bottom, name).toBeLessThanOrEqual(700);
      }
    } finally {
      style.remove();
    }
  });

  it("lifts the toasts above itself while it shows (onlift), never through a style on the root", async () => {
    const root = document.documentElement.getAttribute("style");
    const lifts: number[] = [];
    const onlift = (px: number) => lifts.push(px);
    const f = await setup([dated("a"), dated("b")], undefined, { onlift });
    await vi.waitFor(() => expect(lifts.at(-1)).toBeCloseTo(f.bar.element().getBoundingClientRect().height + 8, 0));
    await f.screen.rerender({ commands: f.commands, engine: f.engine, count: 1, onlift });
    await vi.waitFor(() => expect(lifts.at(-1)).toBe(0));
    // An inline style on `<html>` would recalculate the whole document's style at every open (spec §10's budgets).
    expect(document.documentElement.getAttribute("style")).toBe(root);
  });

  it("floats at the bottom centre on a wide screen and spans the width minus the gutter on a narrow one", async () => {
    const f = await setup([dated("a"), dated("b")]);
    const wide = f.bar.element().getBoundingClientRect();
    expect(Math.abs(wide.left + wide.width / 2 - 640)).toBeLessThan(2);
    expect(Math.round(800 - wide.bottom)).toBe(16);
    await page.viewport(375, 700);
    const narrow = f.bar.element().getBoundingClientRect();
    expect(Math.round(narrow.left)).toBe(16);
    expect(Math.round(375 - narrow.right)).toBe(16);
  });

  describe("a list set", () => {
    it('shows "3 lists", Move to…, Delete and ✕ only; no task button', async () => {
      const f = await setupLists();
      await expect.element(f.screen.getByText("3 lists")).toBeVisible();
      await expect.element(f.button("Move to…")).toBeVisible();
      await expect.element(f.screen.getByRole("button", { name: "Delete 3 lists" })).toBeVisible();
      await expect.element(f.screen.getByRole("button", { name: "Clear selection" })).toBeVisible();
      const names = [...(f.bar.element() as HTMLElement).querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());
      expect(names).toEqual(["Move to…", "Delete 3 lists", "Clear selection"]);
      expect((f.bar.element() as HTMLElement).textContent).not.toContain("selected");
    });

    it("Move to… runs list.pickParent {ids}", async () => {
      const f = await setupLists();
      f.ctx.ui.pickList.mockResolvedValue(undefined);
      await f.button("Move to…").click();
      expect(f.run).toHaveBeenCalledWith("list.pickParent", { ids: ["w", "w2", "w3"] });
    });

    it("Delete runs list.delete {ids}; its tooltip names the key", async () => {
      const f = await setupLists();
      const del = f.screen.getByRole("button", { name: "Delete 3 lists" });
      await expect.element(del).toHaveAttribute("title", `Delete 3 lists (${key("Backspace")})`);
      await del.click();
      expect(f.run).toHaveBeenCalledWith("list.delete", { ids: ["w", "w2", "w3"] });
    });

    it("✕ runs selection.clear", async () => {
      const f = await setupLists();
      await f.screen.getByRole("button", { name: "Clear selection" }).click();
      expect(f.run).toHaveBeenCalledWith("selection.clear", undefined);
      expect(f.ctx.ui.clearSelection).toHaveBeenCalledTimes(1);
    });

    it("keeps its list buttons and count while it fades out, whatever kind it is then given", async () => {
      const f = await setupLists();
      await f.screen.rerender({ commands: f.commands, engine: f.engine, count: 0, kind: "tasks" });
      const bar = f.bar.element() as HTMLElement;
      expect(bar.inert).toBe(true);
      expect(bar.textContent).toContain("3 lists");
      expect(bar.querySelector('button[aria-label^="Delete"]')).not.toBeNull();
      expect(bar.textContent).not.toContain("Complete");
    });
  });
});
