import { create } from "@bufbuild/protobuf";
import { TimestampSchema } from "@bufbuild/protobuf/wkt";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { ListKind } from "../../core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry } from "../../commands";
import { deviceZone, isoOfEpochDay, wallClock } from "../../core/time";
import { fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { goal, list } from "../../../../test/sync-fixtures";

// The goal page's host (goals spec §6.2), the `goals` chunk's entry: the page while its goal is live, keyed by the
// goal; `onclose` when it is not (R1: trashed at mount or while shown); `ui.logProgress` requests handed to the page's
// opener. The page is a probe here: its props and the times its opener ran. The shell's side (the chunk's loading,
// the calendar under the page, the keys) is `app/goal-area.browser.test.ts`.

vi.mock("./GoalPage.svelte", async () => ({ default: (await import("../../../../test/GoalPageProbe.svelte")).default }));

import GoalHost from "./GoalHost.svelte";

let target: HTMLElement;

beforeEach(() => {
  target = document.body.appendChild(document.createElement("div"));
});
afterEach(() => target.remove());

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
  return { commands, screen, onclose };
}

const probe = () => page.getByRole("region", { name: "Goal probe" });

describe("GoalHost", () => {
  it("gives the page its goal and the device's today, as an ISO date", async () => {
    await setup({ goalId: "g2" });
    await expect.element(probe()).toHaveAttribute("data-goal", "g2");
    await expect.element(probe()).toHaveAttribute("data-today", isoOfEpochDay(wallClock(Date.now(), deviceZone()).day));
  });

  it("a page left open past midnight moves to the new day at the next local midnight; unmounted, no timer is left", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      vi.setSystemTime(new Date(2026, 11, 13, 23, 59, 30));
      const { screen } = await setup();
      const today = () => probe().element().getAttribute("data-today");
      expect(today()).toBe("2026-12-13");
      await vi.advanceTimersByTimeAsync(20_000);
      expect(today()).toBe("2026-12-13");
      await vi.advanceTimersByTimeAsync(20_000);
      expect(today()).toBe("2026-12-14");
      // Re-armed for the night after: one timer, gone with the host.
      expect(vi.getTimerCount()).toBe(1);
      screen.unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a trashed goal's id shows nothing and closes the page", async () => {
    const { screen, onclose } = await setup({ goalId: "gt" });
    await expect.poll(() => onclose.mock.calls.length).toBe(1);
    expect(screen.container.querySelector("section")).toBeNull();
  });

  it("closes the page when its goal is deleted while it shows (R1)", async () => {
    const { commands, screen, onclose } = await setup();
    await expect.element(probe()).toBeInTheDocument();
    expect(onclose).not.toHaveBeenCalled();
    commands.run("goal.delete", { id: "g1" });
    await expect.poll(() => onclose.mock.calls.length).toBe(1);
    expect(screen.container.querySelector("section")).toBeNull();
  });

  it("hands each log request for its goal to the page's opener, once; another goal's is not its", async () => {
    const { screen } = await setup();
    await expect.element(probe()).toHaveAttribute("data-log-opened", "0");
    await screen.rerender({ logAsk: { goalId: "g1" } });
    await expect.element(probe()).toHaveAttribute("data-log-opened", "1");
    await screen.rerender({ logAsk: { goalId: "g2" } });
    await screen.rerender({ logAsk: { goalId: "g1" } });
    await expect.element(probe()).toHaveAttribute("data-log-opened", "2");
  });

  it("a request already made when the page mounts opens it once", async () => {
    await setup({ logAsk: { goalId: "g1" } });
    await expect.element(probe()).toHaveAttribute("data-log-opened", "1");
  });

  it("another goal is a fresh page", async () => {
    const { screen } = await setup({ logAsk: { goalId: "g1" } });
    await expect.element(probe()).toHaveAttribute("data-log-opened", "1");
    await screen.rerender({ goalId: "g2" });
    await expect.element(probe()).toHaveAttribute("data-goal", "g2");
    await expect.element(probe()).toHaveAttribute("data-log-opened", "0");
  });
});
