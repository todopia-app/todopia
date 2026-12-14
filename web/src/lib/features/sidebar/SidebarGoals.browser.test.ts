import { describe, expect, it } from "vitest";
import { fakeView } from "../../../../test/commands-fixtures";
import { goal } from "../../../../test/sync-fixtures";
import { many, setup, slot, target, useSidebarHooks } from "../../../../test/sidebar-harness";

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
