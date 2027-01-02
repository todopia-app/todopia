import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanup, render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { EntityKind, GoalMeasure, ListKind, Op, type Goal, type GoalCheckin } from "../../core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry, loadGoalStep } from "../../commands";
import type { CommandContext } from "../../commands";
import { fakeAccess, fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { goal, goalCheckin, list, settings } from "../../../../test/sync-fixtures";
import type { LifeArea } from "../../life/pages";
import { AREA_HUES } from "../../model/goal";
import GoalDialog from "./GoalDialog.svelte";

// The one form of a goal (spec 2027-01-01 §4, ADR 0100): by steps or by a number, a number that starts today or earlier, the
// suggested milestones, and Edit's start fields and the milestones a change drops. Commands run for real on a reactive fake
// engine.

const TODAY = "2026-12-13";
const NOW = new Date(2026, 11, 13, 12);

afterEach(() => vi.restoreAllMocks());

async function mountDialog(o: { id?: string; goals?: Goal[]; checkins?: GoalCheckin[]; pinned?: string; canEdit?: boolean; area?: LifeArea; onpage?: boolean } = {}) {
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
    access: fakeAccess({ canEdit: o.canEdit ?? true }),
  });
  const commands = createCommands(ctx, createRegistry(commandDefs));
  await loadGoalStep();
  const onclose = vi.fn();
  await render(GoalDialog, { props: { engine, commands, userId: "u1", today: TODAY, onclose, ...(o.id ? { id: o.id } : {}), ...(o.area && { area: o.area }), ...(o.onpage && { onpage: true }) } });
  return { engine, ctx, commands, onclose };
}

const title = () => page.getByRole("textbox", { name: "What do you want to reach?" });
const now = () => page.getByRole("textbox", { name: "Now", exact: true });
const target = () => page.getByRole("textbox", { name: "Target" });
const create = () => page.getByRole("button", { name: "Add", exact: true });
const save = () => page.getByRole("button", { name: "Save" });
const unit = () => page.getByRole("textbox", { name: "Unit" });
const byNumber = () => page.getByRole("radio", { name: "Number" });
const bySteps = () => page.getByRole("radio", { name: "Steps" });
const msValues = () => [...document.querySelectorAll("[data-milestone]")].map((e) => Number(e.getAttribute("data-milestone")));

/** The milestones, and the day and the value of an earlier start. */
async function openMore() {
  const more = page.getByRole("button", { name: /^More/ });
  if (more.element().getAttribute("aria-expanded") !== "true") await userEvent.click(more);
}

async function fillValid() {
  await userEvent.fill(title(), "Reach 10k");
  await userEvent.click(byNumber());
  await userEvent.fill(now(), "0");
  await userEvent.fill(target(), "10,000");
}

