import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { EntityKind, ListKind, Op, type Goal, type GoalCheckin } from "../../core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry, loadGoalStep } from "../../commands";
import type { CommandContext } from "../../commands";
import { fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { goal, goalCheckin, list, settings } from "../../../../test/sync-fixtures";
import GoalDialog from "./GoalDialog.svelte";

// The create / edit dialog (goals spec §6.4): a goal that starts today or earlier, the suggested milestones, and Edit's
// start fields and the milestones a change drops. Commands run for real on a reactive fake engine.

const TODAY = "2026-12-13";
const NOW = new Date(2026, 11, 13, 12);

afterEach(() => vi.restoreAllMocks());

async function mountDialog(o: { id?: string; goals?: Goal[]; checkins?: GoalCheckin[]; pinned?: string } = {}) {
  const engine = fakeEngine({
    reactive: true,
    lists: [list("inbox", { kind: ListKind.INBOX, name: "Inbox", sortKey: "A" })],
    goals: o.goals ?? [],
    goalCheckins: o.checkins ?? [],
    settings: [settings("s1", "u1", { pinnedGoalId: o.pinned ?? "" })],
  });
  const ctx = fakeContext(engine, {
    inboxId: () => "inbox",
    now: () => NOW,
    account: { account: { userId: "u1" } } as unknown as CommandContext["account"],
  });
  const commands = createCommands(ctx, createRegistry(commandDefs));
  await loadGoalStep();
  const onclose = vi.fn();
  await render(GoalDialog, { props: { engine, commands, userId: "u1", today: TODAY, onclose, ...(o.id ? { id: o.id } : {}) } });
  return { engine, ctx, commands, onclose };
}

const title = () => page.getByRole("textbox", { name: "What do you want to reach?" });
const now = () => page.getByRole("textbox", { name: "Where you are now" });
const target = () => page.getByRole("textbox", { name: "Target" });
const create = () => page.getByRole("button", { name: "Create goal" });
const save = () => page.getByRole("button", { name: "Save" });
const msValues = () => [...document.querySelectorAll("[data-milestone]")].map((e) => Number(e.getAttribute("data-milestone")));

async function fillValid() {
  await userEvent.fill(title(), "Reach 10k");
  await userEvent.fill(now(), "0");
  await userEvent.fill(target(), "10,000");
}

describe("New goal", () => {
  it("disables Create until the title, now and target are valid and the target differs from now", async () => {
    await mountDialog();
    await expect.element(create()).toBeDisabled();
    await userEvent.fill(title(), "Reach 10k");
    await expect.element(create()).toBeDisabled();
    await userEvent.fill(now(), "5");
    await userEvent.fill(target(), "5");
    await expect.element(create()).toBeDisabled();
    await userEvent.fill(target(), "5.004");
    await expect.element(create()).toBeDisabled();
    await userEvent.fill(target(), "10,000");
    await expect.element(create()).toBeEnabled();
    await userEvent.fill(title(), "   ");
    await expect.element(create()).toBeDisabled();
  });

  it("suggests 1k, 2.5k, 5k from 0 to 10,000; removing a chip and adding 7,500 keeps them sorted", async () => {
    await mountDialog();
    await fillValid();
    expect(msValues()).toEqual([1000, 2500, 5000]);
    await userEvent.click(page.getByRole("button", { name: "Remove 2.5k" }));
    expect(msValues()).toEqual([1000, 5000]);
    await userEvent.fill(page.getByRole("textbox", { name: "Add a milestone" }), "7,500");
    await userEvent.click(page.getByRole("button", { name: "+ Add" }));
    expect(msValues()).toEqual([1000, 5000, 7500]);
    // A value outside the range, or one already there, cannot be added.
    await userEvent.fill(page.getByRole("textbox", { name: "Add a milestone" }), "5000");
    await expect.element(page.getByRole("button", { name: "+ Add" })).toBeDisabled();
    await userEvent.fill(page.getByRole("textbox", { name: "Add a milestone" }), "12000");
    await expect.element(page.getByRole("button", { name: "+ Add" })).toBeDisabled();
  });

  it("collapsed 'Started earlier?': starts today at now, no first check-in; the first goal is pinned and opened", async () => {
    const { engine, ctx, onclose } = await mountDialog();
    await expect.element(page.getByLabelText("Started on")).not.toBeInTheDocument();
    await fillValid();
    await userEvent.click(page.getByRole("button", { name: "green" }));
    await userEvent.click(page.getByRole("button", { name: "subscribers" }));
    await userEvent.click(create());
    const [g, ...rest] = engine.calls[0]!;
    expect(rest).toEqual([]);
    expect(g).toMatchObject({ entity: EntityKind.GOAL, op: Op.CREATE });
    const v = g!.patch.case === "goal" ? g!.patch.value : undefined;
    expect(v).toMatchObject({ title: "Reach 10k", color: "green", unit: "subscribers", prefix: "", startDate: TODAY, startValue: 0, targetValue: 10000, deadline: "", milestones: [1000, 2500, 5000] });
    const pin = engine.calls[1]![0]!;
    expect(pin).toMatchObject({ entity: EntityKind.USER_SETTINGS, op: Op.UPDATE });
    expect(pin.patch.case === "userSettings" && pin.patch.value.pinnedGoalId).toBe(g!.id);
    expect(ctx.ui.openGoal).toHaveBeenCalledWith(g!.id);
    expect(onclose).toHaveBeenCalledOnce();
  });

  it("does not pin when a goal is pinned already", async () => {
    const { engine, ctx } = await mountDialog({ goals: [goal("g0")], pinned: "g0" });
    await fillValid();
    await userEvent.click(create());
    expect(engine.calls).toHaveLength(1);
    expect(ctx.ui.openGoal).toHaveBeenCalledOnce();
  });

  it("expanded 'Started earlier?': the start from the fields, now as the first check-in dated today", async () => {
    const { engine } = await mountDialog();
    await userEvent.fill(title(), "Subscribers");
    await userEvent.fill(now(), "23,400");
    await userEvent.fill(target(), "50,000");
    await userEvent.click(page.getByRole("button", { name: "Started earlier?" }));
    await userEvent.fill(page.getByLabelText("Started on"), "2025-09-01");
    await userEvent.fill(page.getByRole("textbox", { name: "Value then" }), "1,200");
    await userEvent.click(create());
    const [g, c] = engine.calls[0]!;
    const v = g!.patch.case === "goal" ? g!.patch.value : undefined;
    expect(v).toMatchObject({ startDate: "2025-09-01", startValue: 1200, targetValue: 50000 });
    expect(c).toMatchObject({ entity: EntityKind.GOAL_CHECKIN, op: Op.CREATE });
    expect(c!.patch.case === "goalCheckin" && [c!.patch.value.date, c!.patch.value.value]).toEqual([TODAY, 23400]);
  });

  it("refuses a start date in the future in the field", async () => {
    await mountDialog();
    await fillValid();
    await userEvent.click(page.getByRole("button", { name: "Started earlier?" }));
    const started = page.getByLabelText("Started on");
    expect((started.element() as HTMLInputElement).max).toBe(TODAY);
    await userEvent.fill(page.getByRole("textbox", { name: "Value then" }), "0");
    await userEvent.fill(started, "2026-12-20");
    await expect.element(create()).toBeDisabled();
    await expect.element(page.getByText("The start can't be in the future")).toBeVisible();
    await userEvent.fill(started, "2026-12-01");
    await expect.element(create()).toBeEnabled();
  });

  it("a deadline must come after the start", async () => {
    await mountDialog();
    await fillValid();
    await userEvent.fill(page.getByLabelText("By (optional)"), "2026-12-13");
    await expect.element(create()).toBeDisabled();
    await userEvent.fill(page.getByLabelText("By (optional)"), "2027-12-31");
    await expect.element(create()).toBeEnabled();
  });

  it("a goal that goes down suggests milestones toward the target", async () => {
    await mountDialog();
    await userEvent.fill(title(), "Weight");
    await userEvent.fill(now(), "92");
    await userEvent.fill(target(), "80");
    const ms = msValues();
    expect(ms.length).toBeGreaterThan(0);
    expect(ms).toEqual([...ms].sort((a, b) => b - a));
    expect(ms.every((m) => m < 92 && m > 80)).toBe(true);
  });

  it("Esc closes without saving", async () => {
    const { engine, onclose } = await mountDialog();
    await fillValid();
    await userEvent.keyboard("{Escape}");
    expect(onclose).toHaveBeenCalledOnce();
    expect(engine.calls).toEqual([]);
  });
});

describe("Edit goal", () => {
  const yt = () => goal("yt", { title: "YouTube", color: "red", unit: "subscribers", startValue: 1200, startDate: "2025-09-01", targetValue: 50000, deadline: "2027-12-31", milestones: [5000, 10000, 25000] });
  const log = () => [goalCheckin("c1", "yt", { date: "2025-10-01", value: 1900 }), goalCheckin("c2", "yt", { date: "2026-12-08", value: 23400 })];

  it("shows the start fields; the start date's maximum is the earliest check-in; Save is off until something changes", async () => {
    await mountDialog({ id: "yt", goals: [yt()], checkins: log() });
    await expect.element(title()).toHaveValue("YouTube");
    await expect.element(page.getByLabelText("Started on")).toHaveValue("2025-09-01");
    await expect.element(page.getByRole("textbox", { name: "Value then" })).toHaveValue("1200");
    expect((page.getByLabelText("Started on").element() as HTMLInputElement).max).toBe("2025-10-01");
    expect(page.getByRole("textbox", { name: "Where you are now" }).elements()).toEqual([]);
    expect(msValues()).toEqual([5000, 10000, 25000]);
    await expect.element(save()).toBeDisabled();
    await userEvent.fill(title(), "YouTube subscribers");
    await expect.element(save()).toBeEnabled();
    await userEvent.fill(title(), "YouTube");
    await expect.element(save()).toBeDisabled();
  });

  it("a start date after the earliest check-in is refused in the field", async () => {
    await mountDialog({ id: "yt", goals: [yt()], checkins: log() });
    await userEvent.fill(page.getByLabelText("Started on"), "2025-11-01");
    await expect.element(save()).toBeDisabled();
    await expect.element(page.getByText("The start can't be after the first check-in")).toBeVisible();
  });

  it("changing the target drops the milestones outside and says so; Save sends only what changed", async () => {
    const { engine, onclose } = await mountDialog({ id: "yt", goals: [yt()], checkins: log() });
    await userEvent.fill(target(), "8,000");
    expect(msValues()).toEqual([5000]);
    await expect.element(page.getByText("2 milestones no longer fit and will be removed")).toBeVisible();
    await userEvent.click(save());
    const [m] = engine.calls[0]!;
    expect(m).toMatchObject({ entity: EntityKind.GOAL, op: Op.UPDATE, id: "yt" });
    expect(m!.mask?.paths).toEqual(["target_value", "milestones"]);
    expect(m!.patch.case === "goal" && [m!.patch.value.targetValue, m!.patch.value.milestones]).toEqual([8000, [5000]]);
    expect(onclose).toHaveBeenCalledOnce();
  });

  it("the milestones come back when the target does", async () => {
    await mountDialog({ id: "yt", goals: [yt()], checkins: log() });
    await userEvent.fill(target(), "8,000");
    await userEvent.fill(target(), "50,000");
    expect(msValues()).toEqual([5000, 10000, 25000]);
    expect(page.getByRole("status").elements()).toEqual([]);
    await expect.element(save()).toBeDisabled();
  });

  it("closes when its goal is trashed", async () => {
    const { commands, onclose } = await mountDialog({ id: "yt", goals: [yt()], checkins: log() });
    commands.run("goal.delete", { id: "yt" });
    await expect.poll(() => onclose.mock.calls.length).toBe(1);
  });
});
