import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../ui/tokens.css";
import { EntityKind, Op } from "../../core/pb/todopia/sync/v1/entities_pb";
import { manualFrames, mountGoalPage, reducedMotion, openHistory } from "../../../../test/goal-page-harness";

// Log progress (goals spec §6.3, §6.5; Review Focus 4): the popover under the button, prefilled with the current value
// and selected, its live hint; Enter logs today's value through `goal.log`, the mascot travels to it, the passed
// milestone pops and the celebration follows, then closes by itself. A lower value celebrates nothing and un-passes the
// milestone; a log past the target celebrates the goal only.

afterEach(() => vi.restoreAllMocks());

const field = () => page.getByRole("textbox", { name: "Value" });
const marker = () => document.querySelector("[data-marker]")!;
const passed = (value: number) => document.querySelector(`[data-stop="${value}"]`)!.hasAttribute("data-passed");
const card = () => page.getByRole("status", { name: "Celebration" });

async function log(value: string) {
  await userEvent.fill(field(), value);
  await userEvent.keyboard("{Enter}");
}

describe("Log progress", () => {
  it("opens under its button with the current value selected", async () => {
    const { openLog } = await mountGoalPage();
    openLog();
    await expect.element(page.getByRole("dialog", { name: "Log progress" })).toBeVisible();
    await expect.element(page.getByText("50,000 YouTube subscribers — now")).toBeVisible();
    await expect.element(field()).toHaveFocus();
    await expect.element(field()).toHaveValue("23400");
    const input = field().element() as HTMLInputElement;
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 5]);
  });

  it("hints the change and the next stop as the value is typed", async () => {
    const { openLog } = await mountGoalPage();
    openLog();
    await userEvent.fill(field(), "23500");
    await expect.element(page.getByText("+100 since Dec 8 · 1,500 to 25k")).toBeVisible();
    await userEvent.fill(field(), "25100");
    await expect.element(page.getByText("passes 25k!")).toBeVisible();
  });

  it("Enter logs today's value: the mascot travels there, 25k is passed, the celebration comes and goes by itself", async () => {
    const { openLog, engine } = await mountGoalPage();
    openLog();
    await log("25100");
    await expect.element(page.getByRole("dialog", { name: "Log progress" })).not.toBeInTheDocument();
    const [m] = engine.calls.at(-1)!;
    expect(m).toMatchObject({ entity: EntityKind.GOAL_CHECKIN, op: Op.CREATE });
    expect(m!.patch.case === "goalCheckin" && [m!.patch.value.date, m!.patch.value.value]).toEqual(["2026-12-13", 25100]);
    await expect.poll(() => marker().getAttribute("data-value"), { timeout: 3000 }).toBe("25100");
    expect(Number(marker().getAttribute("data-progress"))).toBeCloseTo((25100 - 1200) / 48800, 3);
    expect(passed(25000)).toBe(true);
    await expect.element(card(), { timeout: 3000 }).toBeVisible();
    expect(card().element().textContent).toContain("Milestone reached");
    expect(card().element().textContent).toContain("25,000");
    await expect.element(card(), { timeout: 5000 }).not.toBeInTheDocument();
  });

  it("a lower value celebrates nothing and un-passes the milestone (Review Focus 4)", async () => {
    reducedMotion(true);
    const { openLog } = await mountGoalPage();
    openLog();
    await log("25100");
    await expect.element(card()).toBeVisible();
    await userEvent.click(card());
    await expect.element(card()).not.toBeInTheDocument();
    openLog();
    await log("23000");
    await expect.poll(() => marker().getAttribute("data-value")).toBe("23000");
    expect(passed(25000)).toBe(false);
    expect(passed(10000)).toBe(true);
    // Under reduced motion a celebration would be up in the same flush as the marker: none is.
    expect(card().query()).toBeNull();
  });

  it("a lower value logged under an open card closes it", async () => {
    reducedMotion(true);
    const { openLog } = await mountGoalPage();
    openLog();
    await log("25100");
    await expect.element(card()).toBeVisible();
    openLog();
    // Typed over the selected value, so nothing presses the card (a press would close it by itself).
    await expect.element(field()).toHaveFocus();
    await userEvent.keyboard("23000{Enter}");
    await expect.poll(() => marker().getAttribute("data-value")).toBe("23000");
    expect(card().query()).toBeNull();
  });

  it("a log during a travel starts from where the marker is", async () => {
    reducedMotion(false);
    const frames = manualFrames();
    const { openLog } = await mountGoalPage();
    openLog();
    await log("24000");
    frames.advance(550); // half way, ease-out: 23,400 + 600 × 0.875 = 23,925
    await expect.poll(() => Number(marker().getAttribute("data-value"))).toBeCloseTo(23925, 0);
    openLog();
    await log("23000");
    // No jump: the marker is still where the first travel left it, then moves on from there.
    expect(Number(marker().getAttribute("data-value"))).toBeCloseTo(23925, 0);
    frames.advance(1);
    await expect.poll(() => Number(marker().getAttribute("data-value"))).toBeLessThan(23925);
    expect(Number(marker().getAttribute("data-value"))).toBeGreaterThan(23900);
    frames.advance(1100);
    await expect.poll(() => marker().getAttribute("data-value")).toBe("23000");
  });

  it("past several milestones and the target, only the goal is celebrated", async () => {
    reducedMotion(true);
    const { openLog } = await mountGoalPage();
    openLog();
    await log("51000");
    await expect.element(card()).toBeVisible();
    expect(card().element().textContent).toContain("Goal reached");
    expect(card().element().textContent).toContain("50,000 YouTube subscribers");
    expect(card().element().textContent).not.toContain("Milestone reached");
    expect(page.getByRole("status", { name: "Celebration" }).all()).toHaveLength(1);
    expect([5000, 10000, 25000, 50000].every(passed)).toBe(true);
  });

  it("Cancel and Esc close it without logging", async () => {
    const { openLog, engine } = await mountGoalPage();
    openLog();
    await userEvent.fill(field(), "99999");
    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    await expect.element(page.getByRole("dialog", { name: "Log progress" })).not.toBeInTheDocument();
    openLog();
    await expect.element(field()).toHaveValue("23400");
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog", { name: "Log progress" })).not.toBeInTheDocument();
    expect(engine.calls).toHaveLength(0);
  });

  it("a refused log (no access: the paywall) keeps the popover open with the typed value", async () => {
    const { openLog, engine } = await mountGoalPage({ canEdit: false });
    openLog();
    await log("25100");
    expect(engine.calls).toHaveLength(0);
    await expect.element(page.getByRole("dialog", { name: "Log progress" })).toBeVisible();
    await expect.element(field()).toHaveValue("25100");
  });

  it("a refused edit of a check-in keeps its popover open with the typed value", async () => {
    const { engine } = await mountGoalPage({ canEdit: false });
    await openHistory();
    await userEvent.click(page.getByRole("button", { name: "Check-in Nov 15: 21,700" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Edit" }));
    await log("21900");
    expect(engine.calls).toHaveLength(0);
    await expect.element(field()).toHaveValue("21900");
  });

  it("Save is off while the field holds no number", async () => {
    const { openLog, engine } = await mountGoalPage();
    openLog();
    await userEvent.fill(field(), "abc");
    await expect.element(page.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.keyboard("{Enter}");
    expect(engine.calls).toHaveLength(0);
  });
});
