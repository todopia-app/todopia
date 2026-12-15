import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../lib/ui/tokens.css";
import "./app.css";
import { uuidv7 } from "../lib/core/id";
import { deviceZone, localDay, nowInstant } from "../lib/core/time";
import { trashGoal } from "../lib/model/goal-edit";
import { setPinnedGoal } from "../lib/model/settings";
import { createSyncEngine, type SyncEngine } from "../lib/sync";
import { goal, goalCheckin } from "../../test/sync-fixtures";
import DemoApp from "./demo/DemoApp.svelte";
import { DEMO_USER_ID, DEMO_WORKSPACE_ID, demoSnapshot } from "./demo/seed";

// The goals in the shell's chrome (goals spec §6.1, §6.6) through the demo's shell on a local engine: the sidebar's
// section, and the pinned goal's pill beside the motto, which does not depend on the motto.

const GOAL_ID = "019ab7a0-0000-7000-8000-0000000060b1";
let target: HTMLElement;
let engine: SyncEngine | undefined;
let app: Awaited<ReturnType<typeof render>> | undefined;

beforeEach(async () => {
  await page.viewport(1280, 800);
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

async function mountShell(o: { pinned?: true; hideMotto?: true } = {}) {
  const zone = deviceZone();
  const now = nowInstant();
  const today = localDay(now, zone);
  const snapshot = demoSnapshot({ today, zone, now, userId: DEMO_USER_ID, workspaceId: DEMO_WORKSPACE_ID });
  snapshot.goals.push(goal(GOAL_ID, { workspaceId: DEMO_WORKSPACE_ID, title: "Subscribers", targetValue: 50000, startDate: today.toString() }));
  snapshot.goalCheckins.push(goalCheckin("c1", GOAL_ID, { workspaceId: DEMO_WORKSPACE_ID, date: today.toString(), value: 23400 }));
  const s = snapshot.userSettings[0]!;
  if (o.pinned) s.pinnedGoalId = GOAL_ID;
  if (o.hideMotto) s.mottoHidden = true;
  engine = createSyncEngine({ workspaceId: DEMO_WORKSPACE_ID, baseUrl: "", local: { snapshot } });
  await engine.start();
  app = await render(DemoApp, { props: { engine }, target });
  await expect.poll(() => document.querySelector('[data-surface="calendar"]')).not.toBeNull();
}
const pill = () => page.getByRole("button", { name: "Goal: Subscribers" });

describe("the goals in the shell's chrome", () => {
  it("the sidebar lists the goal with its percent; a click opens the goal's page", async () => {
    await mountShell();
    // The goal rows are a lazy chunk the shell preloads at idle: the row comes once it has landed.
    const row = () => document.querySelector<HTMLElement>(`[data-surface="sidebar"] [data-goal-id="${GOAL_ID}"]`);
    await expect.poll(() => row()?.dataset.progress).toBe("47");
    await userEvent.click(page.getByRole("button", { name: /Subscribers/ }).first());
    await expect.element(page.getByRole("heading", { name: "Subscribers" })).toBeVisible();
  });

  it("the pill beside the motto shows the pinned goal; a click opens it", async () => {
    await mountShell({ pinned: true });
    await expect.element(pill()).toHaveTextContent("23.4k / 50k");
    await userEvent.click(pill());
    await expect.element(page.getByRole("heading", { name: "Subscribers" })).toBeVisible();
  });

  it("the pill shows with the motto hidden, and nothing shows with no pinned goal", async () => {
    await mountShell({ pinned: true, hideMotto: true });
    await expect.element(pill()).toBeVisible();
    app?.unmount();
    await engine?.stop();
    await mountShell();
    expect(pill().query()).toBeNull();
  });

  it("the pill goes when the pinned goal is trashed", async () => {
    await mountShell({ pinned: true });
    await expect.element(pill()).toBeVisible();
    engine!.mutate([{ ...trashGoal(engine!.goals.get(GOAL_ID)!), clientMutId: uuidv7(), trashBatchId: uuidv7() }]);
    await expect.poll(() => pill().query()).toBeNull();
  });

  it("the pill follows a pin made after the shell mounted", async () => {
    await mountShell();
    const s = engine!.settingsOf(DEMO_USER_ID)!;
    engine!.mutate([{ ...setPinnedGoal(s, GOAL_ID), clientMutId: uuidv7() }]);
    await expect.element(pill()).toBeVisible();
  });

  it("is hidden on a narrow screen, as the motto is", async () => {
    await page.viewport(600, 800);
    await mountShell({ pinned: true });
    expect(pill().query()).toBeNull();
  });
});
