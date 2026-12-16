import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { fakeView } from "../../../../test/commands-fixtures";
import { goal, goalCheckin } from "../../../../test/sync-fixtures";
import { frame, many, pointer, setup, slot, sweep, target, titleOf, todo, useSidebarHooks } from "../../../../test/sidebar-harness";

useSidebarHooks();

// The Goals section's place in the sidebar (goals spec §6.1): at the top of the tree's scroller, above the rows, so it
// scrolls away with them (owner 2026-12-15: pinned above the tree, it hid the rows passing under it); Lists mode only.

const goals = () => [goal("g1", { title: "Read 20 books" })];
const section = () => target.querySelector<HTMLElement>("section.goals");

describe("Sidebar, the Goals section", () => {
  it("sits at the top of the tree's scroller, before the rows, in the List, Tag and Priority groupings", async () => {
    for (const groupBy of ["list", "tag", "priority"] as const) {
      const s = await setup([todo("t1", "w", "a")], { goals: goals(), view: fakeView({ reactive: true, groupBy }) });
      const el = section()!;
      expect(el).not.toBeNull();
      expect(s.scroller().contains(el)).toBe(true);
      const first = s.scroller().querySelector<HTMLElement>(":scope > .rows > .slot")!;
      expect(el.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(el.getBoundingClientRect().bottom).toBeLessThanOrEqual(first.getBoundingClientRect().top);
      s.screen.unmount();
    }
  });

  it("scrolls away with the tree", async () => {
    const s = await setup(many(), { goals: goals() });
    const el = s.scroller();
    const top = el.getBoundingClientRect().top;
    const headBottom = el.querySelector<HTMLElement>(":scope > .head-box")!.getBoundingClientRect().bottom;
    expect(section()!.getBoundingClientRect().top).toBeCloseTo(headBottom, 0);
    el.scrollTop = s.rowsTop();
    el.dispatchEvent(new Event("scroll"));
    await frame();
    expect(section()!.getBoundingClientRect().bottom).toBeLessThanOrEqual(top + 1);
    expect(slot("l:inbox")!.getBoundingClientRect().top).toBeCloseTo(top, 0);
  });

  it("takes no drop: a row dragged over it lands nowhere", async () => {
    // A Work task: were the goals read as the rows, the pointer would be over the Inbox's row, a move.
    const s = await setup([todo("w1", "w", "a"), todo("w2", "w", "b")], { goals: goals() });
    const head = section()!.querySelector(".head")!.getBoundingClientRect();
    const at = head.top + head.height / 2;
    const r = slot("t:w2")!.getBoundingClientRect();
    const x = r.left + 40;
    titleOf("t:w2").dispatchEvent(pointer("pointerdown", x, r.top + 5));
    await sweep(x, r.top + 5, at);
    expect(slot("t:w2")!.classList.contains("dragged")).toBe(true);
    expect(target.querySelector(".line, .inside")).toBeNull();
    s.run.mockClear();
    window.dispatchEvent(pointer("pointerup", x, at));
    await frame();
    expect(s.run).not.toHaveBeenCalled();
  });

  it("lines up with the tree; its header is a row's pill; a goal nests as a list's task does, Reached as a subgroup", async () => {
    const s = await setup([todo("t1", "w", "a")], {
      goals: [goal("g1", { title: "Read 20 books", sortKey: "a" }), goal("g2", { title: "Finished", sortKey: "b" })],
      goalCheckins: [goalCheckin("c", "g2", { value: 100 })],
    });
    await userEvent.click(s.screen.getByRole("button", { name: /Reached/ }));
    const el = section()!;
    await expect.poll(() => el.querySelector(".reached .goal-ring")).not.toBeNull();
    const box = (e: Element | null) => e!.getBoundingClientRect();
    const mid = (e: Element | null) => (box(e).left + box(e).right) / 2;
    const textStart = (e: Element | null) => box(e).left + parseFloat(getComputedStyle(e!).paddingLeft);
    const work = slot("l:w")!.querySelector(".row")!;
    // The header: the list row's pill, its chevron in the tree's chevron column.
    expect(box(el.querySelector(".head")).left).toBeCloseTo(box(work).left, 0);
    expect(box(el.querySelector(".head")).right).toBeCloseTo(box(work).right, 0);
    expect(mid(el.querySelector(".head svg"))).toBeCloseTo(mid(work.querySelector(".chevron svg")), 0);
    // An open goal is the section's child, as a task is its list's: its pill starts inset from the header's, its ring in
    // the checkbox column.
    const open = el.querySelector('.rows [data-goal-id="g1"]')!;
    const child = slot("t:t1")!.querySelector(".row")!;
    expect(box(open).left).toBeGreaterThan(box(el.querySelector(".head")).left);
    expect(Math.abs(mid(open.querySelector(".goal-ring")) - mid(child.querySelector('input[type="checkbox"]')))).toBeLessThanOrEqual(2);
    // Reached: its chevron in the rings' column, its label at the titles; a reached goal's ring starts under the label.
    const fold = el.querySelector(".fold")!;
    expect(mid(fold.querySelector("svg"))).toBeCloseTo(mid(open.querySelector(".goal-ring")), 0);
    expect(textStart(fold.querySelector(".label"))).toBeCloseTo(textStart(open.querySelector(".title")), 0);
    expect(box(el.querySelector(".reached .goal-ring")).left).toBeCloseTo(textStart(fold.querySelector(".label")), 0);
    // Nested pills start inset, as the tree's do: Reached's after the open goal's, a reached goal's after Reached's.
    expect(box(fold).left).toBeGreaterThan(box(open).left);
    expect(box(el.querySelector(".reached .row")).left).toBeGreaterThan(box(fold).left);
  });

  it("is not in the Backlog mode", async () => {
    await setup([], { goals: goals(), mode: "backlog" });
    expect(section()).toBeNull();
  });

  it("offsets the tree's windowing by its height: the window follows the rows below it", async () => {
    const s = await setup(many(), { goals: goals() });
    expect(slot("l:inbox")!.style.top).toBe("0px");
    const el = s.scroller();
    el.scrollTop = s.rowsTop() + 34 * 250;
    el.dispatchEvent(new Event("scroll"));
    await frame();
    // Row 250 (task 249) is at the scroller's top, mounted; the rows far above it are not.
    expect(slot("t:t249")!.getBoundingClientRect().top).toBeCloseTo(el.getBoundingClientRect().top, 0);
    expect(slot("t:t100")).toBeNull();
  });

  it("hides with the tree while a search shows its results", async () => {
    const s = await setup([], { goals: goals() });
    expect(section()!.checkVisibility()).toBe(true);
    s.field.element().focus();
    await userEvent.fill(s.field, "x");
    await expect.poll(() => section()!.checkVisibility()).toBe(false);
  });
});
