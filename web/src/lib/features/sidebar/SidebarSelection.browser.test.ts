import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { keyBetween } from "../../core/order";
import { ScheduleKind, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { isApplePlatform, type SelectionGroup } from "../../commands";
import type { SearchResult } from "../../search";
import { fakeView } from "../../../../test/commands-fixtures";
import { list, tag, task, taskTag, ts } from "../../../../test/sync-fixtures";
import { focusedKey, frame, many, selectedKeys, setup, slot, target, titleOf, todo, useSidebarHooks, wired } from "../../../../test/sidebar-harness";
import * as tagChunk from "./tag-group-chunk";

vi.mock("./tag-group-chunk", async (importOriginal) => {
  const real = await importOriginal<typeof import("./tag-group-chunk")>();
  return { ...real, loadTagGroupRow: vi.fn(real.loadTagGroupRow), loadedTagGroupRow: vi.fn(real.loadedTagGroupRow) };
});

useSidebarHooks([tagChunk.loadTagGroupRow, tagChunk.loadedTagGroupRow]);

describe("Sidebar", () => {
  describe("selection (M4c)", () => {
    // A multi-set (ADR 0023, spec §4.4): the app's `group` tints every row of its tasks, whichever surface picked them.
    const setOf = (surface: "sidebar" | "calendar" | null, ...ids: string[]): SelectionGroup => ({
      items: ids.map((id) => ({ id, surface })),
      ids: new Set(ids),
    });
    const selectedTasks = () => [...target.querySelectorAll<HTMLElement>(".slot.selected")].map((el) => el.dataset.taskId);

    it("with a group, every row of its tasks is tinted (Tag mode: each of the task's rows)", async () => {
      const tags = [tag("g1", { name: "alpha" }), tag("g2", { name: "beta" })];
      const s = await setup([todo("a1", "inbox", "a"), todo("w1", "w", "a"), todo("w2", "w", "b")], {
        view: fakeView({ groupBy: "tag" }),
        tags,
        taskTags: [taskTag("a1", "g1"), taskTag("a1", "g2"), taskTag("w2", "g2")],
        group: setOf("sidebar", "a1", "w2"),
      });
      // `a1` is shown under both of its tags, `w2` under one; `w1` is not in the set.
      expect(selectedKeys().sort()).toEqual(["t:g1:a1", "t:g2:a1", "t:g2:w2"]);
      expect(selectedTasks().sort()).toEqual(["a1", "a1", "w2"]);
      await s.screen.rerender({ group: undefined });
      expect(selectedKeys()).toEqual([]);
    });

    it("a calendar-picked member tints its sidebar row (D13), next to the sidebar-picked ones", async () => {
      const s = await setup([todo("a1", "inbox", "a"), todo("w1", "w", "a"), todo("w2", "w", "b")], { group: setOf("calendar", "w1", "w2") });
      expect(selectedKeys()).toEqual(["t:w1", "t:w2"]);
      await s.screen.rerender({ group: setOf("calendar", "a1", "w2") });
      expect(selectedKeys()).toEqual(["t:a1", "t:w2"]);
    });

    it("a group's tint adds to the primary's row without doubling it, and a toggle changes the changed rows only", async () => {
      const s = await setup([todo("a1", "inbox", "a"), todo("w1", "w", "a"), todo("w2", "w", "b")], { selectedId: "w1", selectedKey: "t:w1", group: setOf("sidebar", "w1", "w2") });
      expect(selectedKeys()).toEqual(["t:w1", "t:w2"]);
      const before = new Map([...target.querySelectorAll<HTMLElement>(".slot[data-task-id]")].map((el) => [el.dataset.key!, { el, cls: el.getAttribute("class") }]));
      await s.screen.rerender({ selectedId: "a1", selectedKey: "t:a1", group: setOf("sidebar", "w1", "w2", "a1") });
      expect(selectedKeys()).toEqual(["t:a1", "t:w1", "t:w2"]);
      for (const [key, was] of before) expect([key, slot(key) === was.el]).toEqual([key, true]);
      expect(before.get("t:w1")!.cls).toBe(slot("t:w1")!.getAttribute("class"));
    });

    it("tints exactly the selected task's slot", async () => {
      const s = await setup([todo("a1", "inbox", "a"), todo("w1", "w", "a"), todo("w2", "w", "b")], { selectedId: "w1" });
      expect(selectedKeys()).toEqual(["t:w1"]);
      await s.screen.rerender({ selectedId: "w2" });
      expect(selectedKeys()).toEqual(["t:w2"]);
      await s.screen.rerender({ selectedId: undefined });
      expect(selectedKeys()).toEqual([]);
    });

    it("Tag grouping shows \"Loading…\" for the group rows until their chunk resolves, then the rows", async () => {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      vi.mocked(tagChunk.loadedTagGroupRow).mockReturnValue(undefined);
      vi.mocked(tagChunk.loadTagGroupRow).mockImplementation(async () => {
        await gate;
        vi.mocked(tagChunk.loadedTagGroupRow).mockRestore();
        return import("../../widgets/TagGroupRow.svelte");
      });
      await setup([todo("a1", "inbox", "a")], {
        view: fakeView({ groupBy: "tag" }),
        tags: [tag("g1", { name: "alpha" })],
        taskTags: [taskTag("a1", "g1")],
      });
      expect(target.textContent).toContain("Loading…");
      expect(target.textContent).not.toContain("alpha");
      release();
      await vi.waitFor(() => expect(target.textContent).toContain("alpha"));
      expect(target.textContent).not.toContain("Loading…");
    });

    it("a failed tag group load says so on the slot (no live region), and Retry loads the rows", async () => {
      vi.mocked(tagChunk.loadedTagGroupRow).mockReturnValue(undefined);
      vi.mocked(tagChunk.loadTagGroupRow).mockRejectedValueOnce(new Error("offline"));
      await setup([todo("a1", "inbox", "a")], {
        view: fakeView({ groupBy: "tag" }),
        tags: [tag("g1", { name: "alpha" })],
        taskTags: [taskTag("a1", "g1")],
      });
      await vi.waitFor(() => expect(target.textContent).toContain("Tags could not load."));
      expect(target.querySelector(".slot [role=status]")).toBeNull();
      vi.mocked(tagChunk.loadTagGroupRow).mockImplementation(async () => {
        vi.mocked(tagChunk.loadedTagGroupRow).mockRestore();
        return import("../../widgets/TagGroupRow.svelte");
      });
      await page.getByRole("button", { name: "Retry" }).first().click();
      await vi.waitFor(() => expect(target.textContent).toContain("alpha"));
      expect(target.textContent).not.toContain("Tags could not load.");
    });

    it("in Tag mode tints the keyed row of a task shown twice, else its first row", async () => {
      const tags = [tag("g1", { name: "alpha" }), tag("g2", { name: "beta" })];
      const s = await setup([todo("a1", "inbox", "a")], {
        view: fakeView({ groupBy: "tag" }),
        tags,
        taskTags: [taskTag("a1", "g1"), taskTag("a1", "g2")],
        selectedId: "a1",
        selectedKey: "t:g2:a1",
      });
      expect(selectedKeys()).toEqual(["t:g2:a1"]);
      // A key from another grouping: the task's first row.
      await s.screen.rerender({ selectedId: "a1", selectedKey: "t:a1" });
      expect(selectedKeys()).toEqual(["t:g1:a1"]);
    });

    it("j changes the class of two slots only (the step, then the selection it returns)", async () => {
      const s = await setup(many(), { selectedId: "t003", selectedKey: "t:t003" });
      await frame(); // the sidebar measures the harness's fixed tree height (a ResizeObserver) before the probe watches
      const changed = new Set<Node>();
      const probe = new MutationObserver((ms) => ms.forEach((m) => changed.add(m.target)));
      probe.observe(target.querySelector(".rows")!, { subtree: true, attributes: true, attributeFilter: ["class"], childList: true });
      const next = s.sidebar.stepSelection(1);
      expect(next).toEqual({ id: "t004", surface: "sidebar", key: "t:t004" });
      await s.screen.rerender({ selectedId: next!.id, selectedKey: next!.key });
      await frame();
      probe.disconnect();
      expect([...changed]).toEqual(expect.arrayContaining([slot("t:t003"), slot("t:t004")]));
      expect(changed.size).toBe(2);
    });

    it("keeps the selected row mounted while it is scrolled out of the window", async () => {
      await setup(many(), { selectedId: "t250" });
      expect(slot("t:t250")).not.toBeNull();
      expect(slot("t:t150")).toBeNull();
      expect(selectedKeys()).toEqual(["t:t250"]);
    });

    it("j from no selection starts at the first row in view, focuses its title and returns it", async () => {
      const s = await setup(many());
      const el = s.scroller();
      el.scrollTop = s.rowsTop() + 34 * 50;
      el.dispatchEvent(new Event("scroll"));
      await frame();
      // Row 50 is task 49 (the Inbox's row is 0); the Goals section sits above row 0.
      expect(s.sidebar.stepSelection(1)).toEqual({ id: "t049", surface: "sidebar", key: "t:t049" });
      await expect.poll(focusedKey).toBe("t:t049");
      expect(document.activeElement).toBe(titleOf("t:t049"));
    });

    it("k from no selection in a list shorter than the scroller starts at its last task", async () => {
      const s = await setup([todo("a1", "inbox", "a"), todo("w1", "w", "a"), todo("w2", "w", "b")]);
      expect(s.scroller().clientHeight).toBeGreaterThan(target.querySelectorAll(".slot").length * 34);
      expect(s.sidebar.stepSelection(-1)).toEqual({ id: "w2", surface: "sidebar", key: "t:w2" });
      await expect.poll(focusedKey).toBe("t:w2");
    });

    it("k from no selection starts at the last row in view", async () => {
      const s = await setup(many());
      // The last row wholly in view is row `floor((height - goals) / 34) - 1`, task `row - 1` (the Inbox's row is 0).
      const last = Math.floor((s.scroller().clientHeight - s.rowsTop()) / 34) - 1;
      expect(s.sidebar.stepSelection(-1)).toMatchObject({ id: `t${String(last - 1).padStart(3, "0")}` });
    });

    it("j from no selection starts after the focused row", async () => {
      const s = await setup([todo("a1", "inbox", "a"), todo("w1", "w", "a"), todo("w2", "w", "b")]);
      s.screen.getByRole("button", { name: "Work", exact: true }).element().focus();
      expect(focusedKey()).toBe("l:w");
      expect(s.sidebar.stepSelection(1)).toMatchObject({ id: "w1", key: "t:w1" });
    });

    it("steps from the selected row over task rows only and stops at the ends", async () => {
      const s = await setup([todo("a1", "inbox", "a"), todo("w1", "w", "a"), todo("w2", "w", "b")], { selectedId: "a1" });
      expect(s.sidebar.stepSelection(1)).toEqual({ id: "w1", surface: "sidebar", key: "t:w1" });
      await expect.poll(focusedKey).toBe("t:w1");
      await s.screen.rerender({ selectedId: "w2", selectedKey: "t:w2" });
      expect(s.sidebar.stepSelection(1)).toBeUndefined();
      expect(s.sidebar.stepSelection(-1)).toMatchObject({ id: "w1" });
      await s.screen.rerender({ selectedId: "a1", selectedKey: "t:a1" });
      expect(s.sidebar.stepSelection(-1)).toBeUndefined();
    });

    it("j from a selection out of the window scrolls the next row into view", async () => {
      const s = await setup(many(), { selectedId: "t250", selectedKey: "t:t250" });
      expect(s.sidebar.stepSelection(1)).toMatchObject({ id: "t251" });
      await expect.poll(focusedKey).toBe("t:t251");
      const el = s.scroller();
      const top = 252 * 34;
      expect(el.scrollTop).toBeLessThanOrEqual(top);
      expect(el.scrollTop + el.clientHeight).toBeGreaterThanOrEqual(top + 34);
    });

    it("Move down held on the focused row keeps it in view (as the calendar's A17); a delta moving it scrolls nothing", async () => {
      let k: string | null = null;
      const ordered = Array.from({ length: 80 }, (_, i) => todo(`t${String(i).padStart(3, "0")}`, "inbox", (k = keyBetween(k, null)), `Task ${i}`));
      const s = await setup(ordered);
      titleOf("t:t000").focus();
      expect(focusedKey()).toBe("t:t000");
      const el = s.scroller();
      for (let i = 0; i < 40; i++) {
        s.commands.run("task.moveDown", { id: "t000" });
        await frame();
      }
      expect(focusedKey()).toBe("t:t000");
      const r = slot("t:t000")!.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      expect(r.top).toBeGreaterThanOrEqual(box.top - 1);
      expect(r.bottom).toBeLessThanOrEqual(box.top + el.clientHeight + 1);
      // Another device moving it back to the top: the list stays where it is.
      const top = el.scrollTop;
      expect(top).toBeGreaterThan(0);
      s.engine.tasks.set("t000", { ...s.engine.tasks.get("t000")!, sortKey: keyBetween(null, ordered[0]!.sortKey) });
      await frame();
      await frame();
      expect(el.scrollTop).toBe(top);
    });

    it("in a search, j / k step over the result rows", async () => {
      const hit = (id: string) => ({ id, score: 1, terms: [], inTitle: true });
      const answer: SearchResult = { open: [hit("w1"), hit("w2")], done: [], openTotal: 2, doneTotal: 0 };
      const s = await setup([todo("a1", "inbox", "a"), todo("w1", "w", "a", "Write"), todo("w2", "w", "b", "Wash")], { answer });
      await userEvent.fill(s.field, "w");
      await expect.element(s.screen.getByRole("list", { name: "Search results" })).toBeInTheDocument();
      await expect.poll(() => slot("o:w2")).not.toBeNull();
      expect(s.sidebar.stepSelection(1)).toEqual({ id: "w1", surface: "sidebar", key: "o:w1" });
      expect(document.activeElement).toBe(titleOf("o:w1"));
      expect(s.sidebar.stepSelection(1)).toEqual({ id: "w2", surface: "sidebar", key: "o:w2" });
      expect(s.sidebar.stepSelection(1)).toBeUndefined();
      expect(s.sidebar.stepSelection(-1)).toMatchObject({ id: "w1" });
    });
  });

  describe("multi-selection (ADR 0023): modifier clicks, ranges, the row menu", () => {
    // The app's real selection, wired as `Shell` wires it (`test/selection-harness.ts`): real presses,
    // real focus, in Chromium and WebKit (Review Focus 1).
    const mod = { modifiers: ["ControlOrMeta" as const] };
    const shift = { modifiers: ["Shift" as const] };
    const box = (key: string) => slot(key)!.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    const opened = (run: { mock: { calls: unknown[][] } }) => run.mock.calls.filter((c) => c[0] === "task.open");
    /** The menu's labels (without the key hints). */
    const menuItems = () => [...document.querySelectorAll('[role="menuitem"] .label, [role="menuitemradio"] .label')].map((el) => el.textContent?.trim() ?? "");
    const dated = (id: string, listId: string, sortKey: string) =>
      task(id, { title: id, listId, sortKey, status: TaskStatus.TODO, scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" });
    const five = () => [todo("a1", "inbox", "a"), todo("a2", "inbox", "b"), todo("a3", "inbox", "c"), todo("w1", "w", "a"), todo("w2", "w", "b")];

    it("⌘-click toggles rows; the editor does not open", async () => {
      const s = await setup(five(), { live: true });
      await userEvent.click(titleOf("t:a1"), mod);
      await userEvent.click(titleOf("t:w1"), mod);
      await frame();
      expect(wired!.ids()).toEqual(["a1", "w1*"]);
      await expect.poll(selectedKeys).toEqual(["t:a1", "t:w1"]);
      await userEvent.click(titleOf("t:a1"), mod);
      await frame();
      expect(wired!.ids()).toEqual(["w1*"]);
      await expect.poll(selectedKeys).toEqual(["t:w1"]);
      expect(opened(s.run)).toEqual([]);
    });

    it("R12: after a panel switch's removal, the real header focus inside quietly keeps the set's calendar items; the same focus outside clears", async () => {
      const s = await setup(five(), { live: true });
      await userEvent.click(titleOf("t:a1"), mod);
      await userEvent.click(titleOf("t:a2"), mod);
      await frame();
      wired!.selection.toggle({ id: "c1", surface: "calendar" });
      expect(wired!.ids()).toEqual(["a1", "a2", "c1*"]);
      wired!.selection.remove((i) => i.surface === "sidebar"); // `Shell.switchPanel`
      // `Shell`'s focus port for `{kind: "panel"}`: the header's focusin (in the sidebar surface) arrives before `quietly` returns.
      wired!.selection.quietly(() => s.sidebar.focusHeader());
      expect(target.querySelector(".head")!.contains(document.activeElement)).toBe(true);
      expect(wired!.ids()).toEqual(["c1*"]);
      (document.activeElement as HTMLElement).blur();
      s.sidebar.focusHeader(); // not quiet: a focus on a non-item in the surface clears
      expect(wired!.ids()).toEqual([]);
    });

    it("a focus on the search field while a mouse press is down changes nothing (the row stays selected, so mounted); j's step still moves the selection; after the press the focus clears", async () => {
      const s = await setup(five(), { live: true });
      const title = titleOf("t:a1");
      const r = title.getBoundingClientRect();
      const at = { bubbles: true, cancelable: true, composed: true, pointerId: 1, isPrimary: true, pointerType: "mouse", button: 0, clientX: r.left + 8, clientY: r.top + 4 };
      title.dispatchEvent(new PointerEvent("pointerdown", { ...at, buttons: 1 }));
      title.focus(); // the press's own focus
      expect(wired!.ids()).toEqual(["a1*"]);
      s.field.element().focus(); // mid-drag (the sidebar's drag of a row never moves the focus itself)
      expect(wired!.ids()).toEqual(["a1*"]);
      await expect.poll(selectedKeys).toEqual(["t:a1"]);
      // `j` (`Shell`'s `stepSelection`): the step moves the selection, and the focus with it.
      wired!.selection.step(() => s.sidebar.stepSelection(1));
      expect(wired!.ids()).toEqual(["a2*"]);
      expect(focusedKey()).toBe("t:a2");
      window.dispatchEvent(new PointerEvent("pointerup", { ...at, buttons: 0 }));
      await frame(); // the press is the press until its click has passed (a task later)
      s.field.element().focus();
      expect(wired!.ids()).toEqual([]);
    });

    it("⌘-click twice leaves the row unselected; a ⌘-double-click toggles twice and opens nothing", async () => {
      const s = await setup(five(), { live: true });
      await userEvent.click(titleOf("t:a2"), mod);
      await userEvent.click(titleOf("t:a2"), mod);
      // A late focus (WebKit focuses nothing, Chromium focused the button on the first press) must not bring it back.
      await frame();
      await frame();
      expect(wired!.ids()).toEqual([]);
      expect(selectedKeys()).toEqual([]);
      await userEvent.click(titleOf("t:w2"), mod);
      await userEvent.dblClick(titleOf("t:a2"), mod);
      await frame();
      await frame();
      expect(wired!.ids()).toEqual(["w2*"]);
      expect(selectedKeys()).toEqual(["t:w2"]);
      expect(opened(s.run)).toEqual([]);
    });

    it("Shift-click selects the task rows between the anchor and the clicked row, skipping list rows, collapsed children and hidden scheduled tasks; a second Shift-click re-ranges from the same anchor", async () => {
      const view = fakeView();
      view.toggleCollapsed("a2");
      const tasks = [
        todo("a1", "inbox", "a"),
        todo("a2", "inbox", "b"),
        task("a2c", { title: "a2c", listId: "inbox", sortKey: "a", parentTaskId: "a2", status: TaskStatus.TODO }),
        dated("a3", "inbox", "c"),
        todo("a4", "inbox", "d"),
        todo("w1", "w", "a"),
        todo("w2", "w", "b"),
      ];
      const s = await setup(tasks, { live: true, view });
      expect([slot("t:a2c"), slot("t:a3")]).toEqual([null, null]);
      await userEvent.click(titleOf("t:a1"), mod);
      await userEvent.click(titleOf("t:w2"), shift);
      await frame();
      expect(wired!.ids()).toEqual(["a1", "a2", "a4", "w1", "w2*"]);
      await expect.poll(selectedKeys).toEqual(["t:a1", "t:a2", "t:a4", "t:w1", "t:w2"]);
      expect(wired!.selection.current?.anchor).toBe("t:a1");
      // Upwards from the same anchor: the set is replaced.
      await userEvent.click(titleOf("t:a2"), shift);
      await frame();
      expect(wired!.ids()).toEqual(["a1", "a2*"]);
      await expect.poll(selectedKeys).toEqual(["t:a1", "t:a2"]);
      expect(opened(s.run)).toEqual([]);
      // A Shift-click shows no text selection across the rows.
      expect(getSelection()?.toString() ?? "").toBe("");
    });

    it("rangeTo answers the task items between two row keys in row order, either way round; undefined for a key that is not a row", async () => {
      const s = await setup(five());
      expect(s.sidebar.rangeTo("t:w1", "t:a2")?.map((i) => i.key)).toEqual(["t:a2", "t:a3", "t:w1"]);
      expect(s.sidebar.rangeTo("t:a3", "t:a3")).toEqual([{ id: "a3", surface: "sidebar", key: "t:a3" }]);
      expect(s.sidebar.rangeTo("t:a1", "t:gone")).toBeUndefined();
      expect(s.sidebar.rangeTo("l:inbox", "t:a2")?.map((i) => i.id)).toEqual(["a1", "a2"]);
    });

    it("a plain click on a member collapses to it and opens the compact editor", async () => {
      const s = await setup(five(), { live: true });
      for (const k of ["t:a1", "t:a2", "t:w1"]) await userEvent.click(titleOf(k), mod);
      await frame();
      expect(wired!.ids()).toEqual(["a1", "a2", "w1*"]);
      await userEvent.click(titleOf("t:a2"));
      await frame();
      expect(wired!.ids()).toEqual(["a2*"]);
      await expect.poll(selectedKeys).toEqual(["t:a2"]);
      expect(opened(s.run)).toEqual([["task.open", { id: "a2", mode: "compact" }]]);
    });

    it("a right-click on a member opens the set's menu; on a non-member it first selects that row alone and shows its single menu", async () => {
      const s = await setup(five(), { live: true });
      for (const k of ["t:a1", "t:a2", "t:w1"]) await userEvent.click(titleOf(k), mod);
      await userEvent.click(titleOf("t:a2"), { button: "right" });
      await expect.poll(menuItems).toContain("Complete 3 tasks");
      const items = menuItems();
      expect(items.filter((t) => !t.startsWith("Priority: "))).toEqual(["Complete 3 tasks", "Mark 3 tasks won't do", "Duplicate 3 tasks", "Delete 3 tasks", "Move 3 tasks to list…", "Move 3 tasks to backlog", "Convert 3 tasks to notes"]);
      expect(items).not.toContain("Rename");
      // The set is kept as it was: the right press's focus changes nothing, not even the primary.
      expect(wired!.ids()).toEqual(["a1", "a2", "w1*"]);
      await userEvent.click(s.screen.getByRole("menuitem", { name: "Complete 3 tasks" }));
      expect(s.run).toHaveBeenCalledWith("task.toggleDone", { items: [{ id: "a1" }, { id: "a2" }, { id: "w1" }] });
      expect(["a1", "a2", "w1"].map((id) => s.engine.tasks.get(id)?.status)).toEqual([TaskStatus.DONE, TaskStatus.DONE, TaskStatus.DONE]);

      // `a3` is no member: the right-click selects it alone first, and its menu is the single task's.
      await userEvent.click(titleOf("t:a3"), { button: "right" });
      await expect.poll(() => wired!.ids()).toEqual(["a3*"]);
      await expect.poll(menuItems).toContain("Rename");
      expect(menuItems().some((t) => /\d+ tasks/.test(t))).toBe(false);
      await expect.poll(selectedKeys).toEqual(["t:a3"]);
      await userEvent.keyboard("{Escape}");
    });

    it("the menu of a set of only won't-do tasks lists one Reopen 2 tasks, which reopens both (Won't do 2026-11-22)", async () => {
      const view = fakeView({ hideScheduled: false });
      view.doneOpen.add("inbox");
      const wont = (id: string, key: string) => task(id, { title: id, listId: "inbox", sortKey: key, status: TaskStatus.WONT_DO, completedAt: ts(Date.now()) });
      const s = await setup([todo("a1", "inbox", "a"), wont("x1", "b"), wont("x2", "c")], { live: true, view, showCompleted: true });
      await expect.poll(() => slot("t:x2")).not.toBeNull();
      for (const k of ["t:x1", "t:x2"]) await userEvent.click(titleOf(k), mod);
      await userEvent.click(titleOf("t:x1"), { button: "right" });
      await expect.poll(menuItems).toContain("Reopen 2 tasks");
      expect(menuItems().filter((t) => t === "Reopen 2 tasks")).toHaveLength(1);
      expect(menuItems().some((t) => t.startsWith("Complete") || t.includes("not done"))).toBe(false);
      await userEvent.click(s.screen.getByRole("menuitem", { name: "Reopen 2 tasks" }));
      expect(s.run).toHaveBeenCalledWith("task.toggleWontDo", { items: [{ id: "x1" }, { id: "x2" }] });
      expect(["x1", "x2"].map((id) => s.engine.tasks.get(id)?.status)).toEqual([TaskStatus.TODO, TaskStatus.TODO]);
    });

    it("a modifier click on a row's checkbox completes it and changes no selection", async () => {
      const tasks = [...five(), todo("a5", "inbox", "e"), todo("a6", "inbox", "f")];
      const s = await setup(tasks, { live: true });
      await userEvent.click(titleOf("t:a1"), mod);
      await userEvent.click(titleOf("t:a2"), mod);
      await frame();
      expect(wired!.ids()).toEqual(["a1", "a2*"]);
      await userEvent.click(box("t:a3"), mod);
      await userEvent.click(box("t:a5"), shift);
      await frame();
      await frame();
      expect(wired!.ids()).toEqual(["a1", "a2*"]);
      expect(["a3", "a5"].map((id) => s.engine.tasks.get(id)?.status)).toEqual([TaskStatus.DONE, TaskStatus.DONE]);
      // With nothing selected a ⌘-click on a checkbox selects nothing either.
      wired!.selection.set(null);
      await userEvent.click(box("t:a6"), mod);
      await frame();
      await frame();
      expect(wired!.ids()).toEqual([]);
      expect(s.engine.tasks.get("a6")?.status).toBe(TaskStatus.DONE);
    });

    it("a ⌘-press on a checkbox's label whose control takes focus after the release (the coarse pointer's touch area) selects nothing", async () => {
      await setup(five(), { live: true });
      const input = box("t:a3");
      const label = input.closest("label")!;
      const toggle = isApplePlatform() ? { metaKey: true } : { ctrlKey: true };
      const at = { bubbles: true, composed: true, isPrimary: true, button: 0, pointerId: 1, pointerType: "mouse", ...toggle };
      label.dispatchEvent(new PointerEvent("pointerdown", at));
      label.dispatchEvent(new PointerEvent("pointerup", at));
      // The label's activation: its click, then the control focused (as a press on the label's touch area does).
      label.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1, ...toggle }));
      input.focus();
      await frame();
      expect(wired!.ids()).toEqual([]);
    });
  });


  describe("list selection (ADR 0039)", () => {
    const extra = () => [list("h", { name: "Home", sortKey: "c" }), list("hs", { name: "Sub", parentId: "h", sortKey: "a" }), list("p", { name: "Play", sortKey: "d" })];
    const tinted = () => [...target.querySelectorAll<HTMLElement>(".slot.selected")].map((el) => el.dataset.key);

    it("selected lists carry the selection state, and a custom list's slot names its list (the Inbox's none)", async () => {
      const s = await setup([todo("a1", "inbox", "a")], { lists: extra(), listSet: new Set(["w", "p"]) });
      expect(tinted()).toEqual(["l:w", "l:p"]);
      expect([...target.querySelectorAll<HTMLElement>("[data-list-item]")].map((el) => el.dataset.listItem)).toEqual(["w", "h", "hs", "p"]);
      expect(slot("l:inbox")!.hasAttribute("data-list-item")).toBe(false);
      expect(slot("l:inbox")!.dataset.listId).toBe("inbox");
      expect(slot("l:w")!.querySelector("[data-list-name]")).not.toBeNull();
      await s.screen.rerender({ lists: new Set(["h"]) });
      expect(tinted()).toEqual(["l:h"]);
      await s.screen.rerender({ lists: undefined });
      expect(tinted()).toEqual([]);
    });

    it("a member's menu is the set's: Move 2 lists to… and Delete 2 lists; a non-member's is its own", async () => {
      await setup([], { lists: extra(), listSet: new Set(["w", "p"]) });
      const menuItems = () => [...document.querySelectorAll('[role="menuitem"] .label, [role="menuitemradio"] .label')].map((el) => el.textContent?.trim() ?? "");
      slot("l:w")!.querySelector<HTMLElement>("[data-list-name]")!.focus();
      await userEvent.keyboard("{Shift>}{F10}{/Shift}");
      await expect.poll(menuItems).toEqual(["Move 2 lists to…", "Delete 2 lists"]);
      await userEvent.keyboard("{Escape}");
      slot("l:h")!.querySelector<HTMLElement>("[data-list-name]")!.focus();
      await userEvent.keyboard("{Shift>}{F10}{/Shift}");
      await expect.poll(menuItems).toContain("Rename");
    });

    it("listRangeTo gives the shown custom list rows between two lists: task rows and the Inbox skipped, a collapsed list's sublists none", async () => {
      const s = await setup([todo("a1", "inbox", "a"), todo("w1", "w", "a"), todo("w2", "w", "b")], { lists: extra() });
      expect(s.sidebar.listRangeTo("w", "p")).toEqual(["w", "h", "hs", "p"]); // the two tasks of Work lie between: not in it
      expect(s.sidebar.listRangeTo("p", "w")).toEqual(["w", "h", "hs", "p"]);
      expect(s.sidebar.listRangeTo("hs", "hs")).toEqual(["hs"]);
      expect(s.sidebar.listRangeTo("inbox", "p")).toEqual(["w", "h", "hs", "p"]); // from the Inbox's row: itself is no custom list
      s.screen.unmount();
      const view = fakeView();
      view.collapsed.add("h");
      const c = await setup([], { lists: extra(), view });
      expect(c.sidebar.listRangeTo("w", "p")).toEqual(["w", "h", "p"]);
      expect(c.sidebar.listRangeTo("w", "hs")).toBeUndefined(); // not a shown row
      expect(c.sidebar.listRangeTo("w", "nope")).toBeUndefined();
    });

    it("searching, or grouping by anything but List, calls onlistsgone while a list set exists", async () => {
      const onlistsgone = vi.fn();
      const none = await setup([todo("a1", "inbox", "a")], { lists: extra(), onlistsgone });
      await userEvent.fill(none.field, "a");
      await frame();
      expect(onlistsgone).not.toHaveBeenCalled(); // no set: nothing to clear
      none.screen.unmount();
      const searching = await setup([todo("a1", "inbox", "a")], { lists: extra(), listSet: new Set(["w"]), onlistsgone });
      await frame();
      expect(onlistsgone).not.toHaveBeenCalled();
      await userEvent.fill(searching.field, "a");
      await expect.poll(() => onlistsgone.mock.calls.length).toBeGreaterThan(0);
      expect(searching.sidebar.listRangeTo("w", "p")).toBeUndefined();
      searching.screen.unmount();
      onlistsgone.mockClear();
      await setup([todo("a1", "inbox", "a")], { lists: extra(), listSet: new Set(["w"]), onlistsgone, view: fakeView({ groupBy: "priority" }) });
      await expect.poll(() => onlistsgone.mock.calls.length).toBeGreaterThan(0);
    });
  });

});
