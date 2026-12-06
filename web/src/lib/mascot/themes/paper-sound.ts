import { createMascotAudioContext } from "../audio";
import type { PaperMarkKind } from "./paper-model";

/**
 * Synthesized Web Audio soundscape for the landing page's 3D Paper mascot:
 * archival fountain-pen foley (wet ink drops, nib scratches on rag paper,
 * heavy crimson wax-seal stamps), poppable inkwell droplets, antique-brass
 * reading glasses push-up & golden lens glint, crisp 3D parchment page turns,
 * and a 7-click Eureka acoustic chime + origami paper-airplane flock.
 *
 * Zero external assets; lazy-initialized on the first user gesture so page load
 * stays silent and autoplay-safe. Passive cues (hover, idle auto page-turn)
 * only fire once the AudioContext is already running.
 */

const MASTER_GAIN = 0.34;
const LOOKAHEAD_S = 0.005;
const DRAG_RUSTLE_COOLDOWN_MS = 95;
const HOVER_COOLDOWN_MS = 280;

/** Warm pentatonic climb across combo clicks 1..6 building toward the 7th-click Eureka finale. */
export const PAPER_COMBO_RATIOS: readonly number[] = [1, 1.122, 1.26, 1.498, 1.682, 2.0];

/** Five distinct archival inkwell pitches (E4 .. D5) for the 5 orbiting ink-reservoir droplets. */
export const PAPER_INK_ORB_FREQS: readonly number[] = [329.63, 392.0, 440.0, 523.25, 587.33];

/** Warm D-major scholarly arpeggio for the 7-click Eureka origami masterpiece. */
const EUREKA_CHORD_FREQS: readonly number[] = [587.33, 739.99, 880.0, 1174.66, 1318.51, 1479.98];

export type PaperPageTurnSource = "bookmark" | "corner" | "auto" | "shake";

interface AudioGraph {
  ctx: AudioContext;
  master: GainNode;
  dryBus: GainNode;
  roomBus: AudioNode;
}

interface ToneOpts {
  type?: OscillatorType;
  gain?: number;
  attack?: number;
  glideTo?: number;
  glideAt?: number;
  toRoom?: boolean;
}

export interface PaperMascotSound {
  setActive(active: boolean): void;
  setViewportVisible(visible: boolean): void;
  playMark(kind: PaperMarkKind, comboStreak: number): void;
  playInkOrbPop(inkIndex: number): void;
  playGlassesGlint(): void;
  playPageTurn(source: PaperPageTurnSource): void;
  playEureka(): void;
  playAirplaneLaunch(): void;
  playDragRustle(speed: number, nowMs: number): void;
  playActivate(): void;
  playNudge(): void;
  playHover(nowMs: number): void;
  dispose(): void;
}

/** Generates a short, warm wooden-study impulse response for subtle acoustic resonance. */
function buildStudyRoomIR(ctx: AudioContext, durationS = 0.72): AudioBuffer {
  const sr = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.ceil(sr * durationS));
  const ir = ctx.createBuffer(2, length, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const attack = Math.min(1, i / (sr * 0.008));
      const decay = Math.pow(1 - t, 3.1);
      lp = lp * 0.76 + (Math.random() * 2 - 1) * 0.24;
      data[i] = lp * attack * decay * 0.45;
    }
  }
  return ir;
}

function tone(
  { ctx, dryBus, roomBus }: AudioGraph,
  freq: number,
  t0: number,
  dur: number,
  { type = "sine", gain = 0.25, attack = 0.004, glideTo, glideAt = 0.8, toRoom = false }: ToneOpts = {},
): void {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (glideTo !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, glideTo), t0 + dur * glideAt);
  }
  env.gain.setValueAtTime(0, t0);
  env.gain.linearRampToValueAtTime(gain, t0 + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(env).connect(toRoom ? roomBus : dryBus);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

/** Filtered noise burst with optional swell and frequency sweep for paper rustles, nib scratches, and whooshes. */
function paperNoise(
  { ctx, dryBus }: AudioGraph,
  t0: number,
  dur: number,
  freqStart: number,
  freqEnd: number,
  q: number,
  gain: number,
  {
    filterType = "bandpass",
    swell = 0,
    decayExp = 2.2,
  }: { filterType?: BiquadFilterType; swell?: number; decayExp?: number } = {},
): void {
  const sampleRate = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.ceil(sampleRate * dur));
  const buf = ctx.createBuffer(1, length, sampleRate);
  const data = buf.getChannelData(0);
  const rise = swell > 0 ? Math.max(1, Math.ceil(sampleRate * swell)) : 0;
  for (let i = 0; i < length; i++) {
    const progress = i / length;
    const env =
      rise > 0
        ? Math.min(1, i / rise) * Math.pow(1 - progress, decayExp)
        : Math.pow(1 - progress, decayExp);
    data[i] = (Math.random() * 2 - 1) * env;
  }
  const src = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const env = ctx.createGain();
  src.buffer = buf;
  filter.type = filterType;
  filter.frequency.setValueAtTime(freqStart, t0);
  if (freqEnd !== freqStart) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(80, freqEnd), t0 + dur);
  }
  filter.Q.setValueAtTime(q, t0);
  env.gain.setValueAtTime(gain, t0);
  src.connect(filter).connect(env).connect(dryBus);
  src.start(t0);
}

