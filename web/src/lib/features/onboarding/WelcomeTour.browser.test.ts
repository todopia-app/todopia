import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import type { Commands } from "../../commands";
import { TOUR_SCENES } from "./scenes";
import WelcomeTour from "./WelcomeTour.svelte";

// The welcome tour (onboarding spec §3): tabs over the live demo playing one scene after another, and every way of closing it
// marking the tour done first. The frames hold no app here: the test speaks for them, as `src/app/demo/scenes` does.

afterEach(() => vi.unstubAllGlobals());

async function setup({ width = 1280, available = () => true, theme = "dark" }: { width?: number; available?: (id: string) => boolean; theme?: string } = {}) {
  await page.viewport(width, 800);
  const runs: string[] = [];
  const onclose = vi.fn(() => runs.push("close"));
  const commands = { run: vi.fn((id: string) => (runs.push(id), "ran")), available } as unknown as Commands;
  render(WelcomeTour, { props: { commands, theme, onclose } });
  await expect.element(page.getByRole("dialog", { name: "Welcome to todopia" })).toBeVisible();
  return { runs };
}

const tabs = () => [...document.querySelectorAll<HTMLElement>("[data-tour-tab]")];
const current = () => document.querySelector<HTMLElement>('[data-tour-tab][aria-selected="true"]')!.dataset.tourTab;
const frame = (id: string) => document.querySelector<HTMLIFrameElement>(`[data-tour-frame="${id}"]`);
const onStage = () => document.querySelector<HTMLIFrameElement>("[data-tour-frame].on")?.dataset.tourFrame;
const playing = () => document.querySelector(".tour.playing") !== null;
const button = (name: string) => page.getByRole("button", { name, exact: true });
const step = () => document.querySelector(".steps .now")!.textContent!.trim();

/** What the scene `id` tells the page. */
function say(id: string, data: object) {
  window.dispatchEvent(new MessageEvent("message", { data: { scene: id, ...data }, origin: location.origin, source: frame(id)!.contentWindow }));
}
/** The light filling the open tab has reached its end. */
const filled = () => document.querySelector('[data-tour-tab][aria-selected="true"]')!.dispatchEvent(new AnimationEvent("animationend", { bubbles: true }));

describe("WelcomeTour", () => {
  it("opens on Plan with every scene in a tab, and plays it once its frame is ready", async () => {
    await setup();
    expect(tabs().map((t) => t.dataset.tourTab)).toEqual(TOUR_SCENES.map((s) => s.id));
    expect(current()).toBe("plan");
    expect(onStage()).toBeUndefined();
    say("plan", { ready: true });
    await expect.poll(onStage).toBe("plan");
    await expect.poll(playing).toBe(true);
    say("plan", { step: 1 });
    await expect.poll(step).toBe(TOUR_SCENES[0]!.steps[1]);
  });

  it("plays in the theme on screen, and is only to be watched: no press reaches the demo", async () => {
    await setup({ theme: "paper" });
    expect(frame("plan")!.getAttribute("src")).toMatch(/^\/app\/demo#scene=plan&theme=paper&/);
    expect(getComputedStyle(frame("plan")!).pointerEvents).toBe("none");
    expect(frame("plan")!.tabIndex).toBe(-1);
  });

  it("goes on by itself once the scene and its light are both over", async () => {
    await setup();
    say("plan", { ready: true });
    await expect.poll(playing).toBe(true);
    say("plan", { closing: true });
    await expect.poll(() => frame("goals")).not.toBeNull();
    say("goals", { ready: true });
    say("plan", { done: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(onStage()).toBe("plan");
    filled();
    await expect.poll(onStage).toBe("goals");
    expect(current()).toBe("goals");
  });

  it("the camera moves the frame while its document is empty (it is still loading)", async () => {
    await setup();
    say("plan", { ready: true });
    await expect.poll(onStage).toBe("plan");
    const el = frame("plan")!;
    el.contentDocument!.documentElement.remove();
    const before = el.style.transform;
    say("plan", { zoom: { x: 600, y: 375, k: 2, w: 300 } });
    expect(el.style.transform).not.toBe(before);
  });

  it("a picked tab plays at once; the arrows walk the row, round its ends", async () => {
    await setup();
    say("plan", { ready: true });
    await userEvent.click(tabs().find((t) => t.dataset.tourTab === "weather")!);
    expect(current()).toBe("weather");
    say("weather", { ready: true });
    await expect.poll(onStage).toBe("weather");
    await userEvent.keyboard("{ArrowRight}");
    expect(current()).toBe("tasks");
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}");
    expect(current()).toBe(TOUR_SCENES.at(-1)!.id);
  });

  it("the focus starts on the open tab, not on a button that closes the tour", async () => {
    await setup();
    await expect.poll(() => (document.activeElement as HTMLElement).dataset.tourTab).toBe("plan");
  });

  it.each([
    ["Start planning", () => button("Start planning").click()],
    ["the ×", () => button("Close").click()],
    ["Esc", () => userEvent.keyboard("{Escape}")],
  ])("%s marks the tour done and closes", async (_, close) => {
    const f = await setup();
    await close();
    expect(f.runs).toEqual(["onboarding.done", "close"]);
  });

  it("Esc pressed while a scene holds the focus closes it too", async () => {
    const f = await setup();
    say("plan", { ready: true });
    await expect.poll(playing).toBe(true);
    say("plan", { key: "Escape" });
    expect(f.runs).toEqual(["onboarding.done", "close"]);
  });

  it("a scene's button marks the tour done before it runs its command", async () => {
    const f = await setup();
    expect(button("Import from TickTick").query()).toBeNull();
    await userEvent.click(tabs().find((t) => t.dataset.tourTab === "ticktick")!);
    await button("Import from TickTick").click();
    expect(f.runs).toEqual(["onboarding.done", "close", "import.open"]);
  });

  it("offers no button for what this server has not", async () => {
    await setup({ available: (id) => id !== "calendars.connect" });
    await userEvent.click(tabs().find((t) => t.dataset.tourTab === "google")!);
    expect(button("Connect Google Calendar").query()).toBeNull();
  });

  it("a phone has no keyboard scene and fits its screen; a window that grows gets it back", async () => {
    await setup({ width: 375 });
    expect(tabs().map((t) => t.dataset.tourTab)).not.toContain("shortcuts");
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(375);
    expect(document.querySelector("footer")!.getBoundingClientRect().bottom).toBeLessThanOrEqual(800);
    await page.viewport(1280, 800);
    await expect.poll(() => tabs().map((t) => t.dataset.tourTab)).toContain("shortcuts");
    await userEvent.click(tabs().find((t) => t.dataset.tourTab === "shortcuts")!);
    await page.viewport(375, 800);
    await expect.poll(current).toBe("plan");
  });

  it("reduced motion: the scene stands still and every step is shown", async () => {
    const real = window.matchMedia.bind(window);
    vi.stubGlobal("matchMedia", (q: string) => (q.includes("reduced-motion") ? ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList) : real(q)));
    await setup();
    say("plan", { ready: true });
    await expect.poll(onStage).toBe("plan");
    await new Promise((r) => setTimeout(r, 200));
    expect(playing()).toBe(false);
    expect(document.querySelector(".steps.calm")).not.toBeNull();
  });
});
