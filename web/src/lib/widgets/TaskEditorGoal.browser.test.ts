import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { goal, task, ts } from "../../../test/sync-fixtures";
import { setup } from "../../../test/task-editor-harness";

// The editor's Goal chip (goals spec §6.7): a menu of the live goals and "None", radio-checked, running `task.setGoal`.

const goals = () => [goal("g1", { title: "Subscribers", sortKey: "a" }), goal("g2", { title: "Run", sortKey: "b" }), goal("gt", { title: "Old", sortKey: "c", deletedAt: ts(5), trashBatchId: "x" })];

describe("TaskEditor goal chip", () => {
  it("reads None for a task with no goal, and sits after the List chip", async () => {
    const s = await setup({ goals: goals() });
    const chip = s.screen.getByRole("button", { name: "Goal: None" });
    await expect.element(chip).toBeVisible();
    const listChip = s.screen.getByRole("button", { name: "List: Inbox" }).element();
    expect(listChip.compareDocumentPosition(chip.element()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("lists the live goals in order and None, filters by query, checks the current one, and runs task.setGoal", async () => {
    const s = await setup({ goals: goals(), tasks: [task("t1", { title: "Buy a gift", listId: "l1", goalId: "g2" })] });
    await userEvent.click(s.screen.getByRole("button", { name: "Goal: Run" }));
    const items = s.screen.getByRole("option");
    expect([...items.elements()].map((e) => e.querySelector(".name")?.textContent?.trim())).toEqual(["Subscribers", "Run", "None"]);
    await expect.element(s.screen.getByRole("option", { name: /Run/ })).toHaveAttribute("aria-current", "true");
    await expect.element(s.screen.getByRole("option", { name: /Subscribers/ })).not.toHaveAttribute("aria-current");

    await userEvent.fill(s.screen.getByRole("combobox", { name: "Filter goals…" }), "sub");
    expect([...s.screen.getByRole("option").elements()].map((e) => e.querySelector(".name")?.textContent?.trim())).toEqual(["Subscribers"]);
    await userEvent.click(s.screen.getByRole("option", { name: /Subscribers/ }));
    expect(s.run).toHaveBeenCalledWith("task.setGoal", { taskIds: ["t1"], goalId: "g1" });
    await expect.element(s.screen.getByRole("button", { name: "Goal: Subscribers" })).toBeVisible();

    await userEvent.click(s.screen.getByRole("button", { name: "Goal: Subscribers" }));
    await userEvent.click(s.screen.getByRole("option", { name: "None" }));
    expect(s.run).toHaveBeenCalledWith("task.setGoal", { taskIds: ["t1"], goalId: "" });
    await expect.element(s.screen.getByRole("button", { name: "Goal: None" })).toBeVisible();
  });

  it("reads a task linked to a trashed or missing goal as None", async () => {
    for (const goalId of ["gt", "nope"]) {
      const s = await setup({ goals: goals(), tasks: [task("t1", { title: "Buy a gift", listId: "l1", goalId })] });
      await expect.element(s.screen.getByRole("button", { name: "Goal: None" })).toBeVisible();
      await s.screen.unmount();
    }
  });
});
