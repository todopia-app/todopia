import { expect, test } from "@playwright/test";
import { createTasksIn, indicator, modKey, openEditor, scroller, sidebar, signedInPage, startDrag, taskRow, taskTree, undo } from "./session";

// Dropping a task inside another task in the sidebar (spec M2c §5.3): nesting, ordering among
// subtasks, and the depth limit of 10 for a whole subtree. The gesture helpers are shared with
// `dnd.spec.ts` (`session.ts`).

test("tasks: dropping inside another task nests it; before / after place it among the subtasks; ⌘Z restores each step", async ({
  browser,
}) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["A", "B", "C"]);
  await expect.poll(() => taskTree(page)).toEqual(["• A", "• B", "• C"]);

  // Inside A (the middle of its row): B becomes its subtask, and A gets a chevron.
  let d = await startDrag(page, taskRow(page, "B"));
  await d.over(taskRow(page, "A"));
  await expect(sidebar(page).locator(".inside")).toHaveCount(1);
  await d.drop();
  await expect.poll(() => taskTree(page)).toEqual(["• A ▾", "  • B", "• C"]);

  // C inside A too, then C before B: both are A's subtasks, in that order.
  d = await startDrag(page, taskRow(page, "C"));
  await d.over(taskRow(page, "A"));
  await d.drop();
  await expect.poll(() => taskTree(page)).toEqual(["• A ▾", "  • B", "  • C"]);
  d = await startDrag(page, taskRow(page, "C"));
  await d.over(taskRow(page, "B"), 0.1);
  await expect(sidebar(page).locator(".gap")).toHaveCount(1); // the free row the drop opens
  await d.drop();
  await expect.poll(() => taskTree(page)).toEqual(["• A ▾", "  • C", "  • B"]);

  // The bottom quarter of A's row: after A at its own level, C is a top-level task again.
  d = await startDrag(page, taskRow(page, "C"));
  await d.over(taskRow(page, "A"), 0.9);
  await d.drop();
  await expect.poll(() => taskTree(page)).toEqual(["• A ▾", "  • B", "• C"]);

  await undo(page);
  await expect.poll(() => taskTree(page)).toEqual(["• A ▾", "  • C", "  • B"]);
  await undo(page);
  await expect.poll(() => taskTree(page)).toEqual(["• A ▾", "  • B", "  • C"]);
  await undo(page);
  await expect.poll(() => taskTree(page)).toEqual(["• A ▾", "  • B", "• C"]);
  await undo(page);
  await expect.poll(() => taskTree(page)).toEqual(["• A", "• B", "• C"]);
  await page.context().close();
});

test("tasks: a subtree that would end deeper than 10 levels is blocked and writes nothing; one level less is fine", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const chain = Array.from({ length: 9 }, (_, i) => `T${i + 1}`);
  await createTasksIn(page, "Inbox", ["T1", "X"]);
  // T1 > T2 > … > T9, each made from the previous one's editor (the subtask field, then a click on it).
  let editor = await openEditor(page, "T1");
  for (const title of chain.slice(1)) {
    const field = editor.getByRole("textbox", { name: "Add subtask" });
    await field.fill(title);
    await field.press("Enter");
    await editor.getByRole("region", { name: /^Subtasks/ }).getByRole("button", { name: title, exact: true }).click();
    await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue(title);
  }
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  // X gets one subtask, Y (last, so it is the top of the undo stack): X is a subtree of height 2.
  editor = await openEditor(page, "X");
  await editor.getByRole("textbox", { name: "Add subtask" }).fill("Y");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  const chainTree = chain.map((t, i) => `${"  ".repeat(i)}• ${t}${i < 8 ? " ▾" : ""}`);
  const before = [...chainTree, "• X ▾", "  • Y"];
  await expect.poll(() => taskTree(page)).toEqual(before);

  // X (with Y) inside T9: X would be level 10 but Y level 11. Refused, shown as "not allowed", nothing is written.
  let d = await startDrag(page, taskRow(page, "X"));
  await d.over(taskRow(page, "T9"));
  await expect(scroller(page)).toHaveAttribute("data-drop", "none");
  await expect(scroller(page)).toHaveClass(/blocked/);
  await expect(indicator(page)).toHaveCount(0);
  await d.drop();
  await expect(scroller(page)).not.toHaveAttribute("data-drop", /.*/);
  await expect.poll(() => taskTree(page)).toEqual(before);
  // Nothing was written: the last step on the undo stack is still Y's creation.
  await undo(page);
  await expect.poll(() => taskTree(page)).toEqual([...chainTree, "• X"]);
  await page.keyboard.press(`${await modKey(page)}+Shift+z`);
  await expect.poll(() => taskTree(page)).toEqual(before);

  // Inside T8 it is levels 9 and 10: allowed, and Y moves with X.
  d = await startDrag(page, taskRow(page, "X"));
  await d.over(taskRow(page, "T8"));
  await expect(scroller(page)).toHaveAttribute("data-drop", "ok");
  await d.drop();
  await expect.poll(() => taskTree(page)).toEqual([...chainTree, `${"  ".repeat(8)}• X ▾`, `${"  ".repeat(9)}• Y`]);
  await page.context().close();
});
