import { test } from "@playwright/test";
import { body, expectThemes } from "./theme";

// Themes on the signed-out first screen (spec M2a §3.2, ADR 0033): the cream page with the white sign-in card
// in light, their dark values under `prefers-color-scheme: dark` (picked up at load), and an explicit `data-theme`.

test("the sign-in screen follows the colour scheme and the data-theme seam", async ({ page }) => {
  await page.route("**/api/auth/me", (r) => r.fulfill({ status: 401, json: { error: "unauthenticated" } }));
  await page.route("**/api/auth/providers", (r) => r.fulfill({ json: { providers: [] } }));
  // Beside the surf the form is no card: a window with room for the form alone.
  await page.setViewportSize({ width: 900, height: 800 });
  await page.goto("/app/");
  await expectThemes(page, [body, { name: "sign-in card", locator: (p) => p.getByTestId("auth"), token: "--card" }], { reload: true });
});
