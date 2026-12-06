import { afterEach, describe, expect, it, vi } from "vitest";
import { ListKind } from "../core/pb/todopia/sync/v1/entities_pb";
import type { BillingApi } from "../billing/api";
import { fakeContext, fakeEngine } from "../../../test/commands-fixtures";
import { list, task } from "../../../test/sync-fixtures";
import type { CommandContext } from "./types";

vi.mock("../billing/export", async (orig) => ({ ...(await orig<typeof import("../billing/export")>()), download: vi.fn() }));

const { exportData, manage, setBillingStepForTest } = await import("./billing-step");
const { download } = await import("../billing/export");

// The billing commands' steps (billing spec §5.4): the portal in the command's new tab, the export as a download; failures said.

function ctx(o: { demo?: boolean } = {}) {
  const engine = fakeEngine({ lists: [list("inbox", { kind: ListKind.INBOX })], tasks: [task("t1", { listId: "inbox", title: "Buy milk" })] });
  const c = fakeContext(engine, {
    account: { account: { userId: "u1", workspaceId: "w1" }, engine } as unknown as CommandContext["account"],
    demo: o.demo ?? false,
    now: () => new Date(2026, 11, 4),
  });
  // The steps read the context only; `history` and `run` are the runner's.
  return c as typeof c & CommandContext;
}

const portal = (r: Awaited<ReturnType<BillingApi["portal"]>>) => ({ portal: vi.fn(async () => r) }) as unknown as BillingApi;

afterEach(() => {
  setBillingStepForTest();
  vi.mocked(download).mockClear();
});

describe("manage", () => {
  it("sends the tab the command opened to the customer portal, cut from the app", async () => {
    const assign = vi.fn();
    setBillingStepForTest({ api: portal({ ok: true, value: "https://customer-portal.paddle.com/s" }), assign });
    const tab = { closed: false, opener: {} as unknown, location: { href: "about:blank" }, close: vi.fn() };
    expect(await manage(ctx(), tab as unknown as Window)).toEqual({ ok: true });
    expect(tab.location.href).toBe("https://customer-portal.paddle.com/s");
    expect(tab.opener).toBeNull();
    expect(assign).not.toHaveBeenCalled();
  });

  it("closes the tab when the portal cannot open", async () => {
    setBillingStepForTest({ api: portal({ ok: false, error: "network" }), assign: vi.fn() });
    const tab = { closed: false, opener: null, location: { href: "about:blank" }, close: vi.fn() };
    expect(await manage(ctx(), tab as unknown as Window)).toEqual({ ok: false, error: "cancelled" });
    expect(tab.close).toHaveBeenCalled();
  });

  it("without a tab (a popup blocker), opens the customer portal in this one", async () => {
    const assign = vi.fn();
    setBillingStepForTest({ api: portal({ ok: true, value: "https://customer-portal.paddle.com/s" }), assign });
    expect(await manage(ctx())).toEqual({ ok: true });
    expect(assign).toHaveBeenCalledWith("https://customer-portal.paddle.com/s");
  });

  it("says why when the portal cannot open", async () => {
    const assign = vi.fn();
    for (const [error, message] of [
      ["network", "Managing your subscription needs a connection."],
      ["no_customer", "There is no subscription to manage on this account."],
      ["server", "Couldn't open the subscription page. Try again in a minute."],
    ] as const) {
      setBillingStepForTest({ api: portal({ ok: false, error }), assign });
      const c = ctx();
      expect(await manage(c)).toEqual({ ok: false, error: "cancelled" });
      expect(c.ui.notify).toHaveBeenCalledWith({ message, tone: "error" });
    }
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("exportData", () => {
  it("downloads todopia-export-<day>.json; the demo reads no server", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const c = ctx({ demo: true });
    expect(await exportData(c)).toEqual({ ok: true });
    expect(fetchSpy).not.toHaveBeenCalled();
    const [blob, name] = vi.mocked(download).mock.calls[0]!;
    expect(name).toBe("todopia-export-2026-12-04.json");
    expect(JSON.parse(await blob.text()).tasks).toEqual([expect.objectContaining({ id: "t1", title: "Buy milk" })]);
    expect(c.ui.notify).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("offline: downloads what the device holds and says older completed tasks need a connection", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    const c = ctx();
    expect(await exportData(c)).toEqual({ ok: true });
    expect(download).toHaveBeenCalledTimes(1);
    expect(c.ui.notify).toHaveBeenCalledWith({ message: "Exported, but older completed tasks could not be read. Export again when you are online to include them." });
    fetchSpy.mockRestore();
    warn.mockRestore();
  });
});