/** Crisp antique-brass metallic tap/ring (reading glasses rim, bookmark charm, wax-seal gold ring). */
function brassClink(g: AudioGraph, baseFreq: number, t0: number, gain: number): void {
  tone(g, baseFreq, t0, 0.28, { type: "sine", gain, attack: 0.001, toRoom: true });
  tone(g, baseFreq * 2.28, t0, 0.14, { type: "sine", gain: gain * 0.42, attack: 0.001, toRoom: true });
  paperNoise(g, t0, 0.006, 5200, 3800, 1.2, gain * 0.45, { decayExp: 3.0 });
}

/** Crisp 3D parchment page-peel foley: corner lift rustle, sweeping sheet turn, and soft paper settle. */
function pagePeelFoley(g: AudioGraph, t0: number, intensity = 1): void {
  // 1. Initial corner-lift paper crackle/rustle
  paperNoise(g, t0, 0.11, 2800, 4200, 1.3, 0.22 * intensity, { swell: 0.025, decayExp: 1.8 });
  // 2. Main sweeping parchment arc across the notebook
  paperNoise(g, t0 + 0.07, 0.38, 1650, 720, 0.9, 0.3 * intensity, { swell: 0.12, decayExp: 1.5 });
  // 3. Soft airy tail & flat rag-paper settle pat
  paperNoise(g, t0 + 0.42, 0.14, 980, 460, 0.8, 0.16 * intensity, { swell: 0.02, decayExp: 2.4 });
  tone(g, 118, t0 + 0.44, 0.055, { type: "sine", gain: 0.12 * intensity, attack: 0.003, glideTo: 68, glideAt: 0.7 });
}

/** Single folded origami paper-airplane glide whoosh. */
function airplaneWhoosh(g: AudioGraph, t0: number, pitchScale = 1, gain = 0.22): void {
  paperNoise(g, t0, 0.22, 1100 * pitchScale, 2550 * pitchScale, 1.85, gain, { swell: 0.06, decayExp: 1.7 });
  tone(g, 480 * pitchScale, t0 + 0.015, 0.14, {
    type: "triangle",
    gain: gain * 0.24,
    attack: 0.02,
    glideTo: 820 * pitchScale,
    glideAt: 0.85,
    toRoom: true,
  });
}

