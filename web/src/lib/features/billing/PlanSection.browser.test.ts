import { describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import type { BillingApi, BillingResult, Offer, Till } from "../../billing/api";
import type { Commands } from "../../commands";
import { accessOf, Plan, type Access } from "../../sync";
import PlanSection from "./PlanSection.svelte";
import { dateOf } from "./subscription";

// Settings → Plan, the subscription page (billing UI polish): the card per state and its actions, all
// commands. A fake client and fake commands.

const DAY = 86_400_000;
const OFFER: Offer = { lifetime: { open: true, price: 49, next: 59, left: 20, founders: 5 }, pass: { usd: 29 }, currency: "USD" };
const ok = <T,>(value: T): BillingResult<T> => ({ ok: true, value });
const END = Date.now() + 31 * DAY;
const acc = (o: Partial<Access>): Access => ({ ...accessOf(undefined, 0), billing: true, plan: Plan.TRIAL, ...o });

async function setup(access: Access, tills: Till[] = [], portal: BillingResult<string> = ok("https://customer.example/s")) {
  const api = { offer: vi.fn(async () => ok(OFFER)), upgrade: vi.fn(async () => ({ ok: true as const, value: { open: true, amount: 39.01 } })), checkout: vi.fn(), receipts: vi.fn(async () => ok(tills)), portal: vi.fn(async () => portal) } satisfies BillingApi;
  const go = vi.fn();
  const run = vi.fn(() => "ran");
  await render(PlanSection, { props: { access: { current: access }, commands: { run } as unknown as Commands, api, go } });
  return { run, api, go };
}

const section = () => page.getByRole("region", { name: "Your plan" });

describe("PlanSection", () => {
  it("a trial: its days and end, the perks, Choose a plan and Export data", async () => {
    const s = await setup(acc({ accessUntilMs: Date.now() + 9 * DAY, trialDaysLeft: 9 }));
    await expect.element(section().getByText(/^9 days left — ends on /)).toBeVisible();
    await expect.element(page.getByRole("list", { name: "Included" }).getByText("Google Calendar")).toBeVisible();
    await page.getByRole("button", { name: "Choose a plan" }).click();
    await page.getByRole("button", { name: "Export data" }).click();
    expect(s.run.mock.calls.map((x) => (x as unknown[])[0])).toEqual(["billing.open", "data.export"]);
  });

  it("Lifetime: thank you, the export alone", async () => {
    await setup(acc({ plan: Plan.LIFETIME, accessUntilMs: null }));
    await expect.element(section().getByText("Lifetime — thank you")).toBeVisible();
    expect(section().getByRole("button").elements().map((b) => b.textContent?.trim())).toEqual(["Export data"]);
  });

  it("a year pass: one-time, its end, Add a year and Get Lifetime open the paywall at that plan (ADR 0088)", async () => {
    const s = await setup(acc({ plan: Plan.YEAR_PASS, accessUntilMs: END }));
    await expect.element(section().getByText("$29 one-time")).toBeVisible();
    await expect.element(section().getByText(`Until ${dateOf(END)}`)).toBeVisible();
    // Pay once (ADR 0088): no subscription to cancel, switch or manage.
    expect(section().getByRole("button").elements().map((b) => b.textContent?.trim())).toEqual(["Add a year — $29", "Get Lifetime — $49", "Export data"]);
    await page.getByRole("button", { name: "Add a year — $29" }).click();
    await page.getByRole("button", { name: "Get Lifetime — $49" }).click();
    expect(s.run).toHaveBeenCalledWith("billing.open", { plan: "year-pass" });
    expect(s.run).toHaveBeenCalledWith("billing.open", { plan: "lifetime" });
  });

  it("an ended year pass: says so, Add a year and Get Lifetime", async () => {
    await setup(acc({ plan: Plan.YEAR_PASS, canEdit: false, accessUntilMs: Date.now() - DAY }));
    await expect.element(section().getByText(/^Ended on /)).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Add a year — $29" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Get Lifetime — $49" })).toBeVisible();
  });

  it("Chill: for good, and the upgrade at the server's difference (ADR 0110)", async () => {
    const s = await setup(acc({ plan: Plan.CHILL, accessUntilMs: null, fullUntilMs: Date.now() - DAY, level: "chill" }));
    await expect.element(section().getByText("Yours for good", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Upgrade — $39.01" }).click();
    expect(s.run.mock.calls[0]).toEqual(["billing.open", { plan: "lifetime" }]);
  });

  it("the receipts are at the till that was paid, each named when there are two (ADR 0113)", async () => {
    const s = await setup(acc({ plan: Plan.LIFETIME, accessUntilMs: null }), ["dodo"]);
    await page.getByRole("button", { name: "Receipts", exact: true }).click();
    await vi.waitFor(() => expect(s.go).toHaveBeenCalledWith("https://customer.example/s"));
    expect(s.api.portal).toHaveBeenCalledWith("dodo");
  });

  it("two tills, and one that does not open: who to write to", async () => {
    const s = await setup(acc({ plan: Plan.LIFETIME, accessUntilMs: null }), ["dodo", "paddle"], { ok: false, error: "contact_support" });
    await expect.element(page.getByRole("button", { name: "Receipts · Dodo Payments" })).toBeVisible();
    await page.getByRole("button", { name: "Receipts · Paddle" }).click();
    await expect.element(page.getByText(/Write to hello@todopia\.app and we'll send them\./)).toBeVisible();
    expect(s.api.portal).toHaveBeenCalledWith("paddle");
    expect(s.go).not.toHaveBeenCalled();
  });
});
