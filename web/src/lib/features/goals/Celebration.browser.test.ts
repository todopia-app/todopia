import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../ui/tokens.css";
import { CompletionSound } from "../../core/pb/todopia/sync/v1/entities_pb";
import { mountGoalPage, reducedMotion } from "../../../../test/goal-page-harness";

// The celebration (goals spec §6.5) follows the user's settings: reduced motion → no travel, no confetti, the card
// only; `celebrations_off` → the card without confetti or hop; `mascot_off` → a dot in the goal's colour instead of the
// theme's icon (on the road too); the completion sound Off → no sound. A click closes it.

afterEach(() => vi.restoreAllMocks());

const card = () => page.getByRole("status", { name: "Celebration" });
const marker = () => document.querySelector("[data-marker]")!;

async function pass25k(openLog: () => void) {
  openLog();
  await userEvent.fill(page.getByRole("textbox", { name: "Value" }), "25100");
  await userEvent.keyboard("{Enter}");
}

describe("the celebration", () => {
  it("in full: the theme's icon hops, confetti flies, the fanfare plays once", async () => {
    reducedMotion(false);
    const { openLog, fanfare } = await mountGoalPage();
    await pass25k(openLog);
    // After the marker's travel (1.1 s of animation frames, then 0.25 s): a loaded CI runner stretches the frames, so the
    // wait is generous (a red `main` on 2026-12-16 at 3 s); the card stays up 3.2 s once shown, so the poll still sees it.
    await expect.element(card(), { timeout: 10_000 }).toBeVisible();
    const el = card().element();
    expect(el.querySelector("img")!.getAttribute("src")).toMatch(/^\/app-icons\/plastic-default-64\.png$/);
    expect(el.querySelector("img")!.hasAttribute("data-hop")).toBe(true);
    expect(document.querySelectorAll("[data-confetti] > *").length).toBeGreaterThan(0);
    expect(fanfare).toHaveBeenCalledTimes(1);
  });

  it("reduced motion: no travel, no confetti, no hop, the card only", async () => {
    reducedMotion(true);
    const { openLog } = await mountGoalPage();
    await pass25k(openLog);
    // No travel: the marker is at the new value at once, and the card is up right away.
    await expect.poll(() => marker().getAttribute("data-value"), { timeout: 200 }).toBe("25100");
    await expect.element(card(), { timeout: 200 }).toBeVisible();
    expect(document.querySelector("[data-confetti]")).toBeNull();
    expect(card().element().querySelector("[data-hop]")).toBeNull();
  });

  it("celebrations off: the card without confetti or hop", async () => {
    reducedMotion(true);
    const { openLog } = await mountGoalPage({ settings: { celebrationsOff: true } });
    await pass25k(openLog);
    await expect.element(card()).toBeVisible();
    expect(document.querySelector("[data-confetti]")).toBeNull();
    expect(card().element().querySelector("[data-hop]")).toBeNull();
  });

  it("mascot off: a dot in the goal's colour, on the road and on the card, no icon", async () => {
    reducedMotion(true);
    const { openLog } = await mountGoalPage({ settings: { mascotOff: true } });
    await expect.poll(() => marker().querySelector("[data-mascot]")?.getAttribute("data-mascot")).toBe("dot");
    expect(marker().querySelector("image")).toBeNull();
    await pass25k(openLog);
    await expect.element(card()).toBeVisible();
    expect(card().element().querySelector("img")).toBeNull();
    expect(card().element().querySelector('[data-mascot="dot"]')).not.toBeNull();
  });

  it("the road's mascot is the theme's icon while the mascot is on", async () => {
    await mountGoalPage();
    await expect.poll(() => marker().querySelector("[data-mascot]")?.getAttribute("data-mascot")).toBe("icon");
    expect(marker().querySelector("image")!.getAttribute("href")).toBe("/app-icons/plastic-default-64.png");
  });

  it("the completion sound Off plays no fanfare", async () => {
    reducedMotion(true);
    const { openLog, fanfare } = await mountGoalPage({ settings: { completionSound: CompletionSound.OFF } });
    await pass25k(openLog);
    await expect.element(card()).toBeVisible();
    expect(fanfare).not.toHaveBeenCalled();
  });

  it("with motion a click lets it leave: input passes through at once, then it is gone", async () => {
    reducedMotion(false);
    const { openLog } = await mountGoalPage();
    await pass25k(openLog);
    await expect.element(card(), { timeout: 10_000 }).toBeVisible();
    const el = card().element() as HTMLElement;
    el.click();
    await expect.poll(() => getComputedStyle(el).pointerEvents).toBe("none");
    await expect.element(card()).not.toBeInTheDocument();
  });

  it("a click closes it", async () => {
    reducedMotion(true);
    const { openLog } = await mountGoalPage();
    await pass25k(openLog);
    await expect.element(card()).toBeVisible();
    await userEvent.click(card());
    await expect.element(card()).not.toBeInTheDocument();
  });
});
