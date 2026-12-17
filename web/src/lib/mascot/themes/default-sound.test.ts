import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultMascotSound,
  DEFAULT_CLICK_FREQS,
  DEFAULT_DIAL_FREQS,
  DEFAULT_DIZZY_FREQS,
  DEFAULT_DIZZY_STAR_FREQS,
} from "./default-sound";
import { defaultDarkTheme, defaultLightTheme } from "./default";
import type { FrameEffects, FrameInput, MascotHost } from "../types";

interface AudioRec {
  contexts: number;
  resumed: number;
  closed: number;
  convolvers: number;
  oscFreqs: number[];
  oscStarts: number[];
  bufferSources: number;
  masterGains: number[];
}

function stubAudio(
  state: "running" | "suspended" | "interrupted" = "running",
  resume: () => Promise<void> = () => Promise.resolve(),
): AudioRec {
  const rec: AudioRec = {
    contexts: 0,
    resumed: 0,
    closed: 0,
    convolvers: 0,
    oscFreqs: [],
    oscStarts: [],
    bufferSources: 0,
    masterGains: [],
  };

  class FakeAudioContext {
    state = state;
    currentTime = 2.5;
    sampleRate = 44100;
    destination = {};
    private gainCount = 0;

    constructor() {
      rec.contexts++;
    }
    resume() {
      rec.resumed++;
      return resume();
    }
    close() {
      rec.closed++;
      this.state = "closed" as typeof state;
      return Promise.resolve();
    }
    createGain() {
      const isMaster = this.gainCount++ === 0;
      let current = 1;
      return {
        connect: (to: unknown) => to,
        gain: {
          get value() {
            return current;
          },
          set value(v: number) {
            current = v;
            if (isMaster) rec.masterGains.push(v);
          },
          cancelScheduledValues() {},
          setValueAtTime(v: number) {
            current = v;
            if (isMaster) rec.masterGains.push(v);
          },
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
      };
    }
    createConvolver() {
      rec.convolvers++;
      return {
        buffer: null,
        connect: (to: unknown) => to,
      };
    }
    createOscillator() {
      return {
        type: "sine",
        connect: (to: unknown) => to,
        start() {},
        stop() {},
        frequency: {
          setValueAtTime: (f: number, t: number) => {
            rec.oscFreqs.push(f);
            rec.oscStarts.push(t);
          },
          exponentialRampToValueAtTime() {},
        },
      };
    }
    createBiquadFilter() {
      return {
        type: "bandpass",
        connect: (to: unknown) => to,
        frequency: {
          setValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
        Q: { setValueAtTime() {} },
      };
    }
    createBuffer(channels: number, length: number) {
      const chData = Array.from({ length: channels }, () => new Float32Array(length));
      return { getChannelData: (c: number) => chData[c] ?? new Float32Array(length) };
    }
    createBufferSource() {
      rec.bufferSources++;
      return {
        buffer: null,
        connect: (to: unknown) => to,
        start() {},
      };
    }
  }

  vi.stubGlobal("AudioContext", FakeAudioContext);
  return rec;
}

beforeEach(() => {
  vi.unstubAllGlobals();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("default-sound (tactile marimba & dial)", () => {
  it("climbs the warm F-major marimba triad across clicks 1..3", () => {
    const rec = stubAudio();
    const sound = createDefaultMascotSound(true);

    // Click 1: elastic bounce + marimba strike (2 oscs + 1 mallet burst) + octave bloom = 4 oscs, 1 buffer
    sound.playHopClick(1);
    expect(rec.contexts).toBe(1);
    expect(rec.convolvers).toBe(1);
    expect(rec.bufferSources).toBe(1);
    expect(rec.oscFreqs).toHaveLength(4);
    expect(rec.oscFreqs[1]).toBeCloseTo(DEFAULT_CLICK_FREQS[0]!, 2);

    // Click 2: elastic bounce + two-note grace-note marimba (2 strikes = 4 oscs + 2 bursts) = 5 oscs, 2 buffers
    rec.bufferSources = 0;
    rec.oscFreqs.length = 0;
    sound.playHopClick(2);
    expect(rec.bufferSources).toBe(2);
    expect(rec.oscFreqs).toHaveLength(5);
    expect(rec.oscFreqs[1]).toBeCloseTo(DEFAULT_CLICK_FREQS[1]!, 2);

    // Click 3: elastic bounce + radiant dyad (2 strikes = 4 oscs + 2 bursts) = 5 oscs, 2 buffers
    rec.bufferSources = 0;
    rec.oscFreqs.length = 0;
    sound.playHopClick(3);
    expect(rec.bufferSources).toBe(2);
    expect(rec.oscFreqs).toHaveLength(5);
    expect(rec.oscFreqs[1]).toBeCloseTo(DEFAULT_CLICK_FREQS[2]!, 2);

    sound.dispose();
  });

  it("plays the marimba flourish, woozy wobble, and orbiting dizzy stars on the 4th click", () => {
    const rec = stubAudio();
    const sound = createDefaultMascotSound(true);

    sound.playHopClick(4);
    // 1 whoosh + 6 mallet bursts = 7 buffers
    expect(rec.bufferSources).toBe(1 + DEFAULT_DIZZY_FREQS.length);
    // 1 elastic bounce + 6 x 2 marimba oscs + 2 x 2 wobble oscs (carrier+LFO) + 4 dizzy stars
    const expectedOscs = 1 + DEFAULT_DIZZY_FREQS.length * 2 + 4 + DEFAULT_DIZZY_STAR_FREQS.length;
    expect(rec.oscFreqs).toHaveLength(expectedOscs);
    expect(rec.oscStarts[rec.oscStarts.length - 1]!).toBeGreaterThan(3.4);

    sound.dispose();
  });

  it("stays completely silent on activation until direct mascot interaction", () => {
    const rec = stubAudio();
    const sound = createDefaultMascotSound(true);

    sound.setActive(true);
    sound.setViewportVisible(true);
    expect(rec.contexts).toBe(0);
    expect(rec.bufferSources).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);

    sound.playHopClick(1);
    expect(rec.contexts).toBe(1);
    expect(rec.oscFreqs.length).toBeGreaterThan(0);

    sound.dispose();
  });

  it("throttles precision-dial detent ticks and cycles pitches during drag-spins", () => {
    const rec = stubAudio();
    const sound = createDefaultMascotSound(true);

    sound.playDragSpin(18, 100);
    sound.playDragSpin(20, 130);
    sound.playDragSpin(22, 160);
    expect(rec.bufferSources).toBe(1);
    expect(rec.oscFreqs).toEqual([DEFAULT_DIAL_FREQS[0]]);

    sound.playDragSpin(22, 200);
    expect(rec.bufferSources).toBe(2);
    expect(rec.oscFreqs).toEqual([DEFAULT_DIAL_FREQS[0], DEFAULT_DIAL_FREQS[1]]);

    sound.dispose();
  });

  it("silences audio when switching themes or scrolling out of the viewport", () => {
    const rec = stubAudio();
    const sound = createDefaultMascotSound(true);

    sound.playHopClick(1);
    rec.bufferSources = 0;
    rec.oscFreqs.length = 0;

    sound.setViewportVisible(false);
    expect(rec.masterGains[rec.masterGains.length - 1]).toBe(0);
    sound.playHopClick(2);
    sound.playDizzySpin();
    expect(rec.bufferSources).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);

    sound.setViewportVisible(true);
    sound.playHopClick(2);
    expect(rec.oscFreqs.length).toBeGreaterThan(0);

    rec.bufferSources = 0;
    rec.oscFreqs.length = 0;
    sound.setActive(false);
    expect(rec.masterGains[rec.masterGains.length - 1]).toBe(0);
    sound.playDizzySpin();
    expect(rec.bufferSources).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);

    sound.dispose();
  });

  it("resumes suspended/interrupted contexts safely without unhandled rejections", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const rec = stubAudio("suspended", () => Promise.reject(new DOMException("blocked", "NotAllowedError")));
    const sound = createDefaultMascotSound(true);

    expect(() => sound.playHopClick(1)).not.toThrow();
    expect(rec.resumed).toBe(1);

    await new Promise<void>((r) => setTimeout(r, 10));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    sound.dispose();
  });

  it("closes the AudioContext on dispose and ignores subsequent calls", () => {
    const rec = stubAudio();
    const sound = createDefaultMascotSound(true);

    sound.playHopClick(1);
    expect(rec.contexts).toBe(1);

    sound.dispose();
    expect(rec.closed).toBe(1);

    rec.bufferSources = 0;
    rec.oscFreqs.length = 0;
    sound.playHopClick(1);
    sound.playDizzySpin();
    expect(rec.bufferSources).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);
  });

  it("stays silent without throwing when AudioContext is unavailable or throws", () => {
    vi.stubGlobal("AudioContext", undefined);
    const s1 = createDefaultMascotSound(true);
    expect(() => s1.playHopClick(1)).not.toThrow();
    expect(() => s1.playDizzySpin()).not.toThrow();
    expect(() => s1.dispose()).not.toThrow();

    vi.stubGlobal(
      "AudioContext",
      class {
        constructor() {
          throw new Error("AudioContext blocked");
        }
      },
    );
    const s2 = createDefaultMascotSound(true);
    expect(() => s2.playHopClick(1)).not.toThrow();
    expect(() => s2.dispose()).not.toThrow();
  });
});

