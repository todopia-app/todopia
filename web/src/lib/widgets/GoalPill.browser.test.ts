import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../ui/tokens.css";
import { commandDefs, createCommands, createRegistry } from "../commands";
import { fakeContext, fakeEngine } from "../../../test/commands-fixtures";
import { goal, goalCheckin, ts } from "../../../test/sync-fixtures";
import GoalPill from "./GoalPill.svelte";

// The pinned goal's pill (goals spec §6.6): the compact current and target; nothing for none or a trashed goal.

afterEach(() => vi.restoreAllMocks());

async function setup(goalId: string | undefined, o: { trashed?: true } = {}) {
  const engine = fakeEngine({
    reactive: true,
    goals: [goal("g", { title: "Subscribers", targetValue: 50000, ...(o.trashed ? { deletedAt: ts(5), trashBatchId: "x" } : {}) })],
    goalCheckins: [goalCheckin("c", "g", { value: 23400 })],
  });
  const commands = createCommands(fakeContext(engine), createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const screen = await render(GoalPill, { props: { engine, commands, goalId } });
  return { run, screen, engine };
}

describe("GoalPill", () => {
  it("shows 23.4k / 50k and its progress; a click runs goal.open", async () => {
    const s = await setup("g");
    const pill = s.screen.getByRole("button", { name: "Goal: Subscribers" });
    await expect.element(pill).toHaveTextContent("23.4k / 50k");
    await expect.element(pill).toHaveAttribute("data-progress", "47");
    await userEvent.click(pill);
    expect(s.run).toHaveBeenCalledExactlyOnceWith("goal.open", { id: "g" });
  });

  it("shows nothing with no pinned goal, an unknown id or a trashed goal", async () => {
    for (const [id, o] of [[undefined, {}], ["", {}], ["nope", {}], ["g", { trashed: true as const }]] as const) {
      const s = await setup(id, o);
      expect(s.screen.getByRole("button").query()).toBeNull();
      s.screen.unmount();
    }
  });

  it("follows a new check-in", async () => {
    const s = await setup("g");
    s.engine.checkins.set("c2", goalCheckin("c2", "g", { date: "2026-12-11", value: 30000 }));
    await expect.element(s.screen.getByRole("button", { name: "Goal: Subscribers" })).toHaveTextContent("30k / 50k");
  });
});
