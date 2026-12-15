import { test } from "@playwright/test";
import { body, expectThemes } from "../e2e/theme";
import { signedInPage } from "./session";

// Themes in the signed-in shell (spec M2a §3.2, ADR 0033): the page and the inset calendar surface in light,
// their dark values under `prefers-color-scheme: dark` followed live (Match system), and an explicit `data-theme`.

test("the signed-in shell follows the colour scheme and the data-theme seam", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await expectThemes(page, [body, { name: "Calendar surface", locator: (p) => p.locator("main.main"), token: "--background" }], { reload: false });
  await page.context().close();
});
