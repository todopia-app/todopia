/**
 * Synthesized Web Audio soundscape for the landing page's 3D Lavender mascot:
 * warm singing-bowl harmonic strikes (grounded in Lavender's `bowl` voice in
 * `lib/ui/sound.ts`) climbing a serene Provence pentatonic scale across combos
 * 1..4, delicate floret-bloom chimes, tactile brass aroma-candle & butterfly
 * wing-flutter & lavender-bouquet accents, a lush 5-strike Nirvana singing-bowl
 * chord with twin-butterfly shimmer, and circular singing-bowl rim-rub humming
 * with warm candle-breeze rustles on drag.
 *
 * Zero external assets; lazy-initialized on the first direct user interaction
 * with the mascot so page load, theme switches, and idle animations stay
 * completely silent and autoplay-safe. Passive hover cues only fire once the
 * AudioContext is already running.
 */

import { createMascotAudioContext } from "../audio";
const MASTER_GAIN = 0.28;
const LOOKAHEAD_S = 0.005;
const DRAG_RUB_COOLDOWN_MS = 95;
const HOVER_COOLDOWN_MS = 280;

/** Serene C-major pentatonic climb across resonance combos 1..5 (C5, D5, E5, G5, C6). */
export const LAVENDER_COMBO_RATIOS: readonly number[] = [
  1, 1.1225, 1.2599, 1.4983, 2.0,
];

/** Luminous Provence C-major-9 singing-bowl chord for the 5-strike Nirvana crescendo. */
export const LAVENDER_NIRVANA_FREQS: readonly number[] = [
  523.25, 659.25, 783.99, 987.77, 1046.5, 1174.66,
];

/** Gentle pentatonic rim-rub harmonics cycled while dragging/spinning the mascot. */
const RIM_RUB_FREQS: readonly number[] = [523.25, 659.25, 783.99, 1046.5];

export type LavenderHitTarget = "body" | "candle" | "butterfly" | "bouquet";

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

export interface LavenderMascotSound {
  setActive(active: boolean): void;
  setViewportVisible(visible: boolean): void;
  playBowlStrike(combo: number, target?: LavenderHitTarget): void;
  playNirvanaChord(target?: LavenderHitTarget): void;
  playRimRub(speed: number, resonance: number, nowMs: number): void;
  playHover(nowMs: number): void;
  dispose(): void;
}

/** Generates a warm, serene stone-sanctuary impulse response so singing-bowl tones bloom naturally. */
function buildProvenceHallIR(ctx: AudioContext, durationS = 0.92): AudioBuffer {
  const sr = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.ceil(sr * durationS));
  const ir = ctx.createBuffer(2, length, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const attack = Math.min(1, i / (sr * 0.01));
      const decay = Math.pow(1 - t, 2.8);
      lp = lp * 0.72 + (Math.random() * 2 - 1) * 0.28;
      data[i] = lp * attack * decay * 0.42;
    }
  }
  return ir;
}

