import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createEspressoMascotSound,
  ESPRESSO_BEAN_RATIOS,
  ESPRESSO_LATTE_ART_FREQS,
  ESPRESSO_RUSH_CHORD_FREQS,
  ESPRESSO_SPOON_CLINK_HZ,
} from "./espresso-sound";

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

describe("espresso-sound", () => {
  it("stays completely silent on passive hover or shot splash before a direct mascot interaction unlocks audio", () => {
    const rec = stubAudio();
    const sound = createEspressoMascotSound(true);

    sound.playHover(100, "body");
    sound.playHover(400, "cup");
    sound.playHover(700, "pitcher");
    sound.playHover(1000, "bean");
    sound.playShotSplash(0.5);
    expect(rec.contexts).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);
    expect(rec.bufferSources).toBe(0);

    // Direct mascot interaction unlocks audio; subsequent hover cues & shot splashes fire cleanly
    sound.playBeanCrack(1, 0);
    const oscsAfterCrack = rec.oscFreqs.length;
    const buffersAfterCrack = rec.bufferSources;

    sound.playShotSplash(0.2);
    expect(rec.oscFreqs.length).toBeGreaterThan(oscsAfterCrack);

    const oscsBeforeHover = rec.oscFreqs.length;
    sound.playHover(1400, "cup");
    expect(rec.oscFreqs.length).toBeGreaterThan(oscsBeforeHover);

    sound.playHover(1800, "bean");
    expect(rec.bufferSources).toBeGreaterThan(buffersAfterCrack);
    sound.dispose();
  });

  it("raises roasted bean crack pitch across brew charge levels and creates café room reverb", () => {
    const rec = stubAudio();
    const sound = createEspressoMascotSound(true);

    sound.playBeanCrack(1, 2);
    const charge1Pitch = rec.oscFreqs[0]!;
    expect(rec.convolvers).toBe(1);
    expect(rec.bufferSources).toBe(3);

    rec.oscFreqs.length = 0;
    sound.playBeanCrack(4, 2);
    expect(rec.oscFreqs[0]!).toBeCloseTo(charge1Pitch * ESPRESSO_BEAN_RATIOS[3]!, 3);
    sound.dispose();
  });

  it("synthesizes distinct voices for cup pour, pitcher pour, body stamp, and Double-Shot Barista Rush", () => {
    const rec = stubAudio();
    const sound = createEspressoMascotSound(true);

    // Cup pour: Espresso's signature double spoon clink + steamed-milk stream + latte-art bloom
    sound.playLattePour("cup", 2);
    expect(rec.oscFreqs).toContain(ESPRESSO_SPOON_CLINK_HZ);
    expect(rec.oscFreqs).toContain(ESPRESSO_LATTE_ART_FREQS[2]);
    expect(rec.bufferSources).toBeGreaterThanOrEqual(3);

    // Pitcher pour: resonant brass ping + walnut tap + steamed-milk stream + latte-art bloom
    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playLattePour("pitcher", 4);
    expect(rec.oscFreqs).toContain(880);
    expect(rec.oscFreqs).toContain(ESPRESSO_LATTE_ART_FREQS[4]);
    expect(rec.bufferSources).toBe(1);

    // Body stamp: ceramic thump + foam bloop + microfoam puff + subtle saucer clink
    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playBodyStamp(3, 0.5);
    expect(rec.oscFreqs.length).toBeGreaterThanOrEqual(6);
    expect(rec.bufferSources).toBeGreaterThanOrEqual(2);

    // Double-Shot Barista Rush: steam whoosh + pull thump + double clink + 7-note Dmaj9 arpeggio
    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playBaristaRush();
    expect(rec.oscFreqs).toContain(ESPRESSO_SPOON_CLINK_HZ);
    expect(rec.oscFreqs.length).toBeGreaterThanOrEqual(1 + 6 + ESPRESSO_RUSH_CHORD_FREQS.length);
    expect(rec.bufferSources).toBeGreaterThanOrEqual(3);
    sound.dispose();
  });

  it("throttles rapid drag stir cues and adds roasted-bean rattle on fast flicks", () => {
    const rec = stubAudio();
    const sound = createEspressoMascotSound(true);

    sound.playStirDrag(8, 0.2, 100);
    sound.playStirDrag(10, 0.3, 140);
    sound.playStirDrag(10, 0.3, 180);
    // Slow stir: 1 spoon clink noise + 1 liquid swirl noise = 2 buffer sources
    expect(rec.bufferSources).toBe(2);

    rec.bufferSources = 0;
    sound.playStirDrag(18, 0.8, 220);
    // Fast flick (> 12): adds extra bean rattle noise = 3 buffer sources
    expect(rec.bufferSources).toBe(3);
    sound.dispose();
  });

  it("silences audio when scrolled out of viewport or when switching away from Espresso", () => {
    const rec = stubAudio();
    const sound = createEspressoMascotSound(true);

    sound.playBeanCrack(1, 0);
    rec.oscFreqs.length = 0;

    sound.setViewportVisible(false);
    expect(rec.masterGainSets[rec.masterGainSets.length - 1]).toBe(0);
    sound.playBeanCrack(2, 0);
    expect(rec.oscFreqs).toHaveLength(0);

    sound.setViewportVisible(true);
    expect(rec.masterGainSets[rec.masterGainSets.length - 1]).toBeGreaterThan(0);
    sound.playBeanCrack(2, 0);
    expect(rec.oscFreqs.length).toBeGreaterThan(0);

    rec.oscFreqs.length = 0;
    sound.setActive(false);
    expect(rec.masterGainSets[rec.masterGainSets.length - 1]).toBe(0);
    sound.playLattePour("cup", 0);
    expect(rec.oscFreqs).toHaveLength(0);
    sound.dispose();
  });

  it("resumes suspended/interrupted contexts safely without unhandled rejections", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const rec = stubAudio("suspended", () => Promise.reject(new DOMException("blocked", "NotAllowedError")));
    const sound = createEspressoMascotSound(true);

    expect(() => sound.playBeanCrack(1, 0)).not.toThrow();
    expect(rec.resumed).toBe(1);

    await new Promise<void>((r) => setTimeout(r, 10));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    sound.dispose();
  });

  it("closes AudioContext on dispose and stays silent if AudioContext is unavailable or throws", () => {
    const rec = stubAudio();
    const sound = createEspressoMascotSound(true);

    sound.playLattePour("pitcher", 1);
    expect(rec.contexts).toBe(1);
    sound.dispose();
    expect(rec.closed).toBe(1);

    rec.oscFreqs.length = 0;
    sound.playBeanCrack(1, 0);
    expect(rec.oscFreqs).toHaveLength(0);

    vi.stubGlobal("AudioContext", undefined);
    const s1 = createEspressoMascotSound(true);
    expect(() => s1.playBeanCrack(1, 0)).not.toThrow();
    expect(() => s1.playBaristaRush()).not.toThrow();

    vi.stubGlobal(
      "AudioContext",
      class {
        constructor() {
          throw new Error("AudioContext blocked");
        }
      },
    );
    const s2 = createEspressoMascotSound(true);
    expect(() => s2.playBodyStamp(1, 0.2)).not.toThrow();
    expect(() => s2.dispose()).not.toThrow();
  });
});
