import { describe, expect, it, vi } from "vitest";
import { createCalendarsClient } from "./client";

// The external calendars' HTTP calls (spec 2026-11-27 §6.6): an account's Refresh and Disconnect, answered as an
// outcome, never thrown.

const answering = (status: number) => vi.fn(async () => new Response(null, { status }));

describe("createCalendarsClient", () => {
  it("refresh POSTs the account's refresh route with the workspace, same origin", async () => {
    const f = answering(204);
    expect(await createCalendarsClient({ fetch: f }).refresh("w 1", "a/1")).toBe("ok");
    expect(f).toHaveBeenCalledWith("/api/calendars/accounts/a%2F1/refresh?ws=w%201", { method: "POST", credentials: "same-origin" });
  });

  it("disconnect DELETEs the account", async () => {
    const f = answering(204);
    expect(await createCalendarsClient({ fetch: f }).disconnect("w1", "a1")).toBe("ok");
    expect(f).toHaveBeenCalledWith("/api/calendars/accounts/a1?ws=w1", { method: "DELETE", credentials: "same-origin" });
  });

  it("answers rate_limited, not_found or failed; offline is failed", async () => {
    expect(await createCalendarsClient({ fetch: answering(429) }).refresh("w1", "a1")).toBe("rate_limited");
    expect(await createCalendarsClient({ fetch: answering(404) }).disconnect("w1", "a1")).toBe("not_found");
    expect(await createCalendarsClient({ fetch: answering(503) }).refresh("w1", "a1")).toBe("failed");
    const offline = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await createCalendarsClient({ fetch: offline }).refresh("w1", "a1")).toBe("failed");
  });
});