describe("New goal", () => {
  it("is measured by its steps unless told otherwise: a name is enough, no number is asked for", async () => {
    const { engine, ctx } = await mountDialog();
    await expect.element(bySteps()).toHaveAttribute("aria-checked", "true");
    await expect.element(target()).not.toBeInTheDocument();
    await expect.element(create()).toBeDisabled();
    await userEvent.fill(title(), "  Open my own studio ");
    await userEvent.fill(page.getByRole("textbox", { name: "Description" }), "To work with my hands\nEvery day");
    await userEvent.fill(page.getByLabelText("Deadline"), "2027-12-31");
    await userEvent.click(create());
    const [g, ...rest] = engine.calls[0]!;
    expect(rest).toEqual([]);
    // An older client reads 0 → 1 without an error.
    expect(g!.patch.case === "goal" && g!.patch.value).toMatchObject({
      title: "Open my own studio",
      why: "To work with my hands\nEvery day",
      deadline: "2027-12-31",
      measure: GoalMeasure.STEPS,
      startValue: 0,
      targetValue: 1,
      startDate: TODAY,
      milestones: [],
      unit: "",
    });
    expect(ctx.ui.openGoal).toHaveBeenCalledWith(g!.id);
  });

  it("takes the life area it was asked for from, and the area's colour", async () => {
    const { engine } = await mountDialog({ area: "body" });
    await expect.element(page.getByRole("combobox", { name: "Life area" })).toHaveValue("body");
    await userEvent.fill(title(), "Run a marathon");
    await userEvent.click(create());
    const g = engine.calls[0]![0]!;
    expect(g.patch.case === "goal" && [g.patch.value.area, g.patch.value.color]).toEqual(["body", AREA_HUES.body]);
  });

  it("over a life page the new goal is pinned but does not open: it shows among the others there", async () => {
    const { engine, ctx, onclose } = await mountDialog({ onpage: true });
    await userEvent.fill(title(), "Read more");
    await userEvent.click(create());
    expect(engine.calls).toHaveLength(2);
    expect(ctx.ui.openGoal).not.toHaveBeenCalled();
    expect(onclose).toHaveBeenCalledOnce();
  });

  it("disables Add until the title, now and target are valid and the target differs from now", async () => {
    await mountDialog();
    await expect.element(create()).toBeDisabled();
    await userEvent.fill(title(), "Reach 10k");
    await userEvent.click(byNumber());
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

  it("milestones can be added once both ends are known", async () => {
    await mountDialog();
    await userEvent.click(byNumber());
    await openMore();
    await expect.element(page.getByRole("textbox", { name: "Add a milestone" })).toBeDisabled();
    await fillValid();
    await expect.element(page.getByRole("textbox", { name: "Add a milestone" })).toBeEnabled();
  });

  it("suggests 1k, 2.5k, 5k from 0 to 10,000; removing a chip and adding 7,500 keeps them sorted", async () => {
    await mountDialog();
    await fillValid();
    await openMore();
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

  it("More closed: starts today at now, no first check-in; the first goal is pinned and opened", async () => {
    const { engine, ctx, onclose } = await mountDialog();
    await expect.element(page.getByLabelText("Started on")).not.toBeInTheDocument();
    await fillValid();
    await userEvent.fill(unit(), "subscribers");
    await userEvent.click(create());
    const [g, ...rest] = engine.calls[0]!;
    expect(rest).toEqual([]);
    expect(g).toMatchObject({ entity: EntityKind.GOAL, op: Op.CREATE });
    const v = g!.patch.case === "goal" ? g!.patch.value : undefined;
    expect(v).toMatchObject({ title: "Reach 10k", measure: GoalMeasure.UNSPECIFIED, unit: "subscribers", prefix: "", startDate: TODAY, startValue: 0, targetValue: 10000, deadline: "", milestones: [1000, 2500, 5000] });
    const pin = engine.calls[1]![0]!;
    expect(pin).toMatchObject({ entity: EntityKind.USER_SETTINGS, op: Op.UPDATE });
    expect(pin.patch.case === "userSettings" && pin.patch.value.pinnedGoalId).toBe(g!.id);
    expect(ctx.ui.openGoal).toHaveBeenCalledWith(g!.id);
    expect(onclose).toHaveBeenCalledOnce();
  });

  it("a look into More without entering a start date or value never disables Create", async () => {
    await mountDialog();
    await fillValid();
    await openMore();
    await expect.element(create()).toBeEnabled();
  });

  it("names the goal it creates (a client-made id) and pins and opens that one", async () => {
    // Another goal arriving from the server meanwhile must not be taken for the new one.
    const { engine, ctx } = await mountDialog({ goals: [goal("g0")] });
    await fillValid();
    await userEvent.click(create());
    const g = engine.calls[0]![0]!;
    expect(g.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(engine.goals.has(g.id)).toBe(true);
    expect(ctx.ui.openGoal).toHaveBeenCalledWith(g.id);
  });

  it("a run that waits for the goal step's chunk pins and opens the goal once it lands, then closes", async () => {
    const { engine, ctx, commands, onclose } = await mountDialog();
    const real = commands.run.bind(commands);
    let landed: (() => void) | undefined;
    // The lazy path (`viaGoalStep`): the run answers a Promise; the step runs when the chunk lands.
    vi.spyOn(commands, "run").mockImplementation(((id: string, ...a: unknown[]) =>
      id === "goal.create"
        ? new Promise((resolve) => (landed = () => resolve(real(id as "goal.create", a[0] as never) === "ran" ? { ok: true } : { ok: false, error: "cancelled" })))
        : real(id as never, ...(a as []))) as typeof commands.run);
    await fillValid();
    await userEvent.click(create());
    expect(onclose).not.toHaveBeenCalled();
    expect(ctx.ui.openGoal).not.toHaveBeenCalled();
    landed!();
    await expect.poll(() => onclose.mock.calls.length).toBe(1);
    const g = engine.calls[0]![0]!;
    expect(ctx.ui.openGoal).toHaveBeenCalledWith(g.id);
    expect(engine.calls[1]![0]!.patch.case === "userSettings" && engine.calls[1]![0]!.patch.value.pinnedGoalId).toBe(g.id);
  });

  it("a refused create (no access: the paywall) keeps the dialog open", async () => {
    const { engine, ctx, onclose } = await mountDialog({ canEdit: false });
    await fillValid();
    await userEvent.click(create());
    expect(engine.calls).toEqual([]);
    expect(onclose).not.toHaveBeenCalled();
    expect(ctx.ui.openGoal).not.toHaveBeenCalled();
    await expect.element(title()).toHaveValue("Reach 10k");
  });

  it("does not pin when a goal is pinned already", async () => {
    const { engine, ctx } = await mountDialog({ goals: [goal("g0")], pinned: "g0" });
    await fillValid();
    await userEvent.click(create());
    expect(engine.calls).toHaveLength(1);
    expect(ctx.ui.openGoal).toHaveBeenCalledOnce();
  });

  it("a growing goal counts from zero: now is the first check-in, milestones only ahead", async () => {
    const { engine } = await mountDialog();
    await userEvent.fill(title(), "1k subscribers");
    await userEvent.click(byNumber());
    await userEvent.fill(now(), "500");
    await userEvent.fill(target(), "1000");
    await openMore();
    expect(msValues().every((m) => m > 500)).toBe(true);
    await userEvent.click(create());
    const [g, c] = engine.calls[0]!;
    expect(g!.patch.case === "goal" && [g!.patch.value.startValue, g!.patch.value.startDate]).toEqual([0, TODAY]);
    expect(c!.patch.case === "goalCheckin" && [c!.patch.value.date, c!.patch.value.value]).toEqual([TODAY, 500]);
  });

  it("a goal that goes down starts where the user is now, with no first check-in", async () => {
    const { engine } = await mountDialog();
    await userEvent.fill(title(), "Weight");
    await userEvent.click(byNumber());
    await userEvent.fill(now(), "92");
    await userEvent.fill(target(), "80");
    await userEvent.click(create());
    const [g, ...rest] = engine.calls[0]!;
    expect(rest).toEqual([]);
    expect(g!.patch.case === "goal" && g!.patch.value.startValue).toBe(92);
  });

  it("an earlier start: the start from the fields, now as the first check-in dated today", async () => {
    const { engine } = await mountDialog();
    await userEvent.fill(title(), "Subscribers");
    await userEvent.click(byNumber());
    await userEvent.fill(now(), "23,400");
    await userEvent.fill(target(), "50,000");
    await openMore();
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
    await openMore();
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
    await userEvent.fill(page.getByLabelText("Deadline"), "2026-12-13");
    await expect.element(create()).toBeDisabled();
    await userEvent.fill(page.getByLabelText("Deadline"), "2027-12-31");
    await expect.element(create()).toBeEnabled();
  });

  it("a goal that goes down suggests milestones toward the target", async () => {
    await mountDialog();
    await userEvent.fill(title(), "Weight");
    await userEvent.click(byNumber());
    await userEvent.fill(now(), "92");
    await userEvent.fill(target(), "80");
    await openMore();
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
    await openMore();
    await expect.element(page.getByLabelText("Started on")).toHaveValue("2025-09-01");
    await expect.element(page.getByRole("textbox", { name: "Value then" })).toHaveValue("1200");
    expect((page.getByLabelText("Started on").element() as HTMLInputElement).max).toBe("2025-10-01");
    expect(now().elements()).toEqual([]);
    expect(msValues()).toEqual([5000, 10000, 25000]);
    await expect.element(save()).toBeDisabled();
    await userEvent.fill(title(), "YouTube subscribers");
    await expect.element(save()).toBeEnabled();
    await userEvent.fill(title(), "YouTube");
    await expect.element(save()).toBeDisabled();
  });

  it("a start date after the earliest check-in is refused in the field", async () => {
    await mountDialog({ id: "yt", goals: [yt()], checkins: log() });
    await openMore();
    await userEvent.fill(page.getByLabelText("Started on"), "2025-11-01");
    await expect.element(save()).toBeDisabled();
    await expect.element(page.getByText("The start can't be after the first check-in")).toBeVisible();
  });

  it("changing the target drops the milestones outside and says so; Save sends only what changed", async () => {
    const { engine, onclose } = await mountDialog({ id: "yt", goals: [yt()], checkins: log() });
    await userEvent.fill(target(), "8,000");
    await expect.element(page.getByText("2 milestones no longer fit and will be removed")).toBeVisible();
    await openMore();
    expect(msValues()).toEqual([5000]);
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
    await openMore();
    expect(msValues()).toEqual([5000, 10000, 25000]);
    expect(page.getByRole("status").elements()).toEqual([]);
    await expect.element(save()).toBeDisabled();
  });

  it("a goal another zone started 'tomorrow' (the server allows today + 1) still edits; only a changed date is judged", async () => {
    const tomorrow = "2026-12-14";
    const { engine, onclose } = await mountDialog({ id: "yt", goals: [goal("yt", { title: "YouTube", startDate: tomorrow, targetValue: 50000 })], checkins: [goalCheckin("c1", "yt", { date: tomorrow, value: 10 })] });
    await openMore();
    expect((page.getByLabelText("Started on").element() as HTMLInputElement).max).toBe(tomorrow);
    await userEvent.fill(title(), "YouTube subscribers");
    await expect.element(save()).toBeEnabled();
    expect(page.getByRole("alert").elements()).toEqual([]);
    await userEvent.fill(page.getByLabelText("Started on"), "2026-12-15");
    await expect.element(page.getByText("The start can't be in the future")).toBeVisible();
    await expect.element(save()).toBeDisabled();
    await userEvent.fill(page.getByLabelText("Started on"), tomorrow);
    await userEvent.click(save());
    expect(engine.calls[0]![0]!.mask?.paths).toEqual(["title"]);
    expect(onclose).toHaveBeenCalledOnce();
  });

  it("a start value past a milestone drops it and says so; a start date change keeps the milestones", async () => {
    const { engine } = await mountDialog({ id: "yt", goals: [yt()], checkins: log() });
    await openMore();
    await userEvent.fill(page.getByRole("textbox", { name: "Value then" }), "6,000");
    await expect.element(page.getByText("1 milestone no longer fits and will be removed")).toBeVisible();
    expect(msValues()).toEqual([10000, 25000]);
    await userEvent.click(save());
    const [m] = engine.calls[0]!;
    expect(m!.mask?.paths).toEqual(["start_value", "milestones"]);
    expect(m!.patch.case === "goal" && [m!.patch.value.startValue, m!.patch.value.milestones]).toEqual([6000, [10000, 25000]]);
  });

  it("a start date change alone sends only the date", async () => {
    const { engine } = await mountDialog({ id: "yt", goals: [yt()], checkins: log() });
    await openMore();
    await userEvent.fill(page.getByLabelText("Started on"), "2025-08-01");
    expect(msValues()).toEqual([5000, 10000, 25000]);
    await userEvent.click(save());
    expect(engine.calls[0]![0]!.mask?.paths).toEqual(["start_date"]);
  });

  it("Save stays off for a change that rounds to the same value (50,000 → 50,000.004)", async () => {
    await mountDialog({ id: "yt", goals: [yt()], checkins: log() });
    await userEvent.fill(target(), "50,000.004");
    await expect.element(save()).toBeDisabled();
    await openMore();
    await userEvent.fill(page.getByRole("textbox", { name: "Value then" }), "1,200.001");
    await expect.element(save()).toBeDisabled();
  });

  it("another measure writes only the measure, and turned back before saving nothing changes", async () => {
    const { engine } = await mountDialog({ id: "yt", goals: [yt()], checkins: log() });
    await userEvent.click(bySteps());
    await expect.element(save()).toBeEnabled();
    await userEvent.click(byNumber());
    await expect.element(save()).toBeDisabled();
    await expect.element(target()).toHaveValue("50000");
    await userEvent.click(bySteps());
    await userEvent.click(save());
    const [m, ...rest] = engine.calls[0]!;
    expect(rest).toEqual([]);
    expect(m!.mask?.paths).toEqual(["measure"]);
    expect(m!.patch.case === "goal" && m!.patch.value.measure).toBe(GoalMeasure.STEPS);
  });

  it("a goal made by steps asks for its number from nothing once it is measured by one", async () => {
    const { engine } = await mountDialog({ id: "s", goals: [goal("s", { title: "Studio", measure: GoalMeasure.STEPS, startDate: TODAY, startValue: 0, targetValue: 1 })] });
    await userEvent.click(byNumber());
    await expect.element(target()).toHaveValue("");
    await expect.element(save()).toBeDisabled();
    await userEvent.fill(now(), "3");
    await userEvent.fill(target(), "12");
    await userEvent.click(save());
    const [g, c] = engine.calls[0]!;
    expect(g!.patch.case === "goal" && g!.patch.value).toMatchObject({ measure: GoalMeasure.UNSPECIFIED, targetValue: 12 });
    expect(c!.patch.case === "goalCheckin" && [c!.patch.value.date, c!.patch.value.value]).toEqual([TODAY, 3]);
  });

  it("a new area takes its colour along while the goal wore the old one's; a colour of its own stays", async () => {
    const wearing = async (color: string) => {
      const { engine } = await mountDialog({ id: "g", goals: [goal("g", { title: "Run", area: "body", color, startDate: TODAY, targetValue: 10 })] });
      await userEvent.selectOptions(page.getByRole("combobox", { name: "Life area" }), "work");
      await userEvent.click(save());
      const m = engine.calls[0]![0]!;
      cleanup();
      return [...(m.mask?.paths ?? [])].sort();
    };
    expect(await wearing(AREA_HUES.body!)).toEqual(["area", "color"]);
    expect(await wearing("pink")).toEqual(["area"]);
  });

  it("a refused edit (no access: the paywall) keeps the dialog open", async () => {
    const { engine, onclose } = await mountDialog({ id: "yt", goals: [yt()], checkins: log(), canEdit: false });
    await userEvent.fill(title(), "YouTube subscribers");
    await userEvent.click(save());
    expect(engine.calls).toEqual([]);
    expect(onclose).not.toHaveBeenCalled();
    await expect.element(title()).toHaveValue("YouTube subscribers");
  });

  it("closes when its goal is trashed", async () => {
    const { commands, onclose } = await mountDialog({ id: "yt", goals: [yt()], checkins: log() });
    commands.run("goal.delete", { id: "yt" });
    await expect.poll(() => onclose.mock.calls.length).toBe(1);
  });
});
