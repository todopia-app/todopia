import { readFileSync } from "node:fs";
import { expect, type Locator, type Page } from "@playwright/test";
import { readTheme } from "../src/lib/ui/contrast";

// The theme check shared by the smoke (`e2e/theme.spec.ts`, sign-in) and auth (`e2e-auth/theme.spec.ts`,
// signed-in shell) projects (spec M2a §3.2, ADR 0033): the surfaces take the light or dark token values of
// `ui/tokens.css`, by `prefers-color-scheme` (the app sets `data-theme` to the resolved theme) or by an explicit
// `data-theme` on `<html>`, which wins over the OS; without one the dark media block follows the OS.

const css = readFileSync(new URL("../src/lib/ui/tokens.css", import.meta.url), "utf8");
const TOKENS = { light: readTheme(css, "light"), dark: readTheme(css, "dark") };

type Theme = keyof typeof TOKENS;

/** A surface of the screen and the colour token its background must take. */
export interface Surface {
  name: string;
  locator: (page: Page) => Locator;
  token: string;
}

export const body: Surface = { name: "page", locator: (page) => page.locator("body"), token: "--background" };

/** A token's value as the page computes it (the same serialization as a computed background). */
function computed(page: Page, value: string): Promise<string> {
  return page.evaluate((v) => {
    const probe = document.createElement("div");
    probe.style.backgroundColor = v;
    document.body.append(probe);
    const c = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return c;
  }, value);
}

/** Every surface shows `theme`'s value of its token, and differs from the other theme's. */
export async function expectTheme(page: Page, theme: Theme, surfaces: Surface[]): Promise<void> {
  const other: Theme = theme === "light" ? "dark" : "light";
  for (const s of surfaces) {
    const want = await computed(page, TOKENS[theme][s.token]!);
    const not = await computed(page, TOKENS[other][s.token]!);
    expect(want, `${s.token} differs between the themes`).not.toBe(not);
    await expect(s.locator(page), `${s.name} in ${theme}`).toHaveCSS("background-color", want);
  }
}

/**
 * For each OS scheme: the app shows it (`reload`: the screen picks the OS up at load, as the signed-out screen does;
 * the signed-in shell follows it live in Match system), an explicit `data-theme` of the other theme wins over the
 * OS, and without `data-theme` the dark media block follows the OS again.
 */
export async function expectThemes(page: Page, surfaces: Surface[], o: { reload: boolean }): Promise<void> {
  for (const scheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    if (o.reload) await page.reload();
    // Live, the app applies the OS's scheme on the media query's `change` event (Default's ids are the schemes):
    // waited for, or a late event (under load) would overwrite the `data-theme` this check sets next.
    else await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme), { message: "the app applied the OS's scheme" }).toBe(scheme);
    await expectTheme(page, scheme, surfaces);
    const other: Theme = scheme === "dark" ? "light" : "dark";
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), other);
    await expectTheme(page, other, surfaces);
    await page.evaluate(() => delete document.documentElement.dataset.theme);
    await expectTheme(page, scheme, surfaces);
  }
}
