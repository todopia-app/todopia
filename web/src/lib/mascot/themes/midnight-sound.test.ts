import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMidnightMascotSound,
  MIDNIGHT_CONSTELLATION_FREQS,
  MIDNIGHT_METEOR_BASE_FREQ,
  MIDNIGHT_OWL_FREQS,
  MIDNIGHT_STAR_FREQS,
} from "./midnight-sound";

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

describe("midnight-sound", () => {
  it("climbs the Midnight celesta scale when placing stars and layers a fifth on bonus links", () => {
    const rec = stubAudio();
    const sound = createMidnightMascotSound(true);

    // Star 1 without bonus link: 3 celesta partials + 1 stardust air puff
    sound.playStarPlace(1, false);
    expect(rec.contexts).toBe(1);
    expect(rec.convolvers).toBe(1);
    expect(rec.oscFreqs).toEqual([
      MIDNIGHT_STAR_FREQS[0],
      MIDNIGHT_STAR_FREQS[0]! * 2,
      MIDNIGHT_STAR_FREQS[0]! * 4,
    ]);
    expect(rec.bufferSources).toBe(1);

    // Star 2 with bonus link: adds harmonic fifth shimmer
    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playStarPlace(2, true);
    expect(rec.oscFreqs).toEqual([
      MIDNIGHT_STAR_FREQS[1],
      MIDNIGHT_STAR_FREQS[1]! * 2,
      MIDNIGHT_STAR_FREQS[1]! * 4,
      MIDNIGHT_STAR_FREQS[1]! * 1.5,
    ]);
    expect(rec.bufferSources).toBe(1);

    sound.dispose();
  });

  it("plays the celebratory constellation arpeggio and twin shooting-star shimmers", () => {
    const rec = stubAudio();
    const sound = createMidnightMascotSound(true);

    sound.playConstellationComplete();
    // 6 celesta notes x 3 partials + 2 meteors x 2 shimmer oscillators = 22 oscillators
    expect(rec.oscFreqs).toHaveLength(MIDNIGHT_CONSTELLATION_FREQS.length * 3 + 4);
    expect(rec.oscFreqs[0]).toBe(MIDNIGHT_CONSTELLATION_FREQS[0]);
    expect(rec.oscFreqs).toContain(MIDNIGHT_METEOR_BASE_FREQ);
    // 2 meteor stardust air tails
    expect(rec.bufferSources).toBe(2);
    expect(rec.oscStarts[rec.oscStarts.length - 1]!).toBeGreaterThan(2.7);

    sound.dispose();
  });

  it("plays a two-syllable little owl hoot, wing flutter, and gold meteor shimmer", () => {
    const rec = stubAudio();
    const sound = createMidnightMascotSound(true);

    sound.playOwlHoot();
    // 2 owl syllables x 2 oscillators + 1 meteor x 2 oscillators = 6 oscillators
    expect(rec.oscFreqs).toHaveLength(6);
    expect(rec.oscFreqs[0]).toBe(MIDNIGHT_OWL_FREQS[0]);
    expect(rec.oscFreqs[2]).toBe(MIDNIGHT_OWL_FREQS[2]);
    // 1 wing flutter + 2 owl breath puffs + 1 meteor air tail = 4 buffer sources
    expect(rec.bufferSources).toBe(4);

    sound.dispose();
  });

  it("stays silent on activation and visibility changes until direct mascot interaction", () => {
    const rec = stubAudio();
    const sound = createMidnightMascotSound(true);

    sound.setActive(true);
    sound.setViewportVisible(true);
    expect(rec.contexts).toBe(0);
    expect(rec.bufferSources).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);

    sound.playStarPlace(1);
    expect(rec.contexts).toBe(1);
    expect(rec.oscFreqs.length).toBeGreaterThan(0);

    sound.dispose();
  });

  it("throttles rapid drag swirls and drag-launched meteors so fast spins never flood Web Audio", () => {
    const rec = stubAudio();
    const sound = createMidnightMascotSound(true);

    sound.playDragSwirl(18, 100);
    sound.playDragSwirl(22, 150);
    sound.playDragSwirl(24, 200);
    expect(rec.bufferSources).toBe(1);

    sound.playDragSwirl(24, 240);
    expect(rec.bufferSources).toBe(2);

    rec.bufferSources = 0;
    rec.oscFreqs.length = 0;
    sound.playMeteor(300);
    sound.playMeteor(400);
    expect(rec.bufferSources).toBe(1);
    expect(rec.oscFreqs).toHaveLength(2);
    expect(rec.oscFreqs[0]).toBe(MIDNIGHT_METEOR_BASE_FREQ);

    sound.playMeteor(520);
    expect(rec.bufferSources).toBe(2);
    expect(rec.oscFreqs).toHaveLength(4);

    sound.dispose();
  });

  it("silences audio when switching themes or scrolling out of the viewport", () => {
    const rec = stubAudio();
    const sound = createMidnightMascotSound(true);

    sound.playStarPlace(1);
    rec.bufferSources = 0;
    rec.oscFreqs.length = 0;

    sound.setViewportVisible(false);
    expect(rec.masterGains[rec.masterGains.length - 1]).toBe(0);
    sound.playOwlHoot();
    sound.playStarPlace(2);
    expect(rec.bufferSources).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);

    sound.setViewportVisible(true);
    sound.playOwlHoot();
    expect(rec.oscFreqs.length).toBeGreaterThan(0);

    rec.bufferSources = 0;
    rec.oscFreqs.length = 0;
    sound.setActive(false);
    expect(rec.masterGains[rec.masterGains.length - 1]).toBe(0);
    sound.playConstellationComplete();
    expect(rec.bufferSources).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);

    sound.dispose();
  });

  it("resumes suspended/interrupted contexts safely without unhandled rejections", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const rec = stubAudio("suspended", () => Promise.reject(new DOMException("blocked", "NotAllowedError")));
    const sound = createMidnightMascotSound(true);

    expect(() => sound.playStarPlace(1)).not.toThrow();
    expect(rec.resumed).toBe(1);

    await new Promise<void>((r) => setTimeout(r, 10));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    sound.dispose();
  });

  it("closes the AudioContext on dispose and ignores subsequent calls", () => {
    const rec = stubAudio();
    const sound = createMidnightMascotSound(true);

    sound.playStarPlace(1);
    expect(rec.contexts).toBe(1);

    sound.dispose();
    expect(rec.closed).toBe(1);

    rec.bufferSources = 0;
    rec.oscFreqs.length = 0;
    sound.playStarPlace(1);
    sound.playOwlHoot();
    expect(rec.bufferSources).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);
  });

  it("stays silent without throwing when AudioContext is unavailable or throws", () => {
    vi.stubGlobal("AudioContext", undefined);
    const s1 = createMidnightMascotSound(true);
    expect(() => s1.playStarPlace(1)).not.toThrow();
    expect(() => s1.playConstellationComplete()).not.toThrow();
    expect(() => s1.dispose()).not.toThrow();

    vi.stubGlobal(
      "AudioContext",
      class {
        constructor() {
          throw new Error("AudioContext blocked");
        }
      },
    );
    const s2 = createMidnightMascotSound(true);
    expect(() => s2.playOwlHoot()).not.toThrow();
    expect(() => s2.dispose()).not.toThrow();
  });
});
