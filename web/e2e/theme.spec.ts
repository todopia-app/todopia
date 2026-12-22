import { test } from "@playwright/test";
import { body, expectThemes } from "./theme";

// Themes on the signed-out first screen (spec M2a §3.2, ADR 0033): the cream page
// in light, its dark value under `prefers-color-scheme: dark` (picked up at load), and an explicit `data-theme`.

test("the sign-in screen follows the colour scheme and the data-theme seam", async ({ page }) => {
  await page.route("**/api/auth/me", (r) => r.fulfill({ status: 401, json: { error: "unauthenticated" } }));
  await page.route("**/api/auth/providers", (r) => r.fulfill({ json: { providers: [] } }));
  await page.goto("/app/");
  await expectThemes(page, [body], { reload: true });
});
