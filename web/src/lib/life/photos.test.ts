import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PhotoAnswer, PhotoApi, PhotoError } from "./photo-api";
import type { PhotoDisk, StoredPhoto } from "./photo-disk";
import { PictureError, PhotoStore } from "./photos";

// The pictures: on this device first, on the server when it is there.

const FILE = new Blob(["file"], { type: "image/png" });
const failed = (error: PhotoError) => ({ ok: false, error }) as const;

function fakeDisk(kept: Iterable<StoredPhoto> = []) {
  const rows = new Map([...kept].map((photo) => [photo.id, photo]));
  const disk = {
    get: vi.fn<PhotoDisk["get"]>(async (id) => rows.get(id)),
    put: vi.fn<PhotoDisk["put"]>(async (photo) => void rows.set(photo.id, photo)),
    unsent: vi.fn<PhotoDisk["unsent"]>(async () => [...rows.values()].filter(({ state }) => state === "unsent")),
    ids: vi.fn<PhotoDisk["ids"]>(async () => [...rows.keys()]),
    drop: vi.fn<PhotoDisk["drop"]>(async (id) => void rows.delete(id)),
    close: vi.fn<PhotoDisk["close"]>(),
  };
  return { ...disk, rows };
}
function open(o: { disk?: () => Promise<PhotoDisk>; kept?: StoredPhoto[]; retries?: number[] } = {}) {
  const disk = fakeDisk(o.kept);
  const server = new Map<string, Blob>();
  let trouble: PhotoError | undefined;
  const answer = <T>(value: () => T): Promise<PhotoAnswer<T>> => Promise.resolve(trouble ? failed(trouble) : { ok: true, value: value() });
  const api = {
    put: vi.fn<PhotoApi["put"]>((id, blob) => answer(() => (server.set(id, blob), null))),
    get: vi.fn<PhotoApi["get"]>((id) => (server.has(id) ? answer(() => server.get(id)!) : Promise.resolve(failed(trouble ?? "refused")))),
    fetch: vi.fn<PhotoApi["fetch"]>(() => answer(() => FILE)),
  };
  const onRefused = vi.fn();
  const store = new PhotoStore({ disk: o.disk ?? (() => Promise.resolve(disk)), api, onRefused, retries: o.retries ?? [], shrink: async (file) => ({ blob: new Blob([await file.text(), " small"], { type: "image/webp" }), ar: 1.5 }) });
  return { store, disk, api, server, onRefused, fail: (error?: PhotoError) => (trouble = error) };
}
const sent = (photo: StoredPhoto | undefined) => photo?.state;

let addresses: Map<string, Blob>;
beforeEach(() => {
  addresses = new Map();
  let count = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    const address = `blob:${++count}`;
    addresses.set(address, blob as Blob);
    return address;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((address) => void addresses.delete(address));
});
afterEach(() => void vi.restoreAllMocks());

describe("a new picture", () => {
  it("is made small, kept here and sent", async () => {
    const { store, disk, server } = open();
    const { id, ar } = await store.add(FILE);
    await store.send();
    expect(ar).toBe(1.5);
    expect(await server.get(id)!.text()).toBe("file small");
    expect(sent(disk.rows.get(id))).toBe("sent");
    expect(await addresses.get((await store.url(id))!)!.text()).toBe("file small");
  });

  it("taken offline is shown at once and sent once when the server is there again", async () => {
    const { store, disk, api, server, onRefused, fail } = open();
    fail("unavailable");
    const [one, two] = [await store.add(FILE), await store.add(FILE)];
    await store.send();
    expect(await store.url(one.id)).not.toBeNull();
    expect([sent(disk.rows.get(one.id)), server.size]).toEqual(["unsent", 0]);
    // The first failure is enough: the others would fail the same way.
    api.put.mockClear();
    await store.send();
    expect(api.put).toHaveBeenCalledOnce();
    fail(undefined);
    await Promise.all([store.send(), store.send()]);
    expect([...server.keys()].sort()).toEqual([one.id, two.id].sort());
    api.put.mockClear();
    await store.send();
    expect(api.put).not.toHaveBeenCalled();
    expect(onRefused).not.toHaveBeenCalled();
  });

  it("added while another is on its way follows it", async () => {
    const { store, api, server } = open();
    let arrive!: () => void;
    api.put.mockImplementationOnce(async (id, blob) => {
      await new Promise<void>((resolve) => (arrive = resolve));
      server.set(id, blob);
      return { ok: true, value: null };
    });
    const one = await store.add(FILE);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledOnce());
    const two = await store.add(FILE);
    arrive();
    await vi.waitFor(() => expect([...server.keys()]).toEqual([one.id, two.id]));
    expect(api.put).toHaveBeenCalledTimes(2);
  });

  it("that is none is refused with its reason, and nothing is kept", async () => {
    const { disk, api } = open();
    const store = new PhotoStore({ disk: () => Promise.resolve(disk), api, shrink: () => Promise.reject(new Error("no picture")) });
    await expect(store.add(FILE)).rejects.toEqual(new PictureError("not-a-picture"));
    expect(disk.put).not.toHaveBeenCalled();
  });

  it("stays on this device where the storage is full, says so, and is tried again later", async () => {
    const { store, disk, server, onRefused, fail } = open();
    fail("full");
    const { id } = await store.add(FILE);
    await store.send();
    expect(onRefused.mock.calls[0]).toEqual(["full"]);
    expect(sent(disk.rows.get(id))).toBe("unsent");
    fail(undefined);
    await store.send();
    expect(server.has(id)).toBe(true);
  });

  it("that the server will never take is not sent again; the others are", async () => {
    const waiting = ["a", "b"].map((id): StoredPhoto => ({ id, blob: FILE, state: "unsent" }));
    const { store, disk, api, server, onRefused } = open({ kept: waiting });
    api.put.mockResolvedValueOnce(failed("refused"));
    await store.send();
    expect([sent(disk.rows.get("a")), sent(disk.rows.get("b")), server.has("b")]).toEqual(["refused", "sent", true]);
    expect(onRefused.mock.calls).toEqual([["refused"]]);
    api.put.mockClear();
    await store.send();
    expect(api.put).not.toHaveBeenCalled();
    expect(await store.url("a")).not.toBeNull();
  });
});