export function createPaperMascotSound(initiallyActive = true): PaperMascotSound {
  let graph: AudioGraph | undefined;
  let disposed = false;
  let active = initiallyActive;
  let viewportVisible = true;
  let lastDragRustleMs = -Infinity;
  let lastHoverMs = -Infinity;

  function syncMasterGain(): void {
    if (!graph || graph.ctx.state === "closed") return;
    try {
      const target = active && viewportVisible ? MASTER_GAIN : 0;
      graph.master.gain.setValueAtTime(target, graph.ctx.currentTime);
    } catch {
      // Ignore gain errors on restricted audio contexts.
    }
  }

  function getGraph(allowCreate: boolean): AudioGraph | undefined {
    if (disposed || !active || !viewportVisible) return undefined;
    if (!graph) {
      if (!allowCreate || typeof AudioContext === "undefined") return undefined;
      try {
        const ctx = createMascotAudioContext();
        const master = ctx.createGain();
        master.gain.value = MASTER_GAIN;
        master.connect(ctx.destination);

        const dryBus = ctx.createGain();
        dryBus.gain.value = 0.92;
        dryBus.connect(master);

        let roomBus: AudioNode = dryBus;
        if (typeof ctx.createConvolver === "function") {
          const send = ctx.createGain();
          send.gain.value = 1.0;
          send.connect(dryBus);

          const reverb = ctx.createConvolver();
          reverb.buffer = buildStudyRoomIR(ctx);
          const wet = ctx.createGain();
          wet.gain.value = 0.22;
          send.connect(reverb).connect(wet).connect(master);
          roomBus = send;
        }

        graph = { ctx, master, dryBus, roomBus };
      } catch {
        return undefined;
      }
    }
    const state: string = graph.ctx.state;
    if (state === "closed") return undefined;
    if (state === "suspended" || state === "interrupted") {
      if (!allowCreate) return undefined;
      graph.ctx.resume().catch(() => {});
    }
    return graph;
  }

  function safeRun(allowCreate: boolean, fn: (g: AudioGraph, t0: number) => void): void {
    if (!active || !viewportVisible) return;
    try {
      const g = getGraph(allowCreate);
      if (!g) return;
      fn(g, g.ctx.currentTime + LOOKAHEAD_S);
    } catch {
      // Never break the 3D mascot if Web Audio fails or is blocked.
    }
  }

  const onDocVisibilityChange = () => {
    if (typeof document !== "undefined" && document.hidden) {
      viewportVisible = false;
      syncMasterGain();
    }
  };
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onDocVisibilityChange);
  }

  return {
    setActive(nextActive) {
      active = nextActive;
      syncMasterGain();
    },

    setViewportVisible(visible) {
      viewportVisible = visible;
      syncMasterGain();
    },

    playMark(kind, comboStreak) {
      safeRun(true, (g, t0) => {
        const idx = Math.max(0, Math.min(PAPER_COMBO_RATIOS.length - 1, Math.floor(comboStreak) - 1));
        const r = PAPER_COMBO_RATIOS[idx]!;

        if (kind === "blot") {
          // Grounded in Paper's signature `drop` voice: nib tap, rising wet ink bubble, warm desk thump
          paperNoise(g, t0, 0.016, 1850 * r, 1200 * r, 0.9, 0.34, { decayExp: 2.8 });
          tone(g, 255 * r, t0 + 0.004, 0.095, {
            type: "sine",
            gain: 0.44,
            attack: 0.002,
            glideTo: 700 * r,
            glideAt: 0.46,
            toRoom: true,
          });
          tone(g, 112, t0, 0.055, {
            type: "sine",
            gain: 0.28,
            attack: 0.001,
            glideTo: 64,
            glideAt: 0.65,
          });
          return;
        }

        if (kind === "check") {
          // Two-stroke calligraphic fountain-pen scratch on rag paper + subtle lifted chime
          paperNoise(g, t0, 0.052, 2000, 2900, 1.9, 0.28, { swell: 0.008, decayExp: 1.9 });
          paperNoise(g, t0 + 0.055, 0.078, 2500, 4100, 1.7, 0.32, { swell: 0.012, decayExp: 1.8 });
          tone(g, 440 * r, t0 + 0.06, 0.14, {
            type: "triangle",
            gain: 0.16,
            attack: 0.004,
            glideTo: 554.37 * r,
            glideAt: 0.45,
            toRoom: true,
          });
          return;
        }

        if (kind === "star") {
          // Quick nib flourish + warm marginalia golden sparkle harmonics
          paperNoise(g, t0, 0.045, 2400, 3800, 1.8, 0.22, { swell: 0.008, decayExp: 2.1 });
          tone(g, 880 * r, t0 + 0.01, 0.22, { type: "sine", gain: 0.18, attack: 0.003, toRoom: true });
          tone(g, 1318.51 * r, t0 + 0.042, 0.26, { type: "sine", gain: 0.14, attack: 0.003, toRoom: true });
          return;
        }

        // "wax": Heavy crimson wax-seal stamp thump + suction pop + embossed gold-ring clink
        tone(g, 148, t0, 0.11, {
          type: "sine",
          gain: 0.48,
          attack: 0.002,
          glideTo: 50,
          glideAt: 0.72,
        });
        paperNoise(g, t0, 0.028, 920, 420, 0.9, 0.36, { decayExp: 2.6 });
        tone(g, 290 * r, t0 + 0.045, 0.07, {
          type: "sine",
          gain: 0.22,
          attack: 0.003,
          glideTo: 480 * r,
          glideAt: 0.6,
          toRoom: true,
        });
        brassClink(g, 1980, t0 + 0.012, 0.08);
      });
    },

    playInkOrbPop(inkIndex) {
      safeRun(true, (g, t0) => {
        const len = PAPER_INK_ORB_FREQS.length;
        const idx = ((Math.floor(inkIndex) % len) + len) % len;
        const base = PAPER_INK_ORB_FREQS[idx]!;
        // Juicy glossy ink-reservoir pop + tiny droplet splash
        tone(g, base * 0.72, t0, 0.11, {
          type: "sine",
          gain: 0.36,
          attack: 0.002,
          glideTo: base * 1.95,
          glideAt: 0.48,
          toRoom: true,
        });
        tone(g, base * 2, t0 + 0.025, 0.15, {
          type: "sine",
          gain: 0.12,
          attack: 0.004,
          toRoom: true,
        });
        paperNoise(g, t0, 0.024, 2400, 1100, 1.1, 0.24, { decayExp: 2.6 });
      });
    },

    playGlassesGlint() {
      safeRun(true, (g, t0) => {
        // Antique-brass frame tap + scholarly push-up + sweeping golden lens glint chime
        brassClink(g, 2349.32, t0, 0.14);
        tone(g, 1174.66, t0 + 0.065, 0.26, {
          type: "sine",
          gain: 0.14,
          attack: 0.015,
          glideTo: 1760,
          glideAt: 0.7,
          toRoom: true,
        });
        tone(g, 2349.32, t0 + 0.095, 0.28, {
          type: "sine",
          gain: 0.1,
          attack: 0.015,
          glideTo: 2959.96,
          glideAt: 0.75,
          toRoom: true,
        });
      });
    },

    playPageTurn(source) {
      const allowCreate = source !== "auto";
      safeRun(allowCreate, (g, t0) => {
        if (source === "bookmark") {
          // Silken ribbon pull + tiny golden bookmark charm clink before the page peels
          paperNoise(g, t0, 0.09, 1300, 2100, 1.4, 0.2, { swell: 0.025, decayExp: 1.9 });
          brassClink(g, 2637.02, t0 + 0.035, 0.09);
          pagePeelFoley(g, t0 + 0.055, 1.0);
        } else {
          pagePeelFoley(g, t0, source === "auto" ? 0.72 : 1.0);
        }
      });
    },

    playEureka() {
      safeRun(true, (g, t0) => {
        // 1. Crisp parchment peel clearing the filled page
        pagePeelFoley(g, t0, 0.92);

        // 2. Warm scholarly D-major arpeggio ("Eureka!" inspiration bloom)
        EUREKA_CHORD_FREQS.forEach((f, i) => {
          const noteT = t0 + 0.03 + i * 0.058;
          tone(g, f, noteT, 0.55 - i * 0.03, {
            type: "triangle",
            gain: 0.15 - i * 0.01,
            attack: 0.005,
            toRoom: true,
          });
          tone(g, f * 2, noteT, 0.28, {
            type: "sine",
            gain: 0.055,
            attack: 0.004,
            toRoom: true,
          });
        });

        // 3. Staggered origami paper-airplane flock swooshes (timed with the 6-plane launch wave)
        for (let i = 0; i < 4; i++) {
          airplaneWhoosh(g, t0 + 0.08 + i * 0.085, 0.92 + i * 0.14, 0.17 - i * 0.018);
        }
      });
    },

    playAirplaneLaunch() {
      safeRun(true, (g, t0) => {
        airplaneWhoosh(g, t0, 1.05, 0.24);
        paperNoise(g, t0, 0.018, 2200, 1300, 1.2, 0.16, { decayExp: 2.8 });
      });
    },

    playDragRustle(speed, nowMs) {
      if (nowMs - lastDragRustleMs < DRAG_RUSTLE_COOLDOWN_MS) return;
      lastDragRustleMs = nowMs;
      safeRun(true, (g, t0) => {
        const clamped = Math.max(0, Math.min(1, (speed - 6) / 30));
        const freq = 1350 + clamped * 1450;
        paperNoise(g, t0, 0.042, freq, freq * 0.72, 1.4, 0.09 + clamped * 0.11, {
          swell: 0.01,
          decayExp: 2.0,
        });
      });
    },

    playActivate() {
      safeRun(true, (g, t0) => {
        // Soft sketchbook flip-open rustle + warm 2-note ink & brass welcome
        paperNoise(g, t0, 0.14, 1500, 2600, 1.1, 0.18, { swell: 0.03, decayExp: 1.9 });
        tone(g, 587.33, t0 + 0.04, 0.26, { type: "triangle", gain: 0.13, attack: 0.006, toRoom: true });
        tone(g, 880.0, t0 + 0.105, 0.34, { type: "sine", gain: 0.14, attack: 0.006, toRoom: true });
      });
    },

    playNudge() {
      safeRun(true, (g, t0) => {
        // Light nib double-tap on the sketchbook
        paperNoise(g, t0, 0.012, 2100, 1500, 1.1, 0.2, { decayExp: 2.8 });
        tone(g, 523.25, t0 + 0.005, 0.11, { type: "sine", gain: 0.12, attack: 0.003, toRoom: true });
        tone(g, 659.25, t0 + 0.06, 0.14, { type: "sine", gain: 0.13, attack: 0.003, toRoom: true });
      });
    },

    playHover(nowMs) {
      if (nowMs - lastHoverMs < HOVER_COOLDOWN_MS) return;
      lastHoverMs = nowMs;
      safeRun(false, (g, t0) => {
        // Gentle dry fountain-pen poise whisper over the page
        paperNoise(g, t0, 0.055, 2200, 3100, 1.6, 0.075, { swell: 0.015, decayExp: 2.0 });
      });
    },

    dispose() {
      disposed = true;
      active = false;
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onDocVisibilityChange);
      }
      const current = graph;
      graph = undefined;
      if (current && current.ctx.state !== "closed") {
        current.ctx.close().catch(() => {});
      }
    },
  };
}
