import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/fonts.css";
import "../../ui/tokens.css";
import { commandDefs, createCommands, createRegistry } from "../../commands";
import { fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { goal, goalCheckin, task, ts } from "../../../../test/sync-fixtures";
import type { GridItem } from "../../model/calendar";
import { SLOT_END, SLOT_START } from "../../model/ribbon";
import Card from "./Card.svelte";
import { pressSink } from "./press";

// The goal mark on a calendar card (goals spec §6.7): a ring and the target's compact value in the bottom right corner,
// for a task linked to a live goal, when the card is tall enough; a click opens the goal and starts no gesture.

afterEach(() => vi.restoreAllMocks());

const item: GridItem = { id: "t1", task: "t1", startMin: 600, endMin: 660, done: false, wontDo: false };

/** A card of `px` pixels in a day column of 1440 px (one pixel a minute). */
async function setup(o: { px: number; goalId?: string; trashed?: true; width?: number }) {
  const engine = fakeEngine({
    reactive: true,
    tasks: [task("t1", { title: "Write", ...(o.goalId === undefined ? {} : { goalId: o.goalId }) })],
    goals: [goal("g", { title: "Subscribers", targetValue: 50000, ...(o.trashed ? { deletedAt: ts(5), trashBatchId: "x" } : {}) })],
    goalCheckins: [goalCheckin("c", "g", { value: 25000 })],
  });
  const commands = createCommands(fakeContext(engine), createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const screen = await render(Card, {
    props: { engine, commands, item: { ...item, endMin: item.startMin + o.px }, column: 0, columns: 1, dayLabel: "Mon 14 Dec", tabbable: true, hour12: false },
  });
  const day = screen.container as HTMLElement;
  day.style.cssText = `position: relative; width: ${o.width ?? 240}px; height: 1440px; font-family: var(--font-sans); --slot-start: ${SLOT_START}px; --slot-end: ${SLOT_END}px`;
  return { run, screen, engine, mark: () => day.querySelector<HTMLElement>("[data-goal-id]") };
}

const shown = (el: HTMLElement | null) => el !== null && getComputedStyle(el).display !== "none";

describe("Card goal mark", () => {
  it("shows the goal's ring and the target's compact value in the bottom right corner, named for the goal", async () => {
    const s = await setup({ px: 80, goalId: "g" });
    const mark = s.screen.getByRole("button", { name: "Goal: Subscribers" });
    await expect.element(mark).toHaveTextContent("50k");
    const el = s.mark()!;
    expect(el.dataset.progress).toBe("50");
    expect(el.querySelector("svg")).not.toBeNull();
    const card = el.closest(".card")!.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    expect(box.right).toBeGreaterThan(card.left + card.width / 2);
    expect(box.bottom).toBeGreaterThan(card.top + card.height / 2);
    expect(box.bottom).toBeLessThanOrEqual(card.bottom);
  });

  it("is omitted on a card too short to fit it, and on one with no goal, a trashed goal or a missing one", async () => {
    const tall = await setup({ px: 80, goalId: "g" });
    expect(shown(tall.mark())).toBe(true);
    await tall.screen.unmount();
    const short = await setup({ px: 40, goalId: "g" });
    expect(shown(short.mark())).toBe(false);
    await short.screen.unmount();
    for (const o of [{ px: 80 }, { px: 80, goalId: "g", trashed: true as const }, { px: 80, goalId: "nope" }]) {
      const s = await setup(o);
      expect(s.mark()).toBeNull();
      await s.screen.unmount();
    }
  });

  it("never lies over the time line, whatever the card's size", async () => {
    const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    for (const width of [96, 130, 160, 240]) {
      for (const px of [40, 56, 64, 72, 80, 100]) {
        const s = await setup({ px, goalId: "g", width });
        const mark = s.mark()!;
        const time = mark.closest(".card")!.querySelector<HTMLElement>(".time")!;
        if (shown(mark) && getComputedStyle(time).display !== "none") {
          expect(overlaps(mark.getBoundingClientRect(), time.getBoundingClientRect()), `${width} x ${px}`).toBe(false);
        }
        await s.screen.unmount();
      }
    }
  });

  it("is omitted on a narrow card of any height", async () => {
    const s = await setup({ px: 120, goalId: "g", width: 96 });
    expect(shown(s.mark())).toBe(false);
  });

  it("a press on the mark does not sink the card", async () => {
    const s = await setup({ px: 120, goalId: "g" });
    const box = s.screen.container as HTMLElement;
    const stop = pressSink(box) as () => void;
    const card = box.querySelector<HTMLElement>(".card")!;
    s.mark()!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(card.style.getPropertyValue("--sink-x")).toBe("1");
    card.querySelector(".open")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(Number(card.style.getPropertyValue("--sink-x"))).toBeLessThan(1);
    stop();
  });

  it("a click runs goal.open, opens no task, and the control is one no press turns into a gesture", async () => {
    const s = await setup({ px: 80, goalId: "g" });
    const mark = s.screen.getByRole("button", { name: "Goal: Subscribers" });
    expect(mark.element().matches("button[data-no-gesture]")).toBe(true);
    await userEvent.click(mark);
    expect(s.run).toHaveBeenCalledExactlyOnceWith("goal.open", { id: "g" });
  });

  it("follows a new check-in and the goal's trash", async () => {
    const s = await setup({ px: 80, goalId: "g" });
    s.engine.checkins.set("c2", goalCheckin("c2", "g", { date: "2026-12-11", value: 40000 }));
    await expect.poll(() => s.mark()?.dataset.progress).toBe("80");
    s.engine.goalRows.set("g", goal("g", { deletedAt: ts(5), trashBatchId: "x" }));
    await expect.poll(() => s.mark()).toBeNull();
  });
});
