import { describe, expect, it, vi } from "vitest";
import { getKey, register, revoke, type PushError } from "./index";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function fakeFetch(respond: () => Response | Promise<Response>) {
  return vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => respond());
}
const asFetch = (f: ReturnType<typeof fakeFetch>) => f as unknown as typeof fetch;
const call = (f: ReturnType<typeof fakeFetch>) => {
  const [url, init] = f.mock.calls.at(-1)!;
  return { url: String(url), init: init as RequestInit };
};

const KEYS = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", p256dh: "BP-key", auth: "auth-secret" };

describe("push client: success", () => {
  it("getKey: GET /api/push/key, same-origin, the public key", async () => {
    const f = fakeFetch(() => json(200, { publicKey: "BKey_-" }));
    expect(await getKey(asFetch(f))).toEqual({ ok: true, value: "BKey_-" });
    const { url, init } = call(f);
    expect(url).toBe("/api/push/key");
    expect(init.method).toBe("GET");
    expect(init.credentials).toBe("same-origin");
    expect(init.body).toBeUndefined();
  });

  it("register: PUT the subscription as the server reads it", async () => {
    const f = fakeFetch(() => new Response(null, { status: 204 }));
    expect(await register(KEYS, "Mozilla/5.0 Test", asFetch(f))).toEqual({ ok: true, value: undefined });
    const { url, init } = call(f);
    expect(url).toBe("/api/push/subscription");
    expect(init.method).toBe("PUT");
    expect(init.credentials).toBe("same-origin");
    expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");
    expect(init.body).toBe(
      JSON.stringify({
        endpoint: KEYS.endpoint,
        keys: { p256dh: KEYS.p256dh, auth: KEYS.auth },
        userAgent: "Mozilla/5.0 Test",
      }),
    );
  });

  it("revoke: DELETE with the endpoint", async () => {
    const f = fakeFetch(() => new Response(null, { status: 204 }));
    expect(await revoke(KEYS.endpoint, asFetch(f))).toEqual({ ok: true, value: undefined });
    const { url, init } = call(f);
    expect(url).toBe("/api/push/subscription");
    expect(init.method).toBe("DELETE");
    expect(init.body).toBe(JSON.stringify({ endpoint: KEYS.endpoint }));
  });
});

describe("push client: errors", () => {
  const cases: [string, () => Response, PushError][] = [
    ["404 push_disabled", () => json(404, { error: "push_disabled" }), "push_disabled"],
    ["404 without a body (no such route)", () => new Response("nope", { status: 404 }), "push_disabled"],
    ["400 bad_subscription", () => json(400, { error: "bad_subscription" }), "bad_subscription"],
    ["429", () => json(429, { error: "rate_limited" }), "rate_limited"],
    ["401", () => json(401, { error: "unauthenticated" }), "unauthenticated"],
    ["500", () => new Response("oops", { status: 500 }), "unavailable"],
    ["503", () => json(503, { error: "unavailable" }), "unavailable"],
    ["403 forbidden_origin", () => json(403, { error: "forbidden_origin" }), "unavailable"],
  ];

  it.each(cases)("%s → its PushError, from every call", async (_name, respond, error) => {
    const f = fakeFetch(respond);
    expect(await getKey(asFetch(f))).toEqual({ ok: false, error });
    expect(await register(KEYS, "ua", asFetch(f))).toEqual({ ok: false, error });
    expect(await revoke(KEYS.endpoint, asFetch(f))).toEqual({ ok: false, error });
  });

  it("a thrown fetch is network", async () => {
    const f = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await getKey(f as unknown as typeof fetch)).toEqual({ ok: false, error: "network" });
    expect(await register(KEYS, "ua", f as unknown as typeof fetch)).toEqual({ ok: false, error: "network" });
    expect(await revoke(KEYS.endpoint, f as unknown as typeof fetch)).toEqual({ ok: false, error: "network" });
  });

  it("an unreadable key answer is unavailable", async () => {
    expect(await getKey(asFetch(fakeFetch(() => json(200, { key: "x" }))))).toEqual({ ok: false, error: "unavailable" });
    expect(await getKey(asFetch(fakeFetch(() => json(200, { publicKey: "" }))))).toEqual({ ok: false, error: "unavailable" });
    expect(await getKey(asFetch(fakeFetch(() => new Response("<html>", { status: 200 }))))).toEqual({
      ok: false,
      error: "unavailable",
    });
  });
});
