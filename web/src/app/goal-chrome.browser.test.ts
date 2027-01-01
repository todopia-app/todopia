import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../lib/ui/tokens.css";
import "./app.css";
import { uuidv7 } from "../lib/core/id";
import { deviceZone, localDay, nowInstant } from "../lib/core/time";
import { trashGoal } from "../lib/model/goal-edit";
import { setPinnedGoals } from "../lib/model/settings";
import { createSyncEngine, type SyncEngine } from "../lib/sync";
import { frame, pointer } from "../../test/sidebar-harness";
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

/** More goals, in the sidebar's order after the first. */
const MORE = ["b2", "b3", "b4"].map((x) => `019ab7a0-0000-7000-8000-0000000060${x}`);

async function mountShell(o: { pinned?: true; pins?: string[]; hideMotto?: true; emptyMotto?: true } = {}) {
  const zone = deviceZone();
  const now = nowInstant();
  const today = localDay(now, zone);
  const snapshot = demoSnapshot({ today, zone, now, userId: DEMO_USER_ID, workspaceId: DEMO_WORKSPACE_ID });
  snapshot.goals.push(goal(GOAL_ID, { workspaceId: DEMO_WORKSPACE_ID, title: "Subscribers", targetValue: 50000, startDate: today.toString() }));
  snapshot.goalCheckins.push(goalCheckin("c1", GOAL_ID, { workspaceId: DEMO_WORKSPACE_ID, date: today.toString(), value: 23400 }));
  const s = snapshot.userSettings[0]!;
  if (o.pinned) s.pinnedGoalId = GOAL_ID;
  if (o.pins) {
    MORE.forEach((id, i) => snapshot.goals.push(goal(id, { workspaceId: DEMO_WORKSPACE_ID, title: `Goal ${i + 2}`, sortKey: `z${i}`, targetValue: 10, startDate: today.toString() })));
    s.pinnedGoalId = o.pins[0] ?? "";
    s.pinnedGoalIds = o.pins;
  }
  if (o.hideMotto) s.mottoHidden = true;
  if (o.emptyMotto) s.motto = "";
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
    engine!.mutate([{ ...setPinnedGoals(s, [GOAL_ID]), clientMutId: uuidv7() }]);
    await expect.element(pill()).toBeVisible();
  });

  it("is hidden on a narrow screen, as the motto is", async () => {
    await page.viewport(600, 800);
    await mountShell({ pinned: true });
    expect(pill().query()).toBeNull();
  });

  // Dragging goals into, along and out of the top bar (ADR 0090), with synthetic pointers as the sidebar's drags.
  describe("the top bar takes goals by hand", () => {
    const [A, B, C, D] = [GOAL_ID, ...MORE] as [string, string, string, string];
    const pins = () => [...engine!.settingsOf(DEMO_USER_ID)!.pinnedGoalIds];
    const inBar = () => [...document.querySelectorAll<HTMLElement>(".bar [data-pinned]")];
    const barIds = () => inBar().map((el) => el.dataset.pinned);
    const centre = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    };
    /** The bar holds these goals and has stopped moving (the centre is placed once its words are measured). */
    async function settled(ids: string[]) {
      await expect.poll(barIds).toEqual(ids);
      await expect.poll(() => [...inBar()].every((el) => el.getAnimations().length === 0)).toBe(true);
      let last = "";
      await expect
        .poll(() => {
          const now = inBar().map((el) => el.getBoundingClientRect().left).join();
          const same = now === last;
          last = now;
          return same;
        })
        .toBe(true);
    }
    const sideRow = (id: string) => document.querySelector<HTMLElement>(`[data-surface="sidebar"] [data-goal-id="${id}"] .open`);
    async function press(el: HTMLElement) {
      const at = centre(el);
      el.dispatchEvent(pointer("pointerdown", at.x, at.y));
      return at;
    }
    async function moveTo(from: { x: number; y: number }, to: { x: number; y: number }) {
      for (let i = 1; i <= 8; i++) {
        window.dispatchEvent(pointer("pointermove", from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8));
        await frame();
      }
      return to;
    }
    async function release(at: { x: number; y: number }) {
      window.dispatchEvent(pointer("pointerup", at.x, at.y));
      await frame();
    }
    const midBar = () => ({ x: 640, y: centre(document.querySelector(".bar")!).y });

    it("a goal dragged from the sidebar: the bar shows a place for it, then the goal itself, and keeps it on the drop", async () => {
      await mountShell({ pins: [] });
      await expect.poll(() => sideRow(B)).not.toBeNull();
      const from = await press(sideRow(B)!);
      await moveTo(from, { x: from.x, y: from.y + 30 });
      await expect.element(page.getByText("Pin here")).toBeVisible();
      const at = await moveTo({ x: from.x, y: from.y + 30 }, midBar());
      await expect.poll(barIds).toEqual([B]);
      await expect.poll(() => page.getByText("Pin here").query()).toBeNull();
      expect(pins()).toEqual([]);
      await release(at);
      expect(pins()).toEqual([B]);
      await expect.element(page.getByRole("button", { name: "Goal: Goal 2" })).toBeVisible();
    });

    it("lands between the goals already there, by the pointer's side of them", async () => {
      await mountShell({ pins: [A, B] });
      await settled([A, B]);
      const from = await press(sideRow(C)!);
      // The place in the bar shows as the drag starts and moves the pills: aim at them once it stands.
      const start = await moveTo(from, { x: from.x, y: from.y + 30 });
      await settled([A, B]);
      const b = inBar()[1]!.getBoundingClientRect();
      const at = await moveTo(start, { x: b.left + 4, y: b.top + b.height / 2 });
      await expect.poll(barIds).toEqual([A, C, B]);
      await release(at);
      expect(pins()).toEqual([A, C, B]);
    });

    it("a full bar takes no fourth goal and says so", async () => {
      await mountShell({ pins: [A, B, C] });
      await settled([A, B, C]);
      const from = await press(sideRow(D)!);
      const at = await moveTo(from, midBar());
      expect(barIds()).toEqual([A, B, C]);
      await release(at);
      expect(pins()).toEqual([A, B, C]);
      await expect.element(page.getByText("The top bar holds 3 goals. Unpin one first.")).toBeVisible();
    });

    it("a pill drags along the bar to another place", async () => {
      await mountShell({ pins: [A, B, C] });
      await settled([A, B, C]);
      const from = await press(inBar()[0]!.querySelector("button")!);
      const c = inBar()[2]!.getBoundingClientRect();
      const at = await moveTo(from, { x: c.right + 10, y: from.y });
      await expect.poll(barIds).toEqual([B, C, A]);
      await release(at);
      expect(pins()).toEqual([B, C, A]);
    });

    it("a pill dragged out of the bar goes, one a few pixels past its edge or let go by Esc stays", async () => {
      await mountShell({ pins: [A, B] });
      await settled([A, B]);
      const edge = () => document.querySelector(".bar")!.getBoundingClientRect().bottom;
      let from = await press(inBar()[0]!.querySelector("button")!);
      await release(await moveTo(from, { x: from.x, y: edge() + 8 }));
      expect(pins()).toEqual([A, B]);

      from = await press(inBar()[0]!.querySelector("button")!);
      let at = await moveTo(from, { x: from.x, y: edge() + 120 });
      await expect.element(page.getByText("Unpin", { exact: true })).toBeVisible();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await release(at);
      expect(pins()).toEqual([A, B]);
      await expect.poll(barIds).toEqual([A, B]);

      from = await press(inBar()[0]!.querySelector("button")!);
      at = await moveTo(from, { x: from.x, y: edge() + 120 });
      await release(at);
      expect(pins()).toEqual([B]);
      await expect.poll(barIds).toEqual([B]);
    });

    /** How far the middle of what the bar shows there (the motto, the goals, the place) is from the window's middle. */
    const offCentre = () => {
      const boxes = [...document.querySelectorAll<HTMLElement>(".bar button.motto, .bar [data-pinned], .bar .place")].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
      return Math.abs((Math.min(...boxes.map((r) => r.left)) + Math.max(...boxes.map((r) => r.right))) / 2 - innerWidth / 2);
    };
    const sliding = () => [...document.querySelectorAll(".bar .motto, .bar [data-pinned], .bar .place")].some((el) => el.getAnimations().length > 0);
    async function centred() {
      await expect.poll(sliding).toBe(false);
      await frame();
      await expect.poll(offCentre).toBeLessThanOrEqual(2);
    }

    it("the motto and the goals stand in the window's middle together: at rest, with the place, with the goal over the bar, after Esc", async () => {
      // Room for the middle whatever the day: the longest title ("December 2026 – January 2027", the turn of the year) takes it at 1280 px.
      await page.viewport(1440, 800);
      await mountShell({ pins: [A] });
      await settled([A]);
      await centred();
      const from = await press(sideRow(B)!);
      const start = await moveTo(from, { x: from.x, y: from.y + 30 });
      await centred();
      const at = await moveTo(start, midBar());
      await expect.poll(barIds).toHaveLength(2);
      await centred();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await release(at);
      await expect.poll(barIds).toEqual([A]);
      await centred();
    });

    it("with nothing pinned the motto is back in the middle after a goal's drag", async () => {
      await mountShell({ pins: [], emptyMotto: true });
      const from = await press(sideRow(B)!);
      const at = await moveTo(from, midBar());
      await expect.poll(barIds).toEqual([B]);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await release(at);
      await expect.poll(barIds).toEqual([]);
      await centred();
    });

    it("the pill's menu unpins it", async () => {
      await mountShell({ pins: [A, B] });
      await settled([A, B]);
      inBar()[0]!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 600, clientY: 20 }));
      await userEvent.click(page.getByRole("menuitem", { name: "Unpin from top bar" }));
      expect(pins()).toEqual([B]);
    });
  });
});
