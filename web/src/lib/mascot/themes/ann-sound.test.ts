import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ANN_ANGEL_CHORD_FREQS,
  ANN_BOW_CHIME_FREQS,
  ANN_ORBIT_SPARKLE_FREQS,
  ANN_SPARKLE_BELLS,
  createAnnMascotSound,
} from "./ann-sound";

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

describe("ann-sound", () => {
  it("stays completely silent on passive hover, pet, or delayed angel reveal before a direct interaction unlocks audio", () => {
    const rec = stubAudio();
    const sound = createAnnMascotSound(true);

    sound.playHover(100, "enter");
    sound.playHover(400, "bow");
    sound.playHover(700, "wing");
    sound.playHover(1000, "sparkle", 2);
    sound.playHover(1400, "pet");
    sound.playAngelWingsFinale(false);

    expect(rec.contexts).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);
    expect(rec.bufferSources).toBe(0);

    // Direct mascot interaction unlocks audio; subsequent hover & pet cues fire cleanly
    sound.playBowTap(0);
    const oscsAfterBow = rec.oscFreqs.length;
    const buffersAfterBow = rec.bufferSources;

    sound.playHover(1800, "sparkle", 1);
    expect(rec.oscFreqs.length).toBeGreaterThan(oscsAfterBow);

    sound.playHover(2200, "wing");
    expect(rec.bufferSources).toBeGreaterThan(buffersAfterBow);

    const oscsBeforePet = rec.oscFreqs.length;
    sound.playHover(2600, "pet");
    expect(rec.oscFreqs.length).toBeGreaterThan(oscsBeforePet);
    sound.dispose();
  });

  it("pitches bow taps by colorway and orbiting sparkles by star index", () => {
    const rec = stubAudio();
    const sound = createAnnMascotSound(true);

    sound.playBowTap(0);
    expect(rec.convolvers).toBe(1);
    expect(rec.oscFreqs).toContain(ANN_BOW_CHIME_FREQS[0]!);
    expect(rec.bufferSources).toBe(1);

    rec.oscFreqs.length = 0;
    sound.playBowTap(3);
    expect(rec.oscFreqs).toContain(ANN_BOW_CHIME_FREQS[3]!);

    rec.oscFreqs.length = 0;
    sound.playSparkleTap(2);
    expect(rec.oscFreqs).toContain(ANN_ORBIT_SPARKLE_FREQS[2]!);
    sound.dispose();
  });

  it("synthesizes distinct tactile cues for all five makeup tools, Angel Wings finale, and wing flaps", () => {
    const rec = stubAudio();
    const sound = createAnnMascotSound(true);

    // 1. Blush: two soft powder puffs + rosy chimes
    sound.playMakeupStep("blush");
    expect(rec.bufferSources).toBe(2);
    expect(rec.oscFreqs.length).toBeGreaterThanOrEqual(4);

    // 2. Eyeliner: two sleek flick sweeps + rising glides
    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playMakeupStep("eyeliner");
    expect(rec.bufferSources).toBe(2);
    expect(rec.oscFreqs).toHaveLength(2);

    // 3. Lashes: four mascara-bristle combs + two starlight bells
    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playMakeupStep("lashes");
    expect(rec.bufferSources).toBe(4);
    expect(rec.oscFreqs.length).toBeGreaterThanOrEqual(4);

    // 4. Lips: silky glide + glossy kiss-pop + sparkle bells
    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playMakeupStep("lips");
    expect(rec.bufferSources).toBe(2);
    expect(rec.oscFreqs).toContain(420);

    // 5. Highlighter: airy fan sweep + 5-note champagne shimmer
    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playMakeupStep("highlighter");
    expect(rec.bufferSources).toBe(1);
    expect(rec.oscFreqs).toHaveLength(5);

    // Angel Wings Finale: 2-layer petal whoosh + admiring 2-note whistle (5 oscs + 2 breath buffers) + 8-note harp + 5-bell sparkle
    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playAngelWingsFinale(true);
    expect(rec.bufferSources).toBe(4);
    expect(rec.oscFreqs.length).toBe(5 + ANN_ANGEL_CHORD_FREQS.length + ANN_SPARKLE_BELLS.length);
    expect(rec.oscFreqs).toContain(1046.5);
    expect(rec.oscFreqs).toContain(1396.91);
    expect(rec.oscFreqs).toContain(ANN_SPARKLE_BELLS[0]![1]);

    // Wing flap: 2-beat petal whoosh + 4 fairy-bell flutters; right wing pitches slightly higher than left
    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playWingFlap(-1);
    const leftFlapPitch = rec.oscFreqs[0]!;
    expect(rec.bufferSources).toBe(2);

    rec.oscFreqs.length = 0;
    sound.playWingFlap(1);
    const rightFlapPitch = rec.oscFreqs[0]!;
    expect(rightFlapPitch).toBeGreaterThan(leftFlapPitch);
    sound.dispose();
  });

  it("throttles rapid drag sparkles cleanly", () => {
    const rec = stubAudio();
    const sound = createAnnMascotSound(true);

    sound.playDragSparkle(12, false, 100);
    sound.playDragSparkle(18, false, 140);
    sound.playDragSparkle(20, false, 170);
    expect(rec.bufferSources).toBe(1);
    expect(rec.oscFreqs).toHaveLength(1);

    sound.playDragSparkle(24, true, 200);
    expect(rec.bufferSources).toBe(2);
    expect(rec.oscFreqs).toHaveLength(2);
    sound.dispose();
  });

  it("silences audio when scrolled out of viewport or when switching away from Ann", () => {
    const rec = stubAudio();
    const sound = createAnnMascotSound(true);

    sound.playBowTap(1);
    rec.oscFreqs.length = 0;

    sound.setViewportVisible(false);
    expect(rec.masterGainSets[rec.masterGainSets.length - 1]).toBe(0);
    sound.playSparkleTap(0);
    expect(rec.oscFreqs).toHaveLength(0);

    sound.setViewportVisible(true);
    expect(rec.masterGainSets[rec.masterGainSets.length - 1]).toBeGreaterThan(0);
    sound.playSparkleTap(0);
    expect(rec.oscFreqs.length).toBeGreaterThan(0);

    rec.oscFreqs.length = 0;
    sound.setActive(false);
    expect(rec.masterGainSets[rec.masterGainSets.length - 1]).toBe(0);
    sound.playMakeupStep("lips");
    expect(rec.oscFreqs).toHaveLength(0);
    sound.dispose();
  });

  it("resumes suspended/interrupted contexts safely without unhandled rejections", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const rec = stubAudio("suspended", () => Promise.reject(new DOMException("blocked", "NotAllowedError")));
    const sound = createAnnMascotSound(true);

    expect(() => sound.playBowTap(0)).not.toThrow();
    expect(rec.resumed).toBe(1);

    await new Promise<void>((r) => setTimeout(r, 10));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    sound.dispose();
  });

  it("closes AudioContext on dispose and stays silent if AudioContext is unavailable or throws", () => {
    const rec = stubAudio();
    const sound = createAnnMascotSound(true);

    sound.playWingFlap(0);
    expect(rec.contexts).toBe(1);
    sound.dispose();
    expect(rec.closed).toBe(1);

    rec.oscFreqs.length = 0;
    sound.playBowTap(0);
    expect(rec.oscFreqs).toHaveLength(0);

    vi.stubGlobal("AudioContext", undefined);
    const s1 = createAnnMascotSound(true);
    expect(() => s1.playBowTap(0)).not.toThrow();
    expect(() => s1.playAngelWingsFinale(true)).not.toThrow();

    vi.stubGlobal(
      "AudioContext",
      class {
        constructor() {
          throw new Error("AudioContext blocked");
        }
      },
    );
    const s2 = createAnnMascotSound(true);
    expect(() => s2.playMakeupStep("blush")).not.toThrow();
    expect(() => s2.dispose()).not.toThrow();
  });
});
