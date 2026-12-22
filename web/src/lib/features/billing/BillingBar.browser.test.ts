import { describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import type { Commands } from "../../commands";
import { accessOf, Plan, type Access } from "../../sync";
import ExpiredBanner from "./ExpiredBanner.svelte";
import TrialChip from "./TrialChip.svelte";

// The chip and the banner (billing spec §5.4; Settings → Plan: PlanSection.browser.test.ts): their words and the commands they run.

const commands = () => {
  const run = vi.fn(() => "ran");
  return { run, commands: { run } as unknown as Commands };
};
const acc = (o: Partial<Access>): Access => ({ ...accessOf(undefined, 0), billing: true, plan: Plan.TRIAL, ...o });

describe("TrialChip", () => {
  it("shows the trial's days and opens the paywall", async () => {
    const c = commands();
    await render(TrialChip, { props: { access: acc({ trialDaysLeft: 9, accessUntilMs: Date.now() + 9 * 86_400_000 }), commands: c.commands } });
    await page.getByRole("button", { name: "Keep Pro · 9d" }).click();
    expect(c.run).toHaveBeenCalledWith("billing.open");
  });

  it("is nothing for a paid plan", async () => {
    const c = commands();
    await render(TrialChip, { props: { access: acc({ plan: Plan.LIFETIME }), commands: c.commands } });
    expect(document.querySelector("[data-trial-chip]")).toBeNull();
  });
});

describe("ExpiredBanner", () => {
  it("says the data is safe, counts held changes, and offers a plan and the export", async () => {
    const c = commands();
    await render(ExpiredBanner, { props: { access: acc({ canEdit: false }), held: 3, commands: c.commands } });
    await expect.element(page.getByText("Your trial has ended. Your data is safe — everything stays readable and exportable. Choose a plan to keep editing.")).toBeVisible();
    await expect.element(page.getByText("3 changes on this device are waiting and will sync when you choose a plan.")).toBeVisible();
    await page.getByRole("button", { name: "Choose a plan" }).click();
    await page.getByRole("button", { name: "Export" }).click();
    expect(c.run.mock.calls.map((x) => (x as unknown[])[0])).toEqual(["billing.open", "data.export"]);
  });

  it("says the access has ended on a refunded Lifetime, and no held line without held changes", async () => {
    const c = commands();
    await render(ExpiredBanner, { props: { access: acc({ plan: Plan.LIFETIME, canEdit: false }), held: 0, commands: c.commands } });
    await expect.element(page.getByText("Your access has ended. Your data is safe — everything stays readable and exportable. Choose a plan to keep editing.")).toBeVisible();
    expect(document.querySelector("[data-held]")).toBeNull();
  });
});
