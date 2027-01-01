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

  it("link POSTs the address, or PUTs it to the account it replaces; a refusal answers its code", async () => {
    const f = answering(204);
    expect(await createCalendarsClient({ fetch: f }).link("w1", "https://x.test/a.ics")).toBe("ok");
    expect(f).toHaveBeenLastCalledWith("/api/calendars/link?ws=w1", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: '{"url":"https://x.test/a.ics"}',
    });
    expect(await createCalendarsClient({ fetch: f }).link("w1", "https://x.test/b.ics", "a1")).toBe("ok");
    expect(f).toHaveBeenLastCalledWith("/api/calendars/accounts/a1/link?ws=w1", expect.objectContaining({ method: "PUT" }));
    const refusing = (body: string) => vi.fn(async () => new Response(body, { status: 422 }));
    expect(await createCalendarsClient({ fetch: refusing('{"error":"web_page"}') }).link("w1", "u")).toBe("web_page");
    expect(await createCalendarsClient({ fetch: refusing('{"error":"new_code"}') }).link("w1", "u")).toBe("failed");
    expect(await createCalendarsClient({ fetch: refusing("") }).link("w1", "u")).toBe("failed");
    expect(await createCalendarsClient({ fetch: answering(429) }).link("w1", "u")).toBe("rate_limited");
    expect(await createCalendarsClient({ fetch: answering(402) }).link("w1", "u")).toBe("payment_required");
    const chill = (async () => new Response('{"error":"full_version"}', { status: 402 })) as unknown as typeof fetch;
    expect(await createCalendarsClient({ fetch: chill }).link("w1", "https://a.test/a.ics")).toBe("full_version");
  });

  it("icloud POSTs the email and the app-specific password", async () => {
    const f = answering(204);
    expect(await createCalendarsClient({ fetch: f }).icloud("w1", "ada.icloud@example.com", "abcd-efgh-ijkl-mnop")).toBe("ok");
    expect(f).toHaveBeenLastCalledWith("/api/calendars/icloud?ws=w1", expect.objectContaining({ method: "POST", body: '{"email":"ada.icloud@example.com","password":"abcd-efgh-ijkl-mnop"}' }));
    const refused = vi.fn(async () => new Response('{"error":"bad_password"}', { status: 422 }));
    expect(await createCalendarsClient({ fetch: refused }).icloud("w1", "a@b.c", "p")).toBe("bad_password");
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
