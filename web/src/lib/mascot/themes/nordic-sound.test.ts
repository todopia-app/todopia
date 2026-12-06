import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createNordicMascotSound,
  NORDIC_DETENT_RATIOS,
  NORDIC_RATCHET_OFFSETS_S,
} from "./nordic-sound";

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

describe("nordic-sound", () => {
  it("stays completely silent on passive hover before a direct mascot interaction unlocks audio", () => {
    const rec = stubAudio();
    const sound = createNordicMascotSound(true);

    sound.playHover(100, false);
    sound.playHover(400, true);
    expect(rec.contexts).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);
    expect(rec.bufferSources).toBe(0);

    // Direct mascot interaction unlocks audio; subsequent hover cues fire cleanly
    sound.playCompassTap(1);
    const oscsAfterTap = rec.oscFreqs.length;
    const buffersAfterTap = rec.bufferSources;

    sound.playHover(800, true);
    expect(rec.bufferSources).toBeGreaterThan(buffersAfterTap);

    sound.playHover(1200, false);
    expect(rec.oscFreqs.length).toBeGreaterThan(oscsAfterTap);
    sound.dispose();
  });

  it("plays the decelerating compass ratchet and 2093 Hz True-North ping on compass tap", () => {
    const rec = stubAudio();
    const sound = createNordicMascotSound(true);

    sound.playCompassTap(1);
    expect(rec.convolvers).toBe(1);
    expect(rec.bufferSources).toBe(NORDIC_RATCHET_OFFSETS_S.length);
    expect(rec.oscFreqs).toContain(2093.0);
    sound.dispose();
  });

  it("scales body tap pitch along Scandinavian quartal intervals and synthesizes dizzy spin recalibration", () => {
    const rec = stubAudio();
    const sound = createNordicMascotSound(true);

    sound.playBodyTap(1);
    const tap1Base = rec.oscFreqs[0]!;
    expect(rec.bufferSources).toBe(3);

    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playBodyTap(3);
    expect(rec.oscFreqs[0]!).toBeCloseTo(tap1Base * NORDIC_DETENT_RATIOS[2]!, 3);
    expect(rec.bufferSources).toBe(3);

    // Dizzy spin: spinning-head LFO wobble (8.6 Hz) + 12 compass ticks + air whoosh + 2093 Hz North recovery ping
    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playDizzySpin();
    expect(rec.bufferSources).toBe(13);
    expect(rec.oscFreqs).toContain(587.33);
    expect(rec.oscFreqs).toContain(880.0);
    expect(rec.oscFreqs).toContain(8.6);
    expect(rec.oscFreqs).toContain(2093.0);

    // Stopping dizzy early fades out cleanly without throwing
    expect(() => sound.stopDizzy()).not.toThrow();
    sound.dispose();
  });

  it("throttles rapid bezel drag detents and raises metallic ring pitch with drag speed", () => {
    const rec = stubAudio();
    const sound = createNordicMascotSound(true);

    sound.playBezelDrag(6, 100);
    sound.playBezelDrag(10, 125);
    sound.playBezelDrag(14, 150);
    expect(rec.bufferSources).toBe(1);
    const slowRingFreq = rec.oscFreqs[rec.oscFreqs.length - 1]!;

    rec.oscFreqs.length = 0;
    sound.playBezelDrag(24, 180);
    expect(rec.bufferSources).toBe(2);
    const fastRingFreq = rec.oscFreqs[rec.oscFreqs.length - 1]!;
    expect(fastRingFreq).toBeGreaterThan(slowRingFreq);
    sound.dispose();
  });

  it("silences audio when scrolled out of viewport or when switching away from Nordic", () => {
    const rec = stubAudio();
    const sound = createNordicMascotSound(true);

    sound.playCompassTap(1);
    rec.oscFreqs.length = 0;

    sound.setViewportVisible(false);
    expect(rec.masterGainSets[rec.masterGainSets.length - 1]).toBe(0);
    sound.playBodyTap(1);
    expect(rec.oscFreqs).toHaveLength(0);

    sound.setViewportVisible(true);
    expect(rec.masterGainSets[rec.masterGainSets.length - 1]).toBeGreaterThan(0);
    sound.playBodyTap(1);
    expect(rec.oscFreqs.length).toBeGreaterThan(0);

    rec.oscFreqs.length = 0;
    sound.setActive(false);
    expect(rec.masterGainSets[rec.masterGainSets.length - 1]).toBe(0);
    sound.playDizzySpin();
    expect(rec.oscFreqs).toHaveLength(0);
    sound.dispose();
  });

  it("resumes suspended/interrupted contexts safely without unhandled rejections", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const rec = stubAudio("suspended", () => Promise.reject(new DOMException("blocked", "NotAllowedError")));
    const sound = createNordicMascotSound(true);

    expect(() => sound.playCompassTap(1)).not.toThrow();
    expect(rec.resumed).toBe(1);

    await new Promise<void>((r) => setTimeout(r, 10));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    sound.dispose();
  });

  it("closes AudioContext on dispose and stays silent if AudioContext is unavailable or throws", () => {
    const rec = stubAudio();
    const sound = createNordicMascotSound(true);

    sound.playBodyTap(2);
    expect(rec.contexts).toBe(1);
    sound.dispose();
    expect(rec.closed).toBe(1);

    rec.oscFreqs.length = 0;
    sound.playCompassTap(1);
    expect(rec.oscFreqs).toHaveLength(0);

    vi.stubGlobal("AudioContext", undefined);
    const s1 = createNordicMascotSound(true);
    expect(() => s1.playCompassTap(1)).not.toThrow();
    expect(() => s1.playDizzySpin()).not.toThrow();

    vi.stubGlobal(
      "AudioContext",
      class {
        constructor() {
          throw new Error("AudioContext blocked");
        }
      },
    );
    const s2 = createNordicMascotSound(true);
    expect(() => s2.playBodyTap(1)).not.toThrow();
    expect(() => s2.dispose()).not.toThrow();
  });
});
