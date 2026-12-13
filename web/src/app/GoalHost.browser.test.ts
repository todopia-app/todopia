import { create } from "@bufbuild/protobuf";
import { TimestampSchema } from "@bufbuild/protobuf/wkt";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../lib/ui/tokens.css";
import "./app.css";
import { ListKind } from "../lib/core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry, isApplePlatform } from "../lib/commands";
import { deviceZone, isoOfEpochDay, localDay, nowInstant, wallClock } from "../lib/core/time";
import type * as GoalsModule from "../lib/features/goals";
import { uuidv7 } from "../lib/core/id";
import { trashGoal } from "../lib/model/goal";
import { createSyncEngine, type SyncEngine } from "../lib/sync";
import { fakeContext, fakeEngine } from "../../test/commands-fixtures";
import GoalPageProbe from "../../test/GoalPageProbe.svelte";
import { goal, list } from "../../test/sync-fixtures";
import DemoApp from "./demo/DemoApp.svelte";
import { DEMO_USER_ID, DEMO_WORKSPACE_ID, demoSnapshot } from "./demo/seed";

// The goal page in the calendar's area (goals spec §6.2, §8). The host renders the page from the lazy `goals` chunk:
// "Loading…" while it is pending, the page once it resolves (in the mount's flush when it is already loaded), a
// message when the load fails; it closes the page itself when its goal is no longer live (R1), and hands a
// `ui.logProgress` request to the page's opener. In the shell (the demo's, on a local engine): the calendar stays
// mounted but hidden under the page, and `Esc`, `d`, `t` and `g c` go back to it.

let resolveLoad!: (m: typeof GoalsModule) => void;
let rejectLoad!: (e: Error) => void;
let loadedModule: typeof GoalsModule | undefined;
const pending = () =>
  new Promise<typeof GoalsModule>((r, j) => {
    resolveLoad = (m) => r((loadedModule = m));
    rejectLoad = j;
  });
const loadGoals = vi.fn(pending);

vi.mock("./goal-chunk", () => ({ loadGoals: () => loadGoals(), loadedGoals: () => loadedModule }));

import GoalHost from "./GoalHost.svelte";

const actualGoals = () => vi.importActual<typeof GoalsModule>("../lib/features/goals");
const probeModule = { GoalPage: GoalPageProbe } as unknown as typeof GoalsModule;
const todayIso = () => isoOfEpochDay(wallClock(Date.now(), deviceZone()).day);

let target: HTMLElement;

beforeEach(async () => {
  await page.viewport(1280, 800);
  loadedModule = undefined;
  loadGoals.mockReset();
  loadGoals.mockImplementation(pending);
  target = document.body.appendChild(document.createElement("div"));
  target.style.cssText = "display: flex; height: 600px";
});
afterEach(() => target.remove());

describe("GoalHost", () => {
  async function setup(props: { goalId?: string; logAsk?: { goalId: string } } = {}) {
    const engine = fakeEngine({
      reactive: true,
      lists: [list("inbox", { kind: ListKind.INBOX, name: "Inbox" })],
      goals: [goal("g1", { title: "Read 20 books" }), goal("g2", { title: "Run" }), goal("gt", { title: "Gone", deletedAt: create(TimestampSchema, { seconds: 5n }) })],
    });
    const ctx = fakeContext(engine, { inboxId: () => "inbox" });
    const commands = createCommands(ctx, createRegistry(commandDefs));
    const onclose = vi.fn();
    const screen = await render(GoalHost, { props: { engine, commands, goalId: props.goalId ?? "g1", logAsk: props.logAsk, onclose }, target });
    return { commands, ui: ctx.ui, screen, onclose };
  }

  it("shows Loading… while the chunk is pending, then the page with its goal's title", async () => {
    const { screen } = await setup();
    await expect.element(page.getByRole("status")).toHaveTextContent("Loading…");
    resolveLoad(await actualGoals());
    await expect.element(page.getByRole("heading", { name: "Read 20 books" })).toBeVisible();
    expect(screen.container.textContent).not.toContain("Loading…");
  });

  it("renders the page in the mount's flush when the chunk is already loaded", async () => {
    loadedModule = await actualGoals();
    const { screen } = await setup();
    expect(screen.container.querySelector("h1")?.textContent).toBe("Read 20 books");
    expect(loadGoals).not.toHaveBeenCalled();
  });

  it("the page's ← Calendar runs goal.close", async () => {
    loadedModule = await actualGoals();
    const { ui } = await setup();
    ui.openGoal("g1");
    await userEvent.click(page.getByRole("button", { name: "Back to calendar" }));
    expect(ui.closeGoal).toHaveBeenCalledOnce();
  });

  it("gives the page its goal and today, as an ISO date", async () => {
    loadedModule = probeModule;
    await setup({ goalId: "g2" });
    const probe = page.getByRole("region", { name: "Goal probe" });
    await expect.element(probe).toHaveAttribute("data-goal", "g2");
    await expect.element(probe).toHaveAttribute("data-today", todayIso());
  });

  it("shows a message when the load fails, and the next mount retries", async () => {
    const first = await setup();
    await expect.poll(() => loadGoals.mock.calls.length).toBe(1);
    rejectLoad(new Error("offline"));
    await expect.element(page.getByRole("alert")).toHaveTextContent("Goal could not load.");
    first.screen.unmount();
    await setup();
    await expect.poll(() => loadGoals.mock.calls.length).toBe(2);
    await expect.element(page.getByRole("status")).toHaveTextContent("Loading…");
  });

  it("a trashed goal's id shows nothing and closes the page", async () => {
    loadedModule = await actualGoals();
    const { screen, onclose } = await setup({ goalId: "gt" });
    await expect.poll(() => onclose.mock.calls.length).toBe(1);
    expect(screen.container.querySelector("h1")).toBeNull();
  });

  it("closes the page when its goal is deleted while it shows (R1)", async () => {
    loadedModule = await actualGoals();
    const { commands, screen, onclose } = await setup();
    await expect.element(page.getByRole("heading", { name: "Read 20 books" })).toBeVisible();
    expect(onclose).not.toHaveBeenCalled();
    commands.run("goal.delete", { id: "g1" });
    await expect.poll(() => onclose.mock.calls.length).toBe(1);
    expect(screen.container.querySelector("h1")).toBeNull();
  });

  it("hands each log request for its goal to the page's opener, once; another goal's is not its", async () => {
    loadedModule = probeModule;
    const { screen } = await setup();
    const probe = page.getByRole("region", { name: "Goal probe" });
    await expect.element(probe).toHaveAttribute("data-log-opened", "0");
    await screen.rerender({ logAsk: { goalId: "g1" } });
    await expect.element(probe).toHaveAttribute("data-log-opened", "1");
    await screen.rerender({ logAsk: { goalId: "g2" } });
    await screen.rerender({ logAsk: { goalId: "g1" } });
    await expect.element(probe).toHaveAttribute("data-log-opened", "2");
  });

  it("a log request made before the page has loaded opens it once the page mounts", async () => {
    await setup({ logAsk: { goalId: "g1" } });
    await expect.poll(() => loadGoals.mock.calls.length).toBe(1);
    resolveLoad(probeModule);
    await expect.element(page.getByRole("region", { name: "Goal probe" })).toHaveAttribute("data-log-opened", "1");
  });
});

