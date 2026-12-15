import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { remember, take } from "./connect-intent";

// The consent request remembered across a sign-in (AI assistants spec §1.2, Review Focus 1): this tab's sessionStorage,
// `tp.connect`, `{id, at}`, taken once, dropped after 10 minutes (the pending request's own life on the server).

const REQUEST = "0193f5a2-7c1d-4b3e-9f00-1a2b3c4d5e6f";
const T0 = Date.parse("2026-12-14T12:00:00Z");
const MINUTE = 60_000;

/** A sessionStorage of this tab: a Map behind the Storage methods the intent uses. */
function fakeStorage() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, String(v)),
    removeItem: (k: string) => void items.delete(k),
  };
}

let storage: ReturnType<typeof fakeStorage>;
beforeEach(() => {
  storage = fakeStorage();
  vi.stubGlobal("sessionStorage", storage);
});
afterEach(() => vi.unstubAllGlobals());

describe("connect intent", () => {
  it("keeps the request under tp.connect with the time it was remembered", () => {
    remember(REQUEST, T0);
    expect(JSON.parse(storage.items.get("tp.connect")!)).toEqual({ id: REQUEST, at: T0 });
  });

  it("round-trips the request and is taken once", () => {
    remember(REQUEST, T0);
    expect(take(T0 + 3 * MINUTE)).toBe(REQUEST);
    expect(take(T0 + 3 * MINUTE)).toBeUndefined();
    expect(storage.items.has("tp.connect")).toBe(false);
  });

  it("is dropped after 10 minutes, when the request has expired on the server", () => {
    remember(REQUEST, T0);
    expect(take(T0 + 10 * MINUTE)).toBeUndefined();
    expect(storage.items.has("tp.connect")).toBe(false);
    remember(REQUEST, T0);
    expect(take(T0 + 10 * MINUTE - 1)).toBe(REQUEST);
  });

  it("a later request replaces an earlier one", () => {
    remember("0193f5a2-7c1d-4b3e-9f00-000000000001", T0);
    remember(REQUEST, T0 + MINUTE);
    expect(take(T0 + 2 * MINUTE)).toBe(REQUEST);
  });

  it("nothing remembered, a time from the future or garbage is no request (and garbage is dropped)", () => {
    expect(take(T0)).toBeUndefined();
    remember(REQUEST, T0 + MINUTE);
    expect(take(T0)).toBeUndefined();
    for (const raw of ["{", "null", "[]", '{"id":7,"at":1}', `{"id":"${REQUEST}"}`]) {
      storage.items.set("tp.connect", raw);
      expect(take(T0)).toBeUndefined();
      expect(storage.items.has("tp.connect")).toBe(false);
    }
  });

  it("a value that is not a consent request's id is no request (it is never navigated to)", () => {
    for (const id of ["nope", "../settings", `${REQUEST}/x`, "", REQUEST.replaceAll("-", "")]) {
      storage.items.set("tp.connect", JSON.stringify({ id, at: T0 }));
      expect(take(T0)).toBeUndefined();
      expect(storage.items.has("tp.connect")).toBe(false);
    }
  });

  it("a tab without storage (blocked or full) remembers nothing and never throws", () => {
    vi.stubGlobal("sessionStorage", {
      getItem() {
        throw new DOMException("blocked", "SecurityError");
      },
      setItem() {
        throw new DOMException("full", "QuotaExceededError");
      },
      removeItem() {},
    });
    expect(() => remember(REQUEST, T0)).not.toThrow();
    expect(take(T0)).toBeUndefined();
    vi.stubGlobal("sessionStorage", undefined);
    expect(() => remember(REQUEST, T0)).not.toThrow();
    expect(take(T0)).toBeUndefined();
  });
});
