import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface Rec {
  contexts: number;
  resumed: number;
  masterGain: number[];
  /** The first `frequency.setValueAtTime` value of every oscillator, in creation order. */
  freqs: number[];
  /** The `t0` of every oscillator's first `frequency.setValueAtTime`, in creation order. */
  starts: number[];
  /** Start times of buffer sources (noise bursts, plucks), in creation order. */
  noiseStarts: number[];
}

function stubAudio(state: "running" | "suspended" | "interrupted" = "running", resume: () => Promise<void> = () => Promise.resolve()): Rec {
  const rec: Rec = { contexts: 0, resumed: 0, masterGain: [], freqs: [], starts: [], noiseStarts: [] };
  class FakeContext {
    state = state;
    currentTime = 12.5;
    sampleRate = 44100;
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
    createBuffer(channels: number, length: number) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { getChannelData: (c: number) => data[c]! };
    }
    createBufferSource() {
      return {
        buffer: null as unknown,
        connect: (to: unknown) => to,
        start: (t: number) => {
          rec.noiseStarts.push(t);
        },
      };
    }
    createBiquadFilter() {
      return {
        type: "bandpass",
        frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        Q: { value: 1 },
        connect: (to: unknown) => to,
      };
    }
    createConvolver() {
      return { buffer: null as unknown, connect: (to: unknown) => to };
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

  it("prepareAudio opens the one context ahead, and plays nothing", async () => {
    const rec = stubAudio();
    const { prepareAudio } = await fresh();
    prepareAudio();
    expect(rec.masterGain).toHaveLength(1);
    expect(rec.freqs).toEqual([]);
  });

  it("does nothing, without throwing, when AudioContext is missing", async () => {
    vi.stubGlobal("AudioContext", undefined);
    const { playCompletion, playPreview } = await fresh();
    expect(() => playCompletion("bubble", 0)).not.toThrow();
    expect(() => playPreview("glass")).not.toThrow();
  });

  it("synthesizes Christmas's snowball: throw whoosh at t0, impact thwack/crunch at +185 ms, and streak-pitched frost sparkles", async () => {
    const rec = stubAudio();
    const { playCompletion } = await fresh();
    playCompletion("snowball", 0);
    // Throw whoosh + release brush start immediately at t0 = 12.505, followed by 6 crunch grains + powder tail at impact (+0.185)
    expect(rec.noiseStarts[0]).toBeCloseTo(12.505, 6);
    expect(rec.noiseStarts.length).toBeGreaterThanOrEqual(8);
    // Target thwack + pillow thump land at impact (12.505 + 0.185), then three frost sparkles
    expect(rec.starts[0]).toBeCloseTo(12.505 + 0.185, 6);
    expect(rec.starts[1]).toBeCloseTo(12.505 + 0.185, 6);
    const firstSparkle = rec.freqs[2]!;
    expect(rec.starts[2]).toBeCloseTo(12.505 + 0.2, 6);

    rec.freqs.length = 0;
    playCompletion("snowball", 500);
    expect(rec.freqs[2]).toBeCloseTo(firstSparkle * (9 / 8) ** 0.6, 4);
  });

  it("plays Christmas's crystal-sweep day-closed fanfare instead of repeating snowballs", async () => {
    const rec = stubAudio();
    const { playDayClosed } = await fresh();
    playDayClosed("snowball");
    // Seven ascending crystal pings starting at +300 ms, spaced 48 ms apart, plus one frosty shimmer noise burst
    expect(rec.freqs).toEqual([783.99, 987.77, 1174.66, 1567.98, 1975.53, 2349.32, 3135.96]);
    expect(rec.starts[0]).toBeCloseTo(12.505 + 0.3, 6);
    expect(rec.starts[6]).toBeCloseTo(12.505 + 0.3 + 6 * 0.048, 6);
    expect(rec.noiseStarts).toHaveLength(1);
    expect(rec.noiseStarts[0]).toBeCloseTo(12.505 + 0.3 + 0.24, 6);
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
