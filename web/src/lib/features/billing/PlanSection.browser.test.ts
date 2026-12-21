import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { flushSync } from "svelte";
import "../../ui/tokens.css";
import type { BillingApi, BillingResult, Offer } from "../../billing/api";
import type { Commands } from "../../commands";
import { accessOf, Plan, type Access } from "../../sync";
import { Cell } from "../../../../test/reactive.svelte";
import PlanSection from "./PlanSection.svelte";
import { dateOf } from "./subscription";

// Settings → Plan, the subscription page (billing UI polish): the card per state, its actions (commands or the billing
// client), the confirms, and the wait for the entitlement delta. A fake client and fake commands.

const DAY = 86_400_000;
const OFFER: Offer = { lifetime: { open: true, price: 49, next: 59, left: 20, founders: 5 }, pass: { usd: 29 }, pro: { monthly: 5.99, yearly: 48 }, currency: "USD" };
const ok = <T,>(value: T): BillingResult<T> => ({ ok: true, value });
const END = Date.now() + 31 * DAY;
const acc = (o: Partial<Access>): Access => ({ ...accessOf(undefined, 0), billing: true, plan: Plan.TRIAL, ...o });
const pro = (plan: Plan, o: Partial<Access> = {}) => acc({ plan, renews: true, accessUntilMs: END, ...o });

async function setup(start: Access, o: { waitMs?: number; clearMs?: number; cancel?: BillingResult<void>; resume?: BillingResult<void> } = {}) {
  const access = new Cell<Access>(start);
  const api = {
    offer: vi.fn(async () => ok(OFFER)),
    checkout: vi.fn(),
    portal: vi.fn(),
    switchPlan: vi.fn(async () => ok(undefined)),
    cancel: vi.fn(async () => o.cancel ?? ok(undefined)),
    resume: vi.fn(async () => o.resume ?? ok(undefined)),
  } satisfies BillingApi;
  const run = vi.fn(() => "ran");
  const screen = await render(PlanSection, {
    props: { access: { get current() { return access.value; } }, commands: { run } as unknown as Commands, api, waitMs: o.waitMs ?? 20_000, clearMs: o.clearMs ?? 60_000 },
  });
  return { screen, api, run, access };
}

const section = () => page.getByRole("region", { name: "Your plan" });

