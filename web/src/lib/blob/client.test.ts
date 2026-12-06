import { describe, expect, it, vi } from "vitest";
import { blobClient, blobUsage, putBlob, type XhrLike } from "./client";

// The attachments HTTP client (M5d §5.8, §6.3): result codes, never a throw.

const ID = "01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d";

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

function client(res: Response | (() => never)) {
  const f = vi.fn<typeof fetch>(async () => (typeof res === "function" ? res() : res));
  return { c: { ...blobClient(f), usage: () => blobUsage(f) }, f };
}

const ORIGINAL = { url: "https://r2/o?sig", headers: { "Content-Type": "image/png" } };
const PREVIEW = { url: "https://r2/p?sig", headers: { "Content-Type": "image/webp" } };

describe("presign", () => {
  it("200: both URLs; the request is a same-origin JSON POST with the preview's mime and size", async () => {
    const { c, f } = client(json(200, { original: ORIGINAL, preview: PREVIEW }));
    expect(await c.presign(ID, { mime: "image/webp", size: 1234 })).toEqual({ ok: true, value: { original: ORIGINAL, preview: PREVIEW } });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe(`/api/attachments/${ID}/presign`);
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" } });
    expect(JSON.parse(init!.body as string)).toEqual({ preview: { mime: "image/webp", size: 1234 } });
  });

  it("no preview: preview null in the body and in the answer", async () => {
    const { c, f } = client(json(200, { original: ORIGINAL, preview: null }));
    expect(await c.presign(ID, null)).toEqual({ ok: true, value: { original: ORIGINAL, preview: null } });
    expect(JSON.parse(f.mock.calls[0]![1]!.body as string)).toEqual({ preview: null });
  });

  it("maps 404, 409, 400, 401, 429 with Retry-After, 503 off / unavailable, a thrown fetch, an unreadable 200", async () => {
    expect(await client(json(404, { error: "not_found" })).c.presign(ID, null)).toEqual({ ok: false, error: "not_found" });
    expect(await client(json(409, { error: "already_uploaded" })).c.presign(ID, null)).toEqual({ ok: false, error: "conflict" });
    expect(await client(json(400, { error: "invalid" })).c.presign(ID, null)).toEqual({ ok: false, error: "invalid" });
    expect(await client(json(401, { error: "unauthenticated" })).c.presign(ID, null)).toEqual({ ok: false, error: "unauthenticated" });
    expect(await client(json(429, { error: "rate_limited" }, { "Retry-After": "7" })).c.presign(ID, null)).toEqual({ ok: false, error: "rate_limited", retryAfter: 7 });
    expect(await client(json(429, { error: "rate_limited" }, { "Retry-After": "soon" })).c.presign(ID, null)).toEqual({ ok: false, error: "rate_limited" });
    expect(await client(json(503, { error: "attachments_off" })).c.presign(ID, null)).toEqual({ ok: false, error: "off" });
    expect(await client(json(503, { error: "unavailable" })).c.presign(ID, null)).toEqual({ ok: false, error: "unavailable" });
    expect(await client(new Response("<html>", { status: 502 })).c.presign(ID, null)).toEqual({ ok: false, error: "unavailable" });
    expect(
      await client(() => {
        throw new TypeError("Failed to fetch");
      }).c.presign(ID, null),
    ).toEqual({ ok: false, error: "network" });
    expect(await client(new Response("nope", { status: 200 })).c.presign(ID, null)).toEqual({ ok: false, error: "unavailable" });
  });
});

