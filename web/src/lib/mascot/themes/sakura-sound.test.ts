import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createSakuraMascotSound,
  SAKURA_CLICK_FREQS,
  SAKURA_FUBUKI_FREQS,
  SAKURA_FURIN_BASE_FREQ,
} from "./sakura-sound";

interface AudioRec {
  contexts: number;
  resumed: number;
  closed: number;
  convolvers: number;
  oscFreqs: number[];
  oscStarts: number[];
  bufferSources: number;
  bufferLengths: number[];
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
    bufferLengths: [],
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
      rec.bufferLengths.push(length);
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

describe("sakura-sound", () => {
  it("climbs the Sakura koto scale across combo clicks and layers resonance + shimmer", () => {
    const rec = stubAudio();
    const sound = createSakuraMascotSound(true);

    // Click 1: petal pop + single koto pluck (no shimmer oscillator yet)
    sound.playBloomClick(1);
    expect(rec.contexts).toBe(1);
    expect(rec.convolvers).toBe(1);
    expect(rec.bufferSources).toBe(2);
    expect(rec.oscFreqs).toHaveLength(0);

    // Click 2: adds octave-below sympathetic koto string
    rec.bufferSources = 0;
    sound.playBloomClick(2);
    expect(rec.bufferSources).toBe(3);

    // Click 3: adds high glass bloom shimmer at 2x the 3rd scale frequency
    rec.bufferSources = 0;
    rec.oscFreqs.length = 0;
    sound.playBloomClick(3);
    expect(rec.bufferSources).toBe(3);
    expect(rec.oscFreqs).toEqual([SAKURA_CLICK_FREQS[2]! * 2]);

    sound.dispose();
  });

  it("rings the glass furin chime with beating shimmer partials and a secondary swing", () => {
    const rec = stubAudio();
    const sound = createSakuraMascotSound(true);

    sound.playFurinChime(1.0);
    // 2 strikes x 3 bell partials = 6 oscillators; 2 clapper tinks + 1 breeze = 3 buffers
    expect(rec.oscFreqs).toHaveLength(6);
    expect(rec.oscFreqs[0]).toBeCloseTo(SAKURA_FURIN_BASE_FREQ, 4);
    expect(rec.oscFreqs[1]).toBeCloseTo(SAKURA_FURIN_BASE_FREQ + 3.4, 4);
    expect(rec.bufferSources).toBe(3);

    sound.dispose();
  });

  it("plays a petal-shower rustle and descending koto flutter on branch shake", () => {
    const rec = stubAudio();
    const sound = createSakuraMascotSound(true);

    sound.playBranchShake();
    // 2 rustle bursts + 3 falling koto plucks = 5 buffer sources
    expect(rec.bufferSources).toBe(5);
    sound.dispose();
  });

  it("plays the celebratory Mankai Sakura Fubuki blizzard arpeggio with twin furin chimes", () => {
    const rec = stubAudio();
    const sound = createSakuraMascotSound(true);

    sound.playSakuraFubuki();
    // 2 wind gusts + 6 koto plucks + 2 clapper tinks = 10 buffer sources
    expect(rec.bufferSources).toBe(2 + SAKURA_FUBUKI_FREQS.length + 2);
    // 2 furin chimes x 3 partials = 6 bell oscillators
    expect(rec.oscFreqs).toHaveLength(6);
    expect(rec.oscStarts[rec.oscStarts.length - 1]!).toBeGreaterThan(2.9);

    sound.dispose();
  });

  it("stays silent on activation until the user presses on the mascot", () => {
    const rec = stubAudio();
    const sound = createSakuraMascotSound(true);

    sound.setActive(true);
    sound.setViewportVisible(true);
    expect(rec.contexts).toBe(0);
    expect(rec.bufferSources).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);

    sound.playBloomClick(1);
    expect(rec.contexts).toBe(1);
    expect(rec.bufferSources).toBe(2);

    sound.dispose();
  });

  it("throttles rapid drag swirls and petal sheds so fast spins never flood Web Audio", () => {
    const rec = stubAudio();
    const sound = createSakuraMascotSound(true);

    sound.playDragSwirl(18, 100);
    sound.playDragSwirl(22, 140);
    sound.playDragSwirl(24, 190);
    expect(rec.bufferSources).toBe(1);

    sound.playDragSwirl(24, 240);
    expect(rec.bufferSources).toBe(2);

    rec.bufferSources = 0;
    sound.playPetalShed(300);
    sound.playPetalShed(380);
    expect(rec.bufferSources).toBe(2); // 1 koto + 1 breeze
    sound.playPetalShed(520);
    expect(rec.bufferSources).toBe(4);

    sound.dispose();
  });

  it("silences audio when switching themes or scrolling out of the viewport", () => {
    const rec = stubAudio();
    const sound = createSakuraMascotSound(true);

    sound.playBloomClick(1);
    rec.bufferSources = 0;
    rec.oscFreqs.length = 0;

    sound.setViewportVisible(false);
    expect(rec.masterGains[rec.masterGains.length - 1]).toBe(0);
    sound.playFurinChime(1);
    sound.playBloomClick(2);
    expect(rec.bufferSources).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);

    sound.setViewportVisible(true);
    sound.playFurinChime(1);
    expect(rec.oscFreqs.length).toBeGreaterThan(0);

    rec.bufferSources = 0;
    rec.oscFreqs.length = 0;
    sound.setActive(false);
    expect(rec.masterGains[rec.masterGains.length - 1]).toBe(0);
    sound.playSakuraFubuki();
    expect(rec.bufferSources).toBe(0);

    sound.dispose();
  });

  it("resumes suspended/interrupted contexts safely without unhandled rejections", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const rec = stubAudio("suspended", () => Promise.reject(new DOMException("blocked", "NotAllowedError")));
    const sound = createSakuraMascotSound(true);

    expect(() => sound.playBloomClick(1)).not.toThrow();
    expect(rec.resumed).toBe(1);

    await new Promise<void>((r) => setTimeout(r, 10));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    sound.dispose();
  });

  it("closes the AudioContext on dispose and ignores subsequent calls", () => {
    const rec = stubAudio();
    const sound = createSakuraMascotSound(true);

    sound.playBloomClick(1);
    expect(rec.contexts).toBe(1);

    sound.dispose();
    expect(rec.closed).toBe(1);

    rec.bufferSources = 0;
    rec.oscFreqs.length = 0;
    sound.playBloomClick(1);
    sound.playFurinChime(1);
    expect(rec.bufferSources).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);
  });

  it("stays silent without throwing when AudioContext is unavailable or throws", () => {
    vi.stubGlobal("AudioContext", undefined);
    const s1 = createSakuraMascotSound(true);
    expect(() => s1.playBloomClick(1)).not.toThrow();
    expect(() => s1.playSakuraFubuki()).not.toThrow();
    expect(() => s1.dispose()).not.toThrow();

    vi.stubGlobal(
      "AudioContext",
      class {
        constructor() {
          throw new Error("AudioContext blocked");
        }
      },
    );
    const s2 = createSakuraMascotSound(true);
    expect(() => s2.playFurinChime(1)).not.toThrow();
    expect(() => s2.dispose()).not.toThrow();
  });
});
