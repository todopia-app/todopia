/**
 * Synthesized Web Audio soundscape for the landing page's 3D Ann mascot:
 * couture satin-ribbon bow snaps with colorway-pitched pearl chimes, diamond
 * orbiting-starburst bells (grounded in Ann's `sparkle` voice in `lib/ui/sound.ts`),
 * five distinct ASMR-glam cosmetic tool cues (velvety kabuki blush brush,
 * precision cat-eye eyeliner flick, fluttering mascara wand, glossy kiss-pop
 * lipstick, and shimmering highlighter fan sweep), a radiant Victoria's Secret
 * white-petal Angel Wings unfurl fanfare, soft 2-beat floral wing flaps, and
 * fairy-dust drag swirls.
 *
 * Zero external assets; lazy-initialized on the first direct user interaction
 * with the mascot so page load, theme switches, and idle animations stay
 * completely silent and autoplay-safe. Passive hover and petting cues only fire
 * once the AudioContext is already running.
 */

import { createMascotAudioContext } from "../audio";
import type { MakeupStep } from "./ann-model";

const MASTER_GAIN = 0.28;
const LOOKAHEAD_S = 0.005;
const DRAG_SPARKLE_COOLDOWN_MS = 85;
const HOVER_COOLDOWN_MS = 220;
const PET_COOLDOWN_MS = 280;

/** Ann's signature `sparkle` voice (`lib/ui/sound.ts`): five tiny high diamond bells. */
export const ANN_SPARKLE_BELLS: ReadonlyArray<readonly [delayS: number, freqHz: number]> = [
  [0, 2793.83],
  [0.035, 3520.0],
  [0.07, 3135.96],
  [0.11, 4186.01],
  [0.16, 3729.31],
];

/** Five couture satin-bow colorway pitches (F major pentatonic: F6, G6, A6, C7, D7). */
export const ANN_BOW_CHIME_FREQS: readonly number[] = [
  1396.91, 1567.98, 1760.0, 2093.0, 2349.32,
];

/** Four orbiting diamond-starbell pitches (C7, E7, F7, A7). */
export const ANN_ORBIT_SPARKLE_FREQS: readonly number[] = [
  2093.0, 2637.02, 2793.83, 3520.0,
];

/** Radiant F-major-9th angelic harp/celesta arpeggio for the white-petal Angel Wings reveal. */
export const ANN_ANGEL_CHORD_FREQS: readonly number[] = [
  698.46, 880.0, 1046.5, 1318.51, 1567.98, 2093.0, 2793.83, 3520.0,
];

export type AnnHoverKind = "enter" | "bow" | "wing" | "sparkle" | "pet";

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

interface NoiseOpts {
  filterType?: BiquadFilterType;
  swell?: number;
  decayExp?: number;
  toRoom?: boolean;
}

export interface AnnMascotSound {
  setActive(active: boolean): void;
  setViewportVisible(visible: boolean): void;
  playBowTap(styleIndex: number): void;
  playSparkleTap(sparkleIndex: number): void;
  playMakeupStep(step: MakeupStep): void;
  playAngelWingsFinale(allowCreate?: boolean): void;
  playWingFlap(side: -1 | 0 | 1): void;
  playDragSparkle(speed: number, angelUnlocked: boolean, nowMs: number): void;
  playHover(nowMs: number, kind: AnnHoverKind, index?: number): void;
  dispose(): void;
}

/** Generates a warm, silky pearl-hall impulse response for Ann's diamond chimes and petal whooshes. */
function buildAnnRoomIR(ctx: AudioContext, durationS = 0.64): AudioBuffer {
  const sr = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.ceil(sr * durationS));
  const ir = ctx.createBuffer(2, length, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const attack = Math.min(1, i / (sr * 0.006));
      const decay = Math.pow(1 - t, 3.1);
      const white = Math.random() * 2 - 1;
      // Softly air-kissed, silky shimmer tail (less harsh than raw white noise)
      lp += 0.58 * (white - lp);
      data[i] = lp * attack * decay * 0.34;
    }
  }
  return ir;
}

function tone(
  { ctx, dryBus, roomBus }: AudioGraph,
  freq: number,
  t0: number,
  dur: number,
  { type = "sine", gain = 0.2, attack = 0.003, glideTo, glideAt = 0.75, toRoom = false }: ToneOpts = {},
): void {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(20, freq), t0);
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

