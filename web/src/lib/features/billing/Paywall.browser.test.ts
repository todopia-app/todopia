import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { flushSync } from "svelte";
import "../../ui/tokens.css";
import type { BillingApi, BillingResult, CheckoutSession, Offer, Product } from "../../billing/api";
import { FRAME_TARGET, type CheckoutEvent, type CheckoutTotals, type Paddle } from "../../billing/paddle";
import type { Commands } from "../../commands";
import { accessOf, Plan, type Access } from "../../sync";
import { Cell } from "../../../../test/reactive.svelte";
import Paywall from "./Paywall.svelte";
import { dateOf } from "./subscription";

// The paywall (billing spec §5.4, §5.5; billing UI polish §5–6): every price from the server's offer, the Founding
// Lifetime beside one year, once (pay once, ADR 0088: no subscription is sold), Paddle's inline checkout on a server transaction inside our checkout view, "activating" until
// the entitlement arrives, then the welcome. A fake client, a fake Paddle and fake commands.

const OFFER: Offer = { lifetime: { open: true, price: 59, next: 69, left: 20, founders: 30 }, pass: { usd: 29 }, pro: { monthly: 5.99, yearly: 48 }, currency: "USD" };
const SESSION: CheckoutSession = { transactionId: "txn_1", clientToken: "test_tok", environment: "sandbox", email: "a@b.test" };
const TOTALS: CheckoutTotals = { currency: "USD", subtotal: 59, discount: 0, tax: 11.8, total: 70.8, product: "todopia Founding Lifetime", interval: null };
const ok = <T,>(value: T): BillingResult<T> => ({ ok: true, value });
const trial = (o: Partial<Access> = {}): Access => ({ ...accessOf(undefined, 0), plan: Plan.TRIAL, billing: true, accessUntilMs: Date.now() + 9 * 86_400_000, trialDaysLeft: 9, ...o });

async function setup(o: { offer?: BillingResult<Offer>; checkout?: BillingResult<CheckoutSession>; access?: Access; plan?: Product; slowMs?: number; loadMs?: number; dark?: boolean } = {}) {
  const access = new Cell<Access>(o.access ?? trial());
  const api = {
    offer: vi.fn(async () => o.offer ?? ok(OFFER)),
    checkout: vi.fn(async () => o.checkout ?? ok(SESSION)),
    portal: vi.fn(),
    switchPlan: vi.fn(async () => ok(undefined)),
    cancel: vi.fn(),
    resume: vi.fn(async () => ok(undefined)),
  } satisfies BillingApi;
  let emit: ((e: CheckoutEvent, t?: CheckoutTotals) => void) | undefined;
  const fakePaddle = {} as Paddle;
  // Paddle.js looks for its frame target when the checkout opens: it must be in the page by then.
  let targetAtOpen: Element | undefined;
  const paddle = {
    load: vi.fn(async () => fakePaddle),
    open: vi.fn((_p: Paddle, _txn: string, _email: string, onEvent: (e: CheckoutEvent, t?: CheckoutTotals) => void) => {
      targetAtOpen = document.getElementsByClassName(FRAME_TARGET)[0];
      // Paddle.js's inline frame, as it appends it (its style refused by the app's CSP: none here).
      const frame = document.createElement("iframe");
      frame.className = "paddle-frame paddle-frame-inline";
      frame.setAttribute("height", "450px");
      targetAtOpen?.append(frame);
      emit = onEvent;
    }),
    close: vi.fn(),
  };
  const run = vi.fn(() => "ran");
  const onclose = vi.fn();
  const screen = await render(Paywall, {
    props: { commands: { run } as unknown as Commands, access: { get current() { return access.value; } }, api, paddle, onclose, plan: o.plan, slowMs: o.slowMs ?? 60_000, loadMs: o.loadMs ?? 15_000, dark: o.dark ?? false },
  });
  return { screen, api, paddle, run, onclose, access, emit: (e: CheckoutEvent, t?: CheckoutTotals) => emit!(e, t), targetAtOpen: () => targetAtOpen };
}

