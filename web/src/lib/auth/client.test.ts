import { describe, expect, it, vi } from "vitest";
import { createAuthClient, type AuthErrorCode, type Me } from "./index";

const me: Me = {
  user: { id: "u1", email: "a@example.com", hasPassword: true, providers: ["github"] },
  workspaceId: "w1",
  attachments: true,
  calendars: ["google", "link"], storageQuota: 1073741824,
};
/** The server's JSON of `me` (M5d A35: `attachments`, `storage_quota`). */
const meJson = { user: me.user, workspaceId: "w1", attachments: true, storage_quota: 1073741824, calendars: ["google", "link"] };

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });

function setup(respond: () => Response | Promise<Response>, baseUrl?: string) {
  const f = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => respond());
  return { f, client: createAuthClient({ baseUrl, fetch: f as unknown as typeof fetch }) };
}

const last = (f: ReturnType<typeof setup>["f"]) => {
  const [url, init] = f.mock.calls.at(-1)!;
  return { url: String(url), init: init as RequestInit };
};

describe("auth client: success", () => {
  it("me(): GET /api/auth/me, same-origin credentials, parsed body", async () => {
    const { f, client } = setup(() => json(200, meJson));
    expect(await client.me()).toEqual({ ok: true, value: me });
    const { url, init } = last(f);
    expect(url).toBe("/api/auth/me");
    expect(init.method).toBe("GET");
    expect(init.credentials).toBe("same-origin");
    expect(init.body).toBeUndefined();
  });

  it("me(): attachments and storage_quota map to attachments and storageQuota; absent → off and 0 (M5d A35)", async () => {
    expect(await setup(() => json(200, { ...meJson, attachments: false, storage_quota: 10 })).client.me()).toEqual({
      ok: true,
      value: { ...me, attachments: false, storageQuota: 10 },
    });
    expect(await setup(() => json(200, { user: me.user, workspaceId: "w1" })).client.me()).toEqual({
      ok: true,
      // A server from before ADR 0084 could connect Google only.
      value: { ...me, attachments: false, storageQuota: 0, calendars: ["google"] },
    });
    expect(await setup(() => json(200, meJson)).client.signIn("a@example.com", "pw")).toEqual({ ok: true, value: me });
  });

  it("providers() unwraps the list", async () => {
    const { client } = setup(() => json(200, { providers: ["google", "github"] }));
    expect(await client.providers()).toEqual({ ok: true, value: ["google", "github"] });
  });

  it("signUp / requestReset / requestDelete accept 202 {}", async () => {
    const { f, client } = setup(() => json(202, {}));
    expect(await client.signUp("a@example.com", "pw")).toEqual({ ok: true, value: undefined });
    expect(last(f).url).toBe("/api/auth/signup");
    expect(await client.requestReset("a@example.com")).toEqual({ ok: true, value: undefined });
    expect(last(f).url).toBe("/api/auth/reset");
    expect(await client.requestDelete()).toEqual({ ok: true, value: undefined });
    expect(last(f).url).toBe("/api/auth/delete");
  });

  it("verifySignUp sends the source only when it has text", async () => {
    const { f, client } = setup(() => json(200, me));
    await client.verifySignUp("a@example.com", "123456", { source: " a friend " });
    expect(JSON.parse(last(f).init.body as string)).toEqual({ email: "a@example.com", code: "123456", source: "a friend" });
    await client.verifySignUp("a@example.com", "123456", { source: "   " });
    expect(JSON.parse(last(f).init.body as string)).toEqual({ email: "a@example.com", code: "123456" });
  });

  it("JSON bodies carry Content-Type and the exact fields", async () => {
    const { f, client } = setup(() => json(200, me));
    await client.verifySignUp("a@example.com", "123456");
    expect(last(f).url).toBe("/api/auth/signup/verify");
    expect(last(f).init.method).toBe("POST");
    expect(last(f).init.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(last(f).init.body as string)).toEqual({ email: "a@example.com", code: "123456" });

    await client.verifySignUp("a@example.com", "123456", { attribution: { utm_source: "hn", utm_medium: undefined } });
    expect(JSON.parse(last(f).init.body as string)).toEqual({
      email: "a@example.com",
      code: "123456",
      attribution: { utm_source: "hn" },
    });

    await client.signIn("a@example.com", "pw");
    expect(last(f).url).toBe("/api/auth/signin");
    expect(JSON.parse(last(f).init.body as string)).toEqual({ email: "a@example.com", password: "pw" });

    await client.confirmReset("a@example.com", "123456", "newpw");
    expect(last(f).url).toBe("/api/auth/reset/confirm");
    expect(JSON.parse(last(f).init.body as string)).toEqual({
      email: "a@example.com",
      code: "123456",
      password: "newpw",
    });
  });

  it("204 endpoints resolve without reading a body", async () => {
    const { f, client } = setup(() => new Response(null, { status: 204 }));
    expect(await client.signOut()).toEqual({ ok: true, value: undefined });
    expect(last(f).url).toBe("/api/auth/signout");
    expect(last(f).init.body).toBeUndefined();
    expect(await client.signOutAll()).toEqual({ ok: true, value: undefined });
    expect(last(f).url).toBe("/api/auth/signout-all");
    expect(await client.changePassword("old", "new-pass")).toEqual({ ok: true, value: undefined });
    expect(last(f).url).toBe("/api/auth/password");
    expect(JSON.parse(last(f).init.body as string)).toEqual({ current: "old", password: "new-pass" });
    expect(await client.unlink("github")).toEqual({ ok: true, value: undefined });
    expect(last(f).url).toBe("/api/auth/identities/github");
    expect(last(f).init.method).toBe("DELETE");
    expect(await client.confirmDelete("123456")).toEqual({ ok: true, value: undefined });
    expect(last(f).url).toBe("/api/auth/delete/confirm");
    expect(JSON.parse(last(f).init.body as string)).toEqual({ code: "123456" });
  });

  it("baseUrl is prefixed (trailing slash ignored)", async () => {
    const { f, client } = setup(() => json(200, me), "https://app.example.com/");
    await client.me();
    expect(last(f).url).toBe("https://app.example.com/api/auth/me");
    expect(client.oauthStartUrl("google", "signin")).toBe(
      "https://app.example.com/api/auth/oauth/google/start?intent=signin",
    );
  });
});