function tone(
  { ctx, dryBus, roomBus }: AudioGraph,
  freq: number,
  t0: number,
  dur: number,
  { type = "sine", gain = 0.2, attack = 0.014, glideTo, glideAt = 0.75, toRoom = false }: ToneOpts = {},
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

/** Filtered noise burst with optional swell and frequency sweep for suede mallet, incense air, and wing flutter. */
function lavenderNoise(
  { ctx, dryBus, roomBus }: AudioGraph,
  t0: number,
  dur: number,
  freqStart: number,
  freqEnd: number,
  q: number,
  gain: number,
  { filterType = "bandpass", swell = 0, decayExp = 2.2, toRoom = false }: NoiseOpts = {},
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

/** Singing-bowl beating pair + metallic rim overtone (grounded in Lavender's `bowl` voice in `lib/ui/sound.ts`). */
function bowlVoice(g: AudioGraph, baseFreq: number, t0: number, dur: number, gain: number): void {
  // Primary fundamental + 0.67% detuned beating twin (~3.5 Hz beat at C5)
  tone(g, baseFreq, t0, dur, { type: "sine", gain, attack: 0.018, toRoom: true });
  tone(g, baseFreq * 1.0067, t0, dur, { type: "sine", gain: gain * 0.8, attack: 0.018, toRoom: true });
  // Singing-bowl rim overtone (~2.71x fundamental, matching 1417 Hz over 523 Hz)
  tone(g, baseFreq * 2.71, t0 + 0.004, dur * 0.52, { type: "sine", gain: gain * 0.22, attack: 0.016, toRoom: true });
}

/** Tactile brass aroma-candle cup clink + warm living-flame whoosh. */
function candleAccent(g: AudioGraph, t0: number): void {
  tone(g, 1760.0, t0, 0.34, { type: "sine", gain: 0.11, attack: 0.002, toRoom: true });
  tone(g, 2940.0, t0 + 0.003, 0.18, { type: "sine", gain: 0.055, attack: 0.002, toRoom: true });
  lavenderNoise(g, t0 + 0.008, 0.15, 680, 1280, 1.2, 0.13, { swell: 0.035, decayExp: 1.9, toRoom: true });
}

/** Delicate silky Provence butterfly wing-flutter + gossamer shimmer. */
function butterflyAccent(g: AudioGraph, t0: number): void {
  for (let i = 0; i < 3; i++) {
    const dt = i * 0.042;
    lavenderNoise(g, t0 + dt, 0.046, 2200 + i * 320, 3400 + i * 280, 1.5, 0.1 - i * 0.018, {
      swell: 0.012,
      decayExp: 2.2,
      toRoom: true,
    });
  }
  tone(g, 1567.98, t0 + 0.02, 0.22, {
    type: "sine",
    gain: 0.065,
    attack: 0.01,
    glideTo: 1975.53,
    glideAt: 0.65,
    toRoom: true,
  });
}

/** Gentle botanical Provence lavender sprig rustle + tiny petal sparkle. */
function bouquetAccent(g: AudioGraph, t0: number): void {
  lavenderNoise(g, t0, 0.14, 1850, 3200, 1.1, 0.14, { swell: 0.028, decayExp: 2.0, toRoom: true });
  tone(g, 2093.0, t0 + 0.025, 0.22, { type: "sine", gain: 0.055, attack: 0.004, toRoom: true });
  tone(g, 2637.02, t0 + 0.06, 0.18, { type: "sine", gain: 0.042, attack: 0.004, toRoom: true });
}

export function createLavenderMascotSound(initiallyActive = true): LavenderMascotSound {
  let graph: AudioGraph | undefined;
  let disposed = false;
  let active = initiallyActive;
  let viewportVisible = true;
  let lastDragRubMs = -Infinity;
  let lastHoverMs = -Infinity;
  let rubStep = 0;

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
          reverb.buffer = buildProvenceHallIR(ctx);
          const wet = ctx.createGain();
          wet.gain.value = 0.3;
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

  function playTargetAccent(g: AudioGraph, t0: number, target: LavenderHitTarget): void {
    if (target === "candle") candleAccent(g, t0);
    else if (target === "butterfly") butterflyAccent(g, t0);
    else if (target === "bouquet") bouquetAccent(g, t0);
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

    playBowlStrike(combo, target = "body") {
      safeRun(true, (g, t0) => {
        const idx = Math.max(0, Math.min(LAVENDER_COMBO_RATIOS.length - 1, Math.floor(combo) - 1));
        const ratio = LAVENDER_COMBO_RATIOS[idx]!;
        const base = 523.25 * ratio;
        const dur = 1.25 + idx * 0.1;

        // 1. Soft suede-wrapped wooden striker tap + warm low crystal resonance
        lavenderNoise(g, t0, 0.014, 1500, 920, 1.0, 0.11, { decayExp: 3.0 });
        tone(g, base * 0.5, t0, 0.085, {
          type: "sine",
          gain: 0.14,
          attack: 0.003,
          glideTo: base * 0.46,
          glideAt: 0.7,
        });

        // 2. Signature Lavender singing-bowl beating pair + rim overtone
        bowlVoice(g, base, t0, dur, 0.21);

        // 3. Delicate amethyst floret-bloom chime as a miniature blossom unfurls
        tone(g, base * 2.0, t0 + 0.024, 0.34, {
          type: "sine",
          gain: 0.065 + idx * 0.01,
          attack: 0.008,
          toRoom: true,
        });

        // 4. Optional prop-specific foley accent (candle / butterfly / bouquet)
        playTargetAccent(g, t0, target);
      });
    },

    playNirvanaChord(target = "body") {
      safeRun(true, (g, t0) => {
        // 1. Deep meditative sub-bowl foundation (C4 + warm beating twin)
        bowlVoice(g, 261.63, t0, 2.2, 0.19);
        lavenderNoise(g, t0, 0.018, 1250, 750, 0.95, 0.12, { decayExp: 2.8 });

        // 2. Warm curling incense aroma swell
        lavenderNoise(g, t0 + 0.02, 0.58, 920, 2600, 0.9, 0.15, {
          swell: 0.14,
          decayExp: 1.75,
          toRoom: true,
        });

        // 3. Luminous Provence C-major-9 singing-bowl arpeggio blooming in gentle waves
        LAVENDER_NIRVANA_FREQS.forEach((f, i) => {
          const noteT = t0 + 0.035 + i * 0.065;
          const noteDur = 1.65 - i * 0.1;
          const noteGain = 0.135 - i * 0.012;
          tone(g, f, noteT, noteDur, { type: "sine", gain: noteGain, attack: 0.022, toRoom: true });
          if (i < 3) {
            tone(g, f * 1.0062, noteT, noteDur, {
              type: "sine",
              gain: noteGain * 0.72,
              attack: 0.024,
              toRoom: true,
            });
          }
        });

        // 4. Champagne-gold twin butterfly duet flutter shimmer
        butterflyAccent(g, t0 + 0.16);
        if (target !== "butterfly") {
          playTargetAccent(g, t0, target);
        }
      });
    },

    playRimRub(speed, resonance, nowMs) {
      if (nowMs - lastDragRubMs < DRAG_RUB_COOLDOWN_MS) return;
      lastDragRubMs = nowMs;
      safeRun(true, (g, t0) => {
        const speedNorm = Math.max(0, Math.min(1, (speed - 4) / 26));
        const resNorm = Math.max(0, Math.min(1, resonance));
        const base = RIM_RUB_FREQS[rubStep % RIM_RUB_FREQS.length]! * (1 + resNorm * 0.12);
        rubStep++;

        // Smooth circular singing-bowl rim-rub swell (beating sine pair)
        const humGain = 0.048 + speedNorm * 0.042 + resNorm * 0.03;
        tone(g, base, t0, 0.2, { type: "sine", gain: humGain, attack: 0.038, toRoom: true });
        tone(g, base * 1.0055, t0, 0.2, { type: "sine", gain: humGain * 0.75, attack: 0.04, toRoom: true });

        // Soft warm candle-wind / Provence incense breeze
        const center = 1150 + resNorm * 900 + speedNorm * 850;
        lavenderNoise(g, t0, 0.095, center * 0.85, center * 1.25, 1.35, 0.065 + speedNorm * 0.065, {
          swell: 0.024,
          decayExp: 2.0,
          toRoom: true,
        });
      });
    },

    playHover(nowMs) {
      if (nowMs - lastHoverMs < HOVER_COOLDOWN_MS) return;
      lastHoverMs = nowMs;
      // Passive hover cue: only plays once a direct click/drag has already unlocked audio
      safeRun(false, (g, t0) => {
        lavenderNoise(g, t0, 0.09, 1700, 2700, 1.3, 0.055, { swell: 0.025, decayExp: 2.0, toRoom: true });
        tone(g, 1046.5, t0 + 0.008, 0.18, {
          type: "sine",
          gain: 0.04,
          attack: 0.018,
          glideTo: 1174.66,
          glideAt: 0.7,
          toRoom: true,
        });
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
