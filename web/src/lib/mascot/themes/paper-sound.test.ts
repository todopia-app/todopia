import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPaperMascotSound, PAPER_COMBO_RATIOS, PAPER_INK_ORB_FREQS } from "./paper-sound";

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

describe("paper-sound", () => {
  it("keeps passive cues silent before a user gesture unlocks audio", () => {
    const rec = stubAudio();
    const sound = createPaperMascotSound(true);

    sound.playHover(100);
    sound.playPageTurn("auto");
    expect(rec.contexts).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);
    expect(rec.bufferSources).toBe(0);

    // Once a user click unlocks audio, passive cues fire cleanly
    sound.playMark("blot", 1);
    const buffersAfterMark = rec.bufferSources;
    sound.playHover(500);
    expect(rec.bufferSources).toBeGreaterThan(buffersAfterMark);

    const buffersAfterHover = rec.bufferSources;
    sound.playPageTurn("auto");
    expect(rec.bufferSources).toBeGreaterThan(buffersAfterHover);
    sound.dispose();
  });

  it("synthesizes distinct archival mark voices and climbs pentatonically across combo clicks", () => {
    const rec = stubAudio();
    const sound = createPaperMascotSound(true);

    sound.playMark("blot", 1);
    const blot1Pitch = rec.oscFreqs[0]!;
    expect(rec.convolvers).toBe(1);
    expect(rec.bufferSources).toBeGreaterThan(0);

    rec.oscFreqs.length = 0;
    sound.playMark("blot", 4);
    expect(rec.oscFreqs[0]!).toBeCloseTo(blot1Pitch * PAPER_COMBO_RATIOS[3]!, 3);

    // Checkmark uses two calligraphic scratch noise bursts + tone
    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playMark("check", 2);
    expect(rec.bufferSources).toBe(2);
    expect(rec.oscFreqs).toHaveLength(1);

    // Star uses scratch + two harmonic sparkle tones
    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playMark("star", 3);
    expect(rec.bufferSources).toBe(1);
    expect(rec.oscFreqs).toHaveLength(2);

    // Wax seal uses deep thump + suction pop + brass ring clink
    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playMark("wax", 2);
    expect(rec.oscFreqs.length).toBeGreaterThanOrEqual(4);
    expect(rec.bufferSources).toBeGreaterThanOrEqual(2);
    sound.dispose();
  });

  it("pitches each of the 5 orbiting ink-reservoir droplets distinctly", () => {
    const rec = stubAudio();
    const sound = createPaperMascotSound(true);

    const firstPitches: number[] = [];
    for (let i = 0; i < PAPER_INK_ORB_FREQS.length; i++) {
      rec.oscFreqs.length = 0;
      sound.playInkOrbPop(i);
      firstPitches.push(rec.oscFreqs[0]!);
    }
    for (let i = 1; i < firstPitches.length; i++) {
      expect(firstPitches[i]!).toBeGreaterThan(firstPitches[i - 1]!);
    }
    sound.dispose();
  });

  it("plays glasses glint, bookmark/corner page turn, airplane launch, and Eureka finale", () => {
    const rec = stubAudio();
    const sound = createPaperMascotSound(true);

    sound.playGlassesGlint();
    expect(rec.oscFreqs.length).toBeGreaterThanOrEqual(4);

    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playPageTurn("bookmark");
    const bookmarkBuffers = rec.bufferSources;
    const bookmarkOscs = rec.oscFreqs.length;

    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playPageTurn("corner");
    // Bookmark adds ribbon pull + brass charm on top of the parchment peel
    expect(bookmarkBuffers).toBeGreaterThan(rec.bufferSources);
    expect(bookmarkOscs).toBeGreaterThan(rec.oscFreqs.length);

    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playAirplaneLaunch();
    expect(rec.bufferSources).toBe(2);
    expect(rec.oscFreqs).toHaveLength(1);

    rec.oscFreqs.length = 0;
    rec.bufferSources = 0;
    sound.playEureka();
    // 6-note arpeggio (2 oscs each) + page peel settle + 4 staggered airplane glides
    expect(rec.oscFreqs.length).toBeGreaterThanOrEqual(16);
    expect(rec.bufferSources).toBeGreaterThanOrEqual(7);
    sound.dispose();
  });

  it("throttles rapid drag rustles so fast spins never flood Web Audio", () => {
    const rec = stubAudio();
    const sound = createPaperMascotSound(true);

    sound.playDragRustle(14, 100);
    sound.playDragRustle(18, 130);
    sound.playDragRustle(20, 170);
    expect(rec.bufferSources).toBe(1);

    sound.playDragRustle(24, 210);
    expect(rec.bufferSources).toBe(2);
    sound.dispose();
  });

  it("silences audio when scrolled out of viewport or when switching away from Paper", () => {
    const rec = stubAudio();
    const sound = createPaperMascotSound(true);

    sound.playMark("blot", 1);
    rec.oscFreqs.length = 0;

    sound.setViewportVisible(false);
    expect(rec.masterGainSets[rec.masterGainSets.length - 1]).toBe(0);
    sound.playMark("blot", 2);
    expect(rec.oscFreqs).toHaveLength(0);

    sound.setViewportVisible(true);
    expect(rec.masterGainSets[rec.masterGainSets.length - 1]).toBeGreaterThan(0);
    sound.playMark("blot", 2);
    expect(rec.oscFreqs.length).toBeGreaterThan(0);

    rec.oscFreqs.length = 0;
    sound.setActive(false);
    expect(rec.masterGainSets[rec.masterGainSets.length - 1]).toBe(0);
    sound.playMark("blot", 3);
    expect(rec.oscFreqs).toHaveLength(0);
    sound.dispose();
  });

  it("resumes suspended/interrupted contexts safely without unhandled rejections", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const rec = stubAudio("suspended", () => Promise.reject(new DOMException("blocked", "NotAllowedError")));
    const sound = createPaperMascotSound(true);

    expect(() => sound.playMark("blot", 1)).not.toThrow();
    expect(rec.resumed).toBe(1);

    await new Promise<void>((r) => setTimeout(r, 10));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    sound.dispose();
  });

  it("closes AudioContext on dispose and stays silent if AudioContext is unavailable or throws", () => {
    const rec = stubAudio();
    const sound = createPaperMascotSound(true);

    sound.playActivate();
    expect(rec.contexts).toBe(1);
    sound.dispose();
    expect(rec.closed).toBe(1);

    rec.oscFreqs.length = 0;
    sound.playMark("blot", 1);
    expect(rec.oscFreqs).toHaveLength(0);

    vi.stubGlobal("AudioContext", undefined);
    const s1 = createPaperMascotSound(true);
    expect(() => s1.playMark("blot", 1)).not.toThrow();
    expect(() => s1.playEureka()).not.toThrow();

    vi.stubGlobal(
      "AudioContext",
      class {
        constructor() {
          throw new Error("AudioContext blocked");
        }
      },
    );
    const s2 = createPaperMascotSound(true);
    expect(() => s2.playNudge()).not.toThrow();
    expect(() => s2.dispose()).not.toThrow();
  });
});