describe("PlanSection", () => {
  it("a trial: its days and end, the perks, Choose a plan and Export data; nothing to cancel", async () => {
    const s = await setup(acc({ accessUntilMs: Date.now() + 9 * DAY, trialDaysLeft: 9 }));
    await expect.element(section().getByText(/^9 days left — ends on /)).toBeVisible();
    await expect.element(page.getByRole("list", { name: "Included" }).getByText("Google Calendar")).toBeVisible();
    expect(page.getByRole("button", { name: /Cancel subscription|Payment method/ }).query()).toBeNull();
    await page.getByRole("button", { name: "Choose a plan" }).click();
    await page.getByRole("button", { name: "Export data" }).click();
    expect(s.run.mock.calls.map((x) => (x as unknown[])[0])).toEqual(["billing.open", "data.export"]);
  });

  it("Pro monthly: its price and renewal, the PRO mark, the portal in a new tab through billing.manage", async () => {
    const s = await setup(pro(Plan.PRO_MONTHLY));
    await expect.element(section().getByText("$5.99 / month")).toBeVisible();
    await expect.element(section().getByText(`Renews on ${dateOf(END)}`)).toBeVisible();
    await expect.element(section().getByText("PRO", { exact: true })).toBeVisible();
    expect(page.getByRole("button", { name: "Choose a plan" }).query()).toBeNull();
    await page.getByRole("button", { name: "Payment method & invoices" }).click();
    expect(s.run).toHaveBeenCalledWith("billing.manage");
  });

  it("cancels after the confirm, says 'Cancelling…' until the entitlement stops renewing", async () => {
    const s = await setup(pro(Plan.PRO_MONTHLY));
    await page.getByRole("button", { name: "Cancel subscription" }).click();
    const confirm = page.getByRole("dialog", { name: "Cancel subscription?" });
    await expect.element(confirm.getByText(`You keep Pro until ${dateOf(END)}. Your data stays.`)).toBeVisible();
    await confirm.getByRole("button", { name: "Keep Pro" }).click();
    await expect.element(confirm).not.toBeInTheDocument();
    expect(s.api.cancel).not.toHaveBeenCalled();

    await page.getByRole("button", { name: "Cancel subscription" }).click();
    await userEvent.dblClick(confirm.getByRole("button", { name: "Cancel subscription" }));
    await expect.element(section().getByRole("status")).toHaveTextContent("Cancelling…");
    expect(s.api.cancel).toHaveBeenCalledTimes(1);
    expect(page.getByRole("button", { name: "Cancel subscription" }).query()).toBeNull();
    // Paddle's webhook, then the delta: the card shows the scheduled cancel and offers the resume.
    flushSync(() => (s.access.value = { ...s.access.value, renews: false }));
    await expect.element(section().getByText(`Pro until ${dateOf(END)} — won't renew`)).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Resume subscription" })).toBeVisible();
  });

  it("resumes a scheduled cancel, says 'Resuming…' until it renews again", async () => {
    const s = await setup(pro(Plan.PRO_YEARLY, { renews: false }));
    expect(page.getByRole("button", { name: "Cancel subscription" }).query()).toBeNull();
    await page.getByRole("button", { name: "Resume subscription" }).click();
    await expect.element(section().getByRole("status")).toHaveTextContent("Resuming…");
    expect(s.api.resume).toHaveBeenCalledTimes(1);
    flushSync(() => (s.access.value = { ...s.access.value, renews: true }));
    await expect.element(section().getByText(`Renews on ${dateOf(END)}`)).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Cancel subscription" })).toBeVisible();
  });

  it("switches to yearly after a confirm that says it is prorated, until the plan is yearly", async () => {
    const s = await setup(pro(Plan.PRO_MONTHLY));
    await page.getByRole("button", { name: "Switch to yearly — save 33%" }).click();
    const confirm = page.getByRole("dialog", { name: "Switch to yearly?" });
    await expect.element(confirm.getByText(/\$48 a year instead of \$5\.99 a month\. The change is prorated/)).toBeVisible();
    await confirm.getByRole("button", { name: "Switch to yearly" }).click();
    expect(s.api.switchPlan).toHaveBeenCalledWith("pro-yearly");
    await expect.element(section().getByRole("status")).toHaveTextContent("Switching to yearly…");
    flushSync(() => (s.access.value = { ...s.access.value, plan: Plan.PRO_YEARLY }));
    await expect.element(section().getByText("$48 / year")).toBeVisible();
    expect(page.getByRole("button", { name: /Switch to yearly/ }).query()).toBeNull();
  });

  it("without the delta in time: says it will show in a minute, then shows the actions again", async () => {
    await setup(pro(Plan.PRO_MONTHLY), { waitMs: 30, clearMs: 60 });
    await page.getByRole("button", { name: "Cancel subscription" }).click();
    await page.getByRole("dialog", { name: "Cancel subscription?" }).getByRole("button", { name: "Cancel subscription" }).click();
    await expect.element(section().getByRole("status")).toHaveTextContent("Done — it will show here in a minute.");
    await expect.element(page.getByRole("button", { name: "Cancel subscription" })).toBeVisible();
    await expect.element(section().getByText(`Renews on ${dateOf(END)}`)).toBeVisible();
  });

  it("a resume beside another renewing subscription is refused, and says why", async () => {
    await setup(pro(Plan.PRO_YEARLY, { renews: false }), { resume: { ok: false, error: "has_subscription" } });
    await page.getByRole("button", { name: "Resume subscription" }).click();
    await expect.element(page.getByRole("alert")).toHaveTextContent("Another subscription of yours renews already: there is nothing to resume.");
  });

  it("a refused change says why and offers the actions again", async () => {
    await setup(pro(Plan.PRO_MONTHLY), { cancel: { ok: false, error: "network" } });
    await page.getByRole("button", { name: "Cancel subscription" }).click();
    await page.getByRole("dialog", { name: "Cancel subscription?" }).getByRole("button", { name: "Cancel subscription" }).click();
    await expect.element(page.getByRole("alert")).toHaveTextContent("This needs a connection. Try again when you're online.");
    await expect.element(page.getByRole("button", { name: "Cancel subscription" })).toBeVisible();
  });

  it("a failed payment: the warning and the portal; no switch, no cancel", async () => {
    await setup(pro(Plan.PRO_MONTHLY, { paymentFailed: true }));
    await expect.element(section().getByText("Payment failed — update your card")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Payment method & invoices" })).toBeVisible();
    expect(page.getByRole("button", { name: /Switch to yearly|Cancel subscription/ }).query()).toBeNull();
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
    expect(page.getByRole("button", { name: /Cancel subscription|Resume|Payment method/ }).query()).toBeNull();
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

  it("a scheduled cancel: Choose a plan (Lifetime or the year after the paid period) beside Resume", async () => {
    await setup(pro(Plan.PRO_YEARLY, { renews: false }));
    await expect.element(page.getByRole("button", { name: "Choose a plan" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Resume subscription" })).toBeVisible();
  });

  it("an ended plan: Choose a plan", async () => {
    await setup(pro(Plan.PRO_YEARLY, { renews: false, canEdit: false, accessUntilMs: Date.now() - DAY }));
    await expect.element(page.getByRole("button", { name: "Choose a plan" })).toBeVisible();
    expect(page.getByRole("button", { name: /Cancel subscription|Resume/ }).query()).toBeNull();
  });
});