const plans = () => [...document.querySelectorAll("[data-plan]")].map((e) => e.getAttribute("data-plan"));
/** What the page offers: the Lifetime's button, the year's, the switch to yearly, the resume. */
function offers(): string[] {
  const out: string[] = [];
  if (page.getByRole("button", { name: /^Keep todopia forever/ }).query()) out.push("lifetime");
  if (page.getByRole("button", { name: /^Get a year/ }).query()) out.push("year-pass");
  if (page.getByRole("button", { name: /^Switch to yearly/ }).query()) out.push("switch");
  if (page.getByRole("button", { name: "Resume subscription" }).query()) out.push("resume");
  return out;
}
/** The switch's confirm, then its button. */
async function confirmSwitch() {
  const confirm = page.getByRole("dialog", { name: "Switch to yearly?" });
  await expect.element(confirm.getByText(/The change is prorated/)).toBeVisible();
  await confirm.getByRole("button", { name: "Switch to yearly" }).click();
}

describe("Paywall", () => {
  it("shows the server's prices: the Founding Lifetime beside one year, once; no subscription; the perks and the tax line", async () => {
    await setup();
    await expect.element(page.getByRole("heading", { name: "Choose your plan" })).toBeVisible();
    expect(plans()).toEqual(["lifetime", "year-pass"]);
    await expect.element(page.getByRole("button", { name: "Keep todopia forever — $59" })).toBeVisible();
    await expect.element(page.getByText("20 seats left at this price, then $69")).toBeVisible();
    await expect.element(page.getByText("30-day money back, no questions.")).toBeVisible();
    const year = page.getByRole("region", { name: "1 year" });
    await expect.element(year.getByText("$29", { exact: true })).toBeVisible();
    await expect.element(year.getByText("One-time payment. No subscription.")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Get a year — $29" })).toBeVisible();
    expect(page.getByRole("radiogroup", { name: "Billing period" }).query()).toBeNull();
    expect(document.body.textContent).not.toContain("$5.99");
  });

  // What makes the choice easy (owner 2026-12-21): Lifetime marked and argued, the money back under both, the trial's
  // days and the data kept, the maker's own line; only what ships today.
  it("leads to Lifetime: its mark and why, the money back for both, the trial's days, the maker's line", async () => {
    await setup();
    const life = page.getByRole("region", { name: "Lifetime Pro" });
    await expect.element(life.getByText("Best value")).toBeVisible();
    await expect.element(life.getByText("Less than two years of the yearly pass, and yours forever.")).toBeVisible();
    await expect.element(page.getByText("30-day money back, no questions. Nothing renews by itself.")).toBeVisible();
    expect(life.getByText(/money back/).query()).toBeNull(); // under both cards, not in one
    await expect.element(page.getByText("9 days left in your trial. Your tasks and lists stay yours, whichever you choose.")).toBeVisible();
    await expect.element(page.getByText("Hi, I'm Dima. I build todopia on my own, and your purchase keeps it going.")).toBeVisible();
    expect(document.querySelector<HTMLImageElement>(".founder img")?.getAttribute("src")).toBe("/app/founder.webp");
    expect(page.getByRole("list", { name: "Every plan" }).getByText(/as they ship/).query()).toBeNull();
  });

  it("an ended plan says the data is safe; a ladder at twice the year argues nothing", async () => {
    const s = await setup({ access: trial({ canEdit: false, trialDaysLeft: null, accessUntilMs: Date.now() - 1000 }) });
    await expect.element(page.getByText("Your tasks and lists are safe. Pick a plan to keep editing.")).toBeVisible();
    await s.screen.unmount();
    await setup({ offer: ok({ ...OFFER, lifetime: { open: true, price: 69, next: 79, left: 25, founders: 50 } }) });
    await expect.element(page.getByRole("button", { name: "Keep todopia forever — $69" })).toBeVisible();
    expect(page.getByText(/Less than two years/).query()).toBeNull();
    await expect.element(page.getByRole("list", { name: "Every plan" }).getByText("Google Calendar")).toBeVisible();
    await expect.element(page.getByText("Prices in USD. Sales tax is added at checkout where it applies.")).toBeVisible();
    // Not expired: no export in the paywall (Settings → Plan and ⌘K have it).
    expect(page.getByRole("button", { name: "Export my data" }).query()).toBeNull();
  });

  it("the seat bar fills with this tier's sales, and waits for the first; the last tier names no next price", async () => {
    const s = await setup();
    const bar = () => document.querySelector<HTMLElement>("[data-plan=lifetime] .seats span")!;
    await expect.element(page.getByRole("button", { name: "Keep todopia forever — $59" })).toBeVisible();
    // 30 founders: 5 of this tier's 25 sold, 20 left.
    expect(Number(bar().style.getPropertyValue("--sold"))).toBeCloseTo(5 / 25);
    await s.screen.unmount();
    // No sale at this tier yet: no empty bar (it reads as broken), the seats line alone.
    const z = await setup({ offer: ok({ ...OFFER, lifetime: { open: true, price: 49, next: 59, left: 25, founders: 0 } }) });
    await expect.element(page.getByText("25 seats left at this price, then $59")).toBeVisible();
    expect(document.querySelector("[data-plan=lifetime] .seats")).toBeNull();
    await z.screen.unmount();
    await setup({ offer: ok({ ...OFFER, lifetime: { open: true, price: 149, next: null, left: 3, founders: 497 } }) });
    await expect.element(page.getByRole("button", { name: "Keep todopia forever — $149" })).toBeVisible();
    await expect.element(page.getByText("3 seats left at this price", { exact: true })).toBeVisible();
    expect(document.body.textContent).not.toContain(", then $");
  });

  it("a double click on a buy button creates one transaction", async () => {
    const s = await setup();
    await userEvent.dblClick(page.getByRole("button", { name: "Keep todopia forever — $59" }));
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalled());
    expect(s.api.checkout).toHaveBeenCalledTimes(1);
  });

  it("a checkout error returns to the plans and says so", async () => {
    const s = await setup();
    await page.getByRole("button", { name: "Get a year — $29" }).click();
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalled());
    s.emit("checkout.error");
    await expect.element(page.getByRole("heading", { name: "Choose your plan" })).toBeVisible();
    await expect.element(page.getByRole("alert")).toHaveTextContent("Couldn't open the checkout. Try again in a minute.");
    expect(s.paddle.close).toHaveBeenCalled();
  });

  it("a closed ladder shows no Lifetime button", async () => {
    await setup({ offer: ok({ ...OFFER, lifetime: { open: false, price: 149, next: null, left: 0, founders: 500 } }) });
    await expect.element(page.getByText("Lifetime Pro is closed: all its seats are taken.")).toBeVisible();
    expect(page.getByRole("button", { name: /Keep todopia forever/ }).query()).toBeNull();
  });

  it("buys Lifetime: the server's transaction inline in our checkout, our summary from Paddle's figures, then activating and the welcome", async () => {
    const s = await setup({ dark: true });
    await page.getByRole("button", { name: "Keep todopia forever — $59" }).click();
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalled());
    expect(s.api.checkout).toHaveBeenCalledWith("lifetime");
    expect(s.paddle.load).toHaveBeenCalledWith("test_tok", "sandbox");
    const [, txn, email, , opts] = s.paddle.open.mock.calls[0]! as unknown as [Paddle, string, string, unknown, { dark: boolean; locale: string }];
    expect([txn, email, opts.dark, opts.locale]).toEqual(["txn_1", "a@b.test", true, "en"]);
    // Our checkout view holds Paddle's frame target, in the page before Paddle.js looked for it.
    const checkout = page.getByRole("dialog", { name: "Checkout" });
    await expect.element(checkout).toBeVisible();
    expect(s.targetAtOpen()).toBeDefined();
    expect(checkout.element().contains(s.targetAtOpen()!)).toBe(true);
    const summary = page.getByRole("complementary", { name: "Order summary" });
    await expect.element(summary.getByText("Lifetime Pro")).toBeVisible();
    await expect.element(checkout.getByText("Loading the secure checkout…")).toBeVisible();
    // No price until Paddle's figures: the offer may be out of date (the server prices the Lifetime now).
    expect(summary.element().querySelector("[data-price-placeholder]")).not.toBeNull();
    expect(summary.element().textContent).not.toContain("$59");
    s.emit("checkout.loaded", TOTALS);
    await expect.element(summary.getByText("todopia Founding Lifetime")).toBeVisible();
    // The headline is what the buyer pays (tax included), not the subtotal; the rows below break it down.
    const headline = () => summary.element().querySelector(".price b")?.textContent;
    await vi.waitFor(() => expect(headline()).toBe("$70.80"));
    await expect.element(summary.getByText("once", { exact: true })).toBeVisible();
    await expect.element(summary.getByText("$59.00")).toBeVisible();
    await expect.element(summary.getByText("$11.80")).toBeVisible();
    expect(checkout.getByText("Loading the secure checkout…").query()).toBeNull();
    // Tax included in the price (the EU, the UK): the headline is the whole price the paywall advertised.
    s.emit("checkout.updated", { ...TOTALS, subtotal: 49.17, tax: 9.83, total: 59 });
    await vi.waitFor(() => expect(headline()).toBe("$59"));
    await expect.element(summary.getByText("$49.17")).toBeVisible();

    s.emit("checkout.completed");
    await expect.element(page.getByText("Thank you — activating…")).toBeVisible();
    expect(s.paddle.close).toHaveBeenCalledTimes(1);
    s.emit("checkout.closed"); // the close after paying changes nothing
    await expect.element(page.getByText("Thank you — activating…")).toBeVisible();
    flushSync(() => (s.access.value = { ...s.access.value, plan: Plan.LIFETIME, accessUntilMs: null, trialDaysLeft: null, canEdit: true }));
    await expect.element(page.getByRole("dialog", { name: "Welcome, founder" })).toBeVisible();
    await expect.element(page.getByText("Lifetime is yours. Thank you for backing todopia early.")).toBeVisible();
    await page.getByRole("button", { name: "Start planning" }).click();
    expect(s.onclose).toHaveBeenCalled();
  });

  it("the summary's headline is Paddle's price, not the offer's: a tier that rose since the paywall opened", async () => {
    const s = await setup({ offer: ok({ ...OFFER, lifetime: { open: true, price: 49, next: 59, left: 1, founders: 24 } }) });
    await page.getByRole("button", { name: "Keep todopia forever — $49" }).click();
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalled());
    s.emit("checkout.loaded", { ...TOTALS, subtotal: 59, tax: 0, total: 59 });
    const summary = page.getByRole("complementary", { name: "Order summary" });
    await expect.element(summary.getByText("$59", { exact: true })).toBeVisible();
    expect(summary.element().textContent).not.toContain("$49");
    s.emit("checkout.loaded", { ...TOTALS, subtotal: 48, tax: 0, total: 48, product: "todopia Pro", interval: "year" });
    await expect.element(summary.getByText("a year", { exact: true })).toBeVisible();
  });

  it("the keyboard reaches Paddle's form: focus stays on the back link when it loads (Esc works), Tab reaches it", async () => {
    const s = await setup();
    await page.getByRole("button", { name: "Get a year — $29" }).click();
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalled());
    const frame = s.targetAtOpen()!.querySelector("iframe")!;
    const back = page.getByRole("button", { name: "All plans" }).element();
    await vi.waitFor(() => expect(document.activeElement).toBe(back));
    s.emit("checkout.loaded", TOTALS);
    await new Promise((r) => setTimeout(r, 50));
    // Keys typed inside Paddle's cross-origin frame never reach the dialog: focus is not moved there.
    expect(document.activeElement).toBe(back);
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(frame);
    // Shift+Tab from the dialog's first control wraps to the frame, through the sentinel after it.
    page.getByRole("dialog", { name: "Checkout" }).getByRole("button", { name: "Close" }).element().focus();
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(document.activeElement).toBe(frame);
    back.focus();
    await userEvent.keyboard("{Escape}");
    expect(s.onclose).toHaveBeenCalled();
  });

  it("a click on the checkout's scrim keeps it (typed card details); Esc closes it", async () => {
    const s = await setup();
    await page.getByRole("button", { name: "Get a year — $29" }).click();
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalled());
    const scrim = page.getByRole("dialog", { name: "Checkout" }).element().parentElement!;
    await userEvent.click(scrim, { position: { x: 5, y: 5 } });
    expect(s.onclose).not.toHaveBeenCalled();
    page.getByRole("button", { name: "All plans" }).element().focus();
    await userEvent.keyboard("{Escape}");
    expect(s.onclose).toHaveBeenCalled();
  });

  it("Paddle's form not loaded in time: says so and retries with a new checkout", async () => {
    const s = await setup({ loadMs: 30 });
    await page.getByRole("button", { name: "Get a year — $29" }).click();
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalled());
    await expect.element(page.getByRole("alert")).toHaveTextContent("Couldn't load the checkout.");
    await page.getByRole("button", { name: "Try again" }).click();
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalledTimes(2));
    expect(s.api.checkout).toHaveBeenCalledTimes(2);
    expect(s.api.checkout).toHaveBeenLastCalledWith("year-pass");
    expect(s.paddle.close).toHaveBeenCalledTimes(1);
  });

  it("back from the checkout closes Paddle's and returns to the plans; closing the paywall closes it too", async () => {
    const s = await setup();
    await page.getByRole("button", { name: "Get a year — $29" }).click();
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalled());
    await page.getByRole("button", { name: "All plans" }).click();
    await expect.element(page.getByRole("heading", { name: "Choose your plan" })).toBeVisible();
    expect(s.paddle.close).toHaveBeenCalledTimes(1);
    await page.getByRole("button", { name: "Get a year — $29" }).click();
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalledTimes(2));
    await s.screen.unmount();
    expect(s.paddle.close).toHaveBeenCalledTimes(2);
  });

  it("after 60 s without the entitlement: payment received, it will appear", async () => {
    const s = await setup({ slowMs: 50 });
    await page.getByRole("button", { name: "Get a year — $29" }).click();
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalled());
    s.emit("checkout.completed");
    await expect.element(page.getByText("Payment received — your plan will appear in a minute. You can close this.")).toBeVisible();
  });

  it("closing the checkout without paying returns to the plans; the year's welcome", async () => {
    const s = await setup();
    await page.getByRole("button", { name: "Get a year — $29" }).click();
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalled());
    s.emit("checkout.closed");
    await expect.element(page.getByRole("heading", { name: "Choose your plan" })).toBeVisible();
    expect(s.api.checkout).toHaveBeenCalledWith("year-pass");

    await page.getByRole("button", { name: "Get a year — $29" }).click();
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalledTimes(2));
    s.emit("checkout.completed");
    flushSync(() => (s.access.value = { ...s.access.value, plan: Plan.YEAR_PASS, accessUntilMs: Date.now() + 365 * 86_400_000, trialDaysLeft: null }));
    await expect.element(page.getByRole("dialog", { name: "A year of Pro is yours" })).toBeVisible();
  });

  it("another year on a running pass: activating until the end moves later, not at once", async () => {
    const end = Date.now() + 100 * 86_400_000;
    const s = await setup({ access: trial({ plan: Plan.YEAR_PASS, accessUntilMs: end, trialDaysLeft: null }) });
    await page.getByRole("button", { name: "Get a year — $29" }).click();
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalled());
    s.emit("checkout.completed");
    await expect.element(page.getByText("Thank you — activating…")).toBeVisible();
    flushSync(() => (s.access.value = { ...s.access.value, accessUntilMs: end + 365 * 86_400_000 }));
    await expect.element(page.getByRole("dialog", { name: "A year of Pro is yours" })).toBeVisible();
  });

  it("an old plan or a year too many: says why, never a checkout", async () => {
    const s = await setup({ checkout: { ok: false, error: "plan_retired" } });
    await page.getByRole("button", { name: "Get a year — $29" }).click();
    await expect.element(page.getByRole("alert")).toHaveTextContent("This plan is no longer sold. Reload to see today's plans.");
    expect(s.paddle.load).not.toHaveBeenCalled();
    await s.screen.unmount();

    await setup({ checkout: { ok: false, error: "pass_ahead" } });
    await page.getByRole("button", { name: "Get a year — $29" }).click();
    await expect.element(page.getByRole("alert")).toHaveTextContent("You already have more than a year ahead.");
  });

  it("opens the named plan's checkout at once (the landing's ?plan=)", async () => {
    const s = await setup({ plan: "lifetime" });
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalled());
    expect(s.api.checkout).toHaveBeenCalledWith("lifetime");
  });

  it("says why a checkout cannot open: sold out, a running subscription (the subscription page instead), offline", async () => {
    const s = await setup({ checkout: { ok: false, error: "lifetime_closed" } });
    await page.getByRole("button", { name: "Keep todopia forever — $59" }).click();
    await expect.element(page.getByRole("alert")).toHaveTextContent("Lifetime Pro has just sold out.");
    await expect.element(page.getByText("Lifetime Pro is closed: all its seats are taken.")).toBeVisible();
    expect(s.paddle.load).not.toHaveBeenCalled();
    await s.screen.unmount();

    const t = await setup({ checkout: { ok: false, error: "has_subscription" } });
    await page.getByRole("button", { name: "Get a year — $29" }).click();
    await page.getByRole("button", { name: "Manage subscription" }).click();
    expect(t.run).toHaveBeenCalledWith("nav.settingsSection", { section: "plan" });
    expect(t.onclose).toHaveBeenCalled();
    await t.screen.unmount();

    const u = await setup({ checkout: { ok: false, error: "contact_support" } });
    await page.getByRole("button", { name: "Get a year — $29" }).click();
    await expect.element(page.getByRole("alert")).toHaveTextContent("Something's off with this account's billing. Write to hello@todopia.app.");
    await u.screen.unmount();

    await setup({ checkout: { ok: false, error: "network" } });
    await page.getByRole("button", { name: "Get a year — $29" }).click();
    await expect.element(page.getByRole("alert")).toHaveTextContent("Checkout needs a connection. Try again when you're online.");
  });

  it("offers 'Export my data' while expired, and 'Switch to yearly — $48' to a monthly subscriber", async () => {
    const s = await setup({ access: trial({ canEdit: false, trialDaysLeft: null, accessUntilMs: Date.now() - 1000 }) });
    await page.getByRole("button", { name: "Export my data" }).click();
    expect(s.run).toHaveBeenCalledWith("data.export");
    await s.screen.unmount();

    const m = await setup({ access: trial({ plan: Plan.PRO_MONTHLY, renews: true, trialDaysLeft: null }) });
    await page.getByRole("button", { name: "Switch to yearly — $48" }).click();
    expect(m.api.switchPlan).not.toHaveBeenCalled(); // the prorated confirm first
    await confirmSwitch();
    expect(m.api.switchPlan).toHaveBeenCalledWith("pro-yearly");
    await expect.element(page.getByText("Thank you — activating…")).toBeVisible();
    flushSync(() => (m.access.value = { ...m.access.value, plan: Plan.PRO_YEARLY }));
    await expect.element(page.getByRole("dialog", { name: "You're on Pro yearly" })).toBeVisible();
    await m.screen.unmount();

    // A past-due subscription cannot switch: the subscription page first, to update the card.
    const p = await setup({ access: trial({ plan: Plan.PRO_MONTHLY, renews: true, trialDaysLeft: null }) });
    p.api.switchPlan.mockResolvedValueOnce({ ok: false, error: "payment_failed" });
    await page.getByRole("button", { name: "Switch to yearly — $48" }).click();
    await confirmSwitch();
    await expect.element(page.getByRole("alert")).toHaveTextContent("Your last payment failed. Update your payment method first.");
    await page.getByRole("button", { name: "Manage subscription" }).click();
    expect(p.run).toHaveBeenCalledWith("nav.settingsSection", { section: "plan" });
  });

  // Only what the server sells (its checkout: 409 has_subscription while a subscription renews, has_lifetime for a
  // Lifetime account): the options per plan.
  describe("the options per plan", () => {
    const pro = (plan: Plan, o: Partial<Access> = {}) => trial({ plan, renews: true, trialDaysLeft: null, ...o });

    it("an ended trial: Lifetime and one year", async () => {
      await setup({ access: trial({ canEdit: false, trialDaysLeft: null, accessUntilMs: Date.now() - 1000 }) });
      await expect.element(page.getByRole("button", { name: "Keep todopia forever — $59" })).toBeVisible();
      expect(offers()).toEqual(["lifetime", "year-pass"]);
    });

    it("an ended year pass: Lifetime and another year", async () => {
      await setup({ access: trial({ plan: Plan.YEAR_PASS, canEdit: false, trialDaysLeft: null, accessUntilMs: Date.now() - 1000 }) });
      await expect.element(page.getByRole("button", { name: "Keep todopia forever — $59" })).toBeVisible();
      expect(offers()).toEqual(["lifetime", "year-pass"]);
    });

    it("Pro monthly: Lifetime and the switch to yearly", async () => {
      await setup({ access: pro(Plan.PRO_MONTHLY) });
      await expect.element(page.getByRole("button", { name: "Switch to yearly — $48" })).toBeVisible();
      expect(offers()).toEqual(["lifetime", "switch"]);
      expect(page.getByRole("button", { name: /^Get a year/ }).query()).toBeNull();
    });

    it("Pro yearly: Lifetime alone, the plan it is on and Manage subscription", async () => {
      const s = await setup({ access: pro(Plan.PRO_YEARLY) });
      await expect.element(page.getByRole("button", { name: "Keep todopia forever — $59" })).toBeVisible();
      expect(offers()).toEqual(["lifetime"]);
      await expect.element(page.getByText("You're on Pro yearly.")).toBeVisible();
      await page.getByRole("button", { name: "Manage subscription" }).click();
      expect(s.run).toHaveBeenCalledWith("nav.settingsSection", { section: "plan" });
    });

    it("Pro yearly past due: still a running subscription, Lifetime alone", async () => {
      await setup({ access: pro(Plan.PRO_YEARLY, { paymentFailed: true, canEdit: false, accessUntilMs: Date.now() - 1000 }) });
      await expect.element(page.getByText("You're on Pro yearly. Your last payment failed.")).toBeVisible();
      expect(offers()).toEqual(["lifetime"]);
    });

    it("Pro monthly past due: no switch (the server refuses it), the plan it is on and Manage subscription", async () => {
      const s = await setup({ access: pro(Plan.PRO_MONTHLY, { paymentFailed: true }) });
      await expect.element(page.getByText("You're on Pro monthly. Your last payment failed.")).toBeVisible();
      expect(offers()).toEqual(["lifetime"]);
      await page.getByRole("button", { name: "Manage subscription" }).click();
      expect(s.run).toHaveBeenCalledWith("nav.settingsSection", { section: "plan" });
      expect(s.api.switchPlan).not.toHaveBeenCalled();
    });

    it("a scheduled cancel (no renewal, access left): Lifetime, the year after the paid period, and Resume subscription", async () => {
      const end = Date.now() + 20 * 86_400_000;
      const s = await setup({ access: pro(Plan.PRO_YEARLY, { renews: false, accessUntilMs: end }) });
      await expect.element(page.getByRole("button", { name: "Resume subscription" })).toBeVisible();
      expect(offers()).toEqual(["lifetime", "year-pass", "resume"]);
      await expect.element(page.getByText(`Starts when your Pro ends, ${dateOf(end)}.`)).toBeVisible();
      await page.getByRole("button", { name: "Resume subscription" }).click();
      expect(s.api.resume).toHaveBeenCalledTimes(1);
      expect(s.api.checkout).not.toHaveBeenCalled();
      await expect.element(page.getByText("Thank you — activating…")).toBeVisible();
      flushSync(() => (s.access.value = { ...s.access.value, renews: true }));
      await expect.element(page.getByRole("dialog", { name: "Pro continues" })).toBeVisible();
      await s.screen.unmount();

      // Without the delta in time: a resume's own slow line (no payment was taken).
      const q = await setup({ access: pro(Plan.PRO_YEARLY, { renews: false, accessUntilMs: end }), slowMs: 30 });
      await page.getByRole("button", { name: "Resume subscription" }).click();
      await expect.element(page.getByText("Your subscription continues — it will show here in a minute.")).toBeVisible();
      expect(page.getByText(/Payment received/).query()).toBeNull();
      await q.screen.unmount();

      // Another subscription renews already (bought after the cancel): the server refuses, the page says why.
      const t = await setup({ access: pro(Plan.PRO_MONTHLY, { renews: false, accessUntilMs: end }) });
      t.api.resume.mockResolvedValueOnce({ ok: false, error: "has_subscription" });
      await page.getByRole("button", { name: "Resume subscription" }).click();
      await expect.element(page.getByText(/^You already have a subscription\./)).toBeVisible();
      await expect.element(page.getByRole("button", { name: "Manage subscription" })).toBeVisible();
    });

    it("a lapsed Pro yearly: Lifetime and one year", async () => {
      await setup({ access: pro(Plan.PRO_YEARLY, { renews: false, canEdit: false, accessUntilMs: Date.now() - 1000 }) });
      await expect.element(page.getByRole("button", { name: "Get a year — $29" })).toBeVisible();
      expect(offers()).toEqual(["lifetime", "year-pass"]);
    });

    // The landing's ?plan= starts only a checkout the page offers this account; anything else just opens the paywall.
    it("?plan=year-pass for a renewing subscriber opens no checkout and switches nothing", async () => {
      const cases: [Access, Product][] = [
        [pro(Plan.PRO_MONTHLY), "year-pass"],
        [pro(Plan.PRO_YEARLY), "year-pass"],
        [pro(Plan.PRO_MONTHLY, { paymentFailed: true }), "year-pass"],
      ];
      for (const [access, plan] of cases) {
        const s = await setup({ access, plan });
        await expect.element(page.getByRole("button", { name: "Keep todopia forever — $59" })).toBeVisible();
        await new Promise((r) => setTimeout(r, 50));
        expect(s.api.checkout, `${access.plan} ?plan=${plan}`).not.toHaveBeenCalled();
        expect(s.api.switchPlan).not.toHaveBeenCalled();
        expect(page.getByRole("alert").query()).toBeNull();
        await s.screen.unmount();
      }
      // The monthly subscriber still has its switch, a click away.
      await setup({ access: pro(Plan.PRO_MONTHLY), plan: "year-pass" });
      await expect.element(page.getByRole("button", { name: "Switch to yearly — $48" })).toBeVisible();
    });

    it("?plan= still starts what the page offers: Lifetime for a subscriber, the year after a scheduled cancel or a lapsed plan", async () => {
      const s = await setup({ access: pro(Plan.PRO_YEARLY), plan: "lifetime" });
      await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalled());
      expect(s.api.checkout).toHaveBeenCalledWith("lifetime");
      await s.screen.unmount();

      const r = await setup({ access: pro(Plan.PRO_MONTHLY, { renews: false, accessUntilMs: Date.now() + 86_400_000 }), plan: "year-pass" });
      await vi.waitFor(() => expect(r.paddle.open).toHaveBeenCalled());
      expect(r.api.checkout).toHaveBeenCalledWith("year-pass");
      await r.screen.unmount();

      const t = await setup({ access: pro(Plan.PRO_MONTHLY, { renews: false, canEdit: false, accessUntilMs: Date.now() - 1000 }), plan: "year-pass" });
      await vi.waitFor(() => expect(t.paddle.open).toHaveBeenCalled());
      expect(t.api.checkout).toHaveBeenCalledWith("year-pass");
      await page.getByRole("button", { name: "All plans" }).click();
      await expect.element(page.getByRole("button", { name: "Get a year — $29" })).toBeVisible();
    });

    it("Lifetime: nothing to buy, and the landing's ?plan= opens no checkout", async () => {
      const s = await setup({ access: trial({ plan: Plan.LIFETIME, accessUntilMs: null, trialDaysLeft: null }), plan: "year-pass" });
      await expect.element(page.getByRole("heading", { name: "Your plan" })).toBeVisible();
      await expect.element(page.getByText("You have Lifetime — thank you. There is nothing more to buy.")).toBeVisible();
      await vi.waitFor(() => expect(s.api.offer).toHaveBeenCalled());
      expect(plans()).toEqual([]);
      expect(page.getByRole("button", { name: /^Get |^Keep todopia/ }).query()).toBeNull();
      expect(s.api.checkout).not.toHaveBeenCalled();
    });
  });

  it("without the offer: says plans need a connection and retries", async () => {
    const s = await setup({ offer: { ok: false, error: "network" } });
    await expect.element(page.getByText("Plans need a connection.")).toBeVisible();
    s.api.offer.mockResolvedValueOnce(ok(OFFER));
    await page.getByRole("button", { name: "Try again" }).click();
    await expect.element(page.getByRole("button", { name: "Keep todopia forever — $59" })).toBeVisible();
  });

  // Paddle.js sizes its inline frame with an inline style, which the app's CSP refuses; the billing sheet gives the same
  // values (deploy/AGENTS.md). A frame shaped as Paddle.js makes it, with no style attribute: our sheet alone sizes it;
  // its height is Paddle's attribute.
  it("sizes Paddle's inline frame without inline styles; the height is Paddle's attribute", async () => {
    const s = await setup();
    await page.getByRole("button", { name: "Get a year — $29" }).click();
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalled());
    const target = s.targetAtOpen()!;
    const frame = target.querySelector("iframe")!;
    expect(frame.getAttribute("style")).toBeNull();
    const f = getComputedStyle(frame);
    expect(f.display).toBe("block");
    expect(frame.getBoundingClientRect().width).toBeCloseTo(target.getBoundingClientRect().width, 0);
    expect(frame.getBoundingClientRect().height).toBe(450);
    expect(f.borderTopStyle).toBe("none");
    expect(f.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(f.minWidth).toBe("312px");
  });
});
