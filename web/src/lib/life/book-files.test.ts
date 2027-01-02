import { afterEach, describe, expect, it, vi } from "vitest";
import { bookFileApi, BookFileStore } from "./book-files";
import type { PhotoDisk, StoredPhoto } from "./photo-disk";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
afterEach(() => void vi.restoreAllMocks());

describe("a book's file goes to the store by the server's address", () => {
  const FILE = new Blob(["a book"], { type: "text/plain" });
  it("with its size and type, and the bytes past the server", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ url: "https://store.example/put", headers: { "Content-Type": "text/plain" } })).mockResolvedValueOnce(new Response());
    expect(await bookFileApi(send).put("id", FILE)).toEqual({ ok: true, value: null });
    expect(send.mock.calls[0]).toEqual(["/api/life/files/id", expect.objectContaining({ method: "POST", body: JSON.stringify({ mime: "text/plain", size: 6 }) })]);
    expect(send.mock.calls[1]).toEqual(["https://store.example/put", { method: "PUT", headers: { "Content-Type": "text/plain" }, body: FILE }]);
  });
  it.each([
    [409, "full"],
    [404, "refused"],
    [413, "refused"],
    [402, "unavailable"],
    [503, "unavailable"],
  ] as const)("an answer of %i means %s", async (status, error) => {
    expect(await bookFileApi(() => Promise.resolve(json({}, status))).put("id", FILE)).toEqual({ ok: false, error });
  });
  it("is asked again when the store does not take it, or nobody answers", async () => {
    const api = bookFileApi(vi.fn<typeof fetch>().mockResolvedValueOnce(json({ url: "u", headers: {} })).mockResolvedValueOnce(new Response(null, { status: 403 })).mockRejectedValue(new TypeError("offline")));
    expect(await api.put("id", FILE)).toEqual({ ok: false, error: "unavailable" });
    expect(await api.put("id", FILE)).toEqual({ ok: false, error: "unavailable" });
    expect(await api.get("id")).toEqual({ ok: false, error: "unavailable" });
  });
  it("comes back, and tells how much of it is here", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(new Uint8Array([1, 2]));
        stream.enqueue(new Uint8Array([3, 4]));
        stream.close();
      },
    });
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ url: "https://store.example/get" })).mockResolvedValueOnce(new Response(body, { headers: { "Content-Length": "4" } }));
    const shares: number[] = [];
    const answer = await bookFileApi(send).get("id", (share) => shares.push(share));
    expect(answer.ok && [...new Uint8Array(await answer.value.arrayBuffer())]).toEqual([1, 2, 3, 4]);
    expect(shares).toEqual([0.5, 1]);
  });
});

describe("the books on this device", () => {
  function open(api: { put?: () => Promise<never>; get?: () => unknown } = {}) {
    const rows = new Map<string, StoredPhoto>();
    const disk: PhotoDisk = {
      get: async (id) => rows.get(id),
      put: async (file) => void rows.set(file.id, file),
      unsent: async () => [...rows.values()].filter(({ state }) => state === "unsent"),
      ids: async () => [...rows.keys()],
      drop: async (id) => void rows.delete(id),
      close() {},
    };
    const sent: string[] = [];
    const store = new BookFileStore({ disk: async () => disk, api: { put: async (id: string) => (sent.push(id), { ok: true, value: null }), get: async () => ({ ok: false, error: "refused" }), ...api } as never });
    return { store, rows, sent };
  }
  it("are here at once, sent in the background, under the type we gave them", async () => {
    const { store, rows, sent } = open();
    const id = await store.add(new Blob(["x"], { type: "application/octet-stream" }), "fb2");
    await store.send();
    expect(sent).toEqual([id]);
    expect(rows.get(id)).toMatchObject({ state: "sent", blob: { type: "application/x-fictionbook+xml" } });
    expect(await store.read(id)).toMatchObject({ file: { size: 1 } });
  });
  it("a file that is nowhere yet is another device's, or there is no connection", async () => {
    expect(await open().store.read("x")).toEqual({ missing: "absent" });
    expect(await open({ get: async () => ({ ok: false, error: "unavailable" }) }).store.read("x")).toEqual({ missing: "offline" });
  });
  it("go when no book names them any more", async () => {
    const { store, rows } = open();
    const [kept, gone] = [await store.add(new Blob(["1"]), "txt"), await store.add(new Blob(["2"]), "txt")];
    await store.keepOnly((id) => id === kept);
    expect([rows.has(kept), rows.has(gone)]).toEqual([true, false]);
  });
});
