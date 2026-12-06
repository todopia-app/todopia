import { expect, test, type Locator } from "@playwright/test";
import { calendar, card, compactEditor, listRow, seedTasks, seededTitle, sidebar, signedInPage } from "./session";

// The focus ring and the selection outline are for the keyboard (owner, 2026-11-18, `ui/input-modality.ts`):
// a click, then `Esc`, leaves no ring on the card the editor came from; `j` shows the selection's.

const outlineStyle = (el: Locator) => el.evaluate((n) => getComputedStyle(n).outlineStyle);

test("a click and Esc leave no ring on the card; j brings the selection's ring", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  await seedTasks(page, workspaceId, 1, { repeat: { share: 1, rrules: ["FREQ=DAILY"] } });
  const one = card(page, seededTitle(0)).first();
  await expect(one).toBeVisible();

  await one.locator(".open").click();
  await expect(compactEditor(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(compactEditor(page)).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("data-input", "pointer");
  await expect(one).toHaveClass(/selected/); // still the selection, so `j` / `k` start from it
  expect(await outlineStyle(one)).toBe("none");
  expect(await one.locator(".open").evaluate((n) => getComputedStyle(n).outlineStyle)).toBe("none");

  await page.keyboard.press("j");
  await expect(page.locator("html")).toHaveAttribute("data-input", "keyboard");
  // `j` stepped to the next occurrence: the one selected card is outlined.
  await expect.poll(() => outlineStyle(calendar(page).locator(".card.selected"))).toBe("solid");
});

// Owner, 2026-11-22: `Esc` takes every ring away, wherever focus is; a click leaves no focus look behind; a keyboard
// user reaches an editor opened with `Enter` with `Tab`, as if it stood right after its card.

test("Esc takes a keyboard ring away and leaves focus in place; the next Tab brings it back", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const more = sidebar(page).getByRole("button", { name: "More", exact: true });
  await more.focus();
  await page.keyboard.press("Tab");
  const search = sidebar(page).getByRole("searchbox", { name: "Search tasks" });
  await expect(search).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(more).toBeFocused();
  await expect(page.locator("html")).toHaveAttribute("data-input", "keyboard");
  expect(await outlineStyle(more)).toBe("solid");

  await page.keyboard.press("Escape");
  await expect(page.locator("html")).toHaveAttribute("data-input", "pointer");
  await expect(more).toBeFocused();
  expect(await outlineStyle(more)).toBe("none");

  await page.keyboard.press("Tab");
  await expect(search).toBeFocused();
  await expect(page.locator("html")).toHaveAttribute("data-input", "keyboard");
});

test("a click on a list's chevron leaves its row at rest: the count, not the add button", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const inbox = listRow(page, "Inbox");
  const add = inbox.getByRole("button", { name: "Add task at the top of Inbox" });
  await inbox.getByRole("button", { name: "Collapse Inbox" }).click();
  await page.mouse.move(5, 300);
  await expect(inbox.getByRole("button", { name: "Expand Inbox" })).toBeFocused();
  await expect(add).toBeHidden();
  // The keyboard brings the row's focus look back.
  await page.keyboard.press("Tab");
  await expect(add).toBeVisible();
});

test("the editor opened with Enter is reached with Tab from its card, and Shift+Tab comes back", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  await seedTasks(page, workspaceId, 1, { repeat: { share: 1, rrules: ["FREQ=DAILY"] } });
  const open = card(page, seededTitle(0)).first().locator(".open");
  await expect(open).toBeVisible();
  await open.focus();
  await page.keyboard.press("Enter");
  const editor = compactEditor(page);
  await expect(editor).toBeVisible();
  await expect(open).toBeFocused(); // a titled task's open leaves focus on the card (its keys work at once)

  await page.keyboard.press("Tab");
  await expect.poll(() => editor.evaluate((e) => e.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Shift+Tab");
  await expect(open).toBeFocused();
});
