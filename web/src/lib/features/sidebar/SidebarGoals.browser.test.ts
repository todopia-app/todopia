import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { fakeView } from "../../../../test/commands-fixtures";
import { goal, goalCheckin } from "../../../../test/sync-fixtures";
import { many, setup, slot, target, todo, useSidebarHooks } from "../../../../test/sidebar-harness";

useSidebarHooks();

// The Goals section's place in the sidebar (goals spec §6.1): above the tree, outside its scroller, in the Lists mode only.

const goals = () => [goal("g1", { title: "Read 20 books" })];
const section = () => target.querySelector<HTMLElement>("section.goals");

describe("Sidebar, the Goals section", () => {
  it("sits between the search field and the tree's scroller, in the List, Tag and Priority groupings", async () => {
    for (const groupBy of ["list", "tag", "priority"] as const) {
      const s = await setup([], { goals: goals(), view: fakeView({ reactive: true, groupBy }) });
      const el = section()!;
      expect(el).not.toBeNull();
      expect(el.contains(s.scroller())).toBe(false);
      expect(el.compareDocumentPosition(s.scroller()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(s.field.element().closest(".field")!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      s.screen.unmount();
    }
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

  it("leaves the tree's windowing as it was: rows still start at the scroller's top", async () => {
    const s = await setup(many(), { goals: goals() });
    expect(slot("l:inbox")!.style.top).toBe("0px");
    const el = s.scroller();
    el.scrollTop = 3400;
    el.dispatchEvent(new Event("scroll"));
    await new Promise((r) => requestAnimationFrame(r));
    expect(target.querySelector<HTMLElement>('[data-key="t:t099"]')?.style.top).toBe("3400px");
  });

  it("goes while a search shows its results", async () => {
    const s = await setup([], { goals: goals() });
    expect(section()).not.toBeNull();
    s.field.element().focus();
    const { userEvent } = await import("vitest/browser");
    await userEvent.fill(s.field, "x");
    await expect.poll(section).toBeNull();
  });
});
