import { describe, expect, it, vi } from "vitest";
import { createAssistantsClient, errorText, type AssistantErrorCode } from "./client";

// The assistants API's HTTP client (AI assistants spec §1.1, §1.2, §6): result codes, never a throw.

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

function client(res: Response | (() => never), origin?: string) {
  const f = vi.fn<typeof fetch>(async () => (typeof res === "function" ? res() : res.clone()));
  return { c: createAssistantsClient({ fetch: f, ...(origin === undefined ? {} : { origin }) }), f };
}

describe("the calls", () => {
  it("request: a same-origin GET of the request", async () => {
    const body = { client: { name: "Claude", host: "claude.ai", known: "claude", native: false, selfDeclared: false }, scopes: ["tasks:read"] };
    const { c, f } = client(json(200, body));
    expect(await c.request("r 1")).toEqual({ ok: true, value: body });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("/api/assistants/requests/r%201");
    expect(init).toMatchObject({ method: "GET", credentials: "same-origin" });
  });

  it("decide: a POST with the decision as its body, and the redirect as the value", async () => {
    const { c, f } = client(json(200, { redirect: "https://claude.ai/cb?code=x" }));
    expect(await c.decide("r1", { allow: true, write: false, sees: { money: true, journal: false }, zone: "Europe/Chisinau" })).toEqual({ ok: true, value: { redirect: "https://claude.ai/cb?code=x" } });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("/api/assistants/requests/r1");
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin" });
    expect(JSON.parse(init!.body as string)).toEqual({ allow: true, write: false, sees: { money: true, journal: false }, zone: "Europe/Chisinau" });
    expect((init!.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
  });

  it("grants: a GET, the array as the value; a non-array is a failure", async () => {
    const grants = [{ id: "g1", name: "Claude", native: false, write: true, createdAt: "2026-12-13T10:00:00Z", lastUsedAt: "2026-12-13T11:00:00Z" }];
    const a = client(json(200, grants), "https://x.test");
    expect(await a.c.grants()).toEqual({ ok: true, value: grants });
    expect(a.f.mock.calls[0]![0]).toBe("https://x.test/api/assistants/grants");
    expect(await client(json(200, { nope: 1 })).c.grants()).toEqual({ ok: false, code: "failed" });
  });

  it("disconnect: a DELETE; the 204 with no body is success", async () => {
    const { c, f } = client(new Response(null, { status: 204 }));
    expect(await c.disconnect("g 1")).toEqual({ ok: true, value: undefined });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("/api/assistants/grants/g%201");
    expect(init).toMatchObject({ method: "DELETE", credentials: "same-origin" });
  });

  it("actions: the first page has no cursor, the next passes it encoded", async () => {
    const page = { actions: [], next: "a b" };
    const { c, f } = client(json(200, page));
    expect(await c.actions()).toEqual({ ok: true, value: page });
    expect(await c.actions("a b")).toEqual({ ok: true, value: page });
    expect(f.mock.calls[0]![0]).toBe("/api/assistants/actions");
    expect(f.mock.calls[1]![0]).toBe("/api/assistants/actions?cursor=a%20b");
  });

  it("undo: a POST, the counts as the value", async () => {
    const out = { undone: 3, kept: 1, keptTitles: ["A"], keptKind: "task" };
    const { c, f } = client(json(200, out));
    expect(await c.undo("a1")).toEqual({ ok: true, value: out });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("/api/assistants/actions/a1/undo");
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin" });
  });

  it("looks fetch up at call time", async () => {
    const c = createAssistantsClient();
    const f = vi.fn<typeof fetch>(async () => json(200, []));
    vi.stubGlobal("fetch", f);
    try {
      expect(await c.grants()).toEqual({ ok: true, value: [] });
      expect(f).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("failures", () => {
  it("offline: a rejected fetch", async () => {
    const { c } = client(() => {
      throw new TypeError("Failed to fetch");
    });
    expect(await c.grants()).toEqual({ ok: false, code: "offline" });
  });

  it("429: rate_limited with Retry-After in seconds", async () => {
    const { c } = client(json(429, { error: "rate_limited" }, { "Retry-After": "12" }));
    expect(await c.undo("a1")).toEqual({ ok: false, code: "rate_limited", retryAfter: 12 });
    expect(await client(json(429, {})).c.undo("a1")).toEqual({ ok: false, code: "rate_limited" });
  });

  it("a known `error` of the server passes through", async () => {
    for (const [status, code] of [
      [404, "not_found"],
      [410, "expired"],
      [410, "too_old"],
      [409, "already_undone"],
      [409, "too_large"],
      [402, "payment_required"],
      [400, "bad_cursor"],
    ] as const) {
      expect(await client(json(status, { error: code })).c.undo("a1"), code).toEqual({ ok: false, code });
    }
  });

  it("refused carries the reasons in the server's words", async () => {
    const reasons = [{ title: "Call mom", reason: "It is in the trash." }];
    expect(await client(json(409, { error: "refused", reasons })).c.undo("a1")).toEqual({ ok: false, code: "refused", reasons });
  });

  it("without a known error, the status decides, else the call's own failure", async () => {
    expect(await client(json(401, {})).c.grants()).toEqual({ ok: false, code: "unauthenticated" });
    expect(await client(json(404, {})).c.request("r")).toEqual({ ok: false, code: "not_found" });
    expect(await client(json(410, {})).c.request("r")).toEqual({ ok: false, code: "expired" });
    expect(await client(json(402, {})).c.undo("a")).toEqual({ ok: false, code: "payment_required" });
    expect(await client(json(500, { error: "weird" })).c.undo("a")).toEqual({ ok: false, code: "failed" });
    expect(await client(new Response("<html>", { status: 502 })).c.grants()).toEqual({ ok: false, code: "failed" });
  });
});

describe("errorText", () => {
  const codes: AssistantErrorCode[] = ["offline", "unauthenticated", "not_found", "expired", "already_undone", "too_old", "payment_required", "rate_limited", "refused", "too_large", "bad_cursor", "failed"];
  it("words every code in plain words (none of the technical ones)", () => {
    for (const code of codes) {
      const t = errorText(code);
      expect(t.length, code).toBeGreaterThan(10);
      expect(t, code).not.toMatch(/\b(MCP|OAuth|tokens?|endpoints?|servers?|JSON|transport)\b/i);
    }
  });
});
