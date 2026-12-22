import { afterEach, describe, expect, it, vi } from "vitest";
import { ListKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { fakeContext, fakeEngine } from "../../../test/commands-fixtures";
import { list, task } from "../../../test/sync-fixtures";
import type { CommandContext } from "./types";

vi.mock("../billing/export", async (orig) => ({ ...(await orig<typeof import("../billing/export")>()), download: vi.fn() }));

const { exportData } = await import("./billing-step");
const { download } = await import("../billing/export");

// The export's step (billing spec §5.4): the file as a download; failures said.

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

afterEach(() => {
  vi.mocked(download).mockClear();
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