describe("the goal page in the shell", () => {
  let engine: SyncEngine;
  let app: Awaited<ReturnType<typeof render>> | undefined;
  const apple = isApplePlatform();

  async function mountShell() {
    loadGoals.mockImplementation(() => actualGoals().then((m) => (loadedModule = m)));
    const zone = deviceZone();
    const now = nowInstant();
    const today = localDay(now, zone);
    const snapshot = demoSnapshot({ today, zone, now, userId: DEMO_USER_ID, workspaceId: DEMO_WORKSPACE_ID });
    snapshot.goals.push(goal("019ab7a0-0000-7000-8000-0000000060a1", { workspaceId: DEMO_WORKSPACE_ID, title: "Read 20 books", startDate: today.toString() }));
    engine = createSyncEngine({ workspaceId: DEMO_WORKSPACE_ID, baseUrl: "", local: { snapshot } });
    await engine.start();
    app = await render(DemoApp, { props: { engine }, target });
    await expect.poll(() => document.querySelector('[data-surface="calendar"]')).not.toBeNull();
  }

  const calendar = () => document.querySelector('[data-surface="calendar"]');
  const heading = () => page.getByRole("heading", { name: "Read 20 books" });
  const viewLabel = () => page.getByRole("button", { name: /^Calendar view:/ }).element().getAttribute("aria-label");

  async function openGoal() {
    await userEvent.keyboard(apple ? "{Meta>}k{/Meta}" : "{Control>}k{/Control}");
    await expect.element(page.getByRole("combobox", { name: "Search or run a command" })).toHaveFocus();
    await userEvent.keyboard("Open goal");
    await expect.element(page.getByRole("option", { name: /Open goal: Read 20 books/ })).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await expect.element(heading()).toBeVisible();
  }

  async function expectCalendarBack() {
    await expect.element(heading()).not.toBeInTheDocument();
    expect(calendar()?.closest("[hidden]")).toBeNull();
  }

  afterEach(() => {
    app?.unmount();
    app = undefined;
    void engine.stop();
  });

  it("opening a goal hides the calendar (still in the DOM) and shows the page; Esc goes back with the view unchanged", async () => {
    await mountShell();
    const before = viewLabel();
    await openGoal();
    expect(calendar()).not.toBeNull();
    expect(calendar()!.closest("[hidden]")).not.toBeNull();
    (document.activeElement as HTMLElement | null)?.blur();
    await userEvent.keyboard("{Escape}");
    await expectCalendarBack();
    expect(viewLabel()).toBe(before);
  });

  it("d, t and g c go back to the calendar", async () => {
    await mountShell();
    await openGoal();
    await userEvent.keyboard("d");
    await expectCalendarBack();
    expect(viewLabel()).toBe("Calendar view: Day");
    await openGoal();
    await userEvent.keyboard("t");
    await expectCalendarBack();
    await openGoal();
    await userEvent.keyboard("gc");
    await expectCalendarBack();
  });

  it("Esc with a popover open on the page is the popover's: the page stays", async () => {
    await mountShell();
    await openGoal();
    const popover = document.body.appendChild(Object.assign(document.createElement("div"), { tabIndex: -1 }));
    popover.setAttribute("data-popover", "");
    try {
      (document.activeElement as HTMLElement | null)?.blur();
      await userEvent.keyboard("{Escape}");
      await expect.element(heading()).toBeVisible();
    } finally {
      popover.remove();
    }
  });

  it("deleting the shown goal shows the calendar again (R1)", async () => {
    await mountShell();
    await openGoal();
    engine.mutate([{ ...trashGoal([...engine.goals.values()][0]!), clientMutId: uuidv7(), trashBatchId: uuidv7() }]);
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
