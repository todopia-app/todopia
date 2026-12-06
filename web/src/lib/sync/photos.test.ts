import { describe, expect, it, vi } from "vitest";
import { createPhotosClient } from "./photos";

const WIRE = {
  id: "p1",
  raw: "https://images.unsplash.com/photo-1?ixid=x",
  color: "#336699",
  width: 4000,
  height: 3000,
  alt: "A lake",
  author_name: "Ada",
  author_username: "ada",
  download_location: "https://api.unsplash.com/photos/p1/download?ixid=x",
};

function reply(status: number, body?: unknown, headers: Record<string, string> = {}) {
  return vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status, headers }));
}

describe("PhotosClient.search", () => {
  it("maps the snake_case wire photos and the page count, GETting the encoded query with cookies", async () => {
    const fetch = reply(200, { photos: [WIRE], total_pages: 3 });
    const r = await createPhotosClient({ fetch }).search("a b&c", 2);
    expect(r).toEqual({
      ok: true,
      value: {
        totalPages: 3,
        photos: [
          {
            id: "p1",
            raw: WIRE.raw,
            color: "#336699",
            width: 4000,
            height: 3000,
            alt: "A lake",
            authorName: "Ada",
            authorUsername: "ada",
            downloadLocation: WIRE.download_location,
          },
        ],
      },
    });
    expect(fetch).toHaveBeenCalledWith("/api/covers/unsplash/search?q=a%20b%26c&page=2", { credentials: "same-origin" });
  });

  it("uses the base URL, and passes the abort signal on", async () => {
    const fetch = reply(200, { photos: [], total_pages: 0 });
    const ctl = new AbortController();
    await createPhotosClient({ baseUrl: "https://x.test/", fetch }).search("", 1, ctl.signal);
    expect(fetch).toHaveBeenCalledWith("https://x.test/api/covers/unsplash/search?q=&page=1", { credentials: "same-origin", signal: ctl.signal });
  });

  it.each([
    [400, { error: "bad_query" }, {}, { ok: false, error: "bad_request" }],
    [401, { error: "unauthenticated" }, {}, { ok: false, error: "unauthenticated" }],
    [429, { error: "rate_limited" }, { "Retry-After": "7" }, { ok: false, error: "rate_limited", retryAfter: 7 }],
    [429, { error: "rate_limited" }, {}, { ok: false, error: "rate_limited" }],
    [503, { error: "not_configured" }, {}, { ok: false, error: "not_configured" }],
    [503, { error: "unavailable" }, { "Retry-After": "1800" }, { ok: false, error: "unavailable", retryAfter: 1800 }],
    [502, { error: "upstream" }, {}, { ok: false, error: "upstream" }],
    [500, undefined, {}, { ok: false, error: "unavailable" }],
  ])("status %i %j is %j", async (status, body, headers, expected) => {
    expect(await createPhotosClient({ fetch: reply(status, body, headers) }).search("x", 1)).toEqual(expected);
  });

  it("a 503 that is not JSON is unavailable", async () => {
    const fetch = vi.fn(async () => new Response("<html>", { status: 503 }));
    expect(await createPhotosClient({ fetch }).search("x", 1)).toEqual({ ok: false, error: "unavailable" });
  });

  it("a network failure and an abort are `network`; a 200 it cannot read is `upstream`", async () => {
    const down = vi.fn(async () => {
      throw new TypeError("offline");
    });
    expect(await createPhotosClient({ fetch: down }).search("x", 1)).toEqual({ ok: false, error: "network" });
    const ctl = new AbortController();
    const abortable = vi.fn(async (_u: unknown, init?: RequestInit) => {
      if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError");
      return new Response("{}");
    });
    ctl.abort();
    expect(await createPhotosClient({ fetch: abortable }).search("x", 1, ctl.signal)).toEqual({ ok: false, error: "network" });
    expect(await createPhotosClient({ fetch: reply(200, { photos: "nope" }) }).search("x", 1)).toEqual({ ok: false, error: "upstream" });
  });
});

describe("PhotosClient.use", () => {
  it("POSTs the id and the download location as JSON; 202 is ok", async () => {
    const fetch = reply(202, {});
    expect(await createPhotosClient({ fetch }).use({ id: "p1", downloadLocation: WIRE.download_location })).toEqual({ ok: true, value: undefined });
    expect(fetch).toHaveBeenCalledWith("/api/covers/unsplash/use", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ photo_id: "p1", download_location: WIRE.download_location }),
      credentials: "same-origin",
    });
  });

  it("maps its failures like search's (a 403 forbidden_origin is a bad request), never throws", async () => {
    const photo = { id: "p1", downloadLocation: "x" };
    expect(await createPhotosClient({ fetch: reply(403, { error: "forbidden_origin" }) }).use(photo)).toEqual({ ok: false, error: "bad_request" });
    expect(await createPhotosClient({ fetch: reply(429, {}, { "Retry-After": "3" }) }).use(photo)).toEqual({ ok: false, error: "rate_limited", retryAfter: 3 });
    const down = vi.fn(async () => {
      throw new TypeError("offline");
    });
    expect(await createPhotosClient({ fetch: down }).use(photo)).toEqual({ ok: false, error: "network" });
  });
});
