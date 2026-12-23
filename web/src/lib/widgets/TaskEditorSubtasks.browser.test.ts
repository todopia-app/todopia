import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { ScheduleKind, TaskStatus, TimeFormat, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import { atWallTime, deviceZone, parseIsoDate, timestampOf } from "../core/time";
import { loadDuplicate } from "../commands";
import { scheduleOf } from "../model/schedule";
import type { DragItem } from "../model/drop";
import { createDropZones, type DropZone, type DropZones } from "./drag";
import { settings as settingsRow, task } from "../../../test/sync-fixtures";
import { calls, heading, mod, setup, typeInDescription, type Setup } from "../../../test/task-editor-harness";

describe("TaskEditor subtasks", () => {
  const family = () => [
    task("p", { title: "Parent", sortKey: "a", status: TaskStatus.TODO }),
    task("a", { title: "Pick one", parentTaskId: "p", sortKey: "a", status: TaskStatus.TODO }),
    task("b", { title: "Ask her size", parentTaskId: "p", sortKey: "b", status: TaskStatus.DONE }),
    task("c", { title: "Wrap it", parentTaskId: "p", sortKey: "c", status: TaskStatus.TODO }),
  ];

  it("shows the done count and the subtasks in their sibling order, a done one in its place as in the sidebar (owner 2026-11-24)", async () => {
    const s = await setup({ tasks: family(), id: "p" });
    const section = s.screen.getByRole("region", { name: /Subtasks/ });
    await expect.poll(() => heading(section.element())).toBe("Subtasks 1/3");
    const titles = [...section.element().querySelectorAll("li button[data-task-title]")].map((b) => b.textContent?.trim());
    expect(titles).toEqual(["Pick one", "Ask her size", "Wrap it"]);
    // A done subtask is muted, its title whole: no strike (owner 2026-11-24), as in the sidebar and the calendar.
    const done = [...section.element().querySelectorAll<HTMLElement>("li button[data-task-title]")].find((b) => b.textContent?.trim() === "Ask her size")!;
    expect(getComputedStyle(done).textDecorationLine).toBe("none");
  });

  it("a won't-do subtask keeps its place with the ✕ box, out of both numbers of the count (Won't do 2026-11-22)", async () => {
    const s = await setup({ tasks: [...family(), task("w", { title: "Skip it", parentTaskId: "p", sortKey: "0", status: TaskStatus.WONT_DO })], id: "p" });
    const section = s.screen.getByRole("region", { name: /Subtasks/ });
    await expect.poll(() => heading(section.element())).toBe("Subtasks 1/3");
    const titles = [...section.element().querySelectorAll("li button[data-task-title]")].map((b) => b.textContent?.trim());
    expect(titles).toEqual(["Skip it", "Pick one", "Ask her size", "Wrap it"]);
    const box = s.screen.getByRole("checkbox", { name: "Reopen Skip it" });
    await expect.element(box).toBeChecked();
    expect((box.element() as HTMLInputElement).dataset.mark).toBe("cross");
    expect(box.element().closest("li")!.classList.contains("done")).toBe(true);
    await userEvent.click(box);
    expect(s.run).toHaveBeenCalledWith("task.toggleDone", { id: "w" });
    expect(s.engine.tasks.get("w")!.status).toBe(TaskStatus.TODO);
  });

  // Owner 2026-12-11: the subtasks' own subtasks show as a tree that folds, one parent or all at once.
  describe("the tree", () => {
    const tree = () => [
      ...family(),
      task("a1", { title: "Red one", parentTaskId: "a", sortKey: "a", status: TaskStatus.TODO }),
      task("a2", { title: "Blue one", parentTaskId: "a", sortKey: "b", status: TaskStatus.TODO }),
      task("a1x", { title: "Check stock", parentTaskId: "a1", sortKey: "a", status: TaskStatus.TODO }),
    ];
    const shown = (s: Setup) =>
      [...s.screen.getByRole("region", { name: /Subtasks/ }).element().querySelectorAll<HTMLElement>("li.row")].map((li) => `${li.dataset.depth}:${li.querySelector("[data-task-title]")?.textContent?.trim()}`);

    it("shows the subtasks of subtasks under their parent by depth; the count stays the direct children's", async () => {
      const s = await setup({ tasks: tree(), id: "p" });
      await expect.poll(() => shown(s)).toEqual(["0:Pick one", "1:Red one", "2:Check stock", "1:Blue one", "0:Ask her size", "0:Wrap it"]);
      expect(heading(s.screen.getByRole("region", { name: /Subtasks/ }).element())).toBe("Subtasks 1/3");
    });

    it("a parent's chevron folds and opens its subtree; Collapse all folds every parent, Expand all opens them", async () => {
      const s = await setup({ tasks: tree(), id: "p" });
      const fold = s.screen.getByRole("button", { name: "Collapse Pick one" });
      await expect.element(fold).toHaveAttribute("aria-expanded", "true");
      await userEvent.click(fold);
      await expect.poll(() => shown(s)).toEqual(["0:Pick one", "0:Ask her size", "0:Wrap it"]);
      await userEvent.click(s.screen.getByRole("button", { name: "Expand Pick one" }));
      await expect.poll(() => shown(s)).toEqual(["0:Pick one", "1:Red one", "2:Check stock", "1:Blue one", "0:Ask her size", "0:Wrap it"]);

      await userEvent.click(s.screen.getByRole("button", { name: "Collapse all subtasks" }));
      await expect.poll(() => shown(s)).toEqual(["0:Pick one", "0:Ask her size", "0:Wrap it"]);
      await userEvent.click(s.screen.getByRole("button", { name: "Expand Pick one" }));
      // Red one stayed folded: Collapse all folded it too.
      await expect.poll(() => shown(s)).toEqual(["0:Pick one", "1:Red one", "1:Blue one", "0:Ask her size", "0:Wrap it"]);
      // A parent shows its subtasks again: the button folds everything; with all folded it opens everything.
      await userEvent.click(s.screen.getByRole("button", { name: "Collapse all subtasks" }));
      await expect.poll(() => shown(s)).toEqual(["0:Pick one", "0:Ask her size", "0:Wrap it"]);
      await userEvent.click(s.screen.getByRole("button", { name: "Expand all subtasks" }));
      await expect.poll(() => shown(s)).toEqual(["0:Pick one", "1:Red one", "2:Check stock", "1:Blue one", "0:Ask her size", "0:Wrap it"]);
    });

    it("no fold controls without subtasks of subtasks", async () => {
      const s = await setup({ tasks: family(), id: "p" });
      await expect.poll(() => shown(s).length).toBe(3);
      expect(s.screen.container.querySelector('[aria-label$="all subtasks"]')).toBeNull();
    });

    // Owner 2026-12-22: a subtask is added inside a branch too, as in the sidebar: a row's "+", and a quiet row at its end.
    it("the row at a branch's end opens a field there: each Enter adds a subtask of that branch, Esc closes the field alone", async () => {
      const s = await setup({ tasks: tree(), id: "p" });
      await userEvent.click(s.screen.getByRole("button", { name: "Add another subtask to Pick one" }));
      const field = s.screen.getByRole("textbox", { name: "New subtask of Pick one" });
      await expect.element(field).toHaveFocus();
      await userEvent.type(field, "Green one{Enter}");
      expect(s.run).toHaveBeenCalledWith("task.create", { title: "Green one", parentId: "a" });
      await expect.poll(() => shown(s)).toEqual(["0:Pick one", "1:Red one", "2:Check stock", "1:Blue one", "1:Green one", "0:Ask her size", "0:Wrap it"]);
      await expect.element(field).toHaveFocus();
      await expect.element(field).toHaveValue("");
      await userEvent.keyboard("{Escape}");
      await expect.element(field).not.toBeInTheDocument();
      await expect.element(s.screen.getByRole("region", { name: /Subtasks/ })).toBeVisible(); // the editor stays
    });

    it("a row's + adds the first subtask of a leaf, and opens a folded parent; a done row has none", async () => {
      const s = await setup({ tasks: tree(), id: "p" });
      const section = s.screen.getByRole("region", { name: /Subtasks/ });
      await userEvent.hover(section.getByRole("button", { name: "Wrap it", exact: true }));
      await userEvent.click(section.getByRole("button", { name: "Add subtask to Wrap it" }));
      await userEvent.type(s.screen.getByRole("textbox", { name: "New subtask of Wrap it" }), "Buy paper{Enter}");
      await expect.poll(() => shown(s).slice(-2)).toEqual(["0:Wrap it", "1:Buy paper"]);
      expect(section.getByRole("button", { name: "Add subtask to Ask her size" }).query()).toBeNull();

      await userEvent.click(section.getByRole("button", { name: "Collapse Pick one" }));
      expect(section.getByRole("button", { name: "Add another subtask to Pick one" }).query()).toBeNull();
      await userEvent.hover(section.getByRole("button", { name: "Pick one", exact: true }));
      await userEvent.click(section.getByRole("button", { name: "Add subtask to Pick one" }));
      await expect.element(s.screen.getByRole("textbox", { name: "New subtask of Pick one" })).toHaveFocus();
      expect(shown(s)).toContain("1:Red one");
      expect(section.getByRole("button", { name: "Collapse Pick one" }).query()).not.toBeNull();
    });

    it("leaving the field with text creates the subtask, never drops it; leaving it empty closes it", async () => {
      const s = await setup({ tasks: tree(), id: "p" });
      const open = s.screen.getByRole("button", { name: "Add another subtask to Pick one" });
      const field = s.screen.getByRole("textbox", { name: "New subtask of Pick one" });
      await userEvent.click(open);
      await userEvent.type(field, "Green one");
      await userEvent.click(s.screen.getByRole("textbox", { name: "Add subtask", exact: true }));
      await expect.poll(() => shown(s)).toContain("1:Green one");
      expect(calls(s, "task.create")).toHaveLength(1);
      await expect.element(field).not.toBeInTheDocument();
      await userEvent.click(open);
      await userEvent.click(s.screen.getByRole("textbox", { name: "Add subtask", exact: true }));
      await expect.element(field).not.toBeInTheDocument();
      expect(calls(s, "task.create")).toHaveLength(1);
    });

    it("a deeper row opens its subtask on a click", async () => {
      const s = await setup({ tasks: tree(), id: "p" });
      await userEvent.click(s.screen.getByRole("button", { name: "Check stock" }));
      expect(s.onnavigate).toHaveBeenCalledWith("a1x");
    });
  });

  // Owner 2026-12-11: subtasks multi-select — the list is the selection's `editor` surface.
  // Owner 2026-12-23: a long list folds to its heading.
  describe("folding the whole list", () => {
    const toggle = (s: Setup) => s.screen.getByRole("button", { name: /^Subtasks/ });
    const rows = (s: Setup) => s.screen.container.querySelectorAll(".subtasks li").length;
    const addField = (s: Setup) => s.screen.getByRole("textbox", { name: "Add subtask" });

    for (const mode of ["compact", "full"] as const) {
      it(`${mode}: open by default; a click on the heading leaves it alone with the count, another opens the list`, async () => {
        const s = await setup({ tasks: family(), id: "p", mode });
        await expect.element(toggle(s)).toHaveAttribute("aria-expanded", "true");
        expect(rows(s)).toBe(3);
        await userEvent.click(toggle(s));
        await expect.element(toggle(s)).toHaveAttribute("aria-expanded", "false");
        expect(rows(s)).toBe(0);
        expect(addField(s).elements()).toEqual([]);
        expect(heading(s.screen.getByRole("region", { name: /Subtasks/ }).element())).toBe("Subtasks 1/3");
        expect(calls(s, "task.toggleSubtasks")).toEqual([["task.toggleSubtasks", { id: "p" }]]);
        await userEvent.click(toggle(s));
        await expect.poll(() => rows(s)).toBe(3);
        await expect.element(addField(s)).toBeVisible();
      });
    }

    it("the keyboard folds and unfolds it, and Tab goes past the hidden list", async () => {
      const s = await setup({ tasks: family(), id: "p" });
      (toggle(s).element() as HTMLElement).focus();
      await userEvent.keyboard("{Enter}");
      await expect.poll(() => rows(s)).toBe(0);
      await expect.element(toggle(s)).toHaveFocus();
      await userEvent.keyboard("{Tab}");
      expect(document.activeElement!.closest("footer")).not.toBeNull();
      (toggle(s).element() as HTMLElement).focus();
      await userEvent.keyboard(" ");
      await expect.poll(() => rows(s)).toBe(3);
    });

    it("folded by the command with the focus inside, the focus goes to the heading, and typed text is kept", async () => {
      const s = await setup({ tasks: family(), id: "p" });
      await userEvent.fill(addField(s), "Half a thought");
      s.commands.run("task.toggleSubtasks");
      await expect.element(toggle(s)).toHaveFocus();
      expect(rows(s)).toBe(0);
      await userEvent.keyboard("{Enter}");
      await expect.element(addField(s)).toHaveValue("Half a thought");
    });

    it("folding drops the picked subtasks, which would be selected out of sight", async () => {
      const onunpick = vi.fn();
      const s = await setup({ tasks: family(), id: "p", picked: new Set(["a"]), onunpick });
      await userEvent.click(toggle(s));
      await expect.poll(() => onunpick.mock.calls.length).toBe(1);
    });

    it("a subtask added elsewhere changes the count and leaves the list folded", async () => {
      const s = await setup({ tasks: family(), id: "p" });
      await userEvent.click(toggle(s));
      s.commands.run("task.create", { title: "From the sidebar", parentId: "p" });
      await expect.poll(() => heading(s.screen.getByRole("region", { name: /Subtasks/ }).element())).toBe("Subtasks 1/4");
      expect(rows(s)).toBe(0);
    });

    it("a list that emptied while folded shows its field, and typing there opens it", async () => {
      const s = await setup({ tasks: [task("p", { title: "Parent", sortKey: "a", status: TaskStatus.TODO }), task("a", { title: "Only one", parentTaskId: "p", sortKey: "a", status: TaskStatus.TODO })], id: "p" });
      await userEvent.click(toggle(s));
      s.commands.run("task.delete", { id: "a" });
      await userEvent.type(addField(s), "Again{Enter}");
      await expect.element(s.screen.getByRole("button", { name: "Again", exact: true })).toBeVisible();
      await expect.element(addField(s)).toHaveFocus();
    });
  });

  describe("multi-select", () => {
    it("the rows are the editor surface's items; a ⌘ / Ctrl- or Shift-click does not open the subtask", async () => {
      const s = await setup({ tasks: family(), id: "p" });
      const title = s.screen.getByRole("button", { name: "Pick one" }).element() as HTMLElement;
      expect(title.closest("[data-surface]")?.getAttribute("data-surface")).toBe("editor");
      expect(title.dataset.taskId).toBe("a");
      await userEvent.click(title, { modifiers: [mod] });
      await userEvent.click(title, { modifiers: ["Shift"] });
      expect(s.onnavigate).not.toHaveBeenCalled();
      await userEvent.click(title);
      expect(s.onnavigate).toHaveBeenCalledWith("a");
    });

    it("draws the picked rows; the first Esc drops them, the editor stays open", async () => {
      const onunpick = vi.fn();
      const s = await setup({ tasks: family(), id: "p", picked: new Set(["a", "c"]), onunpick });
      const rowOf = (name: string) => s.screen.getByRole("button", { name }).element().closest("li")!;
      expect([rowOf("Pick one"), rowOf("Ask her size"), rowOf("Wrap it")].map((li) => li.classList.contains("picked"))).toEqual([true, false, true]);
      (s.screen.getByRole("button", { name: "Pick one" }).element() as HTMLElement).focus();
      await userEvent.keyboard("{Escape}");
      expect(onunpick).toHaveBeenCalledTimes(1);
      expect(calls(s, "task.closeEditor")).toEqual([]);
    });
  });

  it("⋯ ends the bar and deletes the task, saving the title being typed; no delete button stands in the box", async () => {
    const s = await setup({ tasks: family(), id: "p" });
    const bar = s.screen.container.querySelector<HTMLElement>(".bar")!;
    expect([...bar.querySelectorAll("button")].slice(-2).map((b) => b.getAttribute("aria-label"))).toEqual(["Expand", "More actions"]);
    expect(s.screen.getByRole("button", { name: "Delete task" }).elements()).toEqual([]);
    await userEvent.fill(s.screen.getByRole("textbox", { name: "Task title" }), "Renamed");
    await userEvent.click(s.screen.getByRole("button", { name: "More actions" }));
    await userEvent.click(s.screen.getByRole("menuitem", { name: "Delete task", exact: true }));
    expect(s.engine.tasks.get("p")!.title).toBe("Renamed");
    expect(calls(s, "task.delete")).toEqual([["task.delete", { id: "p" }]]);
    expect(s.engine.tasks.get("p")!.deletedAt).toBeDefined();
  });

  it("Enter in “Add subtask” creates one and keeps focus", async () => {
    const s = await setup({ tasks: family(), id: "p" });
    const field = s.screen.getByRole("textbox", { name: "Add subtask" });
    await userEvent.type(field, "Card{Enter}");
    expect(s.run).toHaveBeenCalledWith("task.create", { title: "Card", parentId: "p" });
    await expect.element(field).toHaveValue("");
    await expect.element(field).toHaveFocus();
    await expect.element(s.screen.getByRole("button", { name: "Card" })).toBeVisible();
    await expect.poll(() => heading(s.screen.getByRole("region", { name: /Subtasks/ }).element())).toBe("Subtasks 1/4");
  });

  it("Tab indents and ⇧Tab outdents a subtask", async () => {
    const s = await setup({ tasks: family(), id: "p" });
    (s.screen.getByRole("button", { name: "Wrap it" }).element() as HTMLElement).focus();
    await userEvent.keyboard("{Tab}");
    expect(s.run).toHaveBeenCalledWith("task.indent", { id: "c" });
    expect(s.engine.tasks.get("c")!.parentTaskId).toBe("a");
    // The moved subtask shows under its new parent in the tree (owner 2026-12-11) and keeps the focus.
    const moved = s.screen.getByRole("button", { name: "Wrap it" });
    await expect.element(moved).toHaveFocus();
    expect(moved.element().closest("li")?.getAttribute("data-depth")).toBe("1");

    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(s.run).toHaveBeenCalledWith("task.outdent", { id: "c" });
    expect(s.engine.tasks.get("c")!.parentTaskId).toBe("p");
    await expect.element(s.screen.getByRole("button", { name: "Wrap it" })).toHaveFocus();
  });

  it("under a backlog parent lists its backlog subtasks as open, and Add subtask creates in the backlog (M5a A9)", async () => {
    const s = await setup({
      tasks: [
        task("p", { title: "Parent", sortKey: "a", status: TaskStatus.BACKLOG }),
        task("a", { title: "Pick one", parentTaskId: "p", sortKey: "a", status: TaskStatus.BACKLOG }),
        task("b", { title: "Ask her size", parentTaskId: "p", sortKey: "b", status: TaskStatus.DONE }),
      ],
      id: "p",
    });
    const section = s.screen.getByRole("region", { name: /Subtasks/ });
    await expect.poll(() => heading(section.element())).toBe("Subtasks 1/2");
    const titles = [...section.element().querySelectorAll("li button[data-task-title]")].map((b) => b.textContent?.trim());
    expect(titles).toEqual(["Pick one", "Ask her size"]);
    await userEvent.type(s.screen.getByRole("textbox", { name: "Add subtask" }), "Card{Enter}");
    expect([...s.engine.tasks.values()].find((t) => t.title === "Card")?.status).toBe(TaskStatus.BACKLOG);
  });

  it("a click on a subtask navigates to it, and its hover delete button runs task.delete", async () => {
    const s = await setup({ tasks: family(), id: "p" });
    await userEvent.click(s.screen.getByRole("button", { name: "Wrap it" }));
    expect(s.onnavigate).toHaveBeenCalledExactlyOnceWith("c");
    await userEvent.hover(s.screen.getByRole("button", { name: "Wrap it" }));
    await userEvent.click(s.screen.getByRole("button", { name: "Delete Wrap it" }));
    expect(s.run).toHaveBeenCalledWith("task.delete", { id: "c" });
  });

  it("an untitled subtask still has accessible names", async () => {
    const s = await setup({ tasks: [...family(), task("d", { title: "", parentTaskId: "p", sortKey: "d", status: TaskStatus.TODO })], id: "p" });
    await userEvent.click(s.screen.getByRole("button", { name: "Untitled task" }));
    expect(s.onnavigate).toHaveBeenCalledExactlyOnceWith("d");
    await expect.element(s.screen.getByRole("checkbox", { name: "Complete Untitled task" })).toBeInTheDocument();
  });

  it("displays clean unescaped titles for subtasks with markdown links", async () => {
    const s = await setup({
      tasks: [
        task("p", { title: "Parent", sortKey: "a", status: TaskStatus.TODO }),
        task("l", { title: "[Millco — Partner\\. Remote](https://bymillco.com/)", parentTaskId: "p", sortKey: "a", status: TaskStatus.TODO }),
      ],
      id: "p",
    });
    await expect.element(s.screen.getByRole("button", { name: "Millco — Partner. Remote" })).toBeVisible();
    await expect.element(s.screen.getByRole("checkbox", { name: "Complete Millco — Partner. Remote" })).toBeVisible();
  });
});

describe("TaskEditor subtask drag (subtask-drag spec)", () => {
  beforeAll(() => loadDuplicate());
  const family = () => [
    task("p", { title: "Parent", listId: "l2", sortKey: "a", status: TaskStatus.TODO }),
    task("a", { title: "Pick one", listId: "l2", parentTaskId: "p", sortKey: "a", status: TaskStatus.TODO }),
    task("b", { title: "Ask her size", listId: "l2", parentTaskId: "p", sortKey: "b", status: TaskStatus.DONE }),
    task("c", { title: "Wrap it", listId: "l2", parentTaskId: "p", sortKey: "c", status: TaskStatus.TODO }),
  ];
  const frame = () => new Promise((ok) => requestAnimationFrame(() => setTimeout(ok)));
  const pointer = (type: string, x: number, y: number, o: PointerEventInit = {}) =>
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      pointerId: 1,
      isPrimary: true,
      pointerType: "mouse",
      button: type === "pointermove" ? -1 : 0,
      buttons: type === "pointerup" ? 0 : 1,
      clientX: x,
      clientY: y,
      ...o,
    });
  const titleEl = (s: Setup, name: string) => s.screen.getByRole("button", { name, exact: true }).element() as HTMLElement;
  /** Presses `from`'s title and moves to (x, y) in steps, a frame each; returns the release. */
  async function dragTo(from: HTMLElement, x: number, y: number, o: PointerEventInit = {}) {
    const r = from.getBoundingClientRect();
    const sx = r.left + 10;
    const sy = r.top + r.height / 2;
    from.dispatchEvent(pointer("pointerdown", sx, sy, o));
    for (let i = 1; i <= 6; i++) {
      window.dispatchEvent(pointer("pointermove", sx + ((x - sx) * i) / 6, sy + ((y - sy) * i) / 6, o));
      await frame();
    }
    return async () => {
      window.dispatchEvent(pointer("pointerup", x, y, o));
      await frame();
    };
  }
  /** A drop zone over a fixed area of the page (stands in for the calendar). */
  function fakeZone(zones: DropZones<DragItem>, ghost?: "zone" | "source") {
    const el = document.createElement("div");
    Object.assign(el.style, { position: "fixed", left: "0", top: "0", width: "40px", height: "40px" });
    document.body.append(el);
    const zone = {
      ghost,
      element: () => el,
      accepts: (item: DragItem) => item.kind === "task",
      over: vi.fn(() => ({ allowed: true })),
      leave: vi.fn(),
      drop: vi.fn(),
    } satisfies DropZone<DragItem>;
    const off = zones.register(zone);
    return { zone, el, dispose: () => (off(), el.remove()) };
  }

  it("reorders an open subtask with one task.move before the row under the line, the line shown on the way", async () => {
    const s = await setup({ tasks: family(), id: "p" });
    const to = titleEl(s, "Pick one").getBoundingClientRect();
    const release = await dragTo(titleEl(s, "Wrap it"), to.left + 10, to.top + 3);
    const section = s.screen.getByRole("region", { name: /Subtasks/ }).element();
    expect(section.querySelector(".line")).not.toBeNull();
    expect(section.querySelector(".row.source")?.textContent).toContain("Wrap it");
    await release();
    expect(calls(s, "task.move")).toEqual([["task.move", { id: "c", listId: "l2", parentId: "p", index: 0, before: "a" }]]);
    const titles = [...section.querySelectorAll("li button[data-task-title]")].map((b) => b.textContent?.trim());
    expect(titles).toEqual(["Wrap it", "Pick one", "Ask her size"]);
    expect(section.querySelector(".line")).toBeNull();
    expect(s.onnavigate).not.toHaveBeenCalled(); // the release's click is swallowed
  });

  it("⌥-drag of a subtask within its list copies it there: the original stays and is not faded, the list shows the copy pointer", async () => {
    const s = await setup({ tasks: family(), id: "p" });
    const section = s.screen.getByRole("region", { name: /Subtasks/ }).element();
    const to = titleEl(s, "Pick one").getBoundingClientRect();
    const release = await dragTo(titleEl(s, "Wrap it"), to.left + 10, to.top + 3, { altKey: true });
    expect(section.querySelector(".line")).not.toBeNull();
    expect(section.querySelector(".row.source")).toBeNull();
    expect(section.querySelector(".rows")!.classList.contains("copying")).toBe(true);
    expect(getComputedStyle(section.querySelector(".rows")!).cursor).toMatch(/copy$/);
    expect(document.querySelector("[data-drag-ghost] [data-drag-count]")).toBeNull();
    await release();
    expect(calls(s, "task.move")).toEqual([]);
    expect(calls(s, "task.duplicate")).toEqual([["task.duplicate", { items: [{ id: "c" }], to: { kind: "task-move", listId: "l2", parentTaskId: "p", index: 0, before: "a" } }]]);
    await expect.poll(() => [...section.querySelectorAll("li button[data-task-title]")].map((b) => b.textContent?.trim())).toEqual(["Wrap it", "Pick one", "Ask her size", "Wrap it"]);
    expect([...s.engine.tasks.values()].filter((t) => t.title === "Wrap it").map((t) => t.parentTaskId)).toEqual(["p", "p"]);
    expect(s.engine.tasks.get("c")).toMatchObject({ parentTaskId: "p", sortKey: "c" });
  });

  it("a done subtask drags among its siblings as an open one (owner 2026-11-24)", async () => {
    const s = await setup({ tasks: family(), id: "p" });
    const section = s.screen.getByRole("region", { name: /Subtasks/ }).element();
    const to = titleEl(s, "Wrap it").getBoundingClientRect();
    const release = await dragTo(titleEl(s, "Ask her size"), to.left + 10, to.bottom - 3);
    expect(section.querySelector(".line")).not.toBeNull();
    await release();
    expect(calls(s, "task.move")).toEqual([["task.move", { id: "b", listId: "l2", parentId: "p", index: 2, before: null }]]);
    expect([...section.querySelectorAll("li button[data-task-title]")].map((b) => b.textContent?.trim())).toEqual(["Pick one", "Wrap it", "Ask her size"]);
    expect(s.engine.tasks.get("b")!.status).toBe(TaskStatus.DONE); // moved, not reopened
  });

  it("an open subtask lands between done ones, and the sidebar's hidden rows never shift it", async () => {
    // "x" is scheduled: the sidebar hides it ("hide scheduled", the default), the editor lists it.
    const s = await setup({
      tasks: [
        ...family(),
        task("x", { title: "Order online", listId: "l2", parentTaskId: "p", sortKey: "bb", status: TaskStatus.TODO, scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-20", endDate: "2026-11-20" }),
      ],
      id: "p",
    });
    const section = s.screen.getByRole("region", { name: /Subtasks/ }).element();
    expect([...section.querySelectorAll("li button[data-task-title]")].map((b) => b.textContent?.trim())).toEqual(["Pick one", "Ask her size", "Order online", "Wrap it"]);
    const to = titleEl(s, "Order online").getBoundingClientRect();
    const release = await dragTo(titleEl(s, "Wrap it"), to.left + 10, to.top + 3);
    await release();
    expect(calls(s, "task.move")).toEqual([["task.move", { id: "c", listId: "l2", parentId: "p", index: 2, before: "x" }]]);
    expect([...section.querySelectorAll("li button[data-task-title]")].map((b) => b.textContent?.trim())).toEqual(["Pick one", "Ask her size", "Wrap it", "Order online"]);
  });

  it("dropping where it is runs nothing", async () => {
    const s = await setup({ tasks: family(), id: "p" });
    const own = titleEl(s, "Pick one").getBoundingClientRect();
    const release = await dragTo(titleEl(s, "Pick one"), own.left + 30, own.bottom - 3);
    await release();
    expect(calls(s, "task.move")).toEqual([]);
  });

  it("compact: over a drop zone the zone takes the drop, draws the ghost and the popover fades meanwhile", async () => {
    const zones = createDropZones<DragItem>();
    const z = fakeZone(zones);
    try {
      const s = await setup({ tasks: family(), id: "p", zones });
      const release = await dragTo(titleEl(s, "Wrap it"), 20, 20);
      expect(z.zone.over).toHaveBeenCalledWith({ kind: "task", id: "c" }, 20, 20, false);
      expect(s.ondragout).toHaveBeenLastCalledWith(true);
      expect(document.querySelector("[data-drag-ghost]")).toBeNull(); // the zone draws its own (R8)
      await release();
      expect(z.zone.drop).toHaveBeenCalledExactlyOnceWith({ kind: "task", id: "c" }, 20, 20, false);
      expect(s.ondragout).toHaveBeenLastCalledWith(false);
      expect(calls(s, "task.move")).toEqual([]);
    } finally {
      z.dispose();
    }
  });

  it("over a zone with ghost: source the row's copy keeps following the pointer", async () => {
    const zones = createDropZones<DragItem>();
    const z = fakeZone(zones, "source");
    try {
      const s = await setup({ tasks: family(), id: "p", zones });
      const release = await dragTo(titleEl(s, "Wrap it"), 20, 20);
      expect(z.zone.over).toHaveBeenCalled();
      expect(document.querySelector("[data-drag-ghost]")?.textContent).toContain("Wrap it");
      await release();
    } finally {
      z.dispose();
    }
  });

  it("full: no drop zones (the dialog covers the other panes)", async () => {
    const zones = createDropZones<DragItem>();
    const z = fakeZone(zones);
    try {
      const s = await setup({ tasks: family(), id: "p", zones, mode: "full" });
      const release = await dragTo(titleEl(s, "Wrap it"), 20, 20);
      await release();
      expect(z.zone.over).not.toHaveBeenCalled();
      expect(z.zone.drop).not.toHaveBeenCalled();
      expect(s.ondragout).not.toHaveBeenCalled();
    } finally {
      z.dispose();
    }
  });
});

describe("TaskEditor Esc", () => {
  it("closes the innermost layer first: menu, tag field, / menu, title edit, then the editor", async () => {
    const s = await setup({ tasks: [task("t1", { title: "Buy a gift", descriptionMd: "" })] });
    const closes = () => calls(s, "task.closeEditor").length;

    await userEvent.click(s.screen.getByRole("button", { name: "Priority: None" }));
    await expect.element(s.screen.getByRole("menu")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(s.screen.getByRole("menu")).not.toBeInTheDocument();
    expect(closes()).toBe(0);

    await userEvent.click(s.screen.getByRole("button", { name: "Add tag" }));
    await expect.element(s.screen.getByRole("combobox", { name: "Add tag" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(s.screen.getByRole("combobox", { name: "Add tag" })).not.toBeInTheDocument();
    expect(closes()).toBe(0);

    await typeInDescription(s, "/");
    await expect.element(s.screen.getByRole("listbox", { name: "Insert block" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(s.screen.getByRole("listbox", { name: "Insert block" })).not.toBeInTheDocument();
    expect(closes()).toBe(0);

    const title = s.screen.getByRole("textbox", { name: "Task title" });
    await userEvent.type(title, " now");
    await userEvent.keyboard("{Escape}");
    await expect.element(title).toHaveValue("Buy a gift");
    expect(closes()).toBe(0);

    await userEvent.keyboard("{Escape}");
    expect(closes()).toBe(1);
    expect(calls(s, "task.rename")).toHaveLength(0);
  });
});

describe("TaskEditor schedule chip and panel (spec M3a §6.5)", () => {
  const ZONE = deviceZone();
  const at = (day: string, minute: number) => atWallTime(parseIsoDate(day), minute, ZONE);
  const h = (hh: number, mm = 0) => hh * 60 + mm;
  const allDay = (start: string, end = start) =>
    task("t1", { title: "Buy a gift", listId: "l1", status: TaskStatus.TODO, scheduleKind: ScheduleKind.ALL_DAY, startDate: start, endDate: end });
  const timed = (day: string, from: number, to: number, endDay = day) =>
    task("t1", {
      title: "Buy a gift",
      listId: "l1",
      status: TaskStatus.TODO,
      scheduleKind: ScheduleKind.TIMED,
      startAt: timestampOf(at(day, from)),
      endAt: timestampOf(at(endDay, to)),
      tz: ZONE,
    });
  const chip = (s: Setup) => s.screen.getByRole("button", { name: /^Schedule: / });
  const panel = (s: Setup) => s.screen.getByRole("dialog", { name: "Schedule" });
  const stored = (s: Setup) => s.engine.tasks.get("t1")!;

  beforeEach(() => {
    // The clock keeps running from there (`shouldAdvanceTime`), so a failing `expect.element` times out instead of waiting on a frozen `Date`.
    vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: at("2026-11-16", h(14, 20)).epochMilliseconds, shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads No date, a day, a range and a timed day", async () => {
    const cases: [Task, string][] = [
      [task("t1", { title: "Buy a gift", listId: "l1" }), "No date"],
      [allDay("2026-11-16"), "Today"],
      [allDay("2026-11-16", "2026-11-18"), "16\u201318 Nov"],
      [timed("2026-11-16", h(10), h(11)), "Today \u00b7 10:00\u201311:00"],
    ];
    for (const [t, text] of cases) {
      const s = await setup({ tasks: [t] });
      await expect.element(s.screen.getByRole("button", { name: `Schedule: ${text}` })).toHaveTextContent(text);
      await s.screen.unmount();
    }
  });

  it("follows a 12-hour clock", async () => {
    const s = await setup({
      tasks: [timed("2026-11-16", h(10), h(13, 30))],
      settings: [settingsRow("s1", "u1", { weekStart: 1, timeFormat: TimeFormat.H12 })],
    });
    await expect.element(chip(s)).toHaveTextContent("Today \u00b7 10:00 AM\u20131:30 PM");
  });

  it("follows a change of the stored schedule", async () => {
    const s = await setup({ tasks: [allDay("2026-11-16")] });
    await expect.element(chip(s)).toHaveTextContent("Today");
    s.engine.tasks.set("t1", allDay("2026-11-17", "2026-11-19"));
    await expect.element(chip(s)).toHaveTextContent("17\u201319 Nov");
  });

  it("opens the panel under the chip and picks a day with one coalesced command", async () => {
    const s = await setup();
    await expect.element(chip(s)).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(chip(s));
    await expect.element(panel(s)).toBeVisible();
    await expect.element(chip(s)).toHaveAttribute("aria-expanded", "true");
    expect(calls(s, "task.setSchedule")).toHaveLength(0);

    await s.screen.getByRole("button", { name: "Tomorrow" }).click();
    expect(calls(s, "task.setSchedule")).toHaveLength(1);
    expect(stored(s).startDate).toBe("2026-11-17");
    await expect.element(chip(s)).toHaveTextContent("Tomorrow");
  });

  it("Esc closes the panel first, the editor on the next Esc", async () => {
    const s = await setup();
    await userEvent.click(chip(s));
    await expect.element(panel(s)).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(panel(s)).not.toBeInTheDocument();
    expect(calls(s, "task.closeEditor")).toHaveLength(0);
    // Focus is back on the chip, so the next Esc reaches the editor.
    await expect.element(chip(s)).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(calls(s, "task.closeEditor")).toHaveLength(1);
  });

  it("a press elsewhere in the editor closes the panel and leaves the editor open", async () => {
    const s = await setup();
    await userEvent.click(chip(s));
    await expect.element(panel(s)).toBeVisible();
    // The panel opens under the bar, over the rest of the editor: the press lands on the bar itself, just before Expand.
    const bar = s.screen.container.querySelector<HTMLElement>(".bar")!;
    const expand = bar.querySelector<HTMLElement>('[aria-label="Expand"]')!;
    await userEvent.click(bar, { position: { x: expand.getBoundingClientRect().left - bar.getBoundingClientRect().left - 6, y: bar.offsetHeight / 2 } });
    await expect.element(panel(s)).not.toBeInTheDocument();
    expect(calls(s, "task.closeEditor")).toHaveLength(0);
  });

  it("shows each end of a multi-day timed schedule with its day", async () => {
    const s = await setup({ tasks: [timed("2026-11-16", h(10), h(11), "2026-11-18")] });
    await expect.element(chip(s)).toHaveTextContent("Today 10:00 \u2013 Wed 18 Nov 11:00");
  });

  it("closes the panel when the editor moves to another task, and the next one starts fresh", async () => {
    const other = task("t2", { title: "Other", listId: "l1", status: TaskStatus.TODO });
    const s = await setup({ tasks: [allDay("2026-12-24"), other] });
    await userEvent.click(chip(s));
    await expect.element(s.screen.getByRole("grid", { name: "December 2026" })).toBeVisible();

    await s.screen.rerender({ id: "t2" });
    await expect.element(s.screen.getByRole("textbox", { name: "Task title" })).toHaveValue("Other");
    await expect.element(panel(s)).not.toBeInTheDocument();
    expect(calls(s, "task.setSchedule")).toHaveLength(0);

    // A panel opened on the new task shows its own month (today's), not the previous task's.
    await userEvent.click(chip(s));
    await expect.element(s.screen.getByRole("grid", { name: "November 2026" })).toBeVisible();
    await s.screen.getByRole("button", { name: "Tomorrow" }).click();
    expect(calls(s, "task.setSchedule")).toHaveLength(1);
    expect(calls(s, "task.setSchedule")[0]![1]).toMatchObject({ id: "t2" });
    expect(stored(s).startDate).toBe("2026-12-24");
    expect(s.engine.tasks.get("t2")!.startDate).toBe("2026-11-17");
  });

  it("a change of the stored task while the panel is open (no typing) runs nothing", async () => {
    const s = await setup({ tasks: [timed("2026-11-16", h(10), h(11))] });
    await userEvent.click(chip(s));
    await expect.element(panel(s)).toBeVisible();
    s.engine.tasks.set("t1", timed("2026-11-17", h(14), h(15)));
    await expect.element(chip(s)).toHaveTextContent("Tomorrow \u00b7 14:00\u201315:00");
    await userEvent.click(s.screen.getByRole("combobox", { name: "Starts" }));
    await userEvent.keyboard("{Tab}");
    expect(calls(s, "task.setSchedule")).toHaveLength(0);
    expect(s.engine.calls).toEqual([]);
  });

  it("clicking the chip again closes the panel", async () => {
    const s = await setup();
    await userEvent.click(chip(s));
    await expect.element(panel(s)).toBeVisible();
    await userEvent.click(chip(s));
    await expect.element(panel(s)).not.toBeInTheDocument();
  });

  it("mod+z in the panel undoes the whole panel session", async () => {
    const s = await setup();
    s.screen.container.setAttribute("role", "dialog");
    await userEvent.click(chip(s));
    await s.screen.getByRole("button", { name: "Today" }).click();
    await s.screen.getByRole("button", { name: "Next week" }).click();
    await s.screen.getByRole("switch", { name: "All day" }).click();
    expect(calls(s, "task.setSchedule")).toHaveLength(3);
    expect(stored(s).scheduleKind).toBe(ScheduleKind.TIMED);

    const day = s.screen.getByRole("gridcell", { name: /Mon 16 Nov 2026/ });
    (day.element() as HTMLElement).focus();
    await userEvent.keyboard(`{${mod}>}z{/${mod}}`);
    expect(scheduleOf(stored(s))).toEqual({ kind: "none" });
    await expect.element(chip(s)).toHaveTextContent("No date");
  });

  it("a backlog task given a date becomes todo (the model's rule), shown by the store", async () => {
    const s = await setup({ tasks: [task("t1", { title: "Buy a gift", listId: "l1", status: TaskStatus.BACKLOG })] });
    await userEvent.click(chip(s));
    await s.screen.getByRole("button", { name: "Today" }).click();
    expect(stored(s).status).toBe(TaskStatus.TODO);
  });

  it("opening and closing the panel on a task set in another zone writes nothing", async () => {
    const ny = task("t1", {
      title: "Buy a gift",
      listId: "l1",
      status: TaskStatus.TODO,
      scheduleKind: ScheduleKind.TIMED,
      startAt: timestampOf(at("2026-11-16", h(10))),
      endAt: timestampOf(at("2026-11-16", h(11))),
      tz: "America/New_York",
    });
    const s = await setup({ tasks: [ny] });
    await userEvent.click(chip(s));
    await expect.element(panel(s)).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(panel(s)).not.toBeInTheDocument();
    expect(calls(s, "task.setSchedule")).toHaveLength(0);
    expect(s.engine.calls).toEqual([]);
    expect(stored(s).tz).toBe("America/New_York");
  });
});

