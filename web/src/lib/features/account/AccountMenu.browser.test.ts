import { describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import type { Commands } from "../../commands";
import AccountMenu from "./AccountMenu.svelte";

// The account menu (billing UI polish): the plan's row under the card, with its PRO mark, opening Settings → Plan;
// none without a plan (billing off, the demo: the shell passes none).

const TITLES: Record<string, string> = { "nav.settings": "Settings", "account.signOut": "Sign out", "account.signOutAll": "Sign out everywhere" };

function fakeCommands() {
  const run = vi.fn(() => "ran");
  const commands = {
    meta: () => ({}),
    available: () => true,
    title: (id: string) => TITLES[id] ?? id,
    keyFor: () => undefined,
    run,
  } as unknown as Commands;
  return { commands, run };
}

describe("AccountMenu", () => {
  it("shows the plan under the card, with its PRO mark, and opens Settings → Plan", async () => {
    const { commands, run } = fakeCommands();
    await render(AccountMenu, { props: { email: "ann@example.test", commands, plan: { label: "Pro · monthly", mark: "PRO", icon: '<circle cx="12" cy="8" r="7"></circle>' } } });
    await page.getByRole("button", { name: "Account menu" }).click();
    const row = page.getByRole("menuitem", { name: "Pro · monthly", exact: true });
    await expect.element(row).toBeVisible();
    const mark = row.element().querySelector(".hint");
    expect(mark?.textContent).toBe("PRO");
    expect(mark?.classList.contains("pill")).toBe(true);
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    // The first row, right under the e-mail.
    expect(page.getByRole("menuitem").elements()[0]).toBe(row.element());
    await row.click();
    expect(run).toHaveBeenCalledWith("nav.settingsSection", { section: "plan" });
  });

  it("a trial's row has no mark; no plan, no row", async () => {
    const { commands } = fakeCommands();
    const screen = await render(AccountMenu, { props: { email: "ann@example.test", commands, plan: { label: "Trial · 9 days left", icon: "" } } });
    await page.getByRole("button", { name: "Account menu" }).click();
    const row = page.getByRole("menuitem", { name: "Trial · 9 days left" });
    await expect.element(row).toBeVisible();
    expect(row.element().querySelector(".hint")).toBeNull();
    await screen.unmount();

    await render(AccountMenu, { props: { email: "ann@example.test", commands } });
    await page.getByRole("button", { name: "Account menu" }).click();
    await expect.element(page.getByRole("menuitem", { name: "Theme" })).toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: "Settings" })).toBeVisible();
    expect(page.getByRole("menuitem").elements()).toHaveLength(4);
  });
});
