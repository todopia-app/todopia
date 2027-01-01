import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../lib/ui/tokens.css";
import "./app.css";
import { isApplePlatform, loadGoalStep } from "../lib/commands";
import { uuidv7 } from "../lib/core/id";
import { deviceZone, localDay, nowInstant } from "../lib/core/time";
import type * as GoalsModule from "../lib/features/goals";
import { trashGoal } from "../lib/model/goal-edit";
import { createSyncEngine, type SyncEngine } from "../lib/sync";
import { goal } from "../../test/sync-fixtures";
import DemoApp from "./demo/DemoApp.svelte";
import { DEMO_USER_ID, DEMO_WORKSPACE_ID, demoSnapshot } from "./demo/seed";

// The goal page in the calendar's area (goals spec §6.2, §8; rulings R12, R13), through the demo's shell on a local
// engine (no server, no build): the shell loads the `goals` chunk when a goal opens ("Loading…", then a message with
// Retry after a failure, never a blank area); the calendar stays mounted but hidden under the page; `Esc`, the views,
// Today, `g c`, ←, `g d` and "← Calendar" go back to it; zoom and `j` / `k` no longer act on it; a compact editor on a
// calendar card closes when a goal opens; a goal that is no longer live closes its page.

// The chunk's loader, as `app/goal-chunk.ts` (memoised, forgotten after a failure), but a test may hold it.
let loaded: typeof GoalsModule | undefined;
let held = false;
let pending: { promise: Promise<typeof GoalsModule>; resolve(): Promise<void>; reject(): void } | undefined;
const actualGoals = () => vi.importActual<typeof GoalsModule>("../lib/features/goals");
const loadGoals = vi.fn((): Promise<typeof GoalsModule> => {
  // The shell also preloads the chunk when idle: such a load may start in one test and arrive in the next, which holds it.
  if (!held) return actualGoals().then((m) => (held ? m : (loaded = m)));
  if (pending) return pending.promise;
  let resolve!: (m: typeof GoalsModule) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<typeof GoalsModule>((r, j) => ((resolve = r), (reject = j)));
  const p = (pending = {
    promise,
    resolve: async () => resolve((loaded = await actualGoals())),
    reject: () => {
      pending = undefined;
      reject(new Error("offline"));
    },
  });
  return p.promise;
});
vi.mock("./goal-chunk", () => ({ loadGoals: () => loadGoals(), loadedGoals: () => loaded }));

const GOAL_ID = "019ab7a0-0000-7000-8000-0000000060a1";
const apple = isApplePlatform();
let target: HTMLElement;
let engine: SyncEngine | undefined;
let app: Awaited<ReturnType<typeof render>> | undefined;

beforeEach(async () => {
  await page.viewport(1280, 800);
  loaded = undefined;
  held = false;
  pending = undefined;
  loadGoals.mockClear();
  target = document.body.appendChild(document.createElement("div"));
  target.style.cssText = "position: fixed; inset: 0";
});
afterEach(async () => {
  app?.unmount();
  app = undefined;
  await engine?.stop();
  engine = undefined;
  target.remove();
});

async function mountShell() {
  const zone = deviceZone();
  const now = nowInstant();
  const today = localDay(now, zone);
  const snapshot = demoSnapshot({ today, zone, now, userId: DEMO_USER_ID, workspaceId: DEMO_WORKSPACE_ID });
  snapshot.goals.push(goal(GOAL_ID, { workspaceId: DEMO_WORKSPACE_ID, title: "Read 20 books", startDate: today.toString() }));
  engine = createSyncEngine({ workspaceId: DEMO_WORKSPACE_ID, baseUrl: "", local: { snapshot } });
  await engine.start();
  app = await render(DemoApp, { props: { engine }, target });
  await expect.poll(() => calendar()).not.toBeNull();
}

const calendar = () => document.querySelector('[data-surface="calendar"]');
const heading = () => page.getByRole("heading", { name: "Read 20 books" });
const viewLabel = () => page.getByRole("button", { name: /^Calendar view:/ }).element().getAttribute("aria-label");
const firstDate = () => calendar()!.querySelector("[data-date]")?.getAttribute("data-date");
const deleteGoal = () => engine!.mutate([{ ...trashGoal(engine!.goals.get(GOAL_ID)!), clientMutId: uuidv7(), trashBatchId: uuidv7() }]);