/** Filtered noise burst with optional swell and frequency sweep for brush swishes, satin snaps, and floral wings. */
function satinNoise(
  { ctx, dryBus, roomBus }: AudioGraph,
  t0: number,
  dur: number,
  freqStart: number,
  freqEnd: number,
  q: number,
  gain: number,
  { filterType = "bandpass", swell = 0, decayExp = 2.0, toRoom = false }: NoiseOpts = {},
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
  filter.frequency.setValueAtTime(Math.max(60, freqStart), t0);
  if (freqEnd !== freqStart) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(60, freqEnd), t0 + dur);
  }
  filter.Q.setValueAtTime(q, t0);
  env.gain.setValueAtTime(gain, t0);
  src.connect(filter).connect(env).connect(toRoom ? roomBus : dryBus);
  src.start(t0);
}

/** Delicate diamond-crystal bell partial (fundamental + airy fifth/octave glint). */
function diamondBell(g: AudioGraph, freq: number, t0: number, dur: number, gain: number): void {
  tone(g, freq, t0, dur, { type: "sine", gain, attack: 0.002, toRoom: true });
  tone(g, freq * 2, t0 + 0.003, dur * 0.62, { type: "sine", gain: gain * 0.32, attack: 0.002, toRoom: true });
}

/** Ann's signature 5-bell `sparkle` cascade (`lib/ui/sound.ts`), optionally scaled in pitch & volume. */
function sparkleCascade(g: AudioGraph, t0: number, gainScale = 1, pitchRatio = 1): void {
  ANN_SPARKLE_BELLS.forEach(([dt, freq], i) => {
    tone(g, freq * pitchRatio, t0 + dt, 0.34, {
      type: "sine",
      gain: (0.135 - i * 0.015) * gainScale,
      attack: 0.002,
      toRoom: true,
    });
  });
}

/**
 * Playful admiring two-note whistle ("whew-wheeeew!" / "красотка!") in F major,
 * synthesized with a pure sine + soft 2nd-harmonic lip overtone, subtle vibrato,
 * and breathy whistle air so it reads immediately and naturally without any synth buzz.
 */
function admiringWhistle(g: AudioGraph, t0: number): void {
  const { ctx, roomBus } = g;

  const whistleNote = (
    start: number,
    dur: number,
    pitches: ReadonlyArray<readonly [offsetS: number, freqHz: number]>,
    peakGain: number,
    withVibrato: boolean,
  ): void => {
    const osc = ctx.createOscillator();
    const over = ctx.createOscillator();
    const env = ctx.createGain();
    const overGain = ctx.createGain();

    osc.type = "sine";
    over.type = "sine";
    overGain.gain.value = 0.06;

    const first = pitches[0]!;
    osc.frequency.setValueAtTime(first[1], start);
    over.frequency.setValueAtTime(first[1] * 2, start);
    for (let i = 1; i < pitches.length; i++) {
      const [dt, hz] = pitches[i]!;
      osc.frequency.exponentialRampToValueAtTime(hz, start + dt);
      over.frequency.exponentialRampToValueAtTime(hz * 2, start + dt);
    }

    env.gain.setValueAtTime(0, start);
    env.gain.linearRampToValueAtTime(peakGain, start + 0.025);
    env.gain.setValueAtTime(peakGain * 0.92, start + dur * 0.72);
    env.gain.exponentialRampToValueAtTime(0.0001, start + dur);

    osc.connect(env);
    over.connect(overGain).connect(env);
    env.connect(roomBus);

    if (withVibrato) {
      const vib = ctx.createOscillator();
      const vibDepth = ctx.createGain();
      vib.type = "sine";
      vib.frequency.setValueAtTime(5.8, start);
      vibDepth.gain.value = 14;
      vib.connect(vibDepth).connect(osc.frequency);
      vib.start(start);
      vib.stop(start + dur + 0.02);
    }

    // Soft airy whistle breath tracking the note
    const last = pitches[pitches.length - 1]!;
    satinNoise(g, start, dur, first[1] * 1.4, last[1] * 1.4, 3.8, peakGain * 0.18, {
      swell: 0.03,
      decayExp: 1.6,
      toRoom: true,
    });

    osc.start(start);
    over.start(start);
    osc.stop(start + dur + 0.02);
    over.stop(start + dur + 0.02);
  };

  // Note 1: crisp upward admiring flick (C6 -> A6)
  whistleNote(
    t0,
    0.15,
    [
      [0, 1046.5],
      [0.13, 1760.0],
    ],
    0.22,
    false,
  );

  // Note 2: expressive rise-and-fall swoon (F6 -> C7 peak -> warm glide down to C6)
  whistleNote(
    t0 + 0.21,
    0.44,
    [
      [0, 1396.91],
      [0.15, 2093.0],
      [0.24, 1975.53],
      [0.44, 1046.5],
    ],
    0.24,
    true,
  );
}

