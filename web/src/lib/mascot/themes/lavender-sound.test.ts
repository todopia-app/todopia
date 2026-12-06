import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createLavenderMascotSound,
  LAVENDER_COMBO_RATIOS,
  LAVENDER_NIRVANA_FREQS,
} from "./lavender-sound";

interface AudioRec {
  contexts: number;
  resumed: number;
  closed: number;
  convolvers: number;
  oscFreqs: number[];
  oscStarts: number[];
  bufferSources: number;
  masterGainSets: number[];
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
    masterGainSets: [],
  };

  let gainNodesCreated = 0;

  class FakeAudioContext {
    state = state;
    currentTime = 5.0;
    sampleRate = 44100;
    destination = {};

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
      const isMaster = gainNodesCreated === 0;
      gainNodesCreated++;
      return {
        connect: (to: unknown) => to,
        gain: {
          value: 1,
          setValueAtTime: (v: number) => {
            if (isMaster) rec.masterGainSets.push(v);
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

describe("lavender-sound", () => {
  it("stays completely silent on passive hover before a direct mascot interaction unlocks audio", () => {
    const rec = stubAudio();
    const sound = createLavenderMascotSound(true);

    sound.playHover(100);
    sound.playHover(500);
    expect(rec.contexts).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);
    expect(rec.bufferSources).toBe(0);

    // Direct mascot interaction unlocks audio; subsequent hover cues fire cleanly
    sound.playBowlStrike(1, "body");
    const oscsAfterStrike = rec.oscFreqs.length;
    const buffersAfterStrike = rec.bufferSources;

    sound.playHover(900);
    expect(rec.oscFreqs.length).toBeGreaterThan(oscsAfterStrike);
    expect(rec.bufferSources).toBeGreaterThan(buffersAfterStrike);
    sound.dispose();
  });

  it("climbs pentatonically across singing-bowl combos with beating pair and rim overtone", () => {
    const rec = stubAudio();
    const sound = createLavenderMascotSound(true);

    sound.playBowlStrike(1, "body");
    expect(rec.convolvers).toBe(1);
    expect(rec.bufferSources).toBe(1);
    // Fundamental C5 (523.25) + beating twin (523.25 * 1.0067) + rim overtone (523.25 * 2.71)
    expect(rec.oscFreqs).toContain(523.25);
    expect(rec.oscFreqs.some((f) => Math.abs(f - 523.25 * 1.0067) < 0.05)).toBe(true);
    expect(rec.oscFreqs.some((f) => Math.abs(f - 523.25 * 2.71) < 0.1)).toBe(true);

    rec.oscFreqs.length = 0;
    sound.playBowlStrike(4, "body");
    expect(rec.oscFreqs.some((f) => Math.abs(f - 523.25 * LAVENDER_COMBO_RATIOS[3]!) < 0.05)).toBe(true);
    sound.dispose();
  });

  it("layers distinct prop accents for candle, butterfly, bouquet, and lush Nirvana crescendo", () => {
    const rec = stubAudio();
    const sound = createLavenderMascotSound(true);

    // Candle tap adds brass cup partials (1760 Hz, 2940 Hz) + flame whoosh noise
    sound.playBowlStrike(1, "candle");
    expect(rec.oscFreqs).toContain(1760.0);
    expect(rec.oscFreqs).toContain(2940.0);
    expect(rec.bufferSources).toBeGreaterThanOrEqual(2);

    // Butterfly tap adds 3 silky wing-flutter noise bursts + gossamer glide
    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playBowlStrike(2, "butterfly");
    expect(rec.oscFreqs).toContain(1567.98);
    expect(rec.bufferSources).toBeGreaterThanOrEqual(4);

    // Bouquet tap adds botanical rustle + two petal sparkles
    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playBowlStrike(3, "bouquet");
    expect(rec.oscFreqs).toContain(2093.0);
    expect(rec.oscFreqs).toContain(2637.02);
    expect(rec.bufferSources).toBeGreaterThanOrEqual(2);

    // Nirvana crescendo: sub-bowl + 6-note Cmaj9 arpeggio with beating twins + incense + butterfly duet
    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playNirvanaChord("body");
    for (const freq of LAVENDER_NIRVANA_FREQS) {
      expect(rec.oscFreqs).toContain(freq);
    }
    expect(rec.bufferSources).toBeGreaterThanOrEqual(5);
    sound.dispose();
  });

  it("throttles rapid drag rim-rub swells and lifts pitch with resonance", () => {
    const rec = stubAudio();
    const sound = createLavenderMascotSound(true);

    sound.playRimRub(12, 0.0, 100);
    sound.playRimRub(14, 0.1, 140);
    sound.playRimRub(18, 0.2, 180);
    expect(rec.bufferSources).toBe(1);
    const lowResPitch = rec.oscFreqs[0]!;

    rec.oscFreqs.length = 0;
    sound.playRimRub(20, 1.0, 220);
    expect(rec.bufferSources).toBe(2);
    expect(rec.oscFreqs[0]!).toBeGreaterThan(lowResPitch);
    sound.dispose();
  });

  it("silences audio when scrolled out of viewport or when switching away from Lavender", () => {
    const rec = stubAudio();
    const sound = createLavenderMascotSound(true);

    sound.playBowlStrike(1, "body");
    rec.oscFreqs.length = 0;

    sound.setViewportVisible(false);
    expect(rec.masterGainSets[rec.masterGainSets.length - 1]).toBe(0);
    sound.playBowlStrike(2, "body");
    expect(rec.oscFreqs).toHaveLength(0);

    sound.setViewportVisible(true);
    expect(rec.masterGainSets[rec.masterGainSets.length - 1]).toBeGreaterThan(0);
    sound.playBowlStrike(2, "body");
    expect(rec.oscFreqs.length).toBeGreaterThan(0);

    rec.oscFreqs.length = 0;
    sound.setActive(false);
    expect(rec.masterGainSets[rec.masterGainSets.length - 1]).toBe(0);
    sound.playNirvanaChord("body");
    expect(rec.oscFreqs).toHaveLength(0);
    sound.dispose();
  });

  it("resumes suspended/interrupted contexts safely without unhandled rejections", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const rec = stubAudio("suspended", () => Promise.reject(new DOMException("blocked", "NotAllowedError")));
    const sound = createLavenderMascotSound(true);

    expect(() => sound.playBowlStrike(1, "body")).not.toThrow();
    expect(rec.resumed).toBe(1);

    await new Promise<void>((r) => setTimeout(r, 10));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    sound.dispose();
  });

  it("closes AudioContext on dispose and stays silent if AudioContext is unavailable or throws", () => {
    const rec = stubAudio();
    const sound = createLavenderMascotSound(true);

    sound.playBowlStrike(1, "candle");
    expect(rec.contexts).toBe(1);
    sound.dispose();
    expect(rec.closed).toBe(1);

    rec.oscFreqs.length = 0;
    sound.playBowlStrike(2, "body");
    expect(rec.oscFreqs).toHaveLength(0);

    vi.stubGlobal("AudioContext", undefined);
    const s1 = createLavenderMascotSound(true);
    expect(() => s1.playBowlStrike(1, "body")).not.toThrow();
    expect(() => s1.playNirvanaChord("body")).not.toThrow();

    vi.stubGlobal(
      "AudioContext",
      class {
        constructor() {
          throw new Error("AudioContext blocked");
        }
      },
    );
    const s2 = createLavenderMascotSound(true);
    expect(() => s2.playRimRub(15, 0.5, 100)).not.toThrow();
    expect(() => s2.dispose()).not.toThrow();
  });
});