describe("complete", () => {
  it("200 {}: the body names the preview's mime and the dimensions", async () => {
    const { c, f } = client(json(200, {}));
    expect(await c.complete(ID, { previewMime: "image/webp", width: 4000, height: 3000 })).toEqual({ ok: true, value: undefined });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe(`/api/attachments/${ID}/complete`);
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin" });
    expect(JSON.parse(init!.body as string)).toEqual({ preview_mime: "image/webp", width: 4000, height: 3000 });
  });

  it("maps 404, 409 not_uploaded, 429, 503 and a network failure", async () => {
    expect(await client(json(404, { error: "not_found" })).c.complete(ID, { previewMime: "", width: 0, height: 0 })).toEqual({ ok: false, error: "not_found" });
    expect(await client(json(409, { error: "not_uploaded" })).c.complete(ID, { previewMime: "", width: 0, height: 0 })).toEqual({ ok: false, error: "conflict" });
    expect(await client(json(429, { error: "rate_limited" }, { "Retry-After": "3" })).c.complete(ID, { previewMime: "", width: 0, height: 0 })).toEqual({ ok: false, error: "rate_limited", retryAfter: 3 });
    expect(await client(json(503, { error: "attachments_off" })).c.complete(ID, { previewMime: "", width: 0, height: 0 })).toEqual({ ok: false, error: "off" });
    expect(
      await client(() => {
        throw new TypeError("offline");
      }).c.complete(ID, { previewMime: "", width: 0, height: 0 }),
    ).toEqual({ ok: false, error: "network" });
  });
});

describe("usage", () => {
  it("200: used and quota; a GET", async () => {
    const { c, f } = client(json(200, { used: 120, quota: 1073741824 }));
    expect(await c.usage()).toEqual({ ok: true, value: { used: 120, quota: 1073741824 } });
    expect(f.mock.calls[0]![0]).toBe("/api/attachments/usage");
    expect(f.mock.calls[0]![1]).toMatchObject({ method: "GET", credentials: "same-origin" });
  });

  it("maps errors and an answer without numbers", async () => {
    expect(await client(json(429, { error: "rate_limited" }, { "Retry-After": "60" })).c.usage()).toEqual({ ok: false, error: "rate_limited", retryAfter: 60 });
    expect(await client(json(503, { error: "attachments_off" })).c.usage()).toEqual({ ok: false, error: "off" });
    expect(await client(json(200, { used: "x" })).c.usage()).toEqual({ ok: false, error: "unavailable" });
    expect(
      await client(() => {
        throw new TypeError("offline");
      }).c.usage(),
    ).toEqual({ ok: false, error: "network" });
  });
});

/** A fake XMLHttpRequest: records the request; the test settles it. */
class FakeXhr implements XhrLike {
  static last: FakeXhr | undefined;
  method = "";
  url = "";
  headers: Record<string, string> = {};
  body: unknown;
  status = 0;
  aborted = false;
  upload = { onprogress: null as ((e: { loaded: number; lengthComputable: boolean }) => void) | null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  constructor() {
    FakeXhr.last = this;
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k] = v;
  }
  send(body: unknown) {
    this.body = body;
  }
  abort() {
    this.aborted = true;
    this.onabort?.();
  }
}

describe("putBlob", () => {
  it("PUTs the body with exactly the given headers, reports progress, resolves the status", async () => {
    const body = new Blob(["12345678"], { type: "image/png" });
    const seen: number[] = [];
    const p = putBlob("https://r2/o?sig", { "Content-Type": "image/png" }, body, (n) => seen.push(n), undefined, FakeXhr);
    const x = FakeXhr.last!;
    expect([x.method, x.url, x.headers, x.body]).toEqual(["PUT", "https://r2/o?sig", { "Content-Type": "image/png" }, body]);
    x.upload.onprogress?.({ loaded: 4, lengthComputable: true });
    x.upload.onprogress?.({ loaded: 8, lengthComputable: true });
    x.status = 200;
    x.onload?.();
    expect(await p).toBe(200);
    expect(seen).toEqual([4, 8]);
  });

  it("a network error is status 0; an abort through the signal too", async () => {
    const p = putBlob("u", {}, new Blob(["x"]), () => {}, undefined, FakeXhr);
    FakeXhr.last!.onerror?.();
    expect(await p).toBe(0);
    const ctl = new AbortController();
    const q = putBlob("u", {}, new Blob(["x"]), () => {}, ctl.signal, FakeXhr);
    ctl.abort();
    expect(FakeXhr.last!.aborted).toBe(true);
    expect(await q).toBe(0);
  });

  it("a 403 (an expired signature) is returned as is", async () => {
    const p = putBlob("u", {}, new Blob(["x"]), () => {}, undefined, FakeXhr);
    FakeXhr.last!.status = 403;
    FakeXhr.last!.onload?.();
    expect(await p).toBe(403);
  });
});
