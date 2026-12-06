import { afterEach, describe, expect, it, vi } from "vitest";
import { createDemoAuth } from "./account";

// The demo's auth client (ADR 0042): no request leaves it, so a command that forgot `server: true` still cannot reach
// `/api` with a signed-in visitor's session cookie.
afterEach(() => vi.restoreAllMocks());

describe("createDemoAuth", () => {
  it("answers network without calling fetch", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const auth = createDemoAuth();
    expect(await auth.me()).toEqual({ ok: false, error: { code: "network" } });
    expect(await auth.signOut()).toEqual({ ok: false, error: { code: "network" } });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