async function palette(query: string) {
  await userEvent.keyboard(apple ? "{Meta>}k{/Meta}" : "{Control>}k{/Control}");
  await expect.element(page.getByRole("combobox", { name: "Search or run a command" })).toHaveFocus();
  await userEvent.keyboard(query);
}

/** Opens the goal through `⌘K` → "Open goal: Read 20 books"; `shown: false` leaves the page's arrival to the test. */
async function openGoal(shown = true) {
  await palette("Read 20 books");
  await expect.element(page.getByRole("option", { name: /Open goal: Read 20 books/ })).toBeVisible();
  await userEvent.keyboard("{Enter}");
  if (shown) await expect.element(heading()).toBeVisible();
}

async function expectCalendarBack() {
  await expect.element(heading()).not.toBeInTheDocument();
  expect(calendar()?.closest("[hidden]")).toBeNull();
}

function blur() {
  (document.activeElement as HTMLElement | null)?.blur();
}

describe("the goal page in the shell", () => {
  it("opening a goal hides the calendar (still in the DOM) and shows the page; Esc goes back with the view unchanged", async () => {
    await mountShell();
    const before = viewLabel();
    await openGoal();
    expect(calendar()).not.toBeNull();
    expect(calendar()!.closest("[hidden]")).not.toBeNull();
    blur();
    await userEvent.keyboard("{Escape}");
    await expectCalendarBack();
    expect(viewLabel()).toBe(before);
  });

  it("← Calendar goes back", async () => {
    await mountShell();
    await openGoal();
    await userEvent.click(page.getByRole("button", { name: "← Calendar" }));
    await expectCalendarBack();
  });

  it("d, w, m, t and g c go back to the calendar", async () => {
    await mountShell();
    for (const [key, view] of [
      ["d", "Day"],
      ["w", "Week"],
      ["m", undefined],
      ["t", undefined],
      ["gc", undefined],
    ] as const) {
      await openGoal();
      await userEvent.keyboard(key);
      await expectCalendarBack();
      if (view) expect(viewLabel()).toBe(`Calendar view: ${view}`);
    }
    expect(viewLabel()).toMatch(/^Calendar view: \d+ days$/);
  });

  it("← goes back and moves to the previous period (R12)", async () => {
    await mountShell();
    const before = firstDate();
    await openGoal();
    blur();
    await userEvent.keyboard("{ArrowLeft}");
    await expectCalendarBack();
    await expect.poll(firstDate).not.toBe(before);
  });

  it("g d goes back and asks for the date (R12)", async () => {
    await mountShell();
    await openGoal();
    blur();
    await userEvent.keyboard("gd");
    await expectCalendarBack();
    await expect.element(page.getByRole("dialog", { name: "Go to date" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
  });

  it("zoom is not offered on the page (R12)", async () => {
    await mountShell();
    await openGoal();
    await palette("Zoom in");
    await expect.element(page.getByRole("listbox", { name: "Results" })).toBeInTheDocument();
    expect(page.getByRole("option", { name: /^Zoom in/ }).query()).toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.element(heading()).toBeVisible();
  });

  it("a compact editor on a calendar card closes when a goal opens, and j does not step the hidden calendar (R12)", async () => {
    await mountShell();
    await userEvent.keyboard("t");
    const shown = () => [...calendar()!.querySelectorAll<HTMLElement>(".card[data-task-item]")].find((c) => c.getBoundingClientRect().height > 0);
    await expect.poll(shown).toBeDefined();
    const card = shown()!;
    card.scrollIntoView({ block: "center" });
    await page.elementLocator(card.querySelector("button.open")!).click();
    await expect.poll(() => document.querySelector("[data-popover]")).not.toBeNull();
    await expect.poll(() => card.classList.contains("selected")).toBe(true);
    await openGoal();
    await expect.poll(() => document.querySelector("[data-popover]")).toBeNull();
    blur();
    await userEvent.keyboard("j");
    const selected = [...calendar()!.querySelectorAll(".selected[data-task-item]")];
    expect(selected.every((c) => c === card)).toBe(true);
    await expect.element(heading()).toBeVisible();
  });

  it("l opens Log progress on the page; with focus on its button, Esc closes only the popover, a second Esc the page", async () => {
    await mountShell();
    await openGoal();
    blur();
    await userEvent.keyboard("l");
    const log = page.getByRole("dialog", { name: "Log progress" });
    await expect.element(log).toBeVisible();
    await expect.element(page.getByRole("textbox", { name: "Value" })).toHaveFocus();
    page.getByRole("button", { name: "Log progress" }).element().focus();
    await userEvent.keyboard("{Escape}");
    await expect.element(log).not.toBeInTheDocument();
    await expect.element(heading()).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expectCalendarBack();
  });

  it("deleting the shown goal shows the calendar again (R1)", async () => {
    await mountShell();
    await openGoal();
    deleteGoal();
    await expectCalendarBack();
  });

  it("says Loading… in the calendar's area until the chunk arrives (R13)", async () => {
    held = true;
    await mountShell();
    await openGoal(false);
    await expect.element(page.getByRole("main").getByRole("status")).toHaveTextContent("Loading…");
    expect(calendar()!.closest("[hidden]")).not.toBeNull();
    await pending!.resolve();
    await expect.element(heading()).toBeVisible();
    expect(page.getByRole("main").getByRole("status").query()).toBeNull();
  });

  it("a failed load says so with Retry, which loads it (R13)", async () => {
    held = true;
    await mountShell();
    await openGoal(false);
    await expect.poll(() => pending).toBeDefined();
    pending!.reject();
    await expect.element(page.getByRole("main").getByRole("alert")).toBeVisible();
    expect(page.getByRole("main").getByRole("alert").element().textContent).toContain("Goal could not load.");
    await userEvent.click(page.getByRole("button", { name: "Retry" }));
    await expect.element(page.getByRole("main").getByRole("status")).toHaveTextContent("Loading…");
    await pending!.resolve();
    await expect.element(heading()).toBeVisible();
  });

  it("a goal trashed before its page arrives goes back to the calendar", async () => {
    held = true;
    await mountShell();
    await openGoal(false);
    await expect.element(page.getByRole("main").getByRole("status")).toHaveTextContent("Loading…");
    deleteGoal();
    await pending!.resolve();
    await expectCalendarBack();
  });

  it("on a narrow screen the page takes the calendar's pane", async () => {
    await page.viewport(600, 800);
    await mountShell();
    await openGoal();
    expect(heading().element().closest("[hidden]")).toBeNull();
    expect(calendar()!.closest("[hidden]")).not.toBeNull();
  });
});

describe("the goal dialog in the shell", () => {
  it("⌘K New goal opens the dialog without the page; Add opens the new goal's page", async () => {
    await mountShell();
    await loadGoalStep();
    await palette("New goal");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("dialog", { name: "New goal" })).toBeVisible();
    expect(calendar()!.closest("[hidden]")).toBeNull();
    await userEvent.fill(page.getByRole("textbox", { name: "What do you want to reach?" }), "Run 500 km");
    await userEvent.click(page.getByRole("radio", { name: "Number" }));
    await userEvent.fill(page.getByRole("textbox", { name: "Now" }), "0");
    await userEvent.fill(page.getByRole("textbox", { name: "Target" }), "500");
    await userEvent.click(page.getByRole("button", { name: "Add" }));
    await expect.element(page.getByRole("heading", { name: "Run 500 km" })).toBeVisible();
    expect(page.getByRole("dialog", { name: "New goal" }).query()).toBeNull();
    expect(calendar()!.closest("[hidden]")).not.toBeNull();
  });

  it("Esc closes it and nothing is created", async () => {
    await mountShell();
    const before = engine!.goals.size;
    await palette("New goal");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("dialog", { name: "New goal" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    expect(page.getByRole("dialog", { name: "New goal" }).query()).toBeNull();
    expect(engine!.goals.size).toBe(before);
  });

  it("a chunk that fails to load says so and opens no dialog", async () => {
    held = true;
    await mountShell();
    await palette("New goal");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => pending).toBeDefined();
    pending!.reject();
    await expect.element(page.getByText("The goal dialog could not load.")).toBeVisible();
    expect(page.getByRole("dialog", { name: "New goal" }).query()).toBeNull();
  });
});
