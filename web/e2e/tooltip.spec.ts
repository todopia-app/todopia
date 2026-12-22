import { expect, test } from "@playwright/test";

// The app's tooltip (spec 2026-11-30-tooltips) in the real shell, on the demo (no account, no server): the chunk is
// installed at idle, a toolbar button shows its label and its key on hover, `Esc` hides it, a keyboard focus shows it.

test("a toolbar button shows its label and key on hover and on a keyboard focus; Esc hides it", async ({ page }) => {
  await page.goto("/app/demo");
  const next = page.getByRole("button", { name: "Next period" });
  await expect(next).toBeVisible();
  await expect(next).not.toHaveAttribute("title");
  const tip = page.locator(".tp-tooltip");

  // The chunk lands at idle: hover until the tooltip answers.
  await expect(async () => {
    await page.getByRole("button", { name: "Previous period" }).hover();
    await next.hover();
    await expect(tip).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(tip).toContainText("Next period");
  await expect(tip.locator("kbd")).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(tip).toBeHidden();

  await page.mouse.move(5, 400);
  await next.focus();
  await page.keyboard.press("Shift+Tab"); // onto Today, by a key: the input mode is the keyboard's
  await expect(tip).toBeVisible();
  await expect(tip).toContainText("Go to today");
});

test("the Theme button's tooltip keeps off its open window", async ({ page }) => {
  await page.clock.install();
  await page.goto("/app/demo");
  const theme = page.getByRole("button", { name: "Theme" });
  const tip = page.locator(".tp-tooltip");
  await expect(async () => {
    await page.getByRole("button", { name: "Next period" }).hover();
    await theme.hover();
    await expect(tip).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(tip).toContainText("Theme");

  await theme.click();
  const window = page.getByRole("dialog", { name: "Theme" });
  await expect(window).toBeVisible();
  await expect(theme).toHaveAttribute("aria-expanded", "true");
  await window.hover(); // the press latch ends when the pointer leaves the button
  await theme.hover();
  await page.clock.runFor(5000);
  await expect(tip).toBeHidden();

  await page.keyboard.press("Escape");
  await expect(window).toBeHidden();
  await expect(theme).toHaveAttribute("aria-expanded", "false");
});
