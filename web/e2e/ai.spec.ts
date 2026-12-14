import { expect, test } from "@playwright/test";
import { catalog } from "../src/lib/assistants/catalog";

// The public /ai page (docs/specs/2026-12-13-ai-assistants-design.md §1.3): the tiles as one radio group that shows
// the steps of the chosen assistant, the Copy buttons, the developers' part collapsed, and none of the app's bundle.

const entries = catalog("https://todopia.app");

test.beforeEach(async ({ page, context }) => {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false }));
  await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => undefined);
});

test("the tiles switch the steps, by click and by arrow keys, with one tab stop", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/ai");
  await expect(page.getByRole("heading", { level: 1, name: "Plan your day by talking to your AI assistant" })).toBeVisible();
  await expect(page.locator('link[href*="/assets/ui-"], script[src*="/assets/ui-"]')).toHaveCount(0);

  const group = page.getByRole("radiogroup", { name: "Your assistant" });
  await expect(group.getByRole("radio")).toHaveCount(entries.length);
  const claude = group.getByRole("radio", { name: "Claude", exact: true });
  await expect(claude).toBeChecked();
  await expect(page.locator("#assistant-claude")).toBeVisible();
  await expect(page.locator("#assistant-codex")).toBeHidden();
  await expect(group.locator('[tabindex="0"]')).toHaveCount(1);

  await group.getByRole("radio", { name: "Codex" }).click();
  await expect(page.locator("#assistant-codex")).toBeVisible();
  await expect(page.locator("#assistant-claude")).toBeHidden();
  await expect(page.locator("#assistant-codex")).toContainText("codex mcp add todopia");

  await page.getByRole("radio", { name: "Codex" }).press("ArrowRight");
  await expect(group.getByRole("radio", { name: "Gemini CLI" })).toBeFocused();
  await expect(group.getByRole("radio", { name: "Gemini CLI" })).toBeChecked();
  await expect(page.locator("#assistant-gemini-cli")).toBeVisible();
  await page.keyboard.press("Home");
  await expect(claude).toBeChecked();
  await page.keyboard.press("ArrowLeft");
  await expect(group.getByRole("radio", { name: "Other" })).toBeChecked();
  expect(errors).toEqual([]);
});

test("Copy puts the address on the clipboard, and says so", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "the clipboard permission is Chromium's");
  await page.goto("/ai");
  const copy = page.locator("#assistant-claude").getByRole("button", { name: "Copy the address" });
  await copy.click();
  await expect(copy).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("https://todopia.app/mcp");
});

test("where the clipboard refuses, the text is selected and the button says how to copy", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("refused")) } });
  });
  await page.goto("/ai");
  const copy = page.locator("#assistant-claude").getByRole("button", { name: "Copy the address" });
  await copy.click();
  await expect(copy).toHaveText(/Press (⌘|Ctrl\+)C/);
  expect(await page.evaluate(() => getSelection()?.toString())).toBe("https://todopia.app/mcp");
});

test("For developers is collapsed until opened, and holds the commands", async ({ page }) => {
  await page.goto("/ai");
  const dev = page.locator("details.ai-dev");
  await expect(dev).not.toHaveAttribute("open", "");
  await expect(page.getByText("streamable HTTP", { exact: false })).toBeHidden();
  await dev.getByText("For developers", { exact: true }).click();
  await expect(dev).toHaveAttribute("open", "");
  await expect(dev).toContainText("OAuth 2.1");
  await expect(dev).toContainText("claude mcp add --transport http todopia https://todopia.app/mcp");
});

test("the start link carries no tag of its own; stats.ts adds the visit's", async ({ page }) => {
  await page.goto("/ai?utm_source=reddit-ai");
  await expect(page.locator('a[href^="/app/signup"]').first()).toHaveAttribute("href", "/app/signup?utm_source=reddit-ai");
});

test("a second click while it says Copied does not stick the label, and the result is said in the status", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.resolve() } });
  });
  await page.goto("/ai");
  const copy = page.locator("#assistant-claude").getByRole("button", { name: "Copy the address" });
  await copy.click();
  await copy.click();
  await expect(page.getByRole("status")).toHaveText("Copied the address");
  await expect(copy).toHaveText("Copied");
  await expect(copy).toHaveText("Copy", { timeout: 4000 });
});

test("a link to one assistant opens it, and a later hash change switches", async ({ page }) => {
  await page.goto("/ai#assistant-codex");
  await expect(page.getByRole("radio", { name: "Codex" })).toBeChecked();
  await expect(page.locator("#assistant-codex")).toBeVisible();
  await expect(page.locator("#assistant-claude")).toBeHidden();
  await page.evaluate(() => (location.hash = "#assistant-cursor"));
  await expect(page.getByRole("radio", { name: "Cursor" })).toBeChecked();
  await expect(page.locator("#assistant-cursor")).toBeVisible();
});