describe("auth client: errors", () => {
  const cases: [AuthErrorCode, number][] = [
    ["invalid_request", 400],
    ["invalid_email", 400],
    ["weak_password", 400],
    ["invalid_code", 400],
    ["code_expired", 400],
    ["invalid_credentials", 401],
    ["unauthenticated", 401],
    ["forbidden_origin", 403],
    ["not_found", 404],
    ["method_not_allowed", 405],
    ["account_exists", 409],
    ["no_password", 409],
    ["last_method", 409],
    ["rate_limited", 429],
    ["mail_failed", 503],
    ["unavailable", 503],
  ];
  it.each(cases)("%s (%i)", async (code, status) => {
    const { client } = setup(() => json(status, { error: code }));
    expect(await client.signIn("a@example.com", "pw")).toEqual({ ok: false, error: { code } });
    expect(await client.signOut()).toEqual({ ok: false, error: { code } });
  });

  it("me / signOut / signOutAll / confirmDelete pass the abort signal to fetch; an aborted request is a network error", async () => {
    const f = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    );
    const client = createAuthClient({ fetch: f as unknown as typeof fetch });
    const confirmDelete = (signal: AbortSignal) => client.confirmDelete("123456", signal);
    for (const call of [client.me.bind(client), client.signOut.bind(client), client.signOutAll.bind(client), confirmDelete]) {
      const ctl = new AbortController();
      const pending = call(ctl.signal);
      expect(f.mock.calls.at(-1)![1]?.signal).toBe(ctl.signal);
      ctl.abort();
      expect(await pending).toEqual({ ok: false, error: { code: "network" } });
    }
  });

  it("requests without a signal carry none", async () => {
    const { f, client } = setup(() => new Response(null, { status: 204 }));
    await client.signOut();
    expect(last(f).init.signal).toBeUndefined();
    await client.me();
    expect(last(f).init.signal).toBeUndefined();
  });

  it("429 carries Retry-After in whole seconds", async () => {
    const { client } = setup(() => json(429, { error: "rate_limited" }, { "Retry-After": "42" }));
    expect(await client.signIn("a@example.com", "pw")).toEqual({
      ok: false,
      error: { code: "rate_limited", retryAfter: 42 },
    });
  });

  it("ignores a Retry-After that is not an integer", async () => {
    const { client } = setup(() =>
      json(429, { error: "rate_limited" }, { "Retry-After": "Wed, 21 Oct 2026 07:28:00 GMT" }),
    );
    expect(await client.signIn("a@example.com", "pw")).toEqual({
      ok: false,
      error: { code: "rate_limited" },
    });
  });

  it("a failed fetch is `network`", async () => {
    const { client } = setup(() => Promise.reject(new TypeError("Failed to fetch")));
    expect(await client.me()).toEqual({ ok: false, error: { code: "network" } });
  });

  it("a non-JSON error body is `unavailable`", async () => {
    const { client } = setup(() => new Response("<html>bad gateway</html>", { status: 502 }));
    expect(await client.me()).toEqual({ ok: false, error: { code: "unavailable" } });
  });

  it("an unknown error code is `unavailable`", async () => {
    const { client } = setup(() => json(400, { error: "something_new" }));
    expect(await client.me()).toEqual({ ok: false, error: { code: "unavailable" } });
  });

  it("an unreadable 2xx body is `unavailable`, never a throw", async () => {
    const { client } = setup(() => new Response("not json", { status: 200 }));
    expect(await client.me()).toEqual({ ok: false, error: { code: "unavailable" } });
  });
});

describe("oauthStartUrl", () => {
  const { client } = setup(() => json(200, me));
  it("adds the sign-up source only when it has text", () => {
    expect(client.oauthStartUrl("google", "signin", { source: " a friend & co " })).toBe(
      "/api/auth/oauth/google/start?intent=signin&source=a%20friend%20%26%20co",
    );
    expect(client.oauthStartUrl("google", "signin", { source: "  " })).toBe("/api/auth/oauth/google/start?intent=signin");
    expect(client.oauthStartUrl("google", "signin", {})).toBe("/api/auth/oauth/google/start?intent=signin");
    expect(client.oauthStartUrl("google", "signin", undefined)).toBe("/api/auth/oauth/google/start?intent=signin");
  });

  it("carries the landing's plan through the OAuth start (billing spec §5.5)", () => {
    expect(client.oauthStartUrl("google", "signin", { plan: "lifetime" })).toBe("/api/auth/oauth/google/start?intent=signin&plan=lifetime");
    expect(client.oauthStartUrl("github", "signin", { source: "a blog", plan: "pro-yearly" })).toBe(
      "/api/auth/oauth/github/start?intent=signin&source=a%20blog&plan=pro-yearly",
    );
  });

  it("builds the start URL with the intent", () => {
    expect(client.oauthStartUrl("github", "link")).toBe("/api/auth/oauth/github/start?intent=link");
    expect(client.oauthStartUrl("linkedin", "signin")).toBe(
      "/api/auth/oauth/linkedin/start?intent=signin",
    );
  });
});
