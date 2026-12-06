import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createOliveMascotSound,
  OLIVE_BLUP_BASE_FREQ,
  OLIVE_CULTIVAR_PITCHES,
  OLIVE_HARVEST_RATIOS,
} from "./olive-sound";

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

describe("olive-sound", () => {
  it("stays silent on activation and visibility changes until direct user interaction", () => {
    const rec = stubAudio();
    const sound = createOliveMascotSound(true);

    sound.setActive(true);
    sound.setViewportVisible(true);
    expect(rec.contexts).toBe(0);
    expect(rec.bufferSources).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);

    sound.playBodySlosh(1, 0.2);
    expect(rec.contexts).toBe(1);
    expect(rec.convolvers).toBe(1);
    expect(rec.bufferSources).toBe(1);
    expect(rec.oscFreqs).toHaveLength(4); // 2 glass tones + 1 oil blup (fundamental + overtone)

    sound.dispose();
  });

  it("synthesizes a Tuscan cruet pour with glass clink, liquid stream, and rising oil gulps", () => {
    const rec = stubAudio();
    const sound = createOliveMascotSound(true);

    sound.playCruetPour(0.5);
    // 1 liquid stream buffer + 2 glass clink oscillators + 3 gulps x 2 oscillators = 8 oscillators
    expect(rec.bufferSources).toBe(1);
    expect(rec.oscFreqs).toHaveLength(8);
    // Each successive gulp rises in pitch
    expect(rec.oscFreqs[4]!).toBeGreaterThan(rec.oscFreqs[2]!);
    expect(rec.oscFreqs[6]!).toBeGreaterThan(rec.oscFreqs[4]!);

    sound.dispose();
  });

  it("plays distinct pop and swallow sounds for golden oil orbs and plucked olives", () => {
    const rec = stubAudio();
    const sound = createOliveMascotSound(true);

    sound.playOrbPop(0.3);
    expect(rec.bufferSources).toBe(1);
    expect(rec.oscFreqs).toHaveLength(3); // 1 blup (2 osc) + 1 glass shimmer

    rec.bufferSources = 0;
    rec.oscFreqs.length = 0;
    sound.playOrbSwallow(0.3);
    expect(rec.oscFreqs).toHaveLength(2);

    rec.bufferSources = 0;
    rec.oscFreqs.length = 0;
    sound.playOlivePluck(1);
    expect(rec.bufferSources).toBe(2); // stem snap + leaf rustle
    expect(rec.oscFreqs[0]).toBeCloseTo(240 * OLIVE_CULTIVAR_PITCHES[1]!, 4);

    rec.bufferSources = 0;
    rec.oscFreqs.length = 0;
    sound.playOliveSwallow(2, 0.5);
    expect(rec.bufferSources).toBe(1); // splash
    expect(rec.oscFreqs).toHaveLength(3); // submerged blup (2 osc) + belly glass tone

    sound.dispose();
  });

  it("plays a dry olive-leaf rustle on branch shake and a rising harvest overflow arpeggio", () => {
    const rec = stubAudio();
    const sound = createOliveMascotSound(true);

    sound.playBranchRustle();
    expect(rec.bufferSources).toBe(2);
    expect(rec.oscFreqs).toHaveLength(0);

    rec.bufferSources = 0;
    rec.oscFreqs.length = 0;
    sound.playHarvestOverflow();
    // 2 cascade liquid noises
    expect(rec.bufferSources).toBe(2);
    // 4 harvest blups (2 osc each) + 3 sunlit glass chord tones = 11 oscillators
    expect(rec.oscFreqs).toHaveLength(OLIVE_HARVEST_RATIOS.length * 2 + 3);
    expect(rec.oscFreqs[0]).toBeCloseTo(OLIVE_BLUP_BASE_FREQ * OLIVE_HARVEST_RATIOS[0]!, 4);
    expect(rec.oscFreqs[6]).toBeCloseTo(OLIVE_BLUP_BASE_FREQ * OLIVE_HARVEST_RATIOS[3]!, 4);

    sound.dispose();
  });

  it("throttles rapid drag sloshes and overflow drips so Web Audio is never flooded", () => {
    const rec = stubAudio();
    const sound = createOliveMascotSound(true);

    sound.playDragSlosh(18, 0.4, 100);
    sound.playDragSlosh(22, 0.4, 150);
    sound.playDragSlosh(24, 0.4, 200);
    expect(rec.bufferSources).toBe(1);

    sound.playDragSlosh(24, 0.4, 260);
    expect(rec.bufferSources).toBe(2);

    rec.oscFreqs.length = 0;
    sound.playOverflowDrip(300);
    sound.playOverflowDrip(400);
    expect(rec.oscFreqs).toHaveLength(2); // 1 blup (2 osc)
    sound.playOverflowDrip(560);
    expect(rec.oscFreqs).toHaveLength(4);

    sound.dispose();
  });

  it("silences audio when switching themes or scrolling out of the viewport", () => {
    const rec = stubAudio();
    const sound = createOliveMascotSound(true);

    sound.playBodySlosh(1, 0.2);
    rec.bufferSources = 0;
    rec.oscFreqs.length = 0;

    sound.setViewportVisible(false);
    expect(rec.masterGains[rec.masterGains.length - 1]).toBe(0);
    sound.playCruetPour(0.5);
    sound.playOrbPop(0.5);
    expect(rec.bufferSources).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);

    sound.setViewportVisible(true);
    sound.playOrbPop(0.5);
    expect(rec.oscFreqs.length).toBeGreaterThan(0);

    rec.bufferSources = 0;
    rec.oscFreqs.length = 0;
    sound.setActive(false);
    expect(rec.masterGains[rec.masterGains.length - 1]).toBe(0);
    sound.playHarvestOverflow();
    expect(rec.bufferSources).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);

    sound.dispose();
  });

  it("resumes suspended/interrupted contexts safely without unhandled rejections", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const rec = stubAudio("suspended", () => Promise.reject(new DOMException("blocked", "NotAllowedError")));
    const sound = createOliveMascotSound(true);

    expect(() => sound.playBodySlosh(1, 0)).not.toThrow();
    expect(rec.resumed).toBe(1);

    await new Promise<void>((r) => setTimeout(r, 10));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    sound.dispose();
  });

  it("closes the AudioContext on dispose and ignores subsequent calls", () => {
    const rec = stubAudio();
    const sound = createOliveMascotSound(true);

    sound.playOrbPop(0.1);
    expect(rec.contexts).toBe(1);

    sound.dispose();
    expect(rec.closed).toBe(1);

    rec.bufferSources = 0;
    rec.oscFreqs.length = 0;
    sound.playOrbPop(0.1);
    sound.playCruetPour(0.5);
    expect(rec.bufferSources).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);
  });

  it("stays silent without throwing when AudioContext is unavailable or throws", () => {
    vi.stubGlobal("AudioContext", undefined);
    const s1 = createOliveMascotSound(true);
    expect(() => s1.playCruetPour(0.2)).not.toThrow();
    expect(() => s1.playHarvestOverflow()).not.toThrow();
    expect(() => s1.dispose()).not.toThrow();

    vi.stubGlobal(
      "AudioContext",
      class {
        constructor() {
          throw new Error("AudioContext blocked");
        }
      },
    );
    const s2 = createOliveMascotSound(true);
    expect(() => s2.playBodySlosh(1, 0.2)).not.toThrow();
    expect(() => s2.dispose()).not.toThrow();
  });
});
