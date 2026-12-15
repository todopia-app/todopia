import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../ui/tokens.css";
import { EntityKind, Op, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { goalCheckin } from "../../../../test/sync-fixtures";
import { mountGoalPage, openHistory, TODAY, youtube, YT } from "../../../../test/goal-page-harness";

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

  it("on a wide area the page keeps one narrow column: the header, the road and the steps share its edges", async () => {
    await page.viewport(1800, 900);
    const target = document.body.appendChild(document.createElement("div"));
    target.style.cssText = "position: fixed; inset: 0; display: flex";
    try {
      await mountGoalPage({ target });
      await expect.element(page.getByRole("region", { name: "Steps" })).toBeVisible();
      const box = (el: Element) => el.getBoundingClientRect();
      const head = box(document.querySelector("header")!);
      const steps = box(page.getByRole("region", { name: "Steps" }).element());
      const road = box(document.querySelector("[data-marker]")!.closest("svg")!);
      expect(road.width).toBeLessThan(target.getBoundingClientRect().width - 400);
      for (const r of [head, steps]) expect(Math.abs(r.left - road.left)).toBeLessThan(2);
      expect(Math.abs(head.right - road.right)).toBeLessThan(2);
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

  it("steps stand in two columns: what is left under Steps, what is done in a group Done beside it", async () => {
    await mountGoalPage();
    const done = page.getByRole("group", { name: "Done" });
    await expect.element(done).toBeVisible();
    const ids = (root: Element) => [...root.querySelectorAll("[data-task-id]")].map((e) => e.getAttribute("data-task-id")).sort();
    expect(ids(done.element())).toEqual(["s1", "s2", "s3"]);
    expect(ids(document.querySelector(".rows")!)).toEqual(["s4", "s5"]);
    expect(done.element().getBoundingClientRect().left).toBeGreaterThan(document.querySelector(".rows")!.getBoundingClientRect().right - 1);
  });

  it("the History row tells the last check-in while closed and the count once open", async () => {
    await mountGoalPage();
    const toggle = page.getByRole("button", { name: /^History/ });
    const text = () => toggle.element().textContent?.replace(/\s+/g, " ").trim();
    await expect.poll(text).toMatch(/^History Dec \d+ · 23,400 · \+/);
    await openHistory();
    await expect.poll(text).toMatch(/^History \d+ check-ins$/);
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
    await expect.poll(() => document.querySelector("[data-next]")?.textContent?.replace(/\s+/g, " ").trim()).toBe("1.6k to the 25k camp +800 this week 3 steps done · since Sep 2025");
    await expect.element(page.getByText("45%", { exact: true })).toBeVisible();
  });

  it("past the last camp the next line counts to the summit", async () => {
    const g = youtube({ startValue: 0, startDate: "2026-12-01", targetValue: 100, deadline: "", milestones: [25] });
    await mountGoalPage({ goal: g, checkins: [goalCheckin("a", "yt", { date: "2026-12-01", value: 40 })] });
    await expect.poll(() => document.querySelector("[data-next]")?.textContent?.replace(/\s+/g, " ").trim()).toBe("60 to the summit 3 steps done · since Dec 2026");
  });

  it("a reached goal: the next line says the summit is reached", async () => {
    const g = youtube({ startValue: 0, startDate: "2026-12-01", targetValue: 100, deadline: "", milestones: [25] });
    await mountGoalPage({ goal: g, checkins: [goalCheckin("a", "yt", { date: "2026-12-01", value: 100 })] });
    await expect.poll(() => document.querySelector("[data-next]")?.textContent?.replace(/\s+/g, " ").trim()).toBe("Summit reached 3 steps done · since Dec 2026");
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
