import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The mascot's sound gate: every theme's AudioContext comes from `createMascotAudioContext`, whose destination is a
// gate gain, so Mascot sounds off (and the app's small, unpressed mascot) silences every theme at once, with no queue
// of sounds bursting out when it opens again.

interface FakeGain {
  gain: { value: number };
  connected: unknown[];
  connect(to: unknown): unknown;
}

class FakeAudioContext {
  state = "running";
  readonly realDestination = { kind: "speakers" };
  get destination(): unknown {
    return this.realDestination;
  }
  createGain(): FakeGain {
    const g: FakeGain = {
      gain: { value: 1 },
      connected: [],
      connect(to) {
        g.connected.push(to);
        return to;
      },
    };
    return g;
  }
}

let audio: typeof import("./audio");

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal(
    "GainNode",
    class {
      constructor(ctx: FakeAudioContext) {
        return ctx.createGain();
      }
    },
  );
  audio = await import("./audio");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("mascot sound gate", () => {
  it("a context's destination is a gate wired to the speakers, open while allowed", () => {
    const ctx = audio.createMascotAudioContext() as unknown as FakeAudioContext;
    const gate = ctx.destination as FakeGain;
    expect(gate.connected).toEqual([ctx.realDestination]);
    expect(gate.gain.value).toBe(1);
    expect(audio.mascotSoundAllowed()).toBe(true);
  });

  it("forbidding closes every context's gate", () => {
    const a = audio.createMascotAudioContext() as unknown as FakeAudioContext;
    const b = audio.createMascotAudioContext() as unknown as FakeAudioContext;
    audio.setMascotSoundAllowed(false);
    expect((a.destination as FakeGain).gain.value).toBe(0);
    expect((b.destination as FakeGain).gain.value).toBe(0);
    expect(audio.mascotSoundAllowed()).toBe(false);
  });

  it("a context made while forbidden starts silent, and allowing opens it", () => {
    audio.setMascotSoundAllowed(false);
    const ctx = audio.createMascotAudioContext() as unknown as FakeAudioContext;
    expect((ctx.destination as FakeGain).gain.value).toBe(0);
    audio.setMascotSoundAllowed(true);
    expect((ctx.destination as FakeGain).gain.value).toBe(1);
  });

  it("a closed context is forgotten", () => {
    const ctx = audio.createMascotAudioContext() as unknown as FakeAudioContext;
    const gate = ctx.destination as FakeGain;
    ctx.state = "closed";
    audio.setMascotSoundAllowed(false);
    expect(gate.gain.value).toBe(1);
  });

  it("every theme's sound module makes its context through the gate", () => {
    const sources = import.meta.glob("./themes/*-sound.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    expect(Object.keys(sources).length).toBeGreaterThanOrEqual(12);
    for (const [file, src] of Object.entries(sources)) {
      expect(src, file).not.toMatch(/new\s+(window\.)?AudioContext\b/);
      expect(src, file).toContain("createMascotAudioContext()");
    }
  });
});
