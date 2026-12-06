import { beforeEach, describe, expect, it, vi } from "vitest";

const sendPageview = vi.fn();
const track = vi.fn();
vi.mock("../lib/stats", async (orig) => ({
  ...(await orig<typeof import("../lib/stats")>()),
  sendPageview,
  track,
  pageTouch: () => ({ utm_source: "hn" }),
}));

const { startStats } = await import("./stats-chunk");

/** A window at `pathname`, framed or not, that records its listeners. */
function fakeWindow(pathname: string, framed: boolean) {
  const listeners: Array<[string, () => void, AddEventListenerOptions]> = [];
  const win = {
    location: { pathname },
    addEventListener: (type: string, fn: () => void, o: AddEventListenerOptions) => listeners.push([type, fn, o]),
    top: undefined as unknown,
  };
  win.top = framed ? {} : win;
  return { win: win as unknown as Window, listeners };
}

describe("startStats", () => {
  beforeEach(() => {
    sendPageview.mockClear();
    track.mockClear();
  });

  it("sends one pageview of the normalized path with the touch", async () => {
    const { win, listeners } = fakeWindow("/app/settings", false);
    await startStats(win);
    expect(sendPageview).toHaveBeenCalledExactlyOnceWith("/app/", { utm_source: "hn" });
    expect(listeners).toEqual([]);
  });

  it("in the landing's demo frame sends no pageview, only `demo` at the first press", async () => {
    const { win, listeners } = fakeWindow("/app/demo", true);
    await startStats(win);
    expect(sendPageview).not.toHaveBeenCalled();
    expect(listeners).toHaveLength(1);
    const [type, fn, o] = listeners[0]!;
    expect(type).toBe("pointerdown");
    expect(o).toEqual({ once: true, capture: true });
    fn();
    expect(track).toHaveBeenCalledExactlyOnceWith("demo");
  });

  it("on the demo opened by itself counts the visit and the press", async () => {
    const { win, listeners } = fakeWindow("/app/demo", false);
    await startStats(win);
    expect(sendPageview).toHaveBeenCalledExactlyOnceWith("/app/demo", { utm_source: "hn" });
    expect(listeners).toHaveLength(1);
  });
});