describe("default theme plugins (light & dark)", () => {
  const fakeHost = {} as MascotHost;
  const fakeEffects: FrameEffects = { rootOffsetX: 0, shambleTilt: 0, deadTilt: 0 };

  function makeFrame(overrides: Partial<FrameInput>): FrameInput {
    return {
      now: 1000,
      t: 1,
      dt: 0.016,
      rawDt: 0.016,
      lookX: 0,
      lookY: 0,
      isHovered: false,
      isDragging: false,
      blinkScaleY: 1,
      smileWeight: 0,
      squintWeight: 0,
      activeExpression: "neutral",
      reducedMotion: false,
      compact: false,
      surroundings: 1,
      ...overrides,
    };
  }

  for (const [label, def] of [
    ["defaultLightTheme", defaultLightTheme],
    ["defaultDarkTheme", defaultDarkTheme],
  ] as const) {
    it(`${label} stays silent on activation/hover and plays only on click, drag, and fling-dizzy`, () => {
      const rec = stubAudio();
      const plugin = def.createPlugin!(fakeHost, true);

      plugin.setActive(true, false);
      plugin.onPointerEnter?.();
      plugin.onFrame(makeFrame({ isHovered: true, activeExpression: "smile" }), fakeEffects);
      expect(rec.contexts).toBe(0);

      expect(plugin.onClick?.(1, 1000)).toBe(false);
      expect(rec.contexts).toBe(1);
      expect(rec.oscFreqs.length).toBeGreaterThan(0);

      rec.bufferSources = 0;
      plugin.onDrag?.(18, 6);
      expect(rec.bufferSources).toBe(1);

      // Fling-release into dizzy triggers dizzy spin sound (marimba + wobble + orbiting stars)
      rec.oscFreqs.length = 0;
      plugin.onFrame(makeFrame({ isDragging: true, activeExpression: "surprised" }), fakeEffects);
      plugin.onFrame(makeFrame({ isDragging: false, activeExpression: "dizzy" }), fakeEffects);
      expect(rec.oscFreqs).toHaveLength(1 + DEFAULT_DIZZY_FREQS.length * 2 + 4 + DEFAULT_DIZZY_STAR_FREQS.length);

      plugin.onVisibilityChange?.(false);
      expect(rec.masterGains[rec.masterGains.length - 1]).toBe(0);

      plugin.dispose();
      expect(rec.closed).toBe(1);
    });
  }
});
