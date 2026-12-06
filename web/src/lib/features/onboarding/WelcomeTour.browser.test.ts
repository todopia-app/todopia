import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import type { Commands } from "../../commands";
import { TOUR_CARDS } from "./cards";
import WelcomeTour from "./WelcomeTour.svelte";

// The welcome tour (onboarding spec §3): the list of every card beside the open one, Next / Skip tour, any card by a
// click or the arrows, and every way of closing it marking the tour done first.

afterEach(() => vi.unstubAllGlobals());

async function setup() {
  await page.viewport(1280, 800);
  const runs: string[] = [];
  const onclose = vi.fn(() => runs.push("close"));
  const commands = {
    run: vi.fn((id: string) => {
      runs.push(id);
      return "ran";
    }),
    available: () => true,
    keyFor: (id: string) => (id === "app.undo" ? "⌘Z" : id === "app.palette" ? "⌘K" : undefined),
  } as unknown as Commands;
  const screen = render(WelcomeTour, { props: { commands, dark: true, onclose } });
  return { runs, onclose, commands, screen };
}

const steps = () => [...document.querySelectorAll<HTMLElement>("[data-tour-step]")];
const current = () => document.querySelector<HTMLElement>('[data-tour-step][aria-current="step"]')!;
const heading = () => document.querySelector<HTMLElement>("[data-tour-card] h3")!;
const button = (name: string) => page.getByRole("button", { name, exact: true });

describe("WelcomeTour", () => {
  it("lists every card and opens on the first", async () => {
    await setup();
    await expect.element(page.getByRole("dialog", { name: "Welcome to todopia" })).toBeVisible();
    expect(steps().map((s) => s.dataset.tourStep)).toEqual(TOUR_CARDS.map((c) => c.id));
    expect(current().dataset.tourStep).toBe("drag");
    expect(heading().textContent).toBe(TOUR_CARDS[0]!.title);
    expect(document.querySelector("[data-tour-card]")!.textContent).toContain(`1 of ${TOUR_CARDS.length}`);
  });

  it("Next walks to the second card and marks the first seen", async () => {
    await setup();
    await button("Next").click();
    expect(current().dataset.tourStep).toBe("lists");
    expect(steps()[0]!.hasAttribute("data-seen")).toBe(true);
    expect(steps()[2]!.hasAttribute("data-seen")).toBe(false);
  });

  it("a click on a card in the list opens it; the arrows move between cards", async () => {
    await setup();
    await userEvent.click(steps()[6]!);
    expect(current().dataset.tourStep).toBe("reminders");
    await userEvent.keyboard("{ArrowRight}");
    expect(current().dataset.tourStep).toBe("covers");
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(current().dataset.tourStep).toBe("details");
  });

  it("the last card's button reads Start planning and closes after marking the tour done", async () => {
    const f = await setup();
    await userEvent.click(steps().at(-1)!);
    expect(page.getByRole("button", { name: "Next" }).query()).toBeNull();
    await button("Start planning").click();
    expect(f.runs).toEqual(["onboarding.done", "close"]);
  });

  it("Skip tour marks the tour done and closes, from any card", async () => {
    const f = await setup();
    await button("Next").click();
    await button("Skip tour").click();
    expect(f.runs).toEqual(["onboarding.done", "close"]);
  });

  it("Esc closes as Skip tour does", async () => {
    const f = await setup();
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    expect(f.runs).toEqual(["onboarding.done", "close"]);
  });

  it("a CTA marks the tour done before it runs its command", async () => {
    const f = await setup();
    await userEvent.click(steps().find((s) => s.dataset.tourStep === "import")!);
    await button("Import from TickTick").click();
    expect(f.runs).toEqual(["onboarding.done", "close", "import.open"]);
  });

  it("the Android card says Coming soon and links nowhere while there is no store URL", async () => {
    await setup();
    await userEvent.click(steps().find((s) => s.dataset.tourStep === "android")!);
    const card = document.querySelector<HTMLElement>("[data-tour-card]")!;
    expect(card.textContent).toContain("Coming soon");
    expect(card.querySelector("a")).toBeNull();
  });

  it("badges covers, themes and weather as PRO in the list, and shows no trial line", async () => {
    await setup();
    const pro = steps().filter((s) => s.querySelector("[data-pro]")).map((s) => s.dataset.tourStep);
    expect(pro).toEqual(["covers", "themes", "weather"]);
    expect(document.body.textContent).not.toContain("14-day");
  });

  it("shows a card's key from the command (⌘Z on Undo anything)", async () => {
    await setup();
    await userEvent.click(steps().find((s) => s.dataset.tourStep === "undo")!);
    expect(document.querySelector("[data-tour-card] kbd")!.textContent).toBe("⌘Z");
  });

  it("plays the open card's loop in the scheme on screen, the poster under reduced motion", async () => {
    await setup();
    const video = document.querySelector<HTMLVideoElement>("[data-tour-card] video")!;
    expect(video.getAttribute("src")).toBe("/landing/step-drag-dark.mp4");
    expect(video.muted).toBe(true);
    expect(video.loop).toBe(true);
    document.body.replaceChildren();
    vi.stubGlobal(
      "matchMedia",
      (q: string) => ({ matches: q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
    );
    await setup();
    expect(document.querySelector("[data-tour-card] video")).toBeNull();
    expect(document.querySelector<HTMLImageElement>("[data-tour-card] img")!.getAttribute("src")).toBe("/landing/step-drag-dark.webp");
  });
});
