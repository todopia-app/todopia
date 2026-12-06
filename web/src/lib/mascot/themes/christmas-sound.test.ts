import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHRISTMAS_BARS,
  createChristmasMascotSound,
  MELODY_IDLE_FADE_MS,
  MELODY_LEAVE_FADE_MS,
} from "./christmas-sound";

interface AudioRec {
  contexts: number;
  resumed: number;
  closed: number;
  oscFreqs: number[];
  bufferSources: number;
  convolvers: number;
  advanceTime: (sec: number) => void;
}

function stubAudio(
  state: "running" | "suspended" | "interrupted" = "running",
  resume: () => Promise<void> = () => Promise.resolve(),
): AudioRec {
  let nowSec = 3.5;
  const rec: AudioRec = {
    contexts: 0,
    resumed: 0,
    closed: 0,
    oscFreqs: [],
    bufferSources: 0,
    convolvers: 0,
    advanceTime(sec: number) {
      nowSec += sec;
    },
  };

  class FakeAudioContext {
    state = state;
    sampleRate = 44100;
    destination = {};

    get currentTime() {
      return nowSec;
    }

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
      let current = 1;
      return {
        connect: (to: unknown) => to,
        gain: {
          get value() {
            return current;
          },
          set value(v: number) {
            current = v;
          },
          cancelScheduledValues() {},
          setValueAtTime() {},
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
          setValueAtTime: (f: number) => {
            rec.oscFreqs.push(f);
          },
          exponentialRampToValueAtTime() {},
        },
      };
    }
    createBiquadFilter() {
      return {
        type: "lowpass",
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
  vi.useFakeTimers();
  vi.unstubAllGlobals();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("christmas-sound", () => {
  it("stays silent on activation and starts the melody only when the user plays with the mascot", () => {
    const rec = stubAudio();
    const sound = createChristmasMascotSound(true);

    // Merely activating or hovering does not start audio
    sound.setActive(true);
    sound.notifyPointerEnter();
    vi.advanceTimersByTime(1000);
    expect(rec.contexts).toBe(0);
    expect(rec.oscFreqs).toHaveLength(0);

    // Playing (dragging/spinning) wakes the festive waltz with room reverb
    sound.notifyPlay();
    expect(rec.contexts).toBe(1);
    expect(rec.convolvers).toBe(1);
    expect(rec.oscFreqs.length).toBeGreaterThanOrEqual(CHRISTMAS_BARS[0]!.events.length * 3);

    // Next bar schedules smoothly
    const countAfterPickup = rec.oscFreqs.length;
    rec.advanceTime(0.5);
    vi.advanceTimersByTime(150);
    expect(rec.oscFreqs.length).toBeGreaterThan(countAfterPickup);
    sound.dispose();
  });

  it("fades out gently after the pointer leaves or after prolonged inactivity", () => {
    const rec = stubAudio();
    const sound = createChristmasMascotSound(true);

    sound.notifyPlay();
    sound.notifyPointerLeave();

    // After MELODY_LEAVE_FADE_MS, the scheduler stops and no more bars are scheduled
    vi.advanceTimersByTime(MELODY_LEAVE_FADE_MS + 100);
    const countAfterLeave = rec.oscFreqs.length;
    rec.advanceTime(3.0);
    vi.advanceTimersByTime(500);
    expect(rec.oscFreqs.length).toBe(countAfterLeave);

    // Playing again resumes the melody; prolonged inactivity also fades it out
    sound.playThrow();
    expect(rec.oscFreqs.length).toBeGreaterThan(countAfterLeave);
    vi.advanceTimersByTime(MELODY_IDLE_FADE_MS + 100);
    const countAfterIdle = rec.oscFreqs.length;
    rec.advanceTime(3.0);
    vi.advanceTimersByTime(500);
    expect(rec.oscFreqs.length).toBe(countAfterIdle);
    sound.dispose();
  });

  it("layers snowball throw and impact SFX without interrupting the melody", () => {
    const rec = stubAudio();
    const sound = createChristmasMascotSound(true);

    sound.playThrow();
    const oscBeforeImpact = rec.oscFreqs.length;
    const buffersAfterThrow = rec.bufferSources;

    sound.playSnowballImpact();
    expect(rec.bufferSources).toBe(buffersAfterThrow + 1);
    expect(rec.oscFreqs.length).toBe(oscBeforeImpact + 1);
    expect(rec.oscFreqs[rec.oscFreqs.length - 1]).toBe(165);

    // Next bar still schedules cleanly after snowball hits
    const beforeNextBar = rec.oscFreqs.length;
    rec.advanceTime(0.6);
    vi.advanceTimersByTime(150);
    expect(rec.oscFreqs.length).toBeGreaterThan(beforeNextBar);
    sound.dispose();
  });

  it("stops the melody immediately when switching away from the Christmas theme or scrolling out of viewport", () => {
    const rec = stubAudio();
    const sound = createChristmasMascotSound(true);

    sound.notifyPlay();
    sound.setViewportVisible(false);
    const countAfterScrollOut = rec.oscFreqs.length;
    rec.advanceTime(3.0);
    vi.advanceTimersByTime(500);
    expect(rec.oscFreqs.length).toBe(countAfterScrollOut);

    // Coming back into viewport does not auto-restart until user plays again
    sound.setViewportVisible(true);
    rec.advanceTime(2.0);
    vi.advanceTimersByTime(500);
    expect(rec.oscFreqs.length).toBe(countAfterScrollOut);

    // Playing again resumes, and switching theme stops it
    sound.notifyPlay();
    expect(rec.oscFreqs.length).toBeGreaterThan(countAfterScrollOut);
    sound.setActive(false);
    const countAfterSwitch = rec.oscFreqs.length;
    rec.advanceTime(3.0);
    vi.advanceTimersByTime(500);
    expect(rec.oscFreqs.length).toBe(countAfterSwitch);
    sound.dispose();
  });

  it("resumes suspended/interrupted contexts safely without unhandled rejections", async () => {
    vi.useRealTimers();
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const rec = stubAudio("suspended", () => Promise.reject(new DOMException("blocked", "NotAllowedError")));
    const sound = createChristmasMascotSound(true);

    expect(() => sound.playThrow()).not.toThrow();
    expect(rec.resumed).toBe(1);

    await new Promise<void>((r) => setTimeout(r, 10));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    sound.dispose();
  });

  it("closes the AudioContext and clears timers on dispose", () => {
    const rec = stubAudio();
    const sound = createChristmasMascotSound(true);

    sound.notifyPlay();
    expect(rec.contexts).toBe(1);

    sound.dispose();
    expect(rec.closed).toBe(1);

    rec.oscFreqs.length = 0;
    rec.advanceTime(3.0);
    vi.advanceTimersByTime(500);
    sound.playThrow();
    sound.playSnowballImpact();
    expect(rec.oscFreqs).toHaveLength(0);
  });

  it("stays silent without throwing when AudioContext is unavailable or throws", () => {
    vi.stubGlobal("AudioContext", undefined);
    const s1 = createChristmasMascotSound(true);
    expect(() => s1.notifyPlay()).not.toThrow();
    expect(() => s1.playThrow()).not.toThrow();
    expect(() => s1.playSnowballImpact()).not.toThrow();

    vi.stubGlobal(
      "AudioContext",
      class {
        constructor() {
          throw new Error("AudioContext blocked");
        }
      },
    );
    const s2 = createChristmasMascotSound(true);
    expect(() => s2.playThrow()).not.toThrow();
    expect(() => s2.dispose()).not.toThrow();
  });

  describe("music permission (the app's small mascot keeps only the short sounds)", () => {
    it("forbidden: a play starts no melody, short sounds still play", () => {
      const rec = stubAudio();
      const sound = createChristmasMascotSound(true);
      sound.setMusicAllowed(false);
      sound.notifyPlay();
      sound.playSnowballImpact();
      vi.advanceTimersByTime(1000);
      expect(rec.oscFreqs).toEqual([165]);
    });

    it("allowed again: the melody starts at once, without another play", () => {
      const rec = stubAudio();
      const sound = createChristmasMascotSound(true);
      sound.setMusicAllowed(false);
      sound.notifyPlay();
      expect(rec.oscFreqs).toHaveLength(0);
      sound.setMusicAllowed(true);
      expect(rec.oscFreqs.length).toBeGreaterThanOrEqual(CHRISTMAS_BARS[0]!.events.length * 3);
    });

    it("allowing while allowed retries a suspended context (a user gesture may now resume it)", () => {
      const rec = stubAudio("suspended");
      const sound = createChristmasMascotSound(true);
      sound.setMusicAllowed(false);
      sound.setMusicAllowed(true);
      const resumed = rec.resumed;
      sound.setMusicAllowed(true);
      expect(rec.resumed).toBe(resumed + 1);
    });

    it("forbidding stops a playing melody: no new bars are scheduled", () => {
      const rec = stubAudio();
      const sound = createChristmasMascotSound(true);
      sound.notifyPlay();
      vi.advanceTimersByTime(150);
      sound.setMusicAllowed(false);
      const count = rec.oscFreqs.length;
      vi.advanceTimersByTime(2000);
      expect(rec.oscFreqs.length).toBe(count);
    });
  });
});