describe("a picture of another device", () => {
  it("is fetched once and kept", async () => {
    const { store, disk, api, server } = open();
    server.set("p", FILE);
    const [one, two] = await Promise.all([store.url("p"), store.url("p")]);
    expect(one).toBe(two);
    expect(api.get).toHaveBeenCalledOnce();
    expect(sent(disk.rows.get("p"))).toBe("sent");
  });

  it("that cannot be had now is asked for again next time", async () => {
    const { store, server, fail } = open();
    fail("unavailable");
    expect(await store.url("p")).toBeNull();
    fail(undefined);
    server.set("p", FILE);
    expect(await store.url("p")).not.toBeNull();
  });

  it("is fetched again where the device gives back something that is no picture", async () => {
    const { store, server, api } = open({ kept: [{ id: "p", blob: {} as Blob, state: "sent" }] });
    server.set("p", FILE);
    expect(await store.url("p")).not.toBeNull();
    expect(api.get).toHaveBeenCalledOnce();
  });
});

describe("a picture behind a link", () => {
  it("is one like any other from then on", async () => {
    const { store, api, server } = open();
    const { id } = await store.addFrom("https://example.com/a.png");
    await store.send();
    expect(api.fetch).toHaveBeenCalledWith("https://example.com/a.png");
    expect(server.has(id)).toBe(true);
  });

  it.each<[PhotoError, PictureError["reason"]]>([["unavailable", "offline"], ["refused", "not-reached"], ["full", "not-reached"]])("%s: %s", async (error, reason) => {
    const { store, fail } = open();
    fail(error);
    await expect(store.addFrom("https://example.com/a.png")).rejects.toEqual(new PictureError(reason));
  });
});

describe("a device that cannot keep pictures", () => {
  it("holds them in memory, sends them, and opens its store again next time", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const disk = fakeDisk();
    let opens = 0;
    const { store, server, fail } = open({ disk: () => (++opens < 4 ? Promise.reject(new Error("no storage")) : Promise.resolve(disk)) });
    fail("unavailable");
    const { id } = await store.add(FILE);
    await store.send();
    expect(await store.url(id)).not.toBeNull();
    expect(warn).toHaveBeenCalled();
    fail(undefined);
    while (opens < 4) await store.send();
    await store.send();
    expect(server.has(id)).toBe(true);
  });

  it("keeps a picture in memory when the disk is full", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { store, disk, fail } = open();
    fail("unavailable");
    disk.put.mockRejectedValue(new DOMException("full", "QuotaExceededError"));
    const { id } = await store.add(FILE);
    expect(await store.url(id)).not.toBeNull();
    expect(disk.rows.size).toBe(0);
  });
});

it("gives back its addresses and lets the disk go at the end", async () => {
  const { store, disk } = open();
  const { id } = await store.add(FILE);
  await store.url(id);
  await store.send();
  expect(addresses.size).toBe(1);
  store.close();
  await vi.waitFor(() => expect([addresses.size, disk.close.mock.calls.length]).toEqual([0, 1]));
  expect(await store.url(id)).toBeNull();
});

describe("a picture of another device", () => {
  it("that is still on its way is asked for again", async () => {
    vi.useFakeTimers();
    const { store, api, server } = open({ retries: [2_000, 8_000] });
    const url = store.url("late");
    await vi.advanceTimersByTimeAsync(1_000);
    server.set("late", FILE);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await url).not.toBeNull();
    expect(api.get).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it("that never comes is given up", async () => {
    vi.useFakeTimers();
    const { store, api } = open({ retries: [2_000, 8_000] });
    const url = store.url("gone");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await url).toBeNull();
    expect(api.get).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });
});

it("a full storage is told of once, and again after there was room", async () => {
  const { store, onRefused, fail } = open();
  fail("full");
  await store.add(FILE);
  await store.send();
  await store.send();
  expect(onRefused.mock.calls).toEqual([["full"]]);
  fail(undefined);
  await store.send();
  fail("full");
  await store.add(FILE);
  await store.send();
  expect(onRefused).toHaveBeenCalledTimes(2);
});
