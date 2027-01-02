import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../ui/tokens.css";
import { EntityKind, GoalMeasure, Op, ScheduleKind, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { goalCheckin, task } from "../../../../test/sync-fixtures";
import { mountGoalPage, openHistory, TODAY, youtube, youtubeSteps, YT } from "../../../../test/goal-page-harness";

// The goal page (goals spec §6.2; the simple page, owner 2026-12-15): the name with its status, the current value and
// Log progress, the road with its passed milestones and the plan's ring, the next camp's distance, the steps and
// "+ Add a step"; one click under them opens the history (the three numbers, the chart, the last check-ins — a click
// edits or deletes one).

afterEach(() => vi.restoreAllMocks());

const stop = (value: number) => document.querySelector(`[data-stop="${value}"]`);
const historyRows = () => page.getByRole("list", { name: "Last check-ins" }).getByRole("listitem").all();

describe("GoalPage", () => {
  it("shows where the goal is: the value, the target, the status and Log progress", async () => {
    await mountGoalPage();
    await expect.element(page.getByRole("heading", { level: 1, name: "50,000 YouTube subscribers" })).toBeVisible();
    await expect.poll(() => document.querySelector("[data-current]")?.textContent).toBe("23,400");
    await expect.element(page.getByText("of 50,000 subscribers")).toBeVisible();
    await expect.element(page.getByRole("status", { name: "Status" })).toHaveTextContent("12 weeks behind plan");
    await expect.element(page.getByRole("button", { name: "Log progress" })).toHaveAttribute("aria-keyshortcuts", "L");
  });

  it("the road passes the milestones behind the user and shows the plan's ring ahead", async () => {
    await mountGoalPage();
    await expect.poll(() => stop(5000)?.hasAttribute("data-passed")).toBe(true);
    expect(stop(10000)!.hasAttribute("data-passed")).toBe(true);
    expect(stop(25000)!.hasAttribute("data-passed")).toBe(false);
    expect(stop(50000)!.hasAttribute("data-passed")).toBe(false);
    expect(document.querySelector("[data-marker]")!.getAttribute("data-value")).toBe("23400");
    expect(document.querySelector("[data-plan]")!.textContent).toContain("plan: 28k");
  });

  it("a stop under the marker keeps its label: the marker's pill shows only while it travels", async () => {
    const g = youtube({ startValue: 0, startDate: "2026-12-01", targetValue: 100, deadline: "", milestones: [25, 50] });
    await mountGoalPage({ goal: g, checkins: [goalCheckin("a", YT, { date: TODAY, value: 25 })] });
    await expect.poll(() => stop(25)?.hasAttribute("data-passed")).toBe(true);
    expect(stop(25)!.querySelector("text")!.textContent).toBe("25");
    expect(document.querySelector("[data-marker] .pill")).toBeNull();
    expect(stop(50)!.querySelector("text")!.textContent).toBe("50");
  });

  it("hides the plan's ring within 1.5 % of the user", async () => {
    // 0 → 100 from Dec 1 to Jan 10 (40 days): on Dec 13 the plan says 30.
    const g = youtube({ startValue: 0, startDate: "2026-12-01", targetValue: 100, deadline: "2027-01-10", milestones: [] });
    await mountGoalPage({ goal: g, checkins: [goalCheckin("a", YT, { date: TODAY, value: 30.5 })] });
    await expect.element(page.getByRole("status", { name: "Status" })).toHaveTextContent("On track");
    expect(document.querySelector("[data-marker]")).not.toBeNull();
    expect(document.querySelector("[data-plan]")).toBeNull();
  });

  it("the history, one click away: three numbers — the last 30 days, needed per month, the forecast", async () => {
    await mountGoalPage();
    expect(page.getByRole("region", { name: "Numbers" }).query()).toBeNull();
    expect(page.getByRole("region", { name: "History" }).query()).toBeNull();
    await openHistory();
    const numbers = page.getByRole("region", { name: "Numbers" });
    await expect.element(numbers).toBeVisible();
    const cards = numbers.element().querySelectorAll("[data-number]");
    expect([...cards].map((c) => c.getAttribute("data-number"))).toEqual(["Last 30 days", "Needed per month", "At this pace you finish"]);
    expect(cards[0]!.textContent).toContain("+");
  });

  it("on a wide area the page keeps one narrow column: the header, the road's card and the two under it share its edges", async () => {
    await page.viewport(1800, 900);
    const target = document.body.appendChild(document.createElement("div"));
    target.style.cssText = "position: fixed; inset: 0; display: flex";
    try {
      await mountGoalPage({ target });
      await expect.element(page.getByRole("region", { name: "Steps" })).toBeVisible();
      const box = (el: Element) => el.getBoundingClientRect();
      const head = box(document.querySelector("header")!);
      const card = (el: Element) => box(el.closest(".card")!);
      const steps = card(page.getByRole("region", { name: "Steps" }).element());
      const history = card(page.getByRole("button", { name: /^History/ }).element());
      const road = card(document.querySelector("[data-marker]")!);
      expect(road.width).toBeLessThan(target.getBoundingClientRect().width - 400);
      // The name has no card of its own and may stand in a little.
      for (const [r, inset] of [[head, 12], [steps, 2]] as const) expect(Math.abs(r.left - road.left)).toBeLessThan(inset);
      for (const [r, inset] of [[head, 12], [history, 2]] as const) expect(Math.abs(r.right - road.right)).toBeLessThan(inset);
    } finally {
      target.remove();
      await page.viewport(1280, 800);
    }
  });

  it("the history lists the last four check-ins with their deltas, newest first", async () => {
    await mountGoalPage();
    await openHistory();
    await expect.poll(async () => (await historyRows()).length).toBe(4);
    const rows = await historyRows();
    expect(rows.map((r) => r.element().textContent!.replace(/\s+/g, " ").trim())).toEqual([
      "Dec 8 23,400 +800",
      "Dec 1 22,600 +900",
      "Nov 15 21,700 +900",
      "Nov 1 20,800 +2,600",
    ]);
  });

  it("a click on a check-in offers Edit and Delete; Delete removes that day, Edit changes its value", async () => {
    const { engine } = await mountGoalPage();
    await openHistory();
    await userEvent.click(page.getByRole("button", { name: "Check-in Dec 1: 22,600" }));
    await expect.element(page.getByRole("menuitem", { name: "Edit" })).toBeVisible();
    await userEvent.click(page.getByRole("menuitem", { name: "Delete" }));
    const purge = engine.calls.at(-1)!;
    expect(purge.map((m) => [m.entity, m.op, m.id])).toEqual([[EntityKind.GOAL_CHECKIN, Op.PURGE, "c15"]]);
    await expect.element(page.getByRole("button", { name: "Check-in Dec 1: 22,600" })).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Check-in Oct 1: 18,200" })).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Check-in Nov 15: 21,700" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Edit" }));
    const field = page.getByRole("textbox", { name: "Value" });
    await expect.element(field).toHaveValue("21700");
    await userEvent.fill(field, "21900");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("button", { name: "Check-in Nov 15: 21,900" })).toBeVisible();
    expect(engine.checkins.get("c14")!.value).toBe(21900);
  });

  it("steps: the open steps, and a step's checkbox completes it", async () => {
    const { engine } = await mountGoalPage();
    const steps = page.getByRole("region", { name: "Steps" });
    await expect.element(steps.getByText("Thumbnail A/B test")).toBeVisible();
    expect(steps.getByText("Not a step").query()).toBeNull();
    await userEvent.click(steps.getByRole("checkbox", { name: /Thumbnail A\/B test/ }));
    await expect.poll(() => engine.tasks.get("s4")!.status).toBe(TaskStatus.DONE);
  });

  it("what is done stands under what is left, in a group Done; the last check-ins stand beside the steps", async () => {
    await mountGoalPage();
    const done = page.getByRole("group", { name: "Done" });
    await expect.element(done).toBeVisible();
    const ids = (root: Element) => [...root.querySelectorAll("[data-task-id]")].map((e) => e.getAttribute("data-task-id")).sort();
    expect(ids(done.element())).toEqual(["s1", "s2", "s3"]);
    const left = document.querySelector(".rows")!;
    expect(ids(left)).toEqual(["s4", "s5"]);
    expect(done.element().getBoundingClientRect().top).toBeGreaterThan(left.getBoundingClientRect().bottom - 1);
    expect(page.getByRole("button", { name: /^History/ }).element().getBoundingClientRect().left).toBeGreaterThan(left.getBoundingClientRect().right - 1);
  });

  it("while the history is closed the last check-ins stand there, newest first", async () => {
    await mountGoalPage();
    const logged = () => [...document.querySelectorAll(".goal-logged")].map((e) => [...e.children].map((c) => c.textContent?.trim()).join(" "));
    await expect.poll(logged).toEqual(["Dec 8 23,400 +800", "Dec 1 22,600 +900", "Nov 15 21,700 +900", "Nov 1 20,800 +2,600"]);
    await openHistory();
    await expect.poll(logged).toEqual([]);
  });

  it("a goal logged only on its start day shows a note for the chart, not a flat line", async () => {
    const g = youtube({ startValue: 0, startDate: TODAY, targetValue: 100, deadline: "", milestones: [] });
    await mountGoalPage({ goal: g, checkins: [goalCheckin("a", YT, { date: TODAY, value: 10 })] });
    await openHistory();
    await expect.element(page.getByText("Log progress on another day to see your curve.")).toBeVisible();
    expect(document.querySelector('section[aria-label="History"] svg')).toBeNull();
  });

  it("the road shows the goal's done steps as stones behind the user; an open step has none", async () => {
    await mountGoalPage();
    await expect.poll(() => document.querySelectorAll("[data-step-marker]").length).toBe(3);
    const done = [...document.querySelectorAll("[data-step-done]")].map((e) => e.getAttribute("data-step-marker"));
    expect(done.sort()).toEqual(["s1", "s2", "s3"]);
    const midX = (el: Element) => {
      const r = el.getBoundingClientRect();
      return (r.left + r.right) / 2;
    };
    const me = midX(document.querySelector("[data-marker] [data-mascot]")!);
    for (const id of ["s1", "s2", "s3"]) expect(midX(document.querySelector(`[data-step-marker="${id}"]`)!)).toBeLessThan(me);
    for (const id of ["s4", "s5"]) expect(document.querySelector(`[data-step-marker="${id}"]`)).toBeNull();
    expect(document.querySelector('[data-step-marker="t1"]')).toBeNull();
  });

  it("a stone and its step's row light together on hover; a click on a stone opens the step", async () => {
    const { commands } = await mountGoalPage();
    const run = vi.spyOn(commands, "run");
    const stone = (id: string) => document.querySelector<SVGGElement>(`[data-step-marker="${id}"]`)!;
    const row = (id: string) => document.querySelector(`[data-task-id="${id}"]`)!;
    await expect.poll(() => stone("s1")).not.toBeNull();
    await userEvent.hover(stone("s1"));
    await expect.poll(() => row("s1").classList.contains("highlighted")).toBe(true);
    await userEvent.hover(row("s2"));
    await expect.poll(() => stone("s2").classList.contains("active")).toBe(true);
    expect(row("s1").classList.contains("highlighted")).toBe(false);
    await userEvent.click(stone("s1"));
    expect(run).toHaveBeenCalledWith("task.open", { id: "s1", mode: "full" });
  });

  it("the stones stay out of the tab order: the steps list is the keyboard's way to a step", async () => {
    await mountGoalPage();
    await expect.poll(() => document.querySelectorAll("[data-step-marker]").length).toBeGreaterThan(0);
    for (const el of document.querySelectorAll("[data-step-marker]")) expect(el.getAttribute("tabindex")).toBeNull();
    expect(document.querySelector("[data-marker]")!.closest("svg")!.getAttribute("role")).toBe("img");
  });

  it("⋯ holds the goal's commands: Edit goal…, Pin to top bar, Delete goal", async () => {
    const { commands } = await mountGoalPage();
    const run = vi.spyOn(commands, "run");
    await userEvent.click(page.getByRole("button", { name: "Goal actions" }));
    const labels = () => [...document.querySelectorAll('[role="menuitem"] .label')].map((el) => el.textContent?.trim() ?? "");
    await expect.poll(labels).toEqual(["Edit goal…", "Pin to top bar", "Delete goal"]);
    await userEvent.click(page.getByRole("menuitem", { name: /Pin to top bar/ }));
    expect(run).toHaveBeenCalledWith("goal.pin", { id: YT });
  });

  it("under the road, the one number to chase: how far the next camp is, and the week's gain", async () => {
    await mountGoalPage();
    await expect.poll(() => document.querySelector("[data-next]")?.textContent?.replace(/\s+/g, " ").trim()).toBe("1.6k to the 25k camp 12 weeks behind plan +800 this week");
    await expect.element(page.getByText("45%", { exact: true })).toBeVisible();
  });

  it("past the last camp the next line counts to the summit", async () => {
    const g = youtube({ startValue: 0, startDate: "2026-12-01", targetValue: 100, deadline: "", milestones: [25] });
    await mountGoalPage({ goal: g, checkins: [goalCheckin("a", "yt", { date: "2026-12-01", value: 40 })] });
    await expect.poll(() => document.querySelector("[data-next]")?.textContent?.replace(/\s+/g, " ").trim()).toBe("60 to the summit");
  });

  it("a reached goal: the next line says the summit is reached", async () => {
    const g = youtube({ startValue: 0, startDate: "2026-12-01", targetValue: 100, deadline: "", milestones: [25] });
    await mountGoalPage({ goal: g, checkins: [goalCheckin("a", "yt", { date: "2026-12-01", value: 100 })] });
    await expect.poll(() => document.querySelector("[data-next]")?.textContent?.replace(/\s+/g, " ").trim()).toBe("Summit reached");
  });

  it("+ Add a step creates a task in the Inbox linked to the goal", async () => {
    const { engine } = await mountGoalPage();
    await userEvent.click(page.getByRole("button", { name: "Add a step" }));
    const field = page.getByRole("combobox", { name: "New step" });
    await expect.element(field).toHaveFocus();
    await userEvent.keyboard("Cut three Shorts{Enter}");
    await expect.element(page.getByRole("region", { name: "Steps" }).getByText("Cut three Shorts")).toBeVisible();
    const created = [...engine.tasks.values()].find((t) => t.title === "Cut three Shorts")!;
    expect(created).toMatchObject({ listId: "inbox", goalId: YT, status: TaskStatus.TODO });
    await expect.element(field).toHaveValue("");
  });
});

