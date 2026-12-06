import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface Rec {
  contexts: number;
  resumed: number;
  masterGain: number[];
  /** The first `frequency.setValueAtTime` value of every oscillator, in creation order. */
  freqs: number[];
  /** The `t0` of every oscillator's first `frequency.setValueAtTime`, in creation order. */
  starts: number[];
}

function stubAudio(state: "running" | "suspended" | "interrupted" = "running", resume: () => Promise<void> = () => Promise.resolve()): Rec {
  const rec: Rec = { contexts: 0, resumed: 0, masterGain: [], freqs: [], starts: [] };
  class FakeContext {
    state = state;
    currentTime = 12.5;
    destination = {};
    constructor() {
      rec.contexts++;
    }
    resume() {
      rec.resumed++;
      return resume();
    }
    createGain() {
      const node = {
        connect: (to: unknown) => to,
        gain: {
          set value(v: number) {
            rec.masterGain.push(v);
          },
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
      };
      return node;
    }
    createOscillator() {
      return {
        type: "sine",
        connect: (to: unknown) => to,
        start() {},
        stop() {},
        frequency: {
          setValueAtTime: (f: number, t: number) => {
            rec.freqs.push(f);
            rec.starts.push(t);
          },
          exponentialRampToValueAtTime() {},
        },
      };
    }
  }
  vi.stubGlobal("AudioContext", FakeContext);
  return rec;
}

async function fresh() {
  vi.resetModules();
  return import("./sound");
}

beforeEach(() => {
  vi.unstubAllGlobals();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("sound", () => {
  it("raises the pitch on a streak: the second completion is a major second above", async () => {
    const rec = stubAudio();
    const { playCompletion } = await fresh();
    playCompletion("bubble", 0);
    playCompletion("bubble", 1000);
    // bubble is two tones; the first of each call is 480 Hz x ratio
    expect(rec.freqs[0]).toBe(480);
    expect(rec.freqs[2]).toBeCloseTo(480 * (9 / 8), 6);
  });

  it("schedules 5 ms ahead of the context clock, so the attack is never in the past", async () => {
    const rec = stubAudio();
    const { playCompletion, playPreview } = await fresh();
    playCompletion("bubble", 0);
    expect(rec.starts[0]).toBeCloseTo(12.505, 9);
    expect(rec.starts[1]).toBeCloseTo(12.505 + 0.065, 9); // bubble's second tone
    rec.starts.length = 0;
    playPreview("glass");
    expect(rec.starts[0]).toBeCloseTo(12.505, 9);
  });

  it("builds one context only", async () => {
    const rec = stubAudio();
    const { playCompletion, playPreview } = await fresh();
    playCompletion("bubble", 0);
    playCompletion("glass", 100);
    playPreview("glass");
    expect(rec.contexts).toBe(1);
  });

  it("resumes a suspended context", async () => {
    const rec = stubAudio("suspended");
    const { playCompletion } = await fresh();
    playCompletion("bubble", 0);
    expect(rec.resumed).toBeGreaterThan(0);
  });

  it("resumes an interrupted context (iOS Safari after a call or the lock screen)", async () => {
    const rec = stubAudio("interrupted");
    const { playCompletion } = await fresh();
    playCompletion("bubble", 0);
    expect(rec.resumed).toBe(1);
  });

  it("a resume that rejects leaves no unhandled rejection", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    stubAudio("suspended", () => Promise.reject(new DOMException("not allowed", "NotAllowedError")));
    const { playCompletion, playPreview } = await fresh();
    expect(() => playCompletion("bubble", 0)).not.toThrow();
    expect(() => playPreview("glass")).not.toThrow();
    await new Promise<void>((r) => setTimeout(r, 10));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("sets the master gain to 0.24", async () => {
    const rec = stubAudio();
    const { playCompletion } = await fresh();
    playCompletion("glass", 0);
    expect(rec.masterGain).toContain(0.24);
  });

  it("previews at ratio 1 and leaves the streak untouched", async () => {
    const rec = stubAudio();
    const { playCompletion, playPreview } = await fresh();
    playPreview("glass");
    expect(rec.freqs[0]).toBe(2093);
    rec.freqs.length = 0;
    playCompletion("glass", 0);
    expect(rec.freqs[0]).toBe(2093); // step 0, not 1
  });

  it("does nothing, without throwing, when AudioContext is missing", async () => {
    vi.stubGlobal("AudioContext", undefined);
    const { playCompletion, playPreview } = await fresh();
    expect(() => playCompletion("bubble", 0)).not.toThrow();
    expect(() => playPreview("glass")).not.toThrow();
  });

  it("does nothing, without throwing, when the constructor throws", async () => {
    vi.stubGlobal(
      "AudioContext",
      class {
        constructor() {
          throw new Error("blocked");
        }
      },
    );
    const { playCompletion, playPreview } = await fresh();
    expect(() => playCompletion("bubble", 0)).not.toThrow();
    expect(() => playPreview("glass")).not.toThrow();
  });
});
