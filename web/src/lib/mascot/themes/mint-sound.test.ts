import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMintMascotSound, MINT_GEYSER_CHORD_FREQS, MINT_POP_COMBO_RATIOS } from "./mint-sound";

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

describe("mint-sound", () => {
  it("stays completely silent on passive hover before a direct mascot interaction unlocks audio", () => {
    const rec = stubAudio();
    const sound = createMintMascotSound(true);

    sound.playHover(100, false);
    sound.playHover(400, true);
    expect(rec.contexts).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);
    expect(rec.bufferSources).toBe(0);

    // Direct mascot interaction unlocks audio; subsequent hover cues fire cleanly
    sound.playBubblePop(1, false, 0.5);
    const oscsAfterPop = rec.oscFreqs.length;
    const buffersAfterPop = rec.bufferSources;

    sound.playHover(800, true);
    expect(rec.oscFreqs.length).toBeGreaterThan(oscsAfterPop);

    sound.playHover(1200, false);
    expect(rec.bufferSources).toBeGreaterThan(buffersAfterPop);
    sound.dispose();
  });

  it("climbs pentatonically across bubble pop combos and pitches smaller bubbles higher", () => {
    const rec = stubAudio();
    const sound = createMintMascotSound(true);

    sound.playBubblePop(1, false, 0.5);
    const combo1Pitch = rec.oscFreqs[0]!;
    expect(rec.convolvers).toBe(1);
    expect(rec.bufferSources).toBe(1);

    rec.oscFreqs.length = 0;
    sound.playBubblePop(4, false, 0.5);
    expect(rec.oscFreqs[0]!).toBeCloseTo(combo1Pitch * MINT_POP_COMBO_RATIOS[3]!, 3);

    // Smaller bubble (radiusNorm = 0) pitches higher than larger bubble (radiusNorm = 1)
    rec.oscFreqs.length = 0;
    sound.playBubblePop(1, true, 0);
    const smallPitch = rec.oscFreqs[0]!;

    rec.oscFreqs.length = 0;
    sound.playBubblePop(1, true, 1);
    const largePitch = rec.oscFreqs[0]!;
    expect(smallPitch).toBeGreaterThan(largePitch);
    sound.dispose();
  });

  it("synthesizes distinct voices for mint sprig tap, ice cube tap, crystal body tap, and Mint Geyser", () => {
    const rec = stubAudio();
    const sound = createMintMascotSound(true);

    // Sprig tap: breeze noise + 2 high chimes + 2 dewdrop micro-pops
    sound.playSprigTap();
    expect(rec.oscFreqs).toContain(3135.96);
    expect(rec.bufferSources).toBeGreaterThanOrEqual(3);

    // Ice cube tap: two 3-partial glacial clinks + sub knock + frost shimmer
    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playIceCubeTap();
    expect(rec.oscFreqs.length).toBeGreaterThanOrEqual(7);
    expect(rec.bufferSources).toBeGreaterThanOrEqual(3);

    // Body tap: carbonated bloop + crystal ping + fizz burst + 2 escaping micro-pops
    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playBodyTap(2, 0.4);
    expect(rec.oscFreqs.length).toBeGreaterThanOrEqual(4);
    expect(rec.bufferSources).toBeGreaterThanOrEqual(3);

    // Mint Geyser: cork pop + geyser whoosh + 5 micro-pops + 7-note crystalline arpeggio
    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playMintGeyser();
    expect(rec.oscFreqs.length).toBeGreaterThanOrEqual(1 + 5 + MINT_GEYSER_CHORD_FREQS.length);
    expect(rec.bufferSources).toBeGreaterThanOrEqual(6);
    sound.dispose();
  });

  it("throttles rapid drag fizz swirls and raises pitch with carbonation pressure", () => {
    const rec = stubAudio();
    const sound = createMintMascotSound(true);

    sound.playFizzDrag(14, 0.1, 100);
    sound.playFizzDrag(18, 0.2, 130);
    sound.playFizzDrag(22, 0.3, 160);
    expect(rec.bufferSources).toBe(1);
    const lowPressurePitch = rec.oscFreqs[0]!;

    rec.oscFreqs.length = 0;
    sound.playFizzDrag(24, 0.9, 200);
    expect(rec.bufferSources).toBe(2);
    expect(rec.oscFreqs[0]!).toBeGreaterThan(lowPressurePitch);
    sound.dispose();
  });

  it("silences audio when scrolled out of viewport or when switching away from Mint", () => {
    const rec = stubAudio();
    const sound = createMintMascotSound(true);

    sound.playBubblePop(1, false);
    rec.oscFreqs.length = 0;

    sound.setViewportVisible(false);
    expect(rec.masterGainSets[rec.masterGainSets.length - 1]).toBe(0);
    sound.playBubblePop(2, false);
    expect(rec.oscFreqs).toHaveLength(0);

    sound.setViewportVisible(true);
    expect(rec.masterGainSets[rec.masterGainSets.length - 1]).toBeGreaterThan(0);
    sound.playBubblePop(2, false);
    expect(rec.oscFreqs.length).toBeGreaterThan(0);

    rec.oscFreqs.length = 0;
    sound.setActive(false);
    expect(rec.masterGainSets[rec.masterGainSets.length - 1]).toBe(0);
    sound.playSprigTap();
    expect(rec.oscFreqs).toHaveLength(0);
    sound.dispose();
  });

  it("resumes suspended/interrupted contexts safely without unhandled rejections", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const rec = stubAudio("suspended", () => Promise.reject(new DOMException("blocked", "NotAllowedError")));
    const sound = createMintMascotSound(true);

    expect(() => sound.playBubblePop(1, false)).not.toThrow();
    expect(rec.resumed).toBe(1);

    await new Promise<void>((r) => setTimeout(r, 10));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    sound.dispose();
  });

  it("closes AudioContext on dispose and stays silent if AudioContext is unavailable or throws", () => {
    const rec = stubAudio();
    const sound = createMintMascotSound(true);

    sound.playIceCubeTap();
    expect(rec.contexts).toBe(1);
    sound.dispose();
    expect(rec.closed).toBe(1);

    rec.oscFreqs.length = 0;
    sound.playBubblePop(1, false);
    expect(rec.oscFreqs).toHaveLength(0);

    vi.stubGlobal("AudioContext", undefined);
    const s1 = createMintMascotSound(true);
    expect(() => s1.playBubblePop(1, false)).not.toThrow();
    expect(() => s1.playMintGeyser()).not.toThrow();

    vi.stubGlobal(
      "AudioContext",
      class {
        constructor() {
          throw new Error("AudioContext blocked");
        }
      },
    );
    const s2 = createMintMascotSound(true);
    expect(() => s2.playBodyTap(1, 0.2)).not.toThrow();
    expect(() => s2.dispose()).not.toThrow();
  });
});
