import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { commandDefs, createCommands, createRegistry, type CommandContext } from "../../commands";
import { fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { frame, pointer, sweep } from "../../../../test/sidebar-harness";
import { goal, goalCheckin, settings } from "../../../../test/sync-fixtures";
import * as rowsChunk from "./goal-rows-chunk";
import GoalsSection from "./GoalsSection.svelte";

vi.mock("./goal-rows-chunk", async (importOriginal) => {
  const real = await importOriginal<typeof import("./goal-rows-chunk")>();
  return { ...real, loadGoalRows: vi.fn(real.loadGoalRows), loadedGoalRows: vi.fn(real.loadedGoalRows) };
});

// The Goals section (goals spec §6.1): rows by sort key with ring, title and percent; Reached folds; the menu; the drag.

let target: HTMLElement;
beforeEach(async () => {
  await page.viewport(400, 800);
  target = document.body.appendChild(document.createElement("div"));
  target.style.cssText = "width: 300px";
  // `app` preloads the rows' chunk at idle; the tests that hold it pending say so.
  await rowsChunk.loadGoalRows();
});
afterEach(() => {
  vi.restoreAllMocks();
  target.remove();
});

async function setup(o: { collapsed?: boolean; synced?: false; goals?: ReturnType<typeof goal>[]; checkins?: ReturnType<typeof goalCheckin>[]; pinned?: string } = {}) {
  const engine = fakeEngine({
    reactive: true,
    goals: o.goals,
    goalCheckins: o.checkins,
    settings: o.pinned === undefined ? undefined : [settings("s1", "u1", { pinnedGoalId: o.pinned })],
  });
  const ctx = { ...fakeContext(engine), account: { account: { userId: "u1" } } as unknown as CommandContext["account"] };
  const commands = createCommands(ctx, createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const screen = await render(GoalsSection, { props: { engine, commands, collapsed: o.collapsed === true, synced: o.synced !== false, userId: o.pinned === undefined ? undefined : "u1" }, target });
  return { engine, ctx, run, screen };
}
const rowIds = () => [...target.querySelectorAll<HTMLElement>(".rows [data-goal-id]")].map((el) => el.dataset.goalId);
const rowOf = (id: string) => target.querySelector<HTMLElement>(`[data-goal-id="${id}"]`)!;
const sectionHeight = () => target.querySelector("section")!.getBoundingClientRect().height;
const menuItems = () => [...document.querySelectorAll('[role="menuitem"] .label')].map((el) => el.textContent?.trim() ?? "");

describe("GoalsSection", () => {
  it("lists the goals by sort key with the title and the percent from the latest check-in", async () => {
    const s = await setup({
      goals: [goal("b", { title: "Read", sortKey: "b", targetValue: 20 }), goal("a", { title: "Save", sortKey: "a", targetValue: 200 })],
      checkins: [goalCheckin("c1", "a", { date: "2026-12-05", value: 10 }), goalCheckin("c2", "a", { date: "2026-12-10", value: 50 })],
    });
    expect(rowIds()).toEqual(["a", "b"]);
    expect(rowOf("a").dataset.progress).toBe("25");
    expect(rowOf("a").textContent).toContain("Save");
    expect(rowOf("a").textContent).toContain("25%");
    expect(rowOf("b").dataset.progress).toBe("0");
    expect(s.screen.getByRole("heading", { name: "Goals" }).element()).toBeTruthy();
  });

  it("a goal that goes down reads its progress toward the target", async () => {
    await setup({ goals: [goal("d", { startValue: 92, targetValue: 80 })], checkins: [goalCheckin("c", "d", { value: 89 })] });
    expect(rowOf("d").dataset.progress).toBe("25");
  });

  it("folds the reached goals under a collapsed Reached; it opens and closes", async () => {
    const s = await setup({
      goals: [goal("open", { sortKey: "a" }), goal("done", { sortKey: "b", title: "Finished" })],
      checkins: [goalCheckin("c", "done", { value: 100 })],
    });
    expect(rowIds()).toEqual(["open"]);
    const fold = s.screen.getByRole("button", { name: /Reached/ });
    await expect.element(fold).toHaveAttribute("aria-expanded", "false");
    expect(target.querySelector('[data-goal-id="done"]')).toBeNull();
    await userEvent.click(fold);
    await expect.element(fold).toHaveAttribute("aria-expanded", "true");
    expect(rowOf("done").dataset.progress).toBe("100");
    await userEvent.click(fold);
    expect(target.querySelector('[data-goal-id="done"]')).toBeNull();
  });

  it("no goals: one quiet row \"Add a goal\" runs goal.new", async () => {
    const s = await setup();
    expect(target.querySelectorAll("[data-goal-id]").length).toBe(0);
    await userEvent.click(s.screen.getByRole("button", { name: "Add a goal" }));
    expect(s.run).toHaveBeenCalledExactlyOnceWith("goal.new");
  });

  it("the header + runs goal.new; a row's click runs goal.open", async () => {
    const s = await setup({ goals: [goal("g", { title: "Read" })] });
    await userEvent.click(s.screen.getByRole("button", { name: "New goal" }));
    expect(s.run).toHaveBeenLastCalledWith("goal.new");
    await userEvent.click(s.screen.getByRole("button", { name: /Read/ }));
    expect(s.run).toHaveBeenLastCalledWith("goal.open", { id: "g" });
  });

  it("the context menu holds Edit, Pin to top bar and Delete; Edit runs goal.editDialog", async () => {
    const s = await setup({ goals: [goal("g", { title: "Read" })], pinned: "" });
    rowOf("g").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 40 }));
    await expect.poll(menuItems).toEqual(["Edit goal…", "Pin to top bar", "Delete goal"]);
    await userEvent.click(page.getByRole("menuitem", { name: "Edit goal…" }));
    expect(s.run).toHaveBeenLastCalledWith("goal.editDialog", { id: "g" });
  });

  it("Pin to top bar runs goal.pin with the goal; the pinned goal offers Unpin", async () => {
    const s = await setup({ goals: [goal("g", { title: "Read" })], pinned: "" });
    rowOf("g").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 40 }));
    await userEvent.click(page.getByRole("menuitem", { name: "Pin to top bar" }));
    expect(s.run).toHaveBeenLastCalledWith("goal.pin", { id: "g" });
    s.screen.unmount();
    await setup({ goals: [goal("g", { title: "Read" })], pinned: "g" });
    rowOf("g").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 40 }));
    await expect.poll(menuItems).toEqual(["Edit goal…", "Unpin from top bar", "Delete goal"]);
  });

  it("Shift+F10 on a row opens the menu under it", async () => {
    await setup({ goals: [goal("g", { title: "Read" })] });
    rowOf("g").querySelector("button")!.focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await expect.poll(menuItems).toContain("Delete goal");
  });

  it("a drag below the next goal runs one goal.reorder with a key between its new neighbours", async () => {
    const s = await setup({ goals: [goal("a", { sortKey: "a" }), goal("b", { sortKey: "b" }), goal("c", { sortKey: "c" })] });
    const r = rowOf("a").getBoundingClientRect();
    const x = r.left + 60;
    const y0 = r.top + r.height / 2;
    rowOf("a").querySelector("button")!.dispatchEvent(pointer("pointerdown", x, y0));
    await sweep(x, y0, r.top + 1.9 * r.height); // after b
    expect(rowOf("a").classList.contains("lifted")).toBe(true);
    window.dispatchEvent(pointer("pointerup", x, r.top + 1.9 * r.height));
    await frame();
    const reorders = s.run.mock.calls.filter((c) => c[0] === "goal.reorder");
    expect(reorders).toHaveLength(1);
    const key = (reorders[0]![1] as { sortKey: string }).sortKey;
    expect(key > "b" && key < "c").toBe(true);
    expect(reorders[0]![1]).toMatchObject({ id: "a" });
  });

  it("a goal released outside the rows cancels instead of moving to the end", async () => {
    const s = await setup({ goals: [goal("a", { sortKey: "a" }), goal("b", { sortKey: "b" })] });
    const r = rowOf("a").getBoundingClientRect();
    const x = r.left + 60;
    rowOf("a").querySelector("button")!.dispatchEvent(pointer("pointerdown", x, r.top + 5));
    await sweep(x, r.top + 5, r.top + 400);
    window.dispatchEvent(pointer("pointerup", x, r.top + 400));
    await frame();
    expect(s.run.mock.calls.filter((c) => c[0] === "goal.reorder")).toHaveLength(0);
  });

  it("a rebalance (equal keys) is still one goal.reorder run, carrying the renumbered neighbours", async () => {
    const s = await setup({ goals: [goal("a", { sortKey: "m" }), goal("b", { sortKey: "m" }), goal("c", { sortKey: "m" })] });
    const r = rowOf("a").getBoundingClientRect();
    const x = r.left + 60;
    const y0 = r.top + r.height / 2;
    rowOf("a").querySelector("button")!.dispatchEvent(pointer("pointerdown", x, y0));
    await sweep(x, y0, r.top + 1.9 * r.height);
    window.dispatchEvent(pointer("pointerup", x, r.top + 1.9 * r.height));
    await frame();
    const reorders = s.run.mock.calls.filter((c) => c[0] === "goal.reorder");
    expect(reorders).toHaveLength(1);
    expect((reorders[0]![1] as { changed?: unknown[] }).changed?.length).toBe(2);
  });

  it("the header toggle folds the section (aria-expanded) through sidebar.toggleCollapsed", async () => {
    const s = await setup({ goals: [goal("g", { title: "Read" })] });
    const toggle = s.screen.getByRole("button", { name: "Goals", exact: true });
    await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(toggle);
    expect(s.run).toHaveBeenLastCalledWith("sidebar.toggleCollapsed", { key: "goals" });
  });

  it("collapsed: the rows are not shown, the header and + stay", async () => {
    const s = await setup({ goals: [goal("g", { title: "Read" })], collapsed: true });
    await expect.element(s.screen.getByRole("button", { name: "Goals", exact: true })).toHaveAttribute("aria-expanded", "false");
    expect(target.querySelector("[data-goal-id]")).toBeNull();
    await expect.element(s.screen.getByRole("button", { name: "New goal" })).toBeInTheDocument();
  });

  it("tapping another row's ⋯ with a menu open opens that row's menu", async () => {
    const s = await setup({ goals: [goal("a", { title: "Alpha", sortKey: "a" }), goal("b", { title: "Beta", sortKey: "b" })], pinned: "" });
    const more = (id: string) => rowOf(id).querySelector<HTMLElement>(".more button")!;
    more("a").click();
    await expect.poll(menuItems).toContain("Delete goal");
    more("b").click();
    await expect.poll(() => document.querySelectorAll('[role="menu"]').length).toBe(1);
    await userEvent.click(page.getByRole("menuitem", { name: "Pin to top bar" }));
    expect(s.run).toHaveBeenLastCalledWith("goal.pin", { id: "b" });
  });

  it("while the sidebar is still syncing there is no Add a goal row", async () => {
    const s = await setup({ synced: false });
    expect(s.screen.getByRole("button", { name: "Add a goal" }).query()).toBeNull();
  });

  it("a goal that goes nowhere (target = start) shows 0% and a finite ring", async () => {
    await setup({ goals: [goal("bad", { startValue: 5, targetValue: 5 })], checkins: [goalCheckin("c", "bad", { value: 9 })] });
    expect(rowOf("bad").dataset.progress).toBe("0");
    expect(rowOf("bad").textContent).toContain("0%");
    expect(rowOf("bad").querySelector("circle:last-of-type")!.getAttribute("stroke-dasharray")).not.toContain("NaN");
  });

  it("a drop where the goal already is runs nothing", async () => {
    const s = await setup({ goals: [goal("a", { sortKey: "a" }), goal("b", { sortKey: "b" })] });
    const r = rowOf("a").getBoundingClientRect();
    const x = r.left + 60;
    rowOf("a").querySelector("button")!.dispatchEvent(pointer("pointerdown", x, r.top + 5));
    await sweep(x, r.top + 5, r.top + 20);
    window.dispatchEvent(pointer("pointerup", x, r.top + 20));
    await frame();
    expect(s.run.mock.calls.filter((c) => c[0] === "goal.reorder")).toHaveLength(0);
  });

  it("holds the rows' room while their chunk loads, so nothing below moves when they land", async () => {
    let land!: (m: Awaited<ReturnType<typeof rowsChunk.loadGoalRows>>) => void;
    vi.mocked(rowsChunk.loadedGoalRows).mockReturnValueOnce(undefined);
    vi.mocked(rowsChunk.loadGoalRows).mockReturnValueOnce(new Promise((r) => (land = r)));
    await setup({
      goals: [goal("a", { sortKey: "a" }), goal("b", { sortKey: "b" }), goal("done", { sortKey: "c" })],
      checkins: [goalCheckin("c", "done", { value: 100 })],
    });
    expect(target.querySelectorAll("[data-goal-id]")).toHaveLength(0);
    const held = sectionHeight();
    land(await import("./GoalRows.svelte"));
    await expect.poll(rowIds).toEqual(["a", "b"]);
    expect(sectionHeight()).toBeCloseTo(held, 0);
  });

  it("a failed load of the rows says so; Retry loads them again", async () => {
    vi.mocked(rowsChunk.loadedGoalRows).mockReturnValueOnce(undefined);
    vi.mocked(rowsChunk.loadGoalRows).mockRejectedValueOnce(new Error("offline"));
    const s = await setup({ goals: [goal("g", { title: "Read" })] });
    await userEvent.click(s.screen.getByRole("button", { name: /could not load/ }));
    await expect.poll(rowIds).toEqual(["g"]);
  });
});
