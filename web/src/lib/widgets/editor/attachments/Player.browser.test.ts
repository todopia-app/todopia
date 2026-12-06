import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import "../../../ui/tokens.css";
import { wavUrl } from "../../../../../test/wav";
import "./attachments.css";
import { Player, type PlayerOptions } from "./player";
import { pickRecorderMime } from "./recorder";

// The voice player (M5d spec §8.2, A25): play / pause, a click on the waveform seeks, the speed cycles
// 1× → 1.5× → 2× → 1×, the time label, the stored waveform before any audio loads. Chromium and WebKit
// (the formats a browser records are the ones it plays back). The audio elements are real (they load
// the WAV, seek, fail on bad data) but `play` / `pause` only flip `paused` and fire their events, and
// a test drives the playhead with `timeupdate`: headless WebKit does not reliably advance real
// playback, and a page left playing there can stall the next test's clicks (final review I3).

const NOTE = wavUrl(4);
const made: HTMLAudioElement[] = [];
const players: Player[] = [];
const host = document.createElement("div");

beforeEach(() => {
  const Real = window.Audio;
  vi.stubGlobal(
    "Audio",
    class extends Real {
      constructor() {
        super();
        made.push(this);
        let paused = true;
        Object.defineProperty(this, "paused", { configurable: true, get: () => paused });
        this.play = () => {
          if (paused) {
            paused = false;
            this.dispatchEvent(new Event("play"));
          }
          return Promise.resolve();
        };
        this.pause = () => {
          if (!paused) {
            paused = true;
            this.dispatchEvent(new Event("pause"));
          }
        };
      }
    },
  );
  host.style.cssText = "width: 400px; padding: 8px";
  document.body.append(host);
});

afterEach(() => {
  for (const p of players.splice(0)) p.destroy();
  made.length = 0;
  host.replaceChildren();
  host.remove();
  vi.unstubAllGlobals();
});

function mount(over: Partial<PlayerOptions> = {}) {
  const failed = vi.fn();
  const source = vi.fn(async () => NOTE as string | undefined);
  const p = new Player({ label: "Voice note, 4 seconds", durationMs: 4000, source, failed, ...over });
  players.push(p);
  host.append(p.dom);
  const q = <T extends HTMLElement>(sel: string) => host.querySelector<T>(sel)!;
  return { p, source, failed, play: () => q<HTMLButtonElement>(".att-play"), wave: () => q(".att-wave"), time: () => q(".att-time"), speed: () => q<HTMLButtonElement>(".att-speed") };
}

describe("the player", () => {
  it("is named 'Voice note, 4 seconds', shows the length and draws the stored waveform before any audio loads", () => {
    const peaks = Uint8Array.from({ length: 48 }, (_, i) => (i === 10 ? 255 : 40));
    const m = mount({ waveform: peaks });
    expect(m.play().getAttribute("aria-label")).toBe("Voice note, 4 seconds");
    expect(m.time().textContent).toBe("0:04");
    const bars = [...host.querySelectorAll<HTMLElement>(".att-bar-i")];
    expect(bars).toHaveLength(48);
    expect(bars[10]!.style.height).toBe("100%");
    expect(parseFloat(bars[0]!.style.height)).toBeLessThan(30);
    // Nothing asked for the audio yet.
    expect(m.source).not.toHaveBeenCalled();
    expect(made).toHaveLength(0);
  });

  it("plays and pauses", async () => {
    const m = mount();
    await userEvent.click(m.play());
    await expect.poll(() => m.play().getAttribute("aria-pressed")).toBe("true");
    expect(m.source).toHaveBeenCalledOnce();
    expect(made[0]!.paused).toBe(false);
    // The playhead as the element reports it, driven by the test.
    Object.defineProperty(made[0]!, "currentTime", { configurable: true, writable: true, value: 1 });
    made[0]!.dispatchEvent(new Event("timeupdate"));
    expect(m.time().textContent).toBe("0:01");
    expect(m.wave().getAttribute("aria-valuenow")).toBe("1");
    expect(host.querySelectorAll(".att-bar-i.att-played")).toHaveLength(12); // a quarter of 48
    await userEvent.click(m.play());
    await expect.poll(() => m.play().getAttribute("aria-pressed")).toBe("false");
    expect(made[0]!.paused).toBe(true);
    // Resuming does not ask for the source again.
    await userEvent.click(m.play());
    await expect.poll(() => m.play().getAttribute("aria-pressed")).toBe("true");
    expect(m.source).toHaveBeenCalledOnce();
  });

  it("a click on the waveform seeks there (the row's length is the length) and lights the bars up to it", async () => {
    const m = mount();
    const r = m.wave().getBoundingClientRect();
    await userEvent.click(m.wave(), { position: { x: r.width / 2, y: r.height / 2 } });
    await expect.poll(() => made[0]?.currentTime).toBeCloseTo(2, 0);
    expect(m.wave().getAttribute("aria-valuenow")).toBe("2");
    expect(m.time().textContent).toBe("0:02");
    const lit = host.querySelectorAll(".att-bar-i.att-played").length;
    expect(lit).toBeGreaterThanOrEqual(23);
    expect(lit).toBeLessThanOrEqual(25);
    // A seek does not start the note.
    expect(m.play().getAttribute("aria-pressed")).toBe("false");
  });

  it("the speed cycles 1× → 1.5× → 2× → 1× and applies to the audio", async () => {
    const m = mount();
    expect(m.speed().textContent).toBe("1×");
    await userEvent.click(m.play());
    await expect.poll(() => made.length).toBe(1);
    const seen: string[] = [];
    for (let i = 0; i < 3; i++) {
      await userEvent.click(m.speed());
      seen.push(m.speed().textContent!);
      expect(m.speed().getAttribute("aria-label")).toBe(`Playback speed ${m.speed().textContent}`);
    }
    expect(seen).toEqual(["1.5×", "2×", "1×"]);
    await userEvent.click(m.speed());
    expect(made[0]!.playbackRate).toBe(1.5);
  });

  it("without a source (still uploading) nothing plays and no audio is made", async () => {
    const m = mount({ source: vi.fn(async () => undefined) });
    await userEvent.click(m.play());
    await expect.poll(() => (m.p as unknown as { loading?: unknown }).loading).toBeUndefined();
    expect(m.play().getAttribute("aria-pressed")).toBe("false");
    expect(made).toHaveLength(0);
  });

  it("an audio that cannot be loaded says so and can be tried again", async () => {
    const m = mount({ source: vi.fn(async () => "data:audio/wav;base64,AAAA") });
    await userEvent.click(m.play());
    await expect.poll(() => m.failed.mock.calls.length).toBe(1);
    expect(m.play().getAttribute("aria-pressed")).toBe("false");
  });

  it("set() redraws the name, the length and the bars when the row changes", () => {
    const m = mount();
    m.p.set({ label: "Voice note, 12 seconds", durationMs: 12_000, source: m.source, failed: m.failed, waveform: new Uint8Array(48).fill(200) });
    expect(m.play().getAttribute("aria-label")).toBe("Voice note, 12 seconds");
    expect(m.time().textContent).toBe("0:12");
    expect(host.querySelector<HTMLElement>(".att-bar-i")!.style.height).toBe("78%");
  });

  it("plays what it records: every type the recorder is given that the browser can record, its audio element can play", () => {
    if (typeof MediaRecorder === "undefined") return;
    const type = pickRecorderMime((m) => MediaRecorder.isTypeSupported(m));
    if (type === null) return;
    expect(new Audio().canPlayType(type)).not.toBe("");
  });
});
