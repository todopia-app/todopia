import { afterEach, describe, expect, it, vi } from "vitest";
import { openDodo, readDodo, type Dodo } from "./dodo";
import { parseSession } from "./session";

// Dodo's form in our page (ADR 0113): its events in the words both tills share, and nowhere else to go than where it may.

describe("readDodo", () => {
  const read = (event_type: string, data?: Record<string, unknown>) => readDodo({ event_type, data });

  it("ready, paid (or on its way), and a session that ran out", () => {
    expect(read("checkout.form_ready")).toEqual({ event: "checkout.loaded" });
    expect(read("checkout.status", { message: { status: "succeeded" } })).toEqual({ event: "checkout.completed" });
    expect(read("checkout.status", { status: "processing" })).toEqual({ event: "checkout.completed" });
    expect(read("checkout.link_expired")).toEqual({ event: "checkout.error" });
  });

  it("a refused card is said, for the form does not; a wallet that failed changes nothing", () => {
    for (const status of ["failed", "requires_payment_method"]) expect(read("checkout.status", { message: { status } })).toEqual({ event: "checkout.declined" });
    for (const [type, data] of [["checkout.error", { message: "Wallet initialization failed" }], ["checkout.resize", {}]] as const) expect(read(type, data)).toBeUndefined();
  });

  it("the sum in cents, the tax inside it", () => {
    expect(read("checkout.breakdown", { message: { subTotal: 999, tax: 160, total: 999, currency: "USD" } })).toEqual({
      event: "checkout.updated",
      totals: { currency: "USD", subtotal: 8.39, discount: 0, tax: 1.6, total: 9.99, product: "", interval: null },
    });
    expect(read("checkout.breakdown", { message: {} })).toBeUndefined();
  });

  it("the bank's page, over https alone", () => {
    expect(read("checkout.redirect_requested", { message: { redirect_to: "https://bank.example/3ds" } })).toEqual({ go: "https://bank.example/3ds" });
    for (const redirect_to of ["javascript:alert(1)", "http://bank.example", undefined]) expect(read("checkout.redirect_requested", { redirect_to })).toBeUndefined();
  });
});

describe("openDodo", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("names the page's element for their script, goes to the bank, and is silent once closed", () => {
    const target = { id: "", style: {} as Record<string, string> };
    vi.stubGlobal("document", { querySelector: () => target });
    let on: (e: { event_type: string; data?: Record<string, unknown> }) => void = () => {};
    const dodo = { Initialize: vi.fn((o: Parameters<Dodo["Initialize"]>[0]) => void (on = o.onEvent)), Checkout: { open: vi.fn(), close: vi.fn() } };
    const [onEvent, go] = [vi.fn(), vi.fn()];
    const close = openDodo(dodo, { till: "dodo", url: "https://test.checkout.dodopayments.com/session/cks_1", mode: "test" }, onEvent, go);
    expect(dodo.Initialize.mock.calls[0]![0]).toMatchObject({ mode: "test", displayType: "inline" });
    expect(target.id).not.toBe("");
    expect(target.style.colorScheme).toBe("light");
    expect(dodo.Checkout.open).toHaveBeenCalledWith(expect.objectContaining({ checkoutUrl: "https://test.checkout.dodopayments.com/session/cks_1", elementId: target.id, options: expect.objectContaining({ manualRedirect: true }) }));
    dodo.Checkout.close.mockClear();
    on({ event_type: "checkout.redirect_requested", data: { redirect_to: "https://bank.example/3ds" } });
    expect(go).toHaveBeenCalledWith("https://bank.example/3ds");
    close();
    close();
    on({ event_type: "checkout.status", data: { status: "succeeded" } });
    expect([onEvent.mock.calls.length, dodo.Checkout.close.mock.calls.length]).toEqual([0, 1]);
  });

  it("without the page's element there is no form", () => {
    vi.stubGlobal("document", { querySelector: () => null });
    expect(() => openDodo({ Initialize: vi.fn(), Checkout: { open: vi.fn(), close: vi.fn() } }, { till: "dodo", url: "https://checkout.dodopayments.com/session/x", mode: "live" }, vi.fn())).toThrow();
  });
});

it("a session of Dodo's is at Dodo, or is none", () => {
  const at = (checkout_url: unknown) => parseSession({ provider: "dodo", checkout_url, environment: "live" });
  expect(at("https://checkout.dodopayments.com/session/cks_1")).toEqual({ till: "dodo", url: "https://checkout.dodopayments.com/session/cks_1", mode: "live" });
  for (const url of ["https://dodopayments.com.evil.example/x", "http://checkout.dodopayments.com/x", "https://evil.example/checkout.dodopayments.com/", undefined]) expect(at(url)).toBeUndefined();
});
