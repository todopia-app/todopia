import { expect, test, type Page } from "@playwright/test";
import { modKey, signedInPage } from "./session";

// Themes (themes spec): the theme window in the top bar, its try-on and Esc, Match system following the OS
// live, `⌘K`, and the boot: a chosen theme is on `<html>` before the app's first render, with no other theme
// in between (the inline script of index.html, then `bootTheme`); a catalog theme's lazy sheet (Paper) is loaded
// and applied before that render too.

const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset.theme);
const themeButton = (page: Page) => page.getByRole("button", { name: "Theme", exact: true });
const tile = (page: Page, title: string) => page.getByRole("button", { name: title, exact: true });

/** Whether this device's stored settings row (IndexedDB `todopia`, store `entities`) carries `text` (a theme id). */
function storedSettingsHas(page: Page, text: string): Promise<boolean> {
  return page.evaluate(
    (t) =>
      new Promise<boolean>((resolve) => {
        const open = indexedDB.open("todopia");
        open.onerror = () => resolve(false);
        open.onsuccess = () => {
          const db = open.result;
          const all = db.transaction("entities").objectStore("entities").getAll();
          all.onerror = () => resolve(false);
          all.onsuccess = () => {
            const rows = all.result as { kind: string; data: Uint8Array | null }[];
            db.close();
            resolve(rows.some((r) => r.kind === "user_settings" && r.data !== null && new TextDecoder().decode(r.data).includes(t)));
          };
        };
      }),
    text,
  );
}

async function openWindow(page: Page): Promise<void> {
  await themeButton(page).click();
  await expect(tile(page, "Default Dark")).toBeVisible();
}

test("a Single theme chosen in the window is on <html> before the app's first render after a reload", async ({ browser }) => {
  const { page } = await signedInPage(browser, { context: { colorScheme: "light" } });
  await expect.poll(() => theme(page)).toBe("light");
  await openWindow(page);
  await page.getByRole("radio", { name: "Single theme" }).click();
  await tile(page, "Default Dark").click();
  await expect.poll(() => theme(page)).toBe("dark");
  // The choice is durable on this device before the reload: a reload right after the server's ack can start from
  // the stored row before it (the sync engine's local write lags), which is not the boot under test.
  await expect(page.locator("[data-sync]")).toHaveAttribute("data-pending", "0");
  await expect.poll(() => storedSettingsHas(page, "dark"), { timeout: 10_000 }).toBe(true);

  // Every value `data-theme` takes during the reload, and its value when #app first gets a child. The init script
  // runs before <html> exists, so one observer watches the whole document and reads <html> when something changes.
  await page.addInitScript(() => {
    const w = window as unknown as { __themes: (string | undefined)[]; __atRender?: string; __rendered?: boolean };
    w.__themes = [];
    new MutationObserver((records) => {
      const root = document.documentElement;
      for (const r of records) if (r.type === "attributes" && r.target === root) w.__themes.push(root.dataset.theme);
      const app = document.getElementById("app");
      if (!w.__rendered && app && app.childElementCount > 0) {
        w.__atRender = root.dataset.theme;
        w.__rendered = true;
      }
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-theme"] });
  });
  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  const boot = await page.evaluate(() => {
    const w = window as unknown as { __themes: (string | undefined)[]; __atRender?: string; __rendered?: boolean };
    return { themes: w.__themes, atRender: w.__atRender, rendered: w.__rendered };
  });
  expect(boot.rendered).toBe(true);
  expect(boot.atRender).toBe("dark");
  expect(boot.themes.length).toBeGreaterThan(0);
  expect(new Set(boot.themes)).toEqual(new Set(["dark"]));
  await expect.poll(() => theme(page)).toBe("dark");
});

test("Match system follows the OS both ways without a reload", async ({ browser }) => {
  const { page } = await signedInPage(browser, { context: { colorScheme: "light" } });
  await expect.poll(() => theme(page)).toBe("light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => theme(page)).toBe("dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => theme(page)).toBe("light");
});

test("hovering a tile tries its theme on; Esc puts the chosen one back and closes the window", async ({ browser }) => {
  const { page } = await signedInPage(browser, { context: { colorScheme: "light" } });
  await expect.poll(() => theme(page)).toBe("light");
  await openWindow(page);
  await tile(page, "Default Dark").hover();
  await expect.poll(() => theme(page)).toBe("dark");
  await page.keyboard.press("Escape");
  await expect(tile(page, "Default Dark")).toHaveCount(0);
  await expect.poll(() => theme(page)).toBe("light");
});

test("⌘K runs \"Theme: Default Dark\"", async ({ browser }) => {
  const { page } = await signedInPage(browser, { context: { colorScheme: "light" } });
  await expect.poll(() => theme(page)).toBe("light");
  await page.keyboard.press(`${await modKey(page)}+k`);
  const field = page.getByRole("combobox", { name: "Search or run a command" });
  await expect(field).toBeFocused();
  await field.fill("Theme: Default Dark");
  await expect(page.getByRole("option", { name: /Theme: Default Dark/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect.poll(() => theme(page)).toBe("dark");
});

/** What Paper's sheet sets, as the page computes it: the page colour, the font, the controls' corner. */
function look(page: Page) {
  return page.evaluate(() => {
    const probe = document.createElement("i");
    probe.style.backgroundColor = "oklch(0.951 0.017 85)"; // Paper's --background
    probe.style.borderRadius = "var(--radius-control)"; // computed, as the build minifies the token's text
    document.body.append(probe);
    const paper = getComputedStyle(probe).backgroundColor;
    const control = getComputedStyle(probe).borderRadius;
    probe.remove();
    const body = getComputedStyle(document.body);
    return { paperPage: body.backgroundColor === paper, font: body.fontFamily, control };
  });
}

test("Paper chosen in the window loads its sheet (ivory page, Literata, square controls), and after a reload it is on screen at the first render", async ({ browser }) => {
  const { page } = await signedInPage(browser, { context: { colorScheme: "light" } });
  await expect.poll(() => theme(page)).toBe("light");
  await openWindow(page);
  await page.getByRole("radio", { name: "Single theme" }).click();
  await tile(page, "Paper").click();
  await expect.poll(() => theme(page)).toBe("paper");
  await expect.poll(async () => (await look(page)).control).toBe("4px");
  expect(await look(page)).toEqual({ paperPage: true, font: expect.stringContaining("Literata Variable"), control: "4px" });
  await expect.poll(() => page.evaluate(async () => (await document.fonts.load('15px "Literata Variable"', "Ab Жж")).length)).toBeGreaterThan(0);
  await expect(page.locator("[data-sync]")).toHaveAttribute("data-pending", "0");
  await expect.poll(() => storedSettingsHas(page, "paper"), { timeout: 10_000 }).toBe(true);

  // At the app's first render the sheet is already applied (the boot awaits it): no frame of the default look.
  await page.addInitScript(() => {
    const w = window as unknown as { __control?: string; __theme?: string };
    new MutationObserver((_, obs) => {
      const app = document.getElementById("app");
      if (app && app.childElementCount > 0) {
        w.__theme = document.documentElement.dataset.theme;
        const probe = document.createElement("i");
        probe.style.borderRadius = "var(--radius-control)";
        document.body.append(probe);
        w.__control = getComputedStyle(probe).borderRadius;
        probe.remove();
        obs.disconnect();
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  const atRender = await page.evaluate(() => {
    const w = window as unknown as { __control?: string; __theme?: string };
    return { theme: w.__theme, control: w.__control };
  });
  expect(atRender).toEqual({ theme: "paper", control: "4px" });
  expect((await look(page)).paperPage).toBe(true);
});
