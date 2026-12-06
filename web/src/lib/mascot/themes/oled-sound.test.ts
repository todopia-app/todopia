import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createOledMascotSound, OLED_CLICK_FREQS } from "./oled-sound";

interface AudioRec {
  contexts: number;
  resumed: number;
  closed: number;
  masterGains: number[];
  oscFreqs: number[];
  oscStarts: number[];
  oscTypes: string[];
  bufferSources: number;
}

function stubAudio(
  state: "running" | "suspended" | "interrupted" = "running",
  resume: () => Promise<void> = () => Promise.resolve(),
): AudioRec {
  const rec: AudioRec = {
    contexts: 0,
    resumed: 0,
    closed: 0,
    masterGains: [],
    oscFreqs: [],
    oscStarts: [],
    oscTypes: [],
    bufferSources: 0,
  };

  class FakeAudioContext {
    state = state;
    currentTime = 4.2;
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
      return {
        connect: (to: unknown) => to,
        gain: {
          set value(v: number) {
            rec.masterGains.push(v);
          },
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
      };
    }
    createOscillator() {
      const osc = {
        type: "sine",
        connect: (to: unknown) => to,
        start() {},
        stop() {},
        frequency: {
          setValueAtTime: (f: number, t: number) => {
            rec.oscFreqs.push(f);
            rec.oscStarts.push(t);
            rec.oscTypes.push(osc.type);
          },
          exponentialRampToValueAtTime() {},
        },
      };
      return osc;
    }
    createBiquadFilter() {
      return {
        type: "lowpass",
        connect: (to: unknown) => to,
        frequency: { setValueAtTime() {} },
        Q: { setValueAtTime() {} },
      };
    }
    createBuffer(_channels: number, length: number) {
      const data = new Float32Array(length);
      return { getChannelData: () => data };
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

describe("oled-sound", () => {
  it("climbs the pentatonic scale across combo clicks and adds a star-eye harmonic at streak >= 4", () => {
    const rec = stubAudio();
    const sound = createOledMascotSound();

    sound.playClick(1);
    const firstBatchCount = rec.oscFreqs.length;
    expect(firstBatchCount).toBe(2);
    expect(rec.oscFreqs[0]).toBe(OLED_CLICK_FREQS[0]);
    expect(rec.oscFreqs[1]).toBeCloseTo(OLED_CLICK_FREQS[0]! * 2, 5);
    expect(rec.oscStarts[0]).toBeCloseTo(4.205, 6);

    rec.oscFreqs.length = 0;
    sound.playClick(4);
    expect(rec.oscFreqs.length).toBe(3);
    expect(rec.oscFreqs[0]).toBe(OLED_CLICK_FREQS[3]);
    expect(rec.oscFreqs[2]).toBeCloseTo(OLED_CLICK_FREQS[3]! * 3, 5);
  });

  it("keeps passive cues silent before a user gesture unlocks audio", () => {
    const rec = stubAudio();
    const sound = createOledMascotSound();

    sound.playHover(100);
    sound.playScanline();
    sound.playDizzy(100);
    sound.playRebootComplete();

    expect(rec.contexts).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);

    // Once a click unlocks audio, passive cues can play cleanly.
    sound.playClick(1);
    rec.oscFreqs.length = 0;
    sound.playHover(500);
    expect(rec.oscFreqs.length).toBeGreaterThan(0);
  });

  it("plays the multi-phase overclock sequence (glitch stutter, sub drop, mid-beat, reboot ticks)", () => {
    const rec = stubAudio();
    const sound = createOledMascotSound();

    sound.playOverclock();
    // 4 initial blips + 1 sub drop + 3 mid blips + 6 reboot ticks = 14 oscillators
    expect(rec.oscFreqs).toHaveLength(14);
    expect(rec.bufferSources).toBe(1);
    expect(rec.oscStarts[0]).toBeCloseTo(4.205, 6);
    expect(rec.oscStarts[rec.oscStarts.length - 1]).toBeGreaterThan(5.6);
  });

  it("throttles rapid drag ticks so fast spins never flood Web Audio", () => {
    const rec = stubAudio();
    const sound = createOledMascotSound();

    sound.playDragTick(12, 100);
    sound.playDragTick(16, 120);
    sound.playDragTick(18, 150);
    expect(rec.oscFreqs).toHaveLength(1);

    sound.playDragTick(20, 180);
    expect(rec.oscFreqs).toHaveLength(2);
    expect(rec.oscFreqs[1]!).toBeGreaterThan(rec.oscFreqs[0]!);
  });

  it("resumes suspended/interrupted contexts safely without unhandled rejections", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const rec = stubAudio("suspended", () => Promise.reject(new DOMException("blocked", "NotAllowedError")));
    const sound = createOledMascotSound();

    expect(() => sound.playClick(1)).not.toThrow();
    expect(rec.resumed).toBe(1);

    await new Promise<void>((r) => setTimeout(r, 10));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("closes the AudioContext on dispose and ignores subsequent calls", () => {
    const rec = stubAudio();
    const sound = createOledMascotSound();

    sound.playActivate();
    expect(rec.contexts).toBe(1);

    sound.dispose();
    expect(rec.closed).toBe(1);

    rec.oscFreqs.length = 0;
    sound.playClick(1);
    expect(rec.oscFreqs).toHaveLength(0);
  });

  it("stays silent without throwing when AudioContext is unavailable or throws", () => {
    vi.stubGlobal("AudioContext", undefined);
    const s1 = createOledMascotSound();
    expect(() => s1.playClick(1)).not.toThrow();
    expect(() => s1.playOverclock()).not.toThrow();

    vi.stubGlobal(
      "AudioContext",
      class {
        constructor() {
          throw new Error("AudioContext blocked");
        }
      },
    );
    const s2 = createOledMascotSound();
    expect(() => s2.playClick(2)).not.toThrow();
    expect(() => s2.dispose()).not.toThrow();
  });

  it("silences audio when the hero mascot scrolls out of the viewport", () => {
    const rec = stubAudio();
    const sound = createOledMascotSound();

    sound.playClick(1);
    rec.oscFreqs.length = 0;

    sound.setViewportVisible(false);
    sound.playScanline();
    sound.playHover(500);
    expect(rec.oscFreqs).toHaveLength(0);

    sound.setViewportVisible(true);
    sound.playScanline();
    expect(rec.oscFreqs.length).toBeGreaterThan(0);
    sound.dispose();
  });
});
