import { createRawSnippet, type Snippet } from "svelte";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../ui/tokens.css";
import { ListKind, Op, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry, isApplePlatform, loadDuplicate } from "../commands";
import { fakeContext, fakeEngine } from "../../../test/commands-fixtures";
import { covered, list, repeating, task, ts } from "../../../test/sync-fixtures";
import type { Subject } from "../commands";
import TaskRow, { setMenuEntries, taskMenuEntries } from "./TaskRow.svelte";

const mod = isApplePlatform() ? "Meta" : "Control";

// The sidebar row's M2c additions (spec §6.2, §6.6): the title opens the editor through `onopen`,
// a double-click opens it full, and a row with children has a chevron.

async function setup(
  props: {
    onopen?: (mode: "compact" | "full") => void;
    hasChildren?: boolean;
    collapsed?: boolean;
    depth?: number;
    marks?: ReadonlyArray<readonly [number, number]>;
    meta?: Snippet;
    group?: readonly Subject[];
    subtasks?: { done: number; total: number };
  } = {},
  title = "Buy a gift",
  status?: TaskStatus,
) {
  const t = task("t1", { title, listId: "l1", status: status ?? TaskStatus.TODO });
  // A second and a third task: a `group` (the selection's multi-set) can name them.
  const others = [task("t2", { title: "Call mum", listId: "l1", status: TaskStatus.TODO }), task("t3", { title: "Pay rent", listId: "l1", status: TaskStatus.TODO })];
  const engine = fakeEngine({ reactive: true, lists: [list("l1", { kind: ListKind.INBOX, name: "Inbox" })], tasks: [t, ...others] });
  const ctx = fakeContext(engine);
  const commands = createCommands(ctx, createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const screen = await render(TaskRow, { props: { task: t, commands, depth: 2, onopen: () => {}, ...props } });
  return { run, screen, engine, commands, ctx };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("TaskRow", () => {
  it("its menu offers Move to backlog after Move to list…, and Move out of backlog for a backlog task (M5a)", async () => {
    const items = async () => [...document.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')].map((el) => el.textContent?.trim());
    const a = await setup();
    await userEvent.click(a.screen.getByRole("button", { name: "Buy a gift" }), { button: "right" });
    const shown = await items();
    const at = shown.findIndex((t) => t?.startsWith("Move to list"));
    expect(at).toBeGreaterThanOrEqual(0);
    expect(shown[at + 1]).toMatch(/^Move to backlog/);
    await userEvent.keyboard("{Escape}");
    await a.screen.unmount();
    const b = await setup({}, "Buy a gift", TaskStatus.BACKLOG);
    await userEvent.click(b.screen.getByRole("button", { name: "Buy a gift" }), { button: "right" });
    expect((await items()).some((t) => t?.startsWith("Move out of backlog"))).toBe(true);
    await userEvent.keyboard("{Escape}");
  });

  it("a row given its subtasks' progress shows the ring (UX polish 2), named for it; none without", async () => {
    const { screen } = await setup({ subtasks: { done: 1, total: 3 } });
    const ring = screen.getByRole("img", { name: "1 of 3 subtasks done" });
    await expect.element(ring).toBeVisible();
    expect(ring.element().classList.contains("closed")).toBe(false);
    screen.unmount();
    const plain = await setup();
    expect(plain.screen.container.querySelector(".progress-ring")).toBeNull();
  });

  it("opens the editor compact on a click and full on a double-click", async () => {
    const onopen = vi.fn();
    const s = await setup({ onopen });
    await userEvent.click(s.screen.getByRole("button", { name: "Buy a gift" }));
    expect(onopen).toHaveBeenCalledExactlyOnceWith("compact");
    expect(s.screen.container.querySelector('input[aria-label="Task title"]')).toBeNull();

    onopen.mockClear();
    await userEvent.dblClick(s.screen.getByRole("button", { name: "Buy a gift" }));
    expect(onopen.mock.calls.at(-1)).toEqual(["full"]);
  });

  it("marks the title button, and only it, as the task's open control (data-task-open, M4c A8)", async () => {
    const s = await setup({ hasChildren: true });
    const marked = s.screen.container.querySelectorAll("[data-task-open]");
    expect(marked).toHaveLength(1);
    expect(marked[0]).toBe(s.screen.getByRole("button", { name: "Buy a gift" }).element());
  });

  it("a double-click on the checkbox does not open the editor", async () => {
    const onopen = vi.fn();
    const s = await setup({ onopen });
    await userEvent.dblClick(s.screen.getByRole("checkbox"));
    expect(onopen).not.toHaveBeenCalled();
  });

  it("shows a chevron only on a row with children, which toggles the branch", async () => {
    const leaf = await setup();
    expect(leaf.screen.container.querySelector("button[aria-expanded]")).toBeNull();
    await leaf.screen.unmount();

    const s = await setup({ hasChildren: true, collapsed: false });
    const chevron = s.screen.getByRole("button", { name: "Collapse Buy a gift" });
    await expect.element(chevron).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(chevron);
    expect(s.run).toHaveBeenCalledWith("sidebar.toggleCollapsed", { key: "t1" });
    await s.screen.rerender({ collapsed: true });
    await expect.element(s.screen.getByRole("button", { name: "Expand Buy a gift" })).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps the chevron inside the row at every depth (it sits in the indent)", async () => {
    for (const depth of [1, 2, 3]) {
      const s = await setup({ hasChildren: true, depth });
      const rowBox = s.screen.container.getBoundingClientRect();
      const chevron = s.screen.getByRole("button", { name: "Collapse Buy a gift" }).element().getBoundingClientRect();
      expect(chevron.left, `depth ${depth}`).toBeGreaterThanOrEqual(rowBox.left);
      if (depth === 1) {
        await s.screen.unmount();
        continue; // 8 px of indent: the checkbox moves right (the sidebar's task rows are at depth >= 2)
      }
      // The checkbox keeps the place it has on a row without children of the same depth.
      const box = s.screen.getByRole("checkbox").element().getBoundingClientRect().left - rowBox.left;
      await s.screen.unmount();
      const leaf = await setup({ depth });
      const leafRow = leaf.screen.container.getBoundingClientRect();
      expect(leaf.screen.getByRole("checkbox").element().getBoundingClientRect().left - leafRow.left, `depth ${depth}`).toBe(box);
      await leaf.screen.unmount();
    }
  });

  it("lines a subtask's checkbox up with its parent's title; the chevron keeps one distance to its checkbox", async () => {
    // Owner, 2026-11-21 and 2026-11-23. Outside the sidebar `--tree-task-base` falls back to 34 px.
    const parent = await setup({ depth: 2 });
    const row = parent.screen.container.getBoundingClientRect();
    const title = parent.screen.container.querySelector(".title")!;
    const titleText = title.getBoundingClientRect().left + parseFloat(getComputedStyle(title).paddingLeft) - row.left;
    await parent.screen.unmount();
    const child = await setup({ hasChildren: true, depth: 3 });
    const childRow = child.screen.container.getBoundingClientRect();
    expect(child.screen.getByRole("checkbox").element().getBoundingClientRect().left - childRow.left).toBe(titleText);
    const chevron = child.screen.getByRole("button", { name: "Collapse Buy a gift" }).element().getBoundingClientRect();
    const childBox = child.screen.getByRole("checkbox").element().getBoundingClientRect();
    await child.screen.unmount();
    const top = await setup({ hasChildren: true, depth: 2 });
    const topChevron = top.screen.getByRole("button", { name: "Collapse Buy a gift" }).element().getBoundingClientRect();
    const topBox = top.screen.getByRole("checkbox").element().getBoundingClientRect();
    expect(childBox.left - chevron.left).toBe(topBox.left - topChevron.left);
    await top.screen.unmount();
  });

  it("starts the pill a little before its content, the same room at every depth", async () => {
    // Owner 2026-11-24 / quiet-ui polish: a full-width pill left a deep row's tint an empty strip on its left.
    // A leaf's pill starts `--space-3` before its checkbox, a parent's `--space-2` before its chevron. Depth >= 3:
    // outside the sidebar `--tree-task-base` falls back to 24 px, too little room at depth 2 for a parent's (clamped at the row's start).
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    for (const depth of [3, 5]) {
      const leaf = await setup({ depth });
      const pill = leaf.screen.container.querySelector(".row")!.getBoundingClientRect();
      expect(leaf.screen.getByRole("checkbox").element().getBoundingClientRect().left - pill.left, `depth ${depth}`).toBe(0.75 * rem);
      expect(pill.left, `depth ${depth}`).toBeGreaterThan(leaf.screen.container.getBoundingClientRect().left);
      await leaf.screen.unmount();
      const parent = await setup({ hasChildren: true, depth });
      const parentPill = parent.screen.container.querySelector(".row")!.getBoundingClientRect();
      const chevron = parent.screen.getByRole("button", { name: "Collapse Buy a gift" }).element().getBoundingClientRect();
      expect(chevron.left - parentPill.left, `depth ${depth}`).toBe(0.5 * rem);
      await parent.screen.unmount();
    }
  });

  it("names an untitled task “Untitled task” in every control", async () => {
    const s = await setup({ hasChildren: true }, "");
    await expect.element(s.screen.getByRole("button", { name: "Untitled task", exact: true })).toBeVisible();
    await expect.element(s.screen.getByRole("checkbox", { name: "Complete Untitled task" })).toBeInTheDocument();
    await expect.element(s.screen.getByRole("button", { name: "Delete Untitled task" })).toBeInTheDocument();
    // `⋯` shows on coarse pointers only (display: none here, so not in the accessibility tree).
    expect(s.screen.container.querySelector('button[aria-label="More actions for Untitled task"]')).not.toBeNull();
    await expect.element(s.screen.getByRole("button", { name: "Collapse Untitled task" })).toBeInTheDocument();
  });

  it("renders `marks` as <mark> in the title, which keeps its accessible name", async () => {
    const s = await setup({ marks: [[4, 5], [6, 10]] }, "Buy a gift card");
    const title = s.screen.getByRole("button", { name: "Buy a gift card" });
    await expect.element(title).toBeVisible();
    expect([...title.element().querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["a", "gift"]);
    expect(title.element().textContent?.trim()).toBe("Buy a gift card");
  });

  it("renders `meta` as a second line: the row is two lines tall", async () => {
    const plain = await setup();
    expect(plain.screen.container.querySelector(".row")!.getBoundingClientRect().height).toBe(32);
    await plain.screen.unmount();

    const meta = createRawSnippet(() => ({ render: () => "<span>Work · Mon 16 Nov</span>" }));
    const s = await setup({ meta });
    const row = s.screen.container.querySelector(".row")!;
    expect(row.getBoundingClientRect().height).toBe(48);
    await expect.element(s.screen.getByText("Work · Mon 16 Nov")).toBeVisible();
    const title = s.screen.getByRole("button", { name: "Buy a gift" }).element().getBoundingClientRect();
    expect(s.screen.getByText("Work · Mon 16 Nov").element().getBoundingClientRect().top).toBeGreaterThanOrEqual(title.bottom - 1);
  });
});

describe("TaskRow done title (completion moment, 2026-11-18 §1; no strike, owner 2026-11-24)", () => {
  const title = (screen: { container: HTMLElement }) => screen.container.querySelector<HTMLElement>(".title")!;
  /** No line through the title: no text decoration and no drawn background on it or inside it. */
  const struck = (el: HTMLElement) =>
    [el, ...el.querySelectorAll<HTMLElement>("*")].some((x) => getComputedStyle(x).textDecorationLine !== "none" || getComputedStyle(x).backgroundImage !== "none");

  it("a row that mounts done shows its title muted, with no strike", async () => {
    const s = await setup({}, "Buy a gift", TaskStatus.DONE);
    expect(title(s.screen).textContent?.trim()).toBe("Buy a gift");
    expect(s.screen.container.querySelector(".row")!.classList.contains("done")).toBe(true);
    expect(struck(title(s.screen))).toBe(false);
  });

  it("completing fades the title over 400 ms and draws no strike; reopening brings the colour back", async () => {
    const t = task("t1", { title: "Buy a gift", listId: "l1" });
    const s = await setup();
    const open = getComputedStyle(title(s.screen)).color;
    expect(getComputedStyle(title(s.screen)).transitionDuration).toBe("0.4s");
    await s.screen.rerender({ task: { ...t, status: TaskStatus.DONE } });
    expect(struck(title(s.screen))).toBe(false);
    expect(title(s.screen).getAnimations().every((a) => !(a instanceof CSSTransition) || a.transitionProperty === "color")).toBe(true);
    await s.screen.rerender({ task: { ...t, status: TaskStatus.TODO } });
    await expect.poll(() => getComputedStyle(title(s.screen)).color).toBe(open);
  });
});

describe("TaskRow repeat (M5b)", () => {
  it("a series shows the repeat icon after its title and names it as repeating; a plain task does not", async () => {
    const t = repeating("t1", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { title: "Water plants", listId: "l1" });
    const engine = fakeEngine({ reactive: true, lists: [list("l1", { kind: ListKind.INBOX, name: "Inbox" })], tasks: [t] });
    const commands = createCommands(fakeContext(engine), createRegistry(commandDefs));
    const screen = await render(TaskRow, { props: { task: t, commands, depth: 2, onopen: () => {} } });
    await expect.element(screen.getByRole("button", { name: "Water plants, repeats" })).toBeVisible();
    expect(screen.container.querySelector(".repeat svg")).not.toBeNull();
    await screen.unmount();
    const plain = await setup();
    expect(plain.screen.container.querySelector(".repeat")).toBeNull();
  });

  it("a done task that kept its rule, or a trashed series, is no series: no repeat mark (A11)", async () => {
    for (const over of [{ status: TaskStatus.DONE }, { deletedAt: ts(1) }]) {
      const t = repeating("t1", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { title: "Water plants", listId: "l1", ...over });
      const engine = fakeEngine({ reactive: true, lists: [list("l1", { kind: ListKind.INBOX, name: "Inbox" })], tasks: [t] });
      const commands = createCommands(fakeContext(engine), createRegistry(commandDefs));
      const screen = await render(TaskRow, { props: { task: t, commands, depth: 2, onopen: () => {} } });
      await expect.element(screen.getByRole("button", { name: "Water plants", exact: true })).toBeInTheDocument();
      expect(screen.container.querySelector(".repeat")).toBeNull();
      await screen.unmount();
    }
  });

  it("taskMenuEntries: a series row offers Skip (its current occurrence, A19); an occurrence passes it and adds Edit separately", () => {
    const t = repeating("t1", "FREQ=DAILY", "2026-11-16");
    const ids = (e: ReturnType<typeof taskMenuEntries>) => e.filter((x) => "id" in x).map((x) => x.id);
    expect(ids(taskMenuEntries(t)).slice(0, 6)).toEqual(["task.startRename", "task.newSubtask", "task.duplicate", "task.toggleDone", "task.toggleWontDo", "task.skipOccurrence"]);
    expect(ids(taskMenuEntries(t))).not.toContain("task.detachOccurrence");
    expect(taskMenuEntries(t).find((e) => "id" in e && e.id === "task.skipOccurrence")).toEqual({ id: "task.skipOccurrence", args: { id: "t1" } });
    expect(ids(taskMenuEntries(task("p", { title: "plain" })))).not.toContain("task.skipOccurrence");
    expect(ids(taskMenuEntries(repeating("d", "FREQ=DAILY", "2026-11-16", { status: TaskStatus.DONE })))).not.toContain("task.skipOccurrence");
    expect(taskMenuEntries(t).find((e) => "id" in e && e.id === "task.toggleDone")).toEqual({ id: "task.toggleDone", args: { id: "t1" } });
    const e = taskMenuEntries(t, "2026-11-18");
    expect(ids(e)).toEqual(expect.arrayContaining(["task.skipOccurrence", "task.detachOccurrence"]));
    for (const id of ["task.duplicate", "task.toggleDone", "task.toggleWontDo", "task.delete", "task.skipOccurrence", "task.detachOccurrence"]) {
      expect(e.find((x) => "id" in x && x.id === id)).toMatchObject({ args: { id: "t1", occurrence: "2026-11-18" } });
    }
  });

  it("taskMenuEntries: Set cover… after Delete and before the Priority header; Remove cover and Use list cover after it, the menu dropping the unavailable (task cover A15, list covers)", () => {
    const names = (e: ReturnType<typeof taskMenuEntries>) => e.map((x) => ("id" in x ? (x.id === "task.setPriority" ? "priority" : x.id) : x.header));
    const plain = names(taskMenuEntries(task("p", { title: "plain" })));
    expect(plain.slice(plain.indexOf("task.delete"))).toEqual(["task.delete", "task.pickCover", "task.removeCover", "task.useListCover", "Priority", "priority", "priority", "priority", "priority"]);
    const withCover = taskMenuEntries(covered("c"));
    expect(names(withCover).slice(names(withCover).indexOf("task.delete"), names(withCover).indexOf("Priority"))).toEqual(["task.delete", "task.pickCover", "task.removeCover", "task.useListCover"]);
    expect(withCover.find((x) => "id" in x && x.id === "task.removeCover")).toEqual({ id: "task.removeCover", args: { id: "c" } });
    expect(withCover.find((x) => "id" in x && x.id === "task.pickCover")).toEqual({ id: "task.pickCover", args: { id: "c" } });
  });

  it("a title click or double-click with ⌘ / Ctrl or Shift opens nothing (it is the selection's, ADR 0023)", async () => {
    const onopen = vi.fn();
    const s = await setup({ onopen });
    const title = s.screen.getByRole("button", { name: "Buy a gift" });
    for (const m of ["ControlOrMeta", "Shift"] as const) {
      await userEvent.click(title, { modifiers: [m] });
      await userEvent.dblClick(title, { modifiers: [m] });
    }
    expect(onopen).not.toHaveBeenCalled();
  });

  it("setMenuEntries: Complete, Won't do, Duplicate, Move to list…, Move to backlog, both Convert commands, Delete in their set forms, then Priority with the four priorities unchecked", () => {
    const items = [{ id: "a" }, { id: "r", occurrence: "2026-11-20" }];
    // Selection items shed their `surface` and `key`: the set forms take subjects.
    const entries = setMenuEntries(items.map((i) => ({ ...i, surface: "calendar", key: "x" })) as Subject[]);
    expect(entries).toEqual([
      { id: "task.toggleDone", args: { items } },
      { id: "task.toggleWontDo", args: { items } },
      { id: "task.duplicate", args: { items } },
      { id: "task.pickList", args: { items } },
      { id: "task.toggleBacklog", args: { items } },
      { id: "task.toNote", args: { items } },
      { id: "task.toTask", args: { items } },
      { id: "task.delete", args: { items } },
      { header: "Priority" },
      ...[3, 2, 1, 0].map((priority) => ({ id: "task.setPriority", args: { items, priority } })),
    ]);
  });

  it("with a group the row's menu acts on the set: the set titles, no Rename, and choosing one runs its set form", async () => {
    const group = [{ id: "t1" }, { id: "t2" }, { id: "t3" }];
    const s = await setup({ group });
    await userEvent.click(s.screen.getByRole("button", { name: "Buy a gift" }), { button: "right" });
    const shown = [...document.querySelectorAll('[role="menuitem"] .label, [role="menuitemradio"] .label')].map((el) => el.textContent?.trim() ?? "");
    // Convert to task has no note in the set to act on: the menu drops it.
    expect(shown.slice(0, 7)).toEqual(["Complete 3 tasks", "Mark 3 tasks won't do", "Duplicate 3 tasks", "Move 3 tasks to list…", "Move 3 tasks to backlog", "Convert 3 tasks to notes", "Delete 3 tasks"]);
    expect(shown).not.toContain("Rename");
    expect(document.querySelector('[role="menuitemradio"][aria-checked="true"]')).toBeNull();
    await userEvent.click(s.screen.getByRole("menuitem", { name: "Delete 3 tasks" }));
    expect(s.run).toHaveBeenCalledWith("task.delete", { items: group });
  });
});

describe("TaskRow add subtask (add-subtask spec 2026-11-20)", () => {
  it("an open row has a + among its hover actions, before the trash, that runs task.newSubtask {id}", async () => {
    const s = await setup();
    const plus = s.screen.getByRole("button", { name: "Add subtask to Buy a gift" });
    await expect.element(plus).toBeInTheDocument();
    const buttons = [...s.screen.container.querySelectorAll<HTMLButtonElement>("button[aria-label]")].map((b) => b.getAttribute("aria-label"));
    expect(buttons.indexOf("Add subtask to Buy a gift")).toBe(buttons.indexOf("Delete Buy a gift") - 1);
    await userEvent.click(plus);
    expect(s.run).toHaveBeenCalledWith("task.newSubtask", { id: "t1" });
    expect(s.ctx.ui.focus).toHaveBeenCalledWith({ kind: "newSubtask", parentId: "t1" });
  });

  it("the row menu offers Add subtask after Rename and runs it", async () => {
    const s = await setup();
    await userEvent.click(s.screen.getByRole("button", { name: "Buy a gift" }), { button: "right" });
    await userEvent.click(s.screen.getByRole("menuitem", { name: "Add subtask" }));
    expect(s.run).toHaveBeenCalledWith("task.newSubtask", { id: "t1" });
  });

  it("no + on a done row, nor on a search result row (`meta`); the trash stays", async () => {
    const d = await setup({}, "Buy a gift", TaskStatus.DONE);
    expect(d.screen.container.querySelector('[aria-label^="Add subtask"]')).toBeNull();
    await expect.element(d.screen.getByRole("button", { name: "Delete Buy a gift" })).toBeInTheDocument();
    await d.screen.unmount();
    const meta = createRawSnippet(() => ({ render: () => "<span>Inbox</span>" }));
    const r = await setup({ meta });
    expect(r.screen.container.querySelector('[aria-label^="Add subtask"]')).toBeNull();
    await expect.element(r.screen.getByRole("button", { name: "Delete Buy a gift" })).toBeInTheDocument();
  });
});

describe("TaskRow hover actions take no room (owner, 2026-11-21)", () => {
  const LONG = "A very long task title that runs well past the end of a narrow sidebar row";

  it("the title runs to the row's end; hovered, the actions lie over its right end and it keeps its width", async () => {
    const s = await setup({ subtasks: { done: 1, total: 3 } }, LONG);
    const el = s.screen.container.querySelector<HTMLElement>(".row")!;
    const title = el.querySelector<HTMLElement>(".title")!;
    const actions = el.querySelector<HTMLElement>(".actions")!;
    const ring = el.querySelector<HTMLElement>(".subtask-ring")!;
    const width = title.getBoundingClientRect().width;
    expect(getComputedStyle(actions).position).toBe("absolute");
    expect(getComputedStyle(actions).opacity).toBe("0");
    expect(title.getBoundingClientRect().right).toBeCloseTo(el.querySelector(".body")!.getBoundingClientRect().right, 0);
    await userEvent.hover(title);
    await expect.poll(() => getComputedStyle(actions).opacity).toBe("1");
    expect(title.getBoundingClientRect().width).toBe(width);
    expect(actions.getBoundingClientRect().right).toBeLessThanOrEqual(ring.getBoundingClientRect().left);
  });

  it("focus on the title alone keeps it whole; focus on an action shows them; renaming hides them", async () => {
    const s = await setup({}, LONG);
    const actions = () => s.screen.container.querySelector<HTMLElement>(".actions");
    s.screen.container.querySelector<HTMLButtonElement>(".title")!.focus();
    expect(getComputedStyle(actions()!).opacity).toBe("0");
    s.screen.container.querySelector<HTMLButtonElement>(`[aria-label="Delete ${LONG}"]`)!.focus();
    expect(getComputedStyle(actions()!).opacity).toBe("1");
    (s.screen.component as { startEditing(): void }).startEditing();
    await expect.element(s.screen.getByRole("textbox")).toHaveFocus();
    expect(getComputedStyle(actions()!).display).toBe("none");
  });

  it("the fade in front of the actions is paint only: a click on it opens the title, the buttons keep theirs", async () => {
    const onopen = vi.fn();
    const s = await setup({ onopen }, LONG);
    const title = s.screen.getByRole("button", { name: LONG, exact: true }).element() as HTMLElement;
    // The hover actions' strip: the box that holds the row's action buttons (Delete is always one).
    const actions = (s.screen.getByRole("button", { name: `Delete ${LONG}` }).element() as HTMLElement).parentElement!;
    await userEvent.hover(title);
    await expect.poll(() => getComputedStyle(actions).opacity).toBe("1");
    // A point in the fade: just inside the strip's left edge, left of its first visible button.
    const box = actions.getBoundingClientRect();
    const first = [...actions.querySelectorAll<HTMLElement>("button")].find((b) => b.getBoundingClientRect().width > 0)!;
    const y = box.top + box.height / 2;
    const x = box.left + 1;
    expect(x).toBeLessThan(first.getBoundingClientRect().left);
    const hit = document.elementFromPoint(x, y)!;
    expect(first.contains(hit)).toBe(false);
    expect(hit.closest("[data-task-open]")).toBe(title);
    (hit as HTMLElement).click();
    expect(onopen).toHaveBeenCalledExactlyOnceWith("compact");
    const button = document.elementFromPoint(first.getBoundingClientRect().left + 4, y)!;
    expect(button.closest("button")).toBe(first);
  });
});

describe("TaskRow duplicate (duplicate tasks spec §5.1)", () => {
  // The copy step's lazy chunk (O1 = B), landed as after the idle preload.
  beforeAll(() => loadDuplicate());
  const labels = () => [...document.querySelectorAll('[role="menuitem"] .label, [role="menuitemradio"] .label')].map((el) => el.textContent?.trim() ?? "");

  it("the row menu offers Duplicate after Rename and Add subtask, and runs task.duplicate {id}", async () => {
    const s = await setup();
    await userEvent.click(s.screen.getByRole("button", { name: "Buy a gift" }), { button: "right" });
    const shown = labels();
    expect(shown.slice(shown.indexOf("Rename"), shown.indexOf("Rename") + 3)).toEqual(["Rename", "Add subtask", "Duplicate"]);
    await userEvent.click(s.screen.getByRole("menuitem", { name: "Duplicate" }));
    expect(s.run).toHaveBeenCalledWith("task.duplicate", { id: "t1" });
  });

  it('a member\'s set menu offers "Duplicate 3 tasks" after Complete and Won\'t do', async () => {
    const group = [{ id: "t1" }, { id: "t2" }, { id: "t3" }];
    const s = await setup({ group });
    await userEvent.click(s.screen.getByRole("button", { name: "Buy a gift" }), { button: "right" });
    const shown = labels();
    expect(shown[shown.indexOf("Mark 3 tasks won't do") + 1]).toBe("Duplicate 3 tasks");
    await userEvent.click(s.screen.getByRole("menuitem", { name: "Duplicate 3 tasks" }));
    expect(s.run).toHaveBeenCalledWith("task.duplicate", { items: group });
  });

  it("⌘D while the title is being renamed commits the typed title first, so the copy carries it (anti-goal 1)", async () => {
    const s = await setup();
    s.ctx.ui.setSelection({ id: "t1", surface: "sidebar" });
    // Shell's keymap: a window listener that runs the bound command (the key reaches it from the input).
    const shell = (e: KeyboardEvent) => void s.commands.handleKey(e);
    window.addEventListener("keydown", shell);
    try {
      (s.screen.component as { startEditing(): void }).startEditing();
      const input = s.screen.getByRole("textbox");
      await expect.element(input).toHaveFocus();
      await userEvent.clear(input);
      await userEvent.type(input, "Buy flowers");
      await userEvent.keyboard(`{${mod}>}d{/${mod}}`);
      const copies = () => [...s.engine.tasks.values()].filter((t) => !["t1", "t2", "t3"].includes(t.id));
      await expect.poll(() => copies().length).toBe(1);
      expect(s.engine.tasks.get("t1")!.title).toBe("Buy flowers");
      expect(copies()[0]!.title).toBe("Buy flowers");
      // One rename, before the copy (the input's blur that follows commits nothing more).
      expect(s.run.mock.calls.filter(([id]) => id === "task.rename")).toEqual([["task.rename", { id: "t1", title: "Buy flowers" }]]);
      expect(s.engine.calls.map((c) => (c.some((m) => m.op === Op.CREATE) ? "copy" : "rename"))).toEqual(["rename", "copy"]);
    } finally {
      window.removeEventListener("keydown", shell);
    }
  });
});

describe("TaskRow attachments (M5d)", () => {
  const ID = "0190a000-0000-7000-8000-000000000001";

  async function rowOf(over: Parameters<typeof task>[1]) {
    const t = task("t1", { title: "Pack", listId: "l1", ...over });
    const engine = fakeEngine({ reactive: true, lists: [list("l1", { kind: ListKind.INBOX, name: "Inbox" })], tasks: [t] });
    const commands = createCommands(fakeContext(engine), createRegistry(commandDefs));
    return render(TaskRow, { props: { task: t, commands, depth: 2, onopen: () => {} } });
  }

  it("a description holding an attachment reference shows a 16 px paperclip after the title and names it", async () => {
    const screen = await rowOf({ descriptionMd: `Look\n\n![shot](att:${ID})` });
    await expect.element(screen.getByRole("button", { name: "Pack, has attachments" })).toBeVisible();
    const clip = screen.container.querySelector(".attached svg");
    expect(clip?.getAttribute("width")).toBe("16");
    expect(clip?.getAttribute("aria-hidden")).toBe("true");
    await screen.unmount();
  });

  it("no reference, no paperclip, and the name stays the title", async () => {
    const screen = await rowOf({ descriptionMd: "see att: and ] (att:x) but no reference" });
    await expect.element(screen.getByRole("button", { name: "Pack", exact: true })).toBeVisible();
    expect(screen.container.querySelector(".attached")).toBeNull();
    await screen.unmount();
  });

  it("a series with an attachment names both, repeat first", async () => {
    const t = repeating("t1", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { title: "Water plants", listId: "l1", descriptionMd: `[a.pdf](att:${ID})` });
    const engine = fakeEngine({ reactive: true, lists: [list("l1", { kind: ListKind.INBOX, name: "Inbox" })], tasks: [t] });
    const commands = createCommands(fakeContext(engine), createRegistry(commandDefs));
    const screen = await render(TaskRow, { props: { task: t, commands, depth: 2, onopen: () => {} } });
    await expect.element(screen.getByRole("button", { name: "Water plants, repeats, has attachments" })).toBeVisible();
    const marks = [...screen.container.querySelectorAll(".repeat, .attached")].map((e) => e.classList[0]);
    expect(marks).toEqual(["repeat", "attached"]);
    await screen.unmount();
  });
});

describe("TaskRow note (notes spec §5.2)", () => {
  it("a note shows the note mark in the checkbox's place: a labelled image, no checkbox, not clickable", async () => {
    const s = await setup({}, "Ideas", TaskStatus.NOTE);
    const mark = s.screen.getByRole("img", { name: "Note" });
    await expect.element(mark).toBeVisible();
    expect(mark.element().querySelector("svg")?.getAttribute("viewBox")).toBe("0 0 18 18"); // the checkbox's own box (owner 2026-11-21)
    expect(s.screen.container.querySelector('input[type="checkbox"]')).toBeNull();
    // the mark comes before the title, where the checkbox would
    const title = s.screen.getByRole("button", { name: "Ideas" }).element();
    expect(mark.element().compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(mark);
    expect(s.engine.calls).toEqual([]);
  });

  it("the mark reads quieter than a checkbox: the muted foreground, the checkbox's own resting border", async () => {
    const s = await setup({}, "Ideas", TaskStatus.NOTE);
    const color = getComputedStyle(s.screen.getByRole("img", { name: "Note" }).element()).color;
    const probe = document.createElement("span");
    probe.style.color = "var(--muted-foreground)";
    document.body.append(probe);
    expect(color).toBe(getComputedStyle(probe).color);
    probe.remove();
  });

  it("a task keeps its checkbox and no mark", async () => {
    const s = await setup();
    await expect.element(s.screen.getByRole("checkbox", { name: "Complete Buy a gift" })).toBeInTheDocument();
    expect(s.screen.container.querySelector('[aria-label="Note"]')).toBeNull();
  });

  it("the Complete command is unavailable on a note row, and Enter on it opens the editor and writes nothing (the keys: Sidebar.browser.test.ts)", async () => {
    const onopen = vi.fn();
    const s = await setup({ onopen }, "Ideas", TaskStatus.NOTE);
    expect(s.commands.available("task.toggleDone", { id: "t1" })).toBe(false);
    const title = s.screen.getByRole("button", { name: "Ideas" });
    (title.element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    expect(onopen).toHaveBeenLastCalledWith("compact");
    expect(s.engine.calls).toEqual([]);
  });

  it("a note keeps its row actions: the menu offers Convert to task and no Priority", async () => {
    const s = await setup({}, "Ideas", TaskStatus.NOTE);
    await userEvent.click(s.screen.getByRole("button", { name: "Ideas" }), { button: "right" });
    await expect.element(s.screen.getByRole("menuitem", { name: "Convert to task" })).toBeVisible();
    expect(document.querySelector('[role="group"][aria-label="Priority"]')).toBeNull();
  });
});

describe("TaskRow won't do (Won't do 2026-11-22, spec §5.4)", () => {
  it("a won't-do row shows the ✕ box named Reopen <title>, a muted title like a done row; a click on it reopens the task (task.toggleDone)", async () => {
    const s = await setup({}, "Buy a gift", TaskStatus.WONT_DO);
    const box = s.screen.getByRole("checkbox", { name: "Reopen Buy a gift" });
    await expect.element(box).toBeChecked();
    expect((box.element() as HTMLInputElement).dataset.mark).toBe("cross");
    expect(s.screen.container.querySelector(".row")!.classList.contains("done")).toBe(true);
    // Muted like a done row, no strike (no row has one, owner 2026-11-24).
    expect(getComputedStyle(s.screen.container.querySelector(".title")!).textDecorationLine).toBe("none");
    await userEvent.click(box);
    expect(s.run).toHaveBeenCalledWith("task.toggleDone", { id: "t1" });
    expect(s.engine.tasks.get("t1")!.status).toBe(TaskStatus.TODO);
  });

  it("a done row keeps the check mark", async () => {
    const s = await setup({}, "Buy a gift", TaskStatus.DONE);
    const box = s.screen.getByRole("checkbox", { name: "Mark Buy a gift as not done" });
    expect((box.element() as HTMLInputElement).dataset.mark).toBe("check");
  });
});

describe("TaskRow title links (spec 2026-12-02-task-links-design.md)", () => {
  const RAW = "[Millco — Design Engineer & Product Partner\\. Copenhagen & Remote](https://bymillco.com/)";
  const CLEAN = "Millco — Design Engineer & Product Partner. Copenhagen & Remote";

  it("displays clean unescaped link text, highlights matches on clean text, and preserves raw markdown on inline rename", async () => {
    const p = CLEAN.indexOf("Partner");
    const r = CLEAN.indexOf("Remote");
    const s = await setup({ marks: [[p, p + 7], [r, r + 6]] }, RAW);
    const titleBtn = s.screen.getByRole("button", { name: CLEAN });
    await expect.element(titleBtn).toBeVisible();
    expect(titleBtn.element().textContent?.trim()).toBe(CLEAN);
    expect([...titleBtn.element().querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["Partner", "Remote"]);
    await expect.element(s.screen.getByRole("checkbox", { name: `Complete ${CLEAN}` })).toBeVisible();

    // Inline rename keeps raw markdown so the URL is never lost.
    s.screen.component.startEditing();
    const input = s.screen.getByRole("textbox", { name: "Task title" });
    await expect.element(input).toHaveValue(RAW);
  });
});
