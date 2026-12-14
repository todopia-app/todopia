import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../ui/tokens.css";
import { EntityKind, Op, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { goalCheckin } from "../../../../test/sync-fixtures";
import { mountGoalPage, TODAY, youtube, YT } from "../../../../test/goal-page-harness";

// The goal page (goals spec §6.2): the header with the current value and the status, the road with its passed
// milestones and the plan's ring, the three numbers, the history's last check-ins (a click edits or deletes one), the
// steps with this week's count and "+ Add a step".

afterEach(() => vi.restoreAllMocks());

const stop = (value: number) => document.querySelector(`[data-stop="${value}"]`);
const historyRows = () => page.getByRole("list", { name: "Last check-ins" }).getByRole("listitem").all();

describe("GoalPage", () => {
  it("shows where the goal is: the value, the target, the status and Log progress", async () => {
    await mountGoalPage();
    await expect.element(page.getByRole("heading", { level: 1, name: "50,000 YouTube subscribers" })).toBeVisible();
    await expect.element(page.getByText("Started Sep 1, 2025 at 1,200 · deadline Dec 31, 2027")).toBeVisible();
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

  it("a goal counted from zero says only when it started; a stop under the marker drops its label for the marker's pill", async () => {
    const g = youtube({ startValue: 0, startDate: "2026-12-01", targetValue: 100, deadline: "", milestones: [25, 50] });
    await mountGoalPage({ goal: g, checkins: [goalCheckin("a", YT, { date: TODAY, value: 25 })] });
    await expect.element(page.getByText("Started Dec 1, 2026", { exact: true })).toBeVisible();
    await expect.poll(() => stop(25)?.hasAttribute("data-passed")).toBe(true);
    expect(stop(25)!.querySelector("text")).toBeNull();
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

  it("three numbers: the last 30 days, needed per month, the forecast", async () => {
    await mountGoalPage();
    const numbers = page.getByRole("region", { name: "Numbers" });
    await expect.element(numbers).toBeVisible();
    const cards = numbers.element().querySelectorAll("[data-number]");
    expect([...cards].map((c) => c.getAttribute("data-number"))).toEqual(["Last 30 days", "Needed per month", "At this pace you finish"]);
    expect(cards[0]!.textContent).toContain("+");
  });

  it("on a wide area every row keeps the page's column: the numbers line up with the header and the columns", async () => {
    await page.viewport(1800, 900);
    const target = document.body.appendChild(document.createElement("div"));
    target.style.cssText = "position: fixed; inset: 0; display: flex";
    try {
      await mountGoalPage({ target });
      await expect.element(page.getByRole("region", { name: "Numbers" })).toBeVisible();
      const box = (el: Element) => el.getBoundingClientRect();
      const numbers = box(page.getByRole("region", { name: "Numbers" }).element());
      const head = box(document.querySelector("header")!);
      const history = box(page.getByRole("region", { name: "History" }).element());
      const steps = box(page.getByRole("region", { name: "Steps" }).element());
      const road = box(document.querySelector("[data-marker]")!.closest("svg")!);
      expect(numbers.width).toBeLessThan(target.getBoundingClientRect().width - 200);
      for (const r of [head, road, history]) expect(Math.abs(r.left - numbers.left)).toBeLessThan(24);
      expect(Math.abs(steps.right - numbers.right)).toBeLessThan(24);
    } finally {
      target.remove();
      await page.viewport(1280, 800);
    }
  });

  it("the history lists the last four check-ins with their deltas, newest first", async () => {
    await mountGoalPage();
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

  it("steps: this week's count, the open steps, and a step's checkbox completes it", async () => {
    const { engine } = await mountGoalPage();
    const steps = page.getByRole("region", { name: "Steps" });
    await expect.element(steps.getByText("This week: 3 steps done for this goal")).toBeVisible();
    await expect.element(steps.getByText("Thumbnail A/B test")).toBeVisible();
    expect(steps.getByText("Not a step").query()).toBeNull();
    await userEvent.click(steps.getByRole("checkbox", { name: /Thumbnail A\/B test/ }));
    await expect.poll(() => engine.tasks.get("s4")!.status).toBe(TaskStatus.DONE);
    await expect.element(steps.getByText("This week: 4 steps done for this goal")).toBeVisible();
  });

  it("no step done this week: no week band", async () => {
    await mountGoalPage({ tasks: [] });
    await expect.element(page.getByRole("button", { name: "Add a step" })).toBeVisible();
    expect(page.getByRole("region", { name: "Steps" }).getByText(/This week/).query()).toBeNull();
  });

  it("+ Add a step creates a task in the Inbox linked to the goal", async () => {
    const { engine } = await mountGoalPage();
    await userEvent.click(page.getByRole("button", { name: "Add a step" }));
    const field = page.getByRole("textbox", { name: "New step" });
    await expect.element(field).toHaveFocus();
    await userEvent.keyboard("Cut three Shorts{Enter}");
    await expect.element(page.getByRole("region", { name: "Steps" }).getByText("Cut three Shorts")).toBeVisible();
    const created = [...engine.tasks.values()].find((t) => t.title === "Cut three Shorts")!;
    expect(created).toMatchObject({ listId: "inbox", goalId: YT, status: TaskStatus.TODO });
    await expect.element(field).toHaveValue("");
  });
});
