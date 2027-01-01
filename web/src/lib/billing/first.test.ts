import { describe, expect, it, vi } from "vitest";
import { buyFirst } from "./buy-first";
import type { Dodo } from "./dodo";
import type { DodoSession } from "./session";
import { claimPurchase, firstPurchase } from "./first";
import type { CheckoutEvent } from "./paddle";

// Buying before there is an account (ADR 0111): what the server answers, and what the page is told when.

const answer = (status: number, body?: unknown) => vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status })) as unknown as typeof fetch;
const down = vi.fn(async () => Promise.reject(new TypeError("offline"))) as unknown as typeof fetch;

describe("firstPurchase", () => {
  it("reads the state and the masked address; anything else is unknown, never 'none'", async () => {
    expect(await firstPurchase(answer(200, { state: "waiting", email: "a•••@b.test" }))).toEqual({ state: "waiting", email: "a•••@b.test" });
    expect(await firstPurchase(answer(200, { state: "none" }))).toEqual({ state: "none", email: "" });
    for (const f of [answer(200, { state: "odd" }), answer(404, {}), answer(500), down]) expect(await firstPurchase(f)).toBeUndefined();
  });
});

it("claimPurchase says whether the server was asked", async () => {
  expect(await claimPurchase(answer(204))).toBe(true);
  expect(await claimPurchase(answer(401))).toBe(false);
  expect(await claimPurchase(down)).toBe(false);
});

describe("buyFirst", () => {
  function setup(fetch: typeof globalThis.fetch) {
    let emit: (e: CheckoutEvent) => void = () => {};
    const paddle = { load: vi.fn(async () => ({}) as never), open: vi.fn((_p: unknown, _t: string, _e: string, on: (e: CheckoutEvent) => void) => void (emit = on)), close: vi.fn() };
    const frame = vi.fn(() => expect(paddle.open).not.toHaveBeenCalled());
    const onpaid = vi.fn();
    const onclosed = vi.fn();
    return { frame, run: () => buyFirst({ frame, onpaid, onclosed }, { fetch, paddle }), paddle, onpaid, onclosed, emit: (e: CheckoutEvent) => emit(e) };
  }
  const SESSION = { transaction_id: "txn_1", client_token: "tok", environment: "sandbox", email: "" };

  it("opens the server's transaction and tells the page once that it is paid", async () => {
    const s = setup(answer(200, SESSION));
    expect(await s.run()).toBeUndefined();
    expect(s.paddle.load).toHaveBeenCalledWith("tok", "sandbox");
    expect(s.frame).toHaveBeenCalledOnce(); // before Paddle looks for it
    expect(s.paddle.open.mock.calls[0]!.slice(1, 3)).toEqual(["txn_1", ""]);
    s.emit("checkout.completed");
    s.emit("checkout.completed");
    s.emit("checkout.closed");
    expect([s.onpaid.mock.calls.length, s.onclosed.mock.calls.length]).toEqual([1, 0]);
  });

  it("opens Dodo's session where the server says so, in the page's language, and closes it once it is paid (ADR 0113)", async () => {
    const fetch = answer(200, { provider: "dodo", checkout_url: "https://test.checkout.dodopayments.com/session/cks_1", environment: "test", transaction_id: "", client_token: "", email: "" });
    let emit: (e: CheckoutEvent) => void = () => {};
    const close = vi.fn();
    const sdk = {} as Dodo;
    const dodo = { load: vi.fn(async () => sdk), open: vi.fn((_d: Dodo, _s: DodoSession, on: (e: CheckoutEvent) => void) => ((emit = on), close)) };
    const [onpaid, onclosed, ondeclined, frame] = [vi.fn(), vi.fn(), vi.fn(), vi.fn(() => expect(dodo.open).not.toHaveBeenCalled())];
    expect(await buyFirst({ frame, onpaid, onclosed, ondeclined, locale: "de" }, { fetch, dodo })).toBeUndefined();
    expect(JSON.parse(String((vi.mocked(fetch).mock.calls[0]![1] as RequestInit).body))).toEqual({ language: "de" });
    expect(dodo.open.mock.calls[0]!.slice(0, 2)).toEqual([sdk, { till: "dodo", url: "https://test.checkout.dodopayments.com/session/cks_1", mode: "test" }]);
    emit("checkout.declined");
    expect([ondeclined.mock.calls.length, onclosed.mock.calls.length, close.mock.calls.length]).toEqual([1, 0, 0]);
    emit("checkout.completed");
    emit("checkout.completed");
    emit("checkout.error");
    expect([onpaid.mock.calls.length, onclosed.mock.calls.length, close.mock.calls.length]).toEqual([1, 0, 1]);
  });

  it("a session that ran out goes back to the offer", async () => {
    let emit: (e: CheckoutEvent) => void = () => {};
    const onclosed = vi.fn();
    const dodo = { load: async () => ({}) as Dodo, open: (_d: Dodo, _s: DodoSession, on: (e: CheckoutEvent) => void) => ((emit = on), () => {}) };
    await buyFirst({ frame: () => {}, onpaid: () => {}, onclosed }, { fetch: answer(200, { provider: "dodo", checkout_url: "https://checkout.dodopayments.com/session/cks_1", environment: "live" }), dodo });
    emit("checkout.error");
    expect(onclosed).toHaveBeenCalledOnce();
  });

  it("closed unpaid is no purchase", async () => {
    const s = setup(answer(200, SESSION));
    await s.run();
    s.emit("checkout.closed");
    expect([s.onpaid.mock.calls.length, s.onclosed.mock.calls.length]).toEqual([0, 1]);
  });

  it("says that the account has it, or to try again, and opens nothing", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const [fetch, want] of [[answer(409, { error: "has_chill" }), "owned"], [answer(500), "failed"], [answer(200, {}), "failed"], [down, "failed"]] as const) {
      const s = setup(fetch);
      expect(await s.run()).toBe(want);
      expect(s.paddle.open).not.toHaveBeenCalled();
    }
    error.mockRestore();
  });
});
