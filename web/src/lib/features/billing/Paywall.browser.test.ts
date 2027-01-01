import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { flushSync } from "svelte";
import "../../ui/tokens.css";
import type { BillingApi, BillingResult, CheckoutSession, Offer, Product, Upgrade } from "../../billing/api";
import { FRAME_TARGET, type CheckoutEvent, type CheckoutTotals, type Paddle } from "../../billing/paddle";
import type { Dodo } from "../../billing/dodo";
import type { DodoSession } from "../../billing/session";
import type { Commands } from "../../commands";
import { accessOf, Plan, type Access } from "../../sync";
import { Cell } from "../../../../test/reactive.svelte";
import Paywall from "./Paywall.svelte";

// The paywall (billing spec §5.4, §5.5; billing UI polish §5–6; pay once, ADR 0088, owner 2026-12-21): every price from
// the server's offer; one choice between Lifetime and one year, once, and one button; Paddle's inline checkout on a server transaction inside our checkout view, "activating" until
// the entitlement arrives, then the welcome. A fake client, a fake Paddle and fake commands.

const OFFER: Offer = { lifetime: { open: true, price: 59, next: 69, left: 20, founders: 30 }, pass: { usd: 29 }, currency: "USD" };
const SESSION: CheckoutSession = { till: "paddle", transactionId: "txn_1", clientToken: "test_tok", environment: "sandbox", email: "a@b.test" };
const TOTALS: CheckoutTotals = { currency: "USD", subtotal: 59, discount: 0, tax: 11.8, total: 70.8, product: "todopia Founding Lifetime", interval: null };
const ok = <T,>(value: T): BillingResult<T> => ({ ok: true, value });
const trial = (o: Partial<Access> = {}): Access => ({ ...accessOf(undefined, 0), plan: Plan.TRIAL, billing: true, accessUntilMs: Date.now() + 9 * 86_400_000, trialDaysLeft: 9, ...o });

