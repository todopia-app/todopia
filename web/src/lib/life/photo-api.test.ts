import { describe, expect, it, vi } from "vitest";
import { photoApi, type PhotoError } from "./photo-api";

const answering = (status: number, body: BodyInit | null = null) => vi.fn<typeof fetch>(async () => new Response(body, { status }));

describe("photoApi", () => {
  it("puts, gets and fetches a link at the server's addresses", async () => {
    const send = answering(200, new Blob(["picture"], { type: "image/webp" }));
    const api = photoApi(send);
    const blob = new Blob(["x"], { type: "image/webp" });
    expect(await api.put("p1", blob)).toEqual({ ok: true, value: null });
    const got = await api.get("p1");
    expect(got.ok && (await got.value.text())).toBe("picture");
    expect((await photoApi(answering(200, "picture")).fetch("https://example.com/a.png")).ok).toBe(true);
    expect(send.mock.calls.map(([path, init]) => [path, init?.method, init?.credentials])).toEqual([
      ["/api/life/photos/p1", "PUT", "same-origin"],
      ["/api/life/photos/p1", undefined, "same-origin"],
    ]);
    expect(send.mock.calls[0]![1]).toMatchObject({ body: blob, headers: { "Content-Type": "image/webp" } });
  });

  it("sends a link as JSON", async () => {
    const send = answering(200, "picture");
    await photoApi(send).fetch("https://example.com/a.png?x=1");
    expect(send).toHaveBeenCalledExactlyOnceWith("/api/life/photos/fetch", expect.objectContaining({ method: "POST", body: '{"url":"https://example.com/a.png?x=1"}' }));
  });

  it.each<[number, PhotoError]>([
    [400, "refused"],
    [401, "unavailable"],
    [402, "unavailable"],
    [403, "unavailable"],
    [404, "refused"],
    [408, "unavailable"],
    [409, "full"],
    [413, "refused"],
    [415, "refused"],
    [422, "refused"],
    [429, "unavailable"],
    [500, "unavailable"],
    [503, "unavailable"],
    [507, "full"],
  ])("%i means %s", async (status, error) => {
    expect(await photoApi(answering(status)).put("p1", new Blob())).toEqual({ ok: false, error });
  });

  it("never throws: no network, and a picture that breaks off", async () => {
    const offline = photoApi(() => Promise.reject(new TypeError("Failed to fetch")));
    expect(await offline.get("p1")).toEqual({ ok: false, error: "unavailable" });
    const broken = photoApi(async () => ({ ok: true, blob: () => Promise.reject(new Error("broke off")) }) as unknown as Response);
    expect(await broken.get("p1")).toEqual({ ok: false, error: "unavailable" });
  });
});
