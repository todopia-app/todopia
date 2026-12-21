import { afterEach, describe, expect, it, vi } from "vitest";
import { foundingText, LADDER, ladderState } from "./founding-ladder";
import { foundingView, loadOffer, OFFER_TIMEOUT_MS, OFFER_URL, start, stateOf, type Offer } from "./founding-live";

// The live Lifetime price (billing spec §5.5, §5.7; pay once, ADR 0088): the landing asks the server for the offer and
// fills Lifetime's price, next price and seats left from the founders sold; a failure, a slow answer or a self-hosted server (404) keeps the markup's launch state.

function offerAt(sold: number): Offer {
  const s = ladderState(sold);
  return {
    lifetime: { open: !s.closed, price: s.price, next: s.next, left: s.left, founders: s.founders },
    pro: { monthly: 5.99, yearly: 48 },
    currency: "USD",
  };
}

function answer(status: number, body: unknown): typeof fetch {
  return vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("loadOffer", () => {
  it("returns the server's offer", async () => {
    const f = answer(200, offerAt(30));
    await expect(loadOffer(f)).resolves.toEqual(offerAt(30));
    expect(f).toHaveBeenCalledWith(OFFER_URL, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it("keeps the markup quietly when billing is off (404)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(loadOffer(answer(404, { error: "not_found" }))).resolves.toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it("keeps the markup and reports a server error", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(loadOffer(answer(500, { error: "internal" }))).resolves.toBeNull();
    expect(warn).toHaveBeenCalledOnce();
  });

  it("keeps the markup and reports a network failure", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const f = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(loadOffer(f)).resolves.toBeNull();
    expect(warn).toHaveBeenCalledOnce();
  });

  it("gives up after its timeout", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // A server that never answers, but honours the abort as fetch does.
    const f = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    );
    const loading = loadOffer(f as unknown as typeof fetch);
    await vi.advanceTimersByTimeAsync(OFFER_TIMEOUT_MS - 1);
    expect(warn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(loading).resolves.toBeNull();
    expect(OFFER_TIMEOUT_MS).toBe(2000);
    expect(warn).toHaveBeenCalledOnce();
  });

  it.each([
    ["not JSON", "<html>"],
    ["no lifetime", { pro: { monthly: 5.99, yearly: 48 }, currency: "USD" }],
    ["a price as text", { ...offerAt(0), lifetime: { ...offerAt(0).lifetime, price: "49" } }],
    ["negative founders", { ...offerAt(0), lifetime: { ...offerAt(0).lifetime, founders: -1 } }],
    ["fractional founders", { ...offerAt(0), lifetime: { ...offerAt(0).lifetime, founders: 2.5 } }],
  ])("keeps the markup and reports a malformed offer: %s", async (_, body) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const f = vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 200 }));
    await expect(loadOffer(f)).resolves.toBeNull();
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe("stateOf", () => {
  it.each([0, 1, 30, 49, 50, 260, 499, 500, 731])("reads %i founders into the ladder's state", (sold) => {
    expect(stateOf(offerAt(sold))).toEqual(ladderState(sold));
  });

  it("shows the server's numbers when they disagree with the ladder: checkout charges the server's price", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const o = offerAt(30); // the ladder: $59, next $69, 20 left
    const state = stateOf({ ...o, lifetime: { ...o.lifetime, price: 79, next: 89, left: 3 } });
    expect(state).toMatchObject({ closed: false, price: 79, next: 89, left: 3, founders: 30 });
    const view = foundingView(state);
    expect(view.text).toMatchObject({ price: "$79", next: "$89", left: "3" });
    expect(warn).toHaveBeenCalledOnce();
  });

  it("follows the server at the cap and when it says the offer is closed", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const o = offerAt(30);
    const cap = foundingView(stateOf({ ...o, lifetime: { ...o.lifetime, price: 149, next: null, left: 40 } }));
    expect(cap).toMatchObject({ closed: false, atCap: true });
    expect(cap.text.price).toBe("$149");
    expect(stateOf({ ...o, lifetime: { ...o.lifetime, open: false } }).closed).toBe(true);
  });
});

describe("start", () => {
  it("reports a render error instead of leaving an unhandled rejection", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = {
      querySelectorAll() {
        throw new Error("boom");
      },
    } as unknown as Document;
    await expect(start(broken, answer(200, offerAt(30)))).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledOnce();
  });

  it("leaves the page alone without an offer", async () => {
    const doc = { querySelectorAll: vi.fn(() => []) } as unknown as Document;
    await start(doc, answer(404, { error: "not_found" }));
    expect(doc.querySelectorAll).not.toHaveBeenCalled();
  });
});

describe("foundingView", () => {
  it("at launch: the markup's own state", () => {
    expect(foundingView(ladderState(0))).toEqual({ closed: false, atCap: false, text: foundingText(ladderState(0)) });
  });

  it("mid-ladder: the tier's price, the next one and the seats left", () => {
    const state = ladderState(57);
    expect(foundingView(state)).toEqual({ closed: false, atCap: false, text: foundingText(state) });
    expect(foundingView(state).text).toMatchObject({ price: "$69", next: "$79", left: String(LADDER.perTier - (57 % LADDER.perTier)) });
  });

  it("at the cap: no next price, so the phrases that hold it hide", () => {
    const view = foundingView(ladderState(260));
    expect(view).toMatchObject({ closed: false, atCap: true });
    expect(view.text.next).toBe("");
  });

  it("closed: Lifetime's card hides, nothing to fill", () => {
    expect(foundingView(ladderState(LADDER.seats))).toMatchObject({ closed: true });
  });
});