export function createAnnMascotSound(initiallyActive = true): AnnMascotSound {
  let graph: AudioGraph | undefined;
  let disposed = false;
  let active = initiallyActive;
  let viewportVisible = true;
  let lastDragMs = -Infinity;
  let lastHoverMs = -Infinity;
  let lastPetMs = -Infinity;
  let dragStep = 0;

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
        dryBus.gain.value = 0.88;
        dryBus.connect(master);

        let roomBus: AudioNode = dryBus;
        if (typeof ctx.createConvolver === "function") {
          const send = ctx.createGain();
          send.gain.value = 1.0;
          send.connect(dryBus);

          const reverb = ctx.createConvolver();
          reverb.buffer = buildAnnRoomIR(ctx);
          const wet = ctx.createGain();
          wet.gain.value = 0.28;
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

    playBowTap(styleIndex) {
      safeRun(true, (g, t0) => {
        const len = ANN_BOW_CHIME_FREQS.length;
        const idx = ((Math.floor(styleIndex) % len) + len) % len;
        const base = ANN_BOW_CHIME_FREQS[idx]!;

        // 1. Crisp satin-ribbon flutter snap
        satinNoise(g, t0, 0.085, 2400, 4800, 1.3, 0.19, {
          swell: 0.015,
          decayExp: 2.3,
          toRoom: true,
        });
        // 2. Couture pearl-pin chime matched to the bow's colorway
        diamondBell(g, base, t0 + 0.008, 0.42, 0.2);
        // 3. Ascending companion fairy-bell sparkle
        tone(g, base * 1.5, t0 + 0.048, 0.32, { type: "sine", gain: 0.13, attack: 0.002, toRoom: true });
        tone(g, base * 2.0, t0 + 0.095, 0.28, { type: "sine", gain: 0.09, attack: 0.002, toRoom: true });
      });
    },

    playSparkleTap(sparkleIndex) {
      safeRun(true, (g, t0) => {
        const len = ANN_ORBIT_SPARKLE_FREQS.length;
        const idx = ((Math.floor(sparkleIndex) % len) + len) % len;
        const base = ANN_ORBIT_SPARKLE_FREQS[idx]!;

        // Bright diamond starburst chime + tiny crystal shimmer tail
        diamondBell(g, base, t0, 0.44, 0.22);
        tone(g, base * 1.25, t0 + 0.032, 0.32, { type: "sine", gain: 0.12, attack: 0.002, toRoom: true });
        tone(g, base * 1.5, t0 + 0.068, 0.28, { type: "sine", gain: 0.095, attack: 0.002, toRoom: true });
        satinNoise(g, t0, 0.045, 5800, 8600, 1.6, 0.075, {
          filterType: "bandpass",
          decayExp: 2.8,
          toRoom: true,
        });
      });
    },

    playMakeupStep(step) {
      safeRun(true, (g, t0) => {
        if (step === "blush") {
          // Plush Kabuki Blush Brush: two velvety circular powder puffs (left cheek, then right cheek)
          satinNoise(g, t0 + 0.16, 0.34, 950, 1850, 0.9, 0.2, { swell: 0.09, decayExp: 1.7, toRoom: true });
          satinNoise(g, t0 + 0.56, 0.34, 1050, 2050, 0.9, 0.19, { swell: 0.09, decayExp: 1.7, toRoom: true });
          diamondBell(g, 1396.91, t0 + 0.22, 0.34, 0.11);
          diamondBell(g, 1760.0, t0 + 0.64, 0.38, 0.12);
        } else if (step === "eyeliner") {
          // Precision Cat-Eye Eyeliner Pen: sleek stiletto wing flick on left eye, then right eye
          satinNoise(g, t0 + 0.18, 0.22, 2600, 6200, 2.2, 0.14, { swell: 0.04, decayExp: 2.2, toRoom: true });
          tone(g, 1174.66, t0 + 0.2, 0.22, {
            type: "sine",
            gain: 0.13,
            attack: 0.012,
            glideTo: 2349.32,
            glideAt: 0.78,
            toRoom: true,
          });
          satinNoise(g, t0 + 0.58, 0.22, 2900, 6800, 2.2, 0.14, { swell: 0.04, decayExp: 2.2, toRoom: true });
          tone(g, 1396.91, t0 + 0.6, 0.24, {
            type: "sine",
            gain: 0.14,
            attack: 0.012,
            glideTo: 2793.83,
            glideAt: 0.78,
            toRoom: true,
          });
        } else if (step === "lashes") {
          // Bristled Mascara Spoolie Wand: crisp upward bristle combs (2x left, 2x right) + starlight glints
          const combTimes = [0.16, 0.32, 0.56, 0.72];
          combTimes.forEach((dt, i) => {
            satinNoise(g, t0 + dt, 0.095, 3200 + i * 350, 5600 + i * 300, 2.0, 0.12, {
              swell: 0.018,
              decayExp: 2.4,
              toRoom: true,
            });
          });
          diamondBell(g, 2637.02, t0 + 0.36, 0.32, 0.11);
          diamondBell(g, 3135.96, t0 + 0.76, 0.36, 0.12);
        } else if (step === "lips") {
          // Couture Diagonal-Cut Lipstick: silky glide + playful glossy kiss-pop!
          satinNoise(g, t0 + 0.18, 0.38, 1200, 2400, 1.4, 0.13, { swell: 0.08, decayExp: 1.8, toRoom: true });
          // Playful glossy lip-pop right as the stroke finishes
          tone(g, 420, t0 + 0.54, 0.085, {
            type: "sine",
            gain: 0.3,
            attack: 0.002,
            glideTo: 1120,
            glideAt: 0.45,
            toRoom: true,
          });
          satinNoise(g, t0 + 0.54, 0.016, 3600, 1900, 1.4, 0.18, { decayExp: 3.0 });
          diamondBell(g, 2093.0, t0 + 0.6, 0.4, 0.14);
          tone(g, 2793.83, t0 + 0.66, 0.32, { type: "sine", gain: 0.095, attack: 0.002, toRoom: true });
        } else {
          // Wide Scalloped Highlighter Fan Brush: airy crescent sweep + ascending champagne shimmer
          satinNoise(g, t0 + 0.14, 0.56, 1800, 5400, 0.85, 0.18, { swell: 0.16, decayExp: 1.6, toRoom: true });
          const shimmerFreqs = [1396.91, 1760.0, 2093.0, 2637.02, 3135.96];
          shimmerFreqs.forEach((f, i) => {
            tone(g, f, t0 + 0.18 + i * 0.085, 0.36, {
              type: "sine",
              gain: 0.1 + i * 0.008,
              attack: 0.004,
              toRoom: true,
            });
          });
        }
      });
    },

    playAngelWingsFinale(allowCreate = false) {
      safeRun(allowCreate, (g, t0) => {
        // 1. Lush white floral-petal wing unfurl whoosh (two-layered silky bloom)
        satinNoise(g, t0, 0.52, 520, 2600, 0.75, 0.18, {
          swell: 0.11,
          decayExp: 1.5,
          toRoom: true,
        });
        satinNoise(g, t0 + 0.14, 0.46, 1200, 4400, 0.85, 0.13, {
          swell: 0.1,
          decayExp: 1.65,
          toRoom: true,
        });

        // 2. Playful admiring two-note whistle right as the wings bloom open
        admiringWhistle(g, t0 + 0.06);

        // 3. Radiant angelic F-major-9th harp/celesta arpeggio
        ANN_ANGEL_CHORD_FREQS.forEach((f, i) => {
          const noteT = t0 + 0.03 + i * 0.055;
          tone(g, f, noteT, 0.62 - i * 0.025, {
            type: i < 3 ? "triangle" : "sine",
            gain: 0.12 - i * 0.007,
            attack: 0.005,
            toRoom: true,
          });
        });

        // 4. Crowned with Ann's signature 5-bell `sparkle` shimmer cascade
        sparkleCascade(g, t0 + 0.38, 0.95, 1);
      });
    },

    playWingFlap(side) {
      safeRun(true, (g, t0) => {
        const pitchTilt = side === -1 ? 0.94 : side === 1 ? 1.06 : 1.0;

        // Expressive 2-beat soft floral-petal wing whoosh (matches the 2-beat wing flap wave)
        satinNoise(g, t0, 0.26, 480 * pitchTilt, 1650 * pitchTilt, 0.8, 0.22, {
          swell: 0.055,
          decayExp: 1.7,
          toRoom: true,
        });
        satinNoise(g, t0 + 0.24, 0.22, 580 * pitchTilt, 1950 * pitchTilt, 0.85, 0.15, {
          swell: 0.045,
          decayExp: 1.85,
          toRoom: true,
        });

        // Delicate diamond fairy-bell flutter trailing off the petals
        const flutterFreqs = [1760.0, 2093.0, 2793.83, 3520.0];
        flutterFreqs.forEach((f, i) => {
          tone(g, f * pitchTilt, t0 + 0.04 + i * 0.052, 0.32, {
            type: "sine",
            gain: 0.1 - i * 0.012,
            attack: 0.003,
            toRoom: true,
          });
        });
      });
    },

    playDragSparkle(speed, angelUnlocked, nowMs) {
      if (nowMs - lastDragMs < DRAG_SPARKLE_COOLDOWN_MS) return;
      lastDragMs = nowMs;
      safeRun(true, (g, t0) => {
        const speedNorm = Math.max(0, Math.min(1, (speed - 4.5) / 28));
        const scale = angelUnlocked ? ANN_ANGEL_CHORD_FREQS : ANN_BOW_CHIME_FREQS;
        const noteFreq = scale[dragStep % scale.length]! * (angelUnlocked ? 1 : 1.5);
        dragStep++;

        // Light sparkling fairy-dust bell twinkle
        tone(g, noteFreq, t0, 0.14, {
          type: "sine",
          gain: 0.055 + speedNorm * 0.045,
          attack: 0.003,
          toRoom: true,
        });
        // Soft silky satin/petal swirl
        satinNoise(g, t0, 0.06, 2200 + speedNorm * 1400, 4200 + speedNorm * 1600, 1.3, 0.05 + speedNorm * 0.055, {
          swell: 0.015,
          decayExp: 2.1,
          toRoom: angelUnlocked,
        });
      });
    },

    playHover(nowMs, kind, index = 0) {
      if (kind === "pet") {
        if (nowMs - lastPetMs < PET_COOLDOWN_MS) return;
        lastPetMs = nowMs;
      } else {
        if (nowMs - lastHoverMs < HOVER_COOLDOWN_MS) return;
        lastHoverMs = nowMs;
      }
      // Passive hover/pet cue: only plays once a direct click/drag has already unlocked audio
      safeRun(false, (g, t0) => {
        if (kind === "bow") {
          satinNoise(g, t0, 0.055, 2800, 4400, 1.5, 0.065, { swell: 0.012, decayExp: 2.2 });
          tone(g, 2093.0, t0 + 0.008, 0.12, { type: "sine", gain: 0.055, attack: 0.003, toRoom: true });
        } else if (kind === "wing") {
          satinNoise(g, t0, 0.11, 700, 1650, 0.9, 0.085, { swell: 0.025, decayExp: 1.9, toRoom: true });
        } else if (kind === "sparkle") {
          const f = ANN_ORBIT_SPARKLE_FREQS[((Math.floor(index) % 4) + 4) % 4]!;
          tone(g, f, t0, 0.15, { type: "sine", gain: 0.06, attack: 0.002, toRoom: true });
        } else if (kind === "pet") {
          tone(g, 2793.83, t0, 0.16, {
            type: "sine",
            gain: 0.055,
            attack: 0.004,
            glideTo: 3135.96,
            glideAt: 0.7,
            toRoom: true,
          });
        } else {
          // Gentle fairy-dust breath on pointer enter
          satinNoise(g, t0, 0.075, 2800, 4200, 1.3, 0.055, { swell: 0.02, decayExp: 2.0 });
        }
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
