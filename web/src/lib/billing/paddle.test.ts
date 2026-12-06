import { afterEach, describe, expect, it, vi } from "vitest";
import { closeCheckout, FRAME_STYLE, FRAME_TARGET, loadPaddle, openCheckout, resetPaddleForTest, totalsOf, type Paddle } from "./paddle";

// Paddle.js's inline checkout (billing UI polish): the options it opens with and the order summary its events carry.

// The shape of Paddle.js's checkout.loaded data (https://developer.paddle.com/paddlejs/general/checkout-loaded).
const LOADED = {
  currency_code: "USD",
  totals: { subtotal: 48, discount: 0, tax: 4.32, total: 52.32, credit: 0, balance: 52.32 },
  items: [{ price_name: "Yearly", product: { name: "todopia Pro" }, billing_cycle: { interval: "year", frequency: 1 }, totals: { subtotal: 48 } }],
  recurring_totals: { subtotal: 48, tax: 4.32, discount: 0, total: 52.32 },
};

function fakePaddle() {
  let callback: ((e: { name?: string; data?: unknown }) => void) | undefined;
  const paddle = {
    Environment: { set: vi.fn() },
    Initialize: vi.fn((o: { eventCallback?: (e: { name?: string; data?: unknown }) => void }) => (callback = o.eventCallback)),
    Checkout: { open: vi.fn(), close: vi.fn() },
  } satisfies Paddle;
  return { paddle, fire: (e: { name?: string; data?: unknown }) => callback?.(e) };
}

afterEach(() => resetPaddleForTest());

describe("totalsOf", () => {
  it("reads the totals, the currency, the product and its interval", () => {
    expect(totalsOf(LOADED)).toEqual({ currency: "USD", subtotal: 48, discount: 0, tax: 4.32, total: 52.32, product: "todopia Pro", interval: "year" });
  });

  it("a one-time price has no interval; missing parts fall back; no totals is none", () => {
    expect(totalsOf({ currency_code: "USD", totals: { total: 49 }, items: [{ product: { name: "todopia Founding Lifetime" }, billing_cycle: null }] })).toEqual({
      currency: "USD",
      subtotal: 49,
      discount: 0,
      tax: 0,
      total: 49,
      product: "todopia Founding Lifetime",
      interval: null,
    });
    expect(totalsOf({})).toBeUndefined();
    expect(totalsOf(undefined)).toBeUndefined();
    expect(totalsOf({ currency_code: "USD", totals: { total: "49" } })).toBeUndefined();
  });
});

describe("openCheckout", () => {
  it("opens the transaction inline in our frame target, one page, the e-mail fixed, in the app's theme and language", () => {
    const { paddle } = fakePaddle();
    openCheckout(paddle, "txn_1", "a@b.test", () => {}, { dark: true, locale: "en" });
    expect(paddle.Checkout.open).toHaveBeenCalledWith({
      transactionId: "txn_1",
      customer: { email: "a@b.test" },
      settings: {
        displayMode: "inline",
        frameTarget: FRAME_TARGET,
        frameInitialHeight: 450,
        frameStyle: FRAME_STYLE,
        variant: "one-page",
        theme: "dark",
        locale: "en",
        allowLogout: false,
      },
    });
    closeCheckout(paddle);
    expect(paddle.Checkout.close).toHaveBeenCalled();
  });

  it("forwards the checkout's events with their order summary; other events are dropped", async () => {
    const { paddle, fire } = fakePaddle();
    const doc = { defaultView: { Paddle: paddle } } as unknown as Document;
    const p = await loadPaddle("test_tok", "sandbox", doc);
    expect(paddle.Environment.set).toHaveBeenCalledWith("sandbox");
    const onEvent = vi.fn();
    openCheckout(p, "txn_1", "", onEvent);
    expect(paddle.Checkout.open.mock.calls[0]![0]).not.toHaveProperty("customer");
    fire({ name: "checkout.loaded", data: LOADED });
    fire({ name: "checkout.updated", data: { ...LOADED, totals: { ...LOADED.totals, tax: 0, total: 48 } } });
    fire({ name: "checkout.customer.updated", data: LOADED });
    fire({ name: "checkout.completed", data: {} });
    expect(onEvent.mock.calls).toEqual([
      ["checkout.loaded", expect.objectContaining({ total: 52.32, tax: 4.32 })],
      ["checkout.updated", expect.objectContaining({ total: 48, tax: 0 })],
      ["checkout.completed", undefined],
    ]);
  });
});
