import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { celebrating } from "../lib/ui/celebrations.svelte";
import { createCompletionCue, createDayClosedCue, createPreviewCue } from "./completion-cue";

type Sound = "bubble" | "glass" | "off";

describe("createCompletionCue", () => {
  let t: number;
  const play = vi.fn<(s: "bubble" | "glass", now: number) => void>();
  const preview = vi.fn<(s: "bubble" | "glass") => void>();
  const mod = { playCompletion: play, playPreview: preview };
  beforeEach(() => {
    vi.useFakeTimers();
    t = 1000;
    play.mockClear();
    preview.mockClear();
  });
  afterEach(() => {
    if (vi.isFakeTimers()) vi.runAllTimers();
    vi.useRealTimers();
  });

  function cue(o: { sound?: Sound; loaded?: boolean; load?: () => Promise<typeof mod> }) {
    return createCompletionCue({
      sound: () => o.sound ?? "bubble",
      load: o.load ?? (() => Promise.resolve(mod)),
      loaded: () => (o.loaded ? mod : undefined),
      now: () => t,
    });
  }

  it("Off still marks the ids and plays nothing", async () => {
    cue({ sound: "off", loaded: true })(["a"]);
    await Promise.resolve();
    expect(celebrating("a")).toBe(true);
    expect(play).not.toHaveBeenCalled();
  });

  it("plays at once when the chunk is loaded", () => {
    cue({ sound: "glass", loaded: true })(["a", "b"]);
    expect(play).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledWith("glass", 1000);
    expect(celebrating("b")).toBe(true);
  });

  it("not loaded: plays when the load resolves within 150 ms, silent after", async () => {
    let resolve!: (m: typeof mod) => void;
    cue({ load: () => new Promise((r) => (resolve = r)) })(["a"]);
    expect(play).not.toHaveBeenCalled();
    t = 1100;
    resolve(mod);
    await vi.advanceTimersByTimeAsync(0);
    expect(play).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledWith("bubble", 1100);

    play.mockClear();
    t = 5000;
    cue({ load: () => new Promise((r) => (resolve = r)) })(["a"]);
    t = 5200;
    resolve(mod);
    await vi.advanceTimersByTimeAsync(0);
    expect(play).not.toHaveBeenCalled();
  });

  it("a rejected load is ignored", async () => {
    vi.useRealTimers();
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    expect(() => cue({ load: () => Promise.reject(new Error("offline")) })(["a"])).not.toThrow();
    await new Promise<void>((r) => setTimeout(r, 10));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    expect(play).not.toHaveBeenCalled();
  });
});

describe("createPreviewCue", () => {
  let t: number;
  const preview = vi.fn<(s: "bubble" | "glass") => void>();
  const mod = { playCompletion: vi.fn(), playPreview: preview };
  beforeEach(() => {
    vi.useFakeTimers();
    t = 1000;
    preview.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function cue(o: { loaded?: boolean; load?: () => Promise<typeof mod> }) {
    return createPreviewCue({ load: o.load ?? (() => Promise.resolve(mod)), loaded: () => (o.loaded ? mod : undefined), now: () => t });
  }

  it("plays synchronously when the chunk is loaded (inside the gesture)", () => {
    cue({ loaded: true })("glass");
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview).toHaveBeenCalledWith("glass");
  });

  it("not loaded: plays when the load resolves within 150 ms, dropped after", async () => {
    let resolve!: (m: typeof mod) => void;
    cue({ load: () => new Promise((r) => (resolve = r)) })("bubble");
    expect(preview).not.toHaveBeenCalled();
    t = 1100;
    resolve(mod);
    await vi.advanceTimersByTimeAsync(0);
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview).toHaveBeenCalledWith("bubble");

    preview.mockClear();
    t = 5000;
    cue({ load: () => new Promise((r) => (resolve = r)) })("bubble");
    t = 5200;
    resolve(mod);
    await vi.advanceTimersByTimeAsync(0);
    expect(preview).not.toHaveBeenCalled();
  });

  it("a rejected load is ignored", async () => {
    vi.useRealTimers();
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    expect(() => cue({ load: () => Promise.reject(new Error("offline")) })("glass")).not.toThrow();
    await new Promise<void>((r) => setTimeout(r, 10));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
  });
});

describe("createDayClosedCue (UX polish 2)", () => {
  let t: number;
  const fanfare = vi.fn<(s: "bubble" | "glass") => void>();
  const mod = { playDayClosed: fanfare };
  beforeEach(() => {
    t = 10_000;
    fanfare.mockClear();
  });

  function cue(o: { sound?: Sound; celebrations?: boolean; completedAt?: number; loaded?: boolean; load?: () => Promise<typeof mod> } = {}) {
    return createDayClosedCue({
      sound: () => o.sound ?? "glass",
      celebrations: () => o.celebrations ?? true,
      completedAt: () => ("completedAt" in o ? o.completedAt : 9_900),
      load: o.load ?? (() => Promise.resolve(mod)),
      loaded: () => (o.loaded === false ? undefined : mod),
      now: () => t,
    });
  }

  it("plays the fanfare in the completion sound's voice right after a completion in this tab", () => {
    cue()();
    expect(fanfare).toHaveBeenCalledExactlyOnceWith("glass");
  });

  it("is silent with celebrations off, the sound Off, no completion in this tab, or one more than a second ago", () => {
    cue({ celebrations: false })();
    cue({ sound: "off" })();
    cue({ completedAt: undefined })();
    cue({ completedAt: 8_900 })();
    expect(fanfare).not.toHaveBeenCalled();
  });

  it("days closing together play one fanfare; a later close plays again", () => {
    const c = cue();
    c();
    t += 100;
    c();
    expect(fanfare).toHaveBeenCalledTimes(1);
  });

  it("not loaded: plays once the chunk arrives within 150 ms, else drops it", async () => {
    cue({ loaded: false })();
    await Promise.resolve();
    expect(fanfare).toHaveBeenCalledTimes(1);
    let resolve!: (m: typeof mod) => void;
    cue({ loaded: false, load: () => new Promise((r) => (resolve = r)) })();
    t += 200;
    resolve(mod);
    await Promise.resolve();
    await Promise.resolve();
    expect(fanfare).toHaveBeenCalledTimes(1);
  });
});