describe("GoalPage of a goal by its steps (ADR 0100)", () => {
  const studio = () => youtube({ title: "Open my own studio", measure: GoalMeasure.STEPS, why: "To work with my hands", area: "work", startValue: 0, startDate: "2026-12-01", targetValue: 1, milestones: [], unit: "", deadline: "2027-12-31" });

  it("shows its description, the life area and the ring of its steps; nothing of a number", async () => {
    await mountGoalPage({ goal: studio(), checkins: [] });
    await expect.element(page.getByText("To work with my hands", { exact: true })).toBeVisible();
    await expect.element(page.getByText("Craft", { exact: true })).toBeVisible();
    // Three of five.
    await expect.element(page.getByRole("img", { name: "60%" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Log progress" })).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: /^History/ })).not.toBeInTheDocument();
    expect(document.querySelector("[data-current], [data-marker], [data-next]")).toBeNull();
  });

  it("the ring follows a tick; a step that will not be done and one that repeats are not counted", async () => {
    const extra = [task("w1", { listId: "inbox", title: "Rent a hall", goalId: YT, status: TaskStatus.WONT_DO }), task("r1", { listId: "inbox", title: "Draw every week", goalId: YT, rrule: "FREQ=WEEKLY", scheduleKind: ScheduleKind.ALL_DAY, startDate: TODAY, endDate: TODAY })];
    await mountGoalPage({ goal: studio(), checkins: [], tasks: [...youtubeSteps(), ...extra] });
    const steps = page.getByRole("region", { name: "Steps" });
    await expect.element(page.getByRole("img", { name: "60%" })).toBeVisible();
    await expect.element(steps.getByText("Draw every week")).toBeVisible();
    await userEvent.click(steps.getByRole("checkbox", { name: /Thumbnail A\/B test/ }));
    await expect.element(page.getByRole("img", { name: "80%" })).toBeVisible();
  });

  it("goes back to where it was opened from: the calendar, or the goals", async () => {
    const { screen } = await mountGoalPage({ goal: studio(), checkins: [] });
    await expect.element(page.getByRole("button", { name: "← Calendar" })).toBeVisible();
    await screen.unmount();
    await mountGoalPage({ goal: studio(), checkins: [], beside: false });
    await expect.element(page.getByRole("button", { name: "← Goals" })).toBeVisible();
  });
});

describe("GoalPage's description (spec 2027-01-02)", () => {
  const field = () => page.getByRole("textbox", { name: "Description" });
  const add = () => page.getByRole("button", { name: "Add a description…" });
  const why = (engine: { goals: ReadonlyMap<string, { why: string }> }) => engine.goals.get(YT)!.why;

  it("an empty one is asked for; leaving the field saves it with its line breaks, and a press edits it", async () => {
    const { engine } = await mountGoalPage();
    await userEvent.click(add());
    await expect.element(field()).toHaveFocus();
    await userEvent.fill(field(), "  Real people, not friends\nOnly from the site ");
    await userEvent.tab();
    await expect.element(field()).not.toBeInTheDocument();
    expect(why(engine)).toBe("Real people, not friends\nOnly from the site");
    await userEvent.click(page.getByText(/^Real people, not friends/));
    await expect.element(field()).toHaveValue("Real people, not friends\nOnly from the site");
  });

  it("Esc saves and gives the focus back; an unchanged text writes nothing", async () => {
    const { engine } = await mountGoalPage({ goal: youtube({ why: "Mine" }) });
    const edit = page.getByRole("button", { name: "Edit description" });
    const open = async () => {
      (edit.element() as HTMLElement).focus();
      await userEvent.keyboard("{Enter}");
      await expect.element(field()).toHaveFocus();
    };
    const before = engine.calls.length;
    await open();
    await userEvent.keyboard("{Escape}");
    await expect.element(edit).toHaveFocus();
    expect(engine.calls.length).toBe(before);
    await open();
    await userEvent.keyboard(" and hers{Escape}");
    expect(why(engine)).toBe("Mine and hers");
    expect(engine.calls.length).toBe(before + 1);
  });

  it("text being typed is saved when the tab hides and when the page closes", async () => {
    const { engine, screen } = await mountGoalPage();
    await userEvent.click(add());
    await userEvent.fill(field(), "Half a");
    engine.hide();
    expect(why(engine)).toBe("Half a");
    await userEvent.fill(field(), "Half a thought");
    await screen.unmount();
    expect(why(engine)).toBe("Half a thought");
  });

  it("a long one is cut until Show more", async () => {
    await mountGoalPage({ goal: youtube({ why: Array.from({ length: 12 }, (_, i) => `Line ${i + 1}`).join("\n") }) });
    const text = () => page.getByText(/^Line 1/).element();
    const cut = () => text().scrollHeight > text().clientHeight + 1;
    await expect.element(page.getByRole("button", { name: "Show more" })).toBeVisible();
    expect(cut()).toBe(true);
    await userEvent.click(page.getByRole("button", { name: "Show more" }));
    await expect.element(page.getByRole("button", { name: "Show less" })).toBeVisible();
    expect(cut()).toBe(false);
  });

  it("without access it reads only", async () => {
    await mountGoalPage({ goal: youtube({ why: "Mine" }), canEdit: false });
    await userEvent.click(page.getByText("Mine", { exact: true }));
    await expect.element(field()).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Edit description" })).not.toBeInTheDocument();
  });
});
