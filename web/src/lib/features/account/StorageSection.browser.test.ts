import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { fakeEngine } from "../../../../test/commands-fixtures";
import { attachment, ts } from "../../../../test/sync-fixtures";
import StorageSection from "./StorageSection.svelte";

// The Storage section of the settings (M5d spec §8.6, A38): "120 MB of 1 GB used" and a bar, from the
// server's usage when it answers, else the local estimate marked "about". Binary units (1 GB = 1024 MB).

const MB = 1024 * 1024;
const GB = 1024 * MB;

afterEach(() => {
  vi.unstubAllGlobals();
});

/** `fetch` answers the usage call with `body`, or fails like a network error when `body` is undefined. */
function stubFetch(body?: unknown, status = 200) {
  const f = vi.fn(() => (body === undefined ? Promise.reject(new TypeError("offline")) : Promise.resolve(new Response(JSON.stringify(body), { status }))));
  vi.stubGlobal("fetch", f);
  return f;
}

const bar = (container: HTMLElement) => container.querySelector<HTMLElement>('[role="progressbar"]')!;

describe("StorageSection", () => {
  it("online: the server's usage, '120 MB of 1 GB used', a bar at 12 %", async () => {
    const f = stubFetch({ used: 120 * MB, quota: GB });
    const engine = fakeEngine({ reactive: true });
    const screen = await render(StorageSection, { props: { engine, quota: GB } });
    await expect.element(screen.getByText("120 MB of 1 GB used", { exact: true })).toBeVisible();
    expect(f).toHaveBeenCalledWith("/api/attachments/usage", expect.objectContaining({ method: "GET" }));
    expect(bar(screen.container).style.width).toBe("");
    expect(bar(screen.container).getAttribute("aria-valuenow")).toBe("12");
    expect(bar(screen.container).querySelector<HTMLElement>(".fill")!.style.width).toBe("12%");
  });

  it("the server's quota wins over the account's cached one", async () => {
    stubFetch({ used: 5 * GB, quota: 10 * GB });
    const screen = await render(StorageSection, { props: { engine: fakeEngine({ reactive: true }), quota: GB } });
    await expect.element(screen.getByText("5 GB of 10 GB used")).toBeVisible();
    expect(bar(screen.container).querySelector<HTMLElement>(".fill")!.style.width).toBe("50%");
  });

  it("offline: the local estimate, marked 'about', against the account's quota", async () => {
    stubFetch();
    const now = Date.now();
    const rows = [
      attachment("a", { referenced: true, sizeBytes: BigInt(100 * MB), previewBytes: BigInt(20 * MB), createdAt: ts(now - 40 * 86_400_000) }),
      // never referenced and older than a day: not counted (A6)
      attachment("b", { referenced: false, sizeBytes: BigInt(900 * MB), createdAt: ts(now - 3 * 86_400_000) }),
    ];
    const screen = await render(StorageSection, { props: { engine: fakeEngine({ reactive: true, attachments: rows }), quota: GB } });
    await expect.element(screen.getByText("about 120 MB of 1 GB used")).toBeVisible();
    expect(bar(screen.container).querySelector<HTMLElement>(".fill")!.style.width).toBe("12%");
  });

  it("a failing server answer (503) falls back the same way", async () => {
    stubFetch({ error: "unavailable" }, 503);
    const screen = await render(StorageSection, { props: { engine: fakeEngine({ reactive: true }), quota: GB } });
    await expect.element(screen.getByText("about 0 B of 1 GB used")).toBeVisible();
  });

  it("an unknown quota (0) shows the amount alone and no bar", async () => {
    stubFetch();
    const rows = [attachment("a", { referenced: true, sizeBytes: BigInt(3 * MB), createdAt: ts(1) })];
    const screen = await render(StorageSection, { props: { engine: fakeEngine({ reactive: true, attachments: rows }), quota: 0 } });
    await expect.element(screen.getByText("about 3 MB used")).toBeVisible();
    expect(screen.container.querySelector('[role="progressbar"]')).toBeNull();
  });

  it("a full account fills the bar and never overflows it", async () => {
    stubFetch({ used: 2 * GB, quota: GB });
    const screen = await render(StorageSection, { props: { engine: fakeEngine({ reactive: true }), quota: GB } });
    await expect.element(screen.getByText("2 GB of 1 GB used")).toBeVisible();
    expect(bar(screen.container).querySelector<HTMLElement>(".fill")!.style.width).toBe("100%");
  });

  it("a tiny usage still shows a sliver; nothing used shows the bare track (settings polish 2026-11-21)", async () => {
    stubFetch({ used: 64 * 1024, quota: GB });
    const engine = fakeEngine({ reactive: true });
    const screen = await render(StorageSection, { props: { engine, quota: GB } });
    await expect.element(screen.getByText("64 KB of 1 GB used", { exact: true })).toBeVisible();
    const fill = bar(screen.container).querySelector<HTMLElement>(".fill")!;
    expect(fill.getBoundingClientRect().width).toBeGreaterThanOrEqual(6);
    await screen.unmount();
    stubFetch({ used: 0, quota: GB });
    const empty = await render(StorageSection, { props: { engine: fakeEngine({ reactive: true }), quota: GB } });
    await expect.element(empty.getByText("0 B of 1 GB used", { exact: true })).toBeVisible();
    expect(bar(empty.container).querySelector(".fill")).toBeNull();
  });
});