async function setup(o: { offer?: BillingResult<Offer>; pendingOffer?: boolean; checkout?: BillingResult<CheckoutSession>; access?: Access; upgrade?: BillingResult<Upgrade>; plan?: Product; slowMs?: number; loadMs?: number; dark?: boolean; first?: boolean } = {}) {
  const access = new Cell<Access>(o.access ?? trial());
  const api = {
    offer: vi.fn(() => (o.pendingOffer ? new Promise<BillingResult<Offer>>(() => {}) : Promise.resolve(o.offer ?? ok(OFFER)))),
    upgrade: vi.fn(async () => o.upgrade ?? ok({ open: true, amount: 49.01 })),
    checkout: vi.fn(async () => o.checkout ?? ok(SESSION)),
    receipts: vi.fn(),
    portal: vi.fn(),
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
  const shut = vi.fn();
  const dodo = {
    load: vi.fn(async () => ({}) as Dodo),
    open: vi.fn((_d: Dodo, _s: DodoSession, onEvent: (e: CheckoutEvent, t?: CheckoutTotals) => void) => {
      targetAtOpen = document.getElementsByClassName(FRAME_TARGET)[0];
      emit = onEvent;
      return shut;
    }),
  };
  const run = vi.fn(() => "ran");
  const onclose = vi.fn();
  // The mascot's engine: no GPU worth the name here, so its picture stands in (PaywallMascot has its own tests).
  const mascotLoad = () => Promise.resolve({ isSoftwareWebGL: () => true, mountMascot3D: () => null });
  const screen = await render(Paywall, {
    props: { commands: { run } as unknown as Commands, access: { get current() { return access.value; } }, api, paddle, dodo, onclose, plan: o.plan, slowMs: o.slowMs ?? 60_000, loadMs: o.loadMs ?? 15_000, dark: o.dark ?? false, first: o.first ?? false, mascotLoad },
  });
  return { screen, api, paddle, dodo, shut, run, onclose, access, emit: (e: CheckoutEvent, t?: CheckoutTotals) => emit!(e, t), targetAtOpen: () => targetAtOpen };
}

/** The plans the page offers to choose. */
const offers = () => [...document.querySelectorAll('[role="radio"][data-plan]')].map((e) => e.getAttribute("data-plan"));
/** The plan picked: its tile is checked, and the one button names it. */
const radio = (name: RegExp) => page.getByRole("radio", { name });
/** Picks one year, then buys it with the one button. */
async function buyYear() {
  await radio(/^1 year/).click();
  await page.getByRole("button", { name: "Get 1 year — $29" }).click();
}
describe("Paywall", () => {
  it("one choice, one button: Lifetime chosen, the year beside it; the server's prices; the money back", async () => {
    await setup();
    await expect.element(page.getByRole("heading", { name: "Keep todopia" })).toBeVisible();
    await expect.element(page.getByText("Pay once. No subscription, ever.")).toBeVisible();
    expect(offers()).toEqual(["lifetime", "year-pass"]);
    await expect.element(radio(/^Lifetime/)).toHaveAttribute("aria-checked", "true");
    await expect.element(radio(/^1 year/)).toHaveAttribute("aria-checked", "false");
    await expect.element(radio(/^Lifetime/).getByText("Best value")).toBeVisible();
    await expect.element(radio(/^Lifetime/).getByText("$59", { exact: true })).toBeVisible();
    await expect.element(radio(/^Lifetime/).getByText(/20 left at this price\s*then \$69/)).toBeVisible();
    await expect.element(radio(/^1 year/).getByText("$29", { exact: true })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Get Lifetime — $59" })).toBeVisible();
    await expect.element(page.getByText("30-day money back · Nothing renews by itself")).toBeVisible();
    // No perks list: the person has used it for two weeks.
    expect(page.getByRole("list", { name: "Every plan" }).query()).toBeNull();
    // Not expired: no export in the paywall (Settings → Plan and ⌘K have it).
    expect(page.getByRole("button", { name: "Export my data" }).query()).toBeNull();
  });

  it("the one button follows the choice; the year says until when, counted from when it starts", async () => {
    await setup();
    await radio(/^1 year/).click();
    await expect.element(radio(/^1 year/)).toHaveAttribute("aria-checked", "true");
    await expect.element(page.getByRole("button", { name: "Get 1 year — $29" })).toBeVisible();
    const end = new Date();
    end.setFullYear(end.getFullYear() + 1);
    const until = end.toLocaleDateString("en-US", { month: "short", year: "numeric" });
    await expect.element(radio(/^1 year/).getByText(new RegExp(`Pro until ${until}\\s*then decide again`))).toBeVisible();
    await radio(/^Lifetime/).click();
    await expect.element(page.getByRole("button", { name: "Get Lifetime — $59" })).toBeVisible();
  });

  it("another year on a running pass ends a year after the running one", async () => {
    const runningEnd = new Date(Date.now() + 100 * 86_400_000);
    await setup({ access: trial({ plan: Plan.YEAR_PASS, accessUntilMs: runningEnd.getTime(), trialDaysLeft: null }) });
    const end = new Date(runningEnd);
    end.setFullYear(end.getFullYear() + 1);
    const until = end.toLocaleDateString("en-US", { month: "short", year: "numeric" });
    await expect.element(radio(/^1 year/).getByText(new RegExp(`Pro until ${until}`))).toBeVisible();
  });

  it("the maker's note: one line in quotes, signed with his photo and name", async () => {
    await setup();
    const note = page.getByRole("figure");
    await expect.element(note.getByText(/I built todopia for my own busy days\.\s*I hope it makes yours lighter\./)).toBeVisible();
    await expect.element(note.getByText("Dima", { exact: true })).toBeVisible();
    expect(note.element().querySelector("img")?.getAttribute("src")).toBe("/app/founder.webp");
  });

  it("opens at its full size with the plans of the last open, while the fresh ones load", async () => {
    const first = await setup();
    await expect.element(page.getByRole("button", { name: "Get Lifetime — $59" })).toBeVisible();
    await first.screen.unmount();
    // The next open: the server has not answered yet, the remembered plans are there at once, never "Loading…".
    await setup({ pendingOffer: true });
    await expect.element(page.getByRole("button", { name: "Get Lifetime — $59" })).toBeVisible();
    expect(page.getByText("Loading…").query()).toBeNull();
  });

  it("a closed ladder leaves the year alone, chosen", async () => {
    await setup({ offer: ok({ ...OFFER, lifetime: { open: false, price: 149, next: null, left: 0, founders: 500 } }) });
    await expect.element(radio(/^1 year/)).toHaveAttribute("aria-checked", "true");
    expect(offers()).toEqual(["year-pass"]);
    await expect.element(page.getByRole("button", { name: "Get 1 year — $29" })).toBeVisible();
  });

  it("a ladder remembered closed and open again chooses Lifetime: the choice follows the fresh plans", async () => {
    const closed = await setup({ offer: ok({ ...OFFER, lifetime: { open: false, price: 149, next: null, left: 0, founders: 500 } }) });
    await expect.element(radio(/^1 year/)).toHaveAttribute("aria-checked", "true");
    await closed.screen.unmount();
    await setup();
    await expect.element(radio(/^Lifetime/)).toHaveAttribute("aria-checked", "true");
    await expect.element(page.getByRole("button", { name: "Get Lifetime — $59" })).toBeVisible();
  });

  it("the last tier names no next price", async () => {
    await setup({ offer: ok({ ...OFFER, lifetime: { open: true, price: 149, next: null, left: 3, founders: 497 } }) });
    await expect.element(page.getByRole("button", { name: "Get Lifetime — $149" })).toBeVisible();
    await expect.element(radio(/^Lifetime/).getByText("3 left at this price", { exact: true })).toBeVisible();
    expect(document.body.textContent).not.toContain("then $");
  });

  it("a double click on a buy button creates one transaction", async () => {
    const s = await setup();
    await userEvent.dblClick(page.getByRole("button", { name: "Get Lifetime — $59" }));
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalled());
    expect(s.api.checkout).toHaveBeenCalledTimes(1);
  });

  it("a checkout error returns to the plans and says so", async () => {
    const s = await setup();
    await buyYear();
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalled());
    s.emit("checkout.error");
    await expect.element(page.getByRole("heading", { name: "Keep todopia" })).toBeVisible();
    await expect.element(page.getByRole("alert")).toHaveTextContent("Couldn't open the checkout. Try again in a minute.");
    expect(s.paddle.close).toHaveBeenCalled();
  });

  it("buys Lifetime: the server's transaction inline in our checkout, our summary from Paddle's figures, then activating and the welcome", async () => {
    const s = await setup({ dark: true });
    await page.getByRole("button", { name: "Get Lifetime — $59" }).click();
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
    await page.getByRole("button", { name: "Get Lifetime — $49" }).click();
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
    await buyYear();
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
    await buyYear();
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
    await buyYear();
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
    await buyYear();
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalled());
    await page.getByRole("button", { name: "All plans" }).click();
    await expect.element(page.getByRole("heading", { name: "Keep todopia" })).toBeVisible();
    expect(s.paddle.close).toHaveBeenCalledTimes(1);
    await buyYear();
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalledTimes(2));
    await s.screen.unmount();
    expect(s.paddle.close).toHaveBeenCalledTimes(2);
  });

  it("after 60 s without the entitlement: payment received, it will appear", async () => {
    const s = await setup({ slowMs: 50 });
    await buyYear();
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalled());
    s.emit("checkout.completed");
    await expect.element(page.getByText("Payment received — your plan will appear in a minute. You can close this.")).toBeVisible();
  });

  it("closing the checkout without paying returns to the plans; the year's welcome", async () => {
    const s = await setup();
    await buyYear();
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalled());
    s.emit("checkout.closed");
    await expect.element(page.getByRole("heading", { name: "Keep todopia" })).toBeVisible();
    expect(s.api.checkout).toHaveBeenCalledWith("year-pass");

    await buyYear();
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalledTimes(2));
    s.emit("checkout.completed");
    flushSync(() => (s.access.value = { ...s.access.value, plan: Plan.YEAR_PASS, accessUntilMs: Date.now() + 365 * 86_400_000, trialDaysLeft: null }));
    await expect.element(page.getByRole("dialog", { name: "A year of Pro is yours" })).toBeVisible();
  });

  it("another year on a running pass: activating until the end moves later, not at once", async () => {
    const end = Date.now() + 100 * 86_400_000;
    const s = await setup({ access: trial({ plan: Plan.YEAR_PASS, accessUntilMs: end, trialDaysLeft: null }) });
    await buyYear();
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalled());
    s.emit("checkout.completed");
    await expect.element(page.getByText("Thank you — activating…")).toBeVisible();
    flushSync(() => (s.access.value = { ...s.access.value, accessUntilMs: end + 365 * 86_400_000 }));
    await expect.element(page.getByRole("dialog", { name: "A year of Pro is yours" })).toBeVisible();
  });

  it("an old plan or a year too many: says why, never a checkout", async () => {
    const s = await setup({ checkout: { ok: false, error: "plan_retired" } });
    await buyYear();
    await expect.element(page.getByRole("alert")).toHaveTextContent("This plan is no longer sold. Reload to see today's plans.");
    expect(s.paddle.load).not.toHaveBeenCalled();
    await s.screen.unmount();

    await setup({ checkout: { ok: false, error: "pass_ahead" } });
    await buyYear();
    await expect.element(page.getByRole("alert")).toHaveTextContent("You already have more than a year ahead.");
  });

  it("opens the named plan's checkout at once (the landing's ?plan=)", async () => {
    const s = await setup({ plan: "lifetime" });
    await vi.waitFor(() => expect(s.paddle.open).toHaveBeenCalled());
    expect(s.api.checkout).toHaveBeenCalledWith("lifetime");
  });

  it("says why a checkout cannot open: sold out, an old subscription that renews, offline", async () => {
    const s = await setup({ checkout: { ok: false, error: "lifetime_closed" } });
    await page.getByRole("button", { name: "Get Lifetime — $59" }).click();
    await expect.element(page.getByRole("alert")).toHaveTextContent("Lifetime Pro has just sold out.");
    // The ladder is closed: its tile goes, the year stays, chosen.
    await vi.waitFor(() => expect(radio(/^Lifetime/).query()).toBeNull());
    await expect.element(radio(/^1 year/)).toHaveAttribute("aria-checked", "true");
    expect(s.paddle.load).not.toHaveBeenCalled();
    await s.screen.unmount();

    // Pro is no longer sold and has no page of its own (owner 2026-12-22): support sorts out one that still renews.
    const t = await setup({ checkout: { ok: false, error: "has_subscription" } });
    await buyYear();
    await expect.element(page.getByRole("alert")).toHaveTextContent("An old subscription on this account still renews. Write to hello@todopia.app.");
    await t.screen.unmount();

    const u = await setup({ checkout: { ok: false, error: "contact_support" } });
    await buyYear();
    await expect.element(page.getByRole("alert")).toHaveTextContent("Something's off with this account's billing. Write to hello@todopia.app.");
    await u.screen.unmount();

    await setup({ checkout: { ok: false, error: "network" } });
    await buyYear();
    await expect.element(page.getByRole("alert")).toHaveTextContent("Checkout needs a connection. Try again when you're online.");
  });

  it("offers 'Export my data' while expired", async () => {
    const s = await setup({ access: trial({ canEdit: false, trialDaysLeft: null, accessUntilMs: Date.now() - 1000 }) });
    await page.getByRole("button", { name: "Export my data" }).click();
    expect(s.run).toHaveBeenCalledWith("data.export");
  });

  // Only what the server sells (its checkout: 409 has_lifetime for a Lifetime account): the options per plan.
  describe("the options per plan", () => {
    it("an ended trial: Lifetime and one year", async () => {
      await setup({ access: trial({ canEdit: false, trialDaysLeft: null, accessUntilMs: Date.now() - 1000 }) });
      await expect.element(radio(/^Lifetime/)).toBeVisible();
      expect(offers()).toEqual(["lifetime", "year-pass"]);
    });

    it("an ended year pass: Lifetime and another year", async () => {
      await setup({ access: trial({ plan: Plan.YEAR_PASS, canEdit: false, trialDaysLeft: null, accessUntilMs: Date.now() - 1000 }) });
      await expect.element(radio(/^Lifetime/)).toBeVisible();
      expect(offers()).toEqual(["lifetime", "year-pass"]);
    });

    it("Lifetime: nothing to buy, and the landing's ?plan= opens no checkout", async () => {
      const s = await setup({ access: trial({ plan: Plan.LIFETIME, accessUntilMs: null, trialDaysLeft: null }), plan: "year-pass" });
      await expect.element(page.getByRole("heading", { name: "Your plan" })).toBeVisible();
      await expect.element(page.getByText("You have Lifetime — thank you. There is nothing more to buy.")).toBeVisible();
      await vi.waitFor(() => expect(s.api.offer).toHaveBeenCalled());
      expect(offers()).toEqual([]);
      expect(page.getByRole("button", { name: /^Get |^Keep todopia/ }).query()).toBeNull();
      expect(s.api.checkout).not.toHaveBeenCalled();
    });
  });

  // A first open without the server is Paywall.offline.browser.test.ts (its own module: nothing remembered there).
  it("offline after a first open: the remembered plans stay, never an error over them", async () => {
    const first = await setup();
    await expect.element(page.getByRole("button", { name: "Get Lifetime — $59" })).toBeVisible();
    await first.screen.unmount();
    await setup({ offer: { ok: false, error: "network" } });
    await expect.element(page.getByRole("button", { name: "Get Lifetime — $59" })).toBeVisible();
    expect(page.getByText("Plans need a connection.").query()).toBeNull();
  });

  // Paddle.js sizes its inline frame with an inline style, which the app's CSP refuses; the billing sheet gives the same
  // values (deploy/AGENTS.md). A frame shaped as Paddle.js makes it, with no style attribute: our sheet alone sizes it;
  // its height is Paddle's attribute.
  it("sizes Paddle's inline frame without inline styles; the height is Paddle's attribute", async () => {
    const s = await setup();
    await buyYear();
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

  it("an account with Chill pays the difference for Lifetime, as the server says it; Chill is not offered again (ADR 0110)", async () => {
    const chill = trial({ plan: Plan.CHILL, accessUntilMs: null, fullUntilMs: Date.now() - 1, level: "chill", trialDaysLeft: null });
    const s = await setup({ access: chill, offer: ok({ ...OFFER, chill: { usd: 9.99 } }) });
    await expect.element(page.getByRole("heading", { name: "The full version" })).toBeVisible();
    await expect.element(page.getByRole("radio", { name: /Lifetime/ }).getByText("$49.01")).toBeVisible();
    expect(document.querySelector('[data-plan="chill"]')).toBeNull();
    await page.getByRole("button", { name: "Get Lifetime — $49.01" }).click();
    await vi.waitFor(() => expect(s.api.checkout).toHaveBeenCalledWith("lifetime"));
  });

  it("where Chill is sold it is one line under the plans, and buys Chill; where it is not, there is none", async () => {
    const s = await setup({ offer: ok({ ...OFFER, chill: { usd: 9.99 } }) });
    await page.getByRole("button", { name: "Chill for $9.99, once" }).click();
    await vi.waitFor(() => expect(s.api.checkout).toHaveBeenCalledWith("chill"));
    s.screen.unmount();
    await setup();
    await expect.element(page.getByRole("heading", { name: "Keep todopia" })).toBeVisible();
    expect(document.querySelector('[data-plan="chill"]')).toBeNull();
  });

  it("where Chill is sold first it is a tile, chosen, and the one button buys it (ADR 0111)", async () => {
    const s = await setup({ offer: ok({ ...OFFER, chill: { usd: 9.99 } }), first: true });
    await expect.element(page.getByRole("button", { name: "Get Chill — $9.99" })).toBeVisible();
    await expect.element(page.getByText("7-day money back · Nothing renews by itself")).toBeVisible();
    expect(offers()).toEqual(["chill", "lifetime", "year-pass"]);
    await expect.element(radio(/^Chill/)).toBeChecked();
    await page.getByRole("button", { name: "Get Chill — $9.99" }).click();
    await vi.waitFor(() => expect(s.api.checkout).toHaveBeenCalledWith("chill"));
  });

  it("the server says which till it is: Dodo's form in the same view, its completion the same, Paddle asked nothing (ADR 0113)", async () => {
    const session: CheckoutSession = { till: "dodo", url: "https://test.checkout.dodopayments.com/session/cks_1", mode: "test" };
    const s = await setup({ checkout: ok(session), first: true, offer: ok({ ...OFFER, chill: { usd: 9.99 } }) });
    await page.getByRole("button", { name: "Get Chill — $9.99" }).click();
    await vi.waitFor(() => expect(s.dodo.open).toHaveBeenCalled());
    expect(s.dodo.open.mock.calls[0]![1]).toEqual(session);
    expect(s.targetAtOpen()).toBeTruthy();
    expect(s.paddle.load).not.toHaveBeenCalled();
    s.emit("checkout.loaded");
    s.emit("checkout.declined");
    await expect.element(page.getByText(/^The card was declined and nothing was charged\./)).toBeVisible();
    expect(s.shut).not.toHaveBeenCalled();
    s.emit("checkout.completed");
    await expect.element(page.getByText("Thank you — activating…")).toBeVisible();
    expect(s.shut).toHaveBeenCalledTimes(1);
  });
});
