/**
 * Synthesized Web Audio soundscape for the landing page's 3D Mint mascot:
 * crisp fizzy soap-bubble pops with pentatonic domino-chain climbs, a botanical
 * mint-sprig rustle + cool crystalline chime (grounded in Mint's `breeze` voice
 * in `lib/ui/sound.ts`), glacial frosted ice-cube clinks, juicy carbonated
 * crystal-body squishes, shake-to-fizz carbonation swirls, and a sparkling
 * Mint Geyser eruption.
 *
 * Zero external assets; lazy-initialized on the first direct user interaction
 * with the mascot so page load, theme switches, and idle animations stay
 * completely silent and autoplay-safe. Passive hover cues only fire once the
 * AudioContext is already running.
 */

import { createMascotAudioContext } from "../audio";
const MASTER_GAIN = 0.3;
const LOOKAHEAD_S = 0.005;
const DRAG_FIZZ_COOLDOWN_MS = 80;
const HOVER_COOLDOWN_MS = 240;

/** Crisp pentatonic climb across bubble-pop combos 1..8 (G major / E minor pentatonic). */
export const MINT_POP_COMBO_RATIOS: readonly number[] = [
  1, 1.122, 1.26, 1.498, 1.682, 2.0, 2.245, 2.52,
];

/** Sparkling G-major 9th crystalline arpeggio culminating in Mint's `breeze` G7 chime (3136 Hz). */
export const MINT_GEYSER_CHORD_FREQS: readonly number[] = [
  783.99, 987.77, 1174.66, 1567.98, 1975.53, 2349.32, 3135.96,
];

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

export interface MintMascotSound {
  setActive(active: boolean): void;
  setViewportVisible(visible: boolean): void;
  playBubblePop(comboStreak: number, isChain: boolean, radiusNorm?: number): void;
  playSprigTap(): void;
  playIceCubeTap(): void;
  playBodyTap(clickCount: number, fizzPressure: number): void;
  playMintGeyser(): void;
  playFizzDrag(speed: number, fizzPressure: number, nowMs: number): void;
  playHover(nowMs: number, isBubble?: boolean): void;
  dispose(): void;
}

/** Generates a short, bright crystalline-glass impulse response for airy mint resonance. */
function buildMintRoomIR(ctx: AudioContext, durationS = 0.56): AudioBuffer {
  const sr = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.ceil(sr * durationS));
  const ir = ctx.createBuffer(2, length, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    let prev = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const attack = Math.min(1, i / (sr * 0.005));
      const decay = Math.pow(1 - t, 3.4);
      const white = Math.random() * 2 - 1;
      // Bright airy character (subtle high-emphasis difference + smooth blend)
      const bright = white - prev * 0.25;
      prev = white;
      data[i] = bright * attack * decay * 0.36;
    }
  }
  return ir;
}

function tone(
  { ctx, dryBus, roomBus }: AudioGraph,
  freq: number,
  t0: number,
  dur: number,
  { type = "sine", gain = 0.22, attack = 0.003, glideTo, glideAt = 0.75, toRoom = false }: ToneOpts = {},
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

/** Filtered noise burst with optional swell and frequency sweep for fizz, mint breeze, and frost crackle. */
function mintNoise(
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

/** Crisp micro-bubble pop used in clusters and geyser flurries. */
function microPop(g: AudioGraph, baseFreq: number, t0: number, gain: number): void {
  tone(g, baseFreq, t0, 0.058, {
    type: "sine",
    gain,
    attack: 0.0015,
    glideTo: baseFreq * 2.15,
    glideAt: 0.45,
    toRoom: true,
  });
  mintNoise(g, t0, 0.012, 4600, 2600, 1.4, gain * 0.48, { decayExp: 3.1 });
}

/** Glacial crystalline ice partial ring (inharmonic glass/ice ratios). */
function iceClink(g: AudioGraph, baseFreq: number, t0: number, gain: number): void {
  tone(g, baseFreq, t0, 0.32, { type: "sine", gain, attack: 0.001, toRoom: true });
  tone(g, baseFreq * 1.414, t0, 0.2, { type: "sine", gain: gain * 0.52, attack: 0.001, toRoom: true });
  tone(g, baseFreq * 2.18, t0, 0.13, { type: "sine", gain: gain * 0.34, attack: 0.001, toRoom: true });
  mintNoise(g, t0, 0.009, 6400, 3800, 1.3, gain * 0.65, { filterType: "highpass", decayExp: 3.2 });
}

export function createMintMascotSound(initiallyActive = true): MintMascotSound {
  let graph: AudioGraph | undefined;
  let disposed = false;
  let active = initiallyActive;
  let viewportVisible = true;
  let lastDragFizzMs = -Infinity;
  let lastHoverMs = -Infinity;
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
        dryBus.gain.value = 0.9;
        dryBus.connect(master);

        let roomBus: AudioNode = dryBus;
        if (typeof ctx.createConvolver === "function") {
          const send = ctx.createGain();
          send.gain.value = 1.0;
          send.connect(dryBus);

          const reverb = ctx.createConvolver();
          reverb.buffer = buildMintRoomIR(ctx);
          const wet = ctx.createGain();
          wet.gain.value = 0.24;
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

    playBubblePop(comboStreak, isChain, radiusNorm = 0.5) {
      safeRun(true, (g, t0) => {
        const idx = Math.max(0, Math.min(MINT_POP_COMBO_RATIOS.length - 1, Math.floor(comboStreak) - 1));
        const ratio = MINT_POP_COMBO_RATIOS[idx]!;
        const clampedSize = Math.max(0, Math.min(1, radiusNorm));
        // Smaller bubbles sound slightly higher and tighter; larger bubbles sound rounder
        const sizeScale = 1.14 - clampedSize * 0.28;
        const base = 392.0 * ratio * sizeScale;
        const gainScale = isChain ? 0.82 : 1.0;

        // 1. Juicy soap-bubble pitch-up pop
        tone(g, base, t0, 0.088, {
          type: "sine",
          gain: 0.36 * gainScale,
          attack: 0.0015,
          glideTo: base * 2.35,
          glideAt: 0.44,
          toRoom: true,
        });
        // 2. Crisp soap-film snap transient
        mintNoise(g, t0, 0.016, 4800 * sizeScale, 2400, 1.3, 0.24 * gainScale, { decayExp: 3.0 });
        // 3. Sparkling cool mint overtone glint (brighter on chain-pop combos)
        tone(g, base * 3, t0 + 0.016, isChain ? 0.19 : 0.14, {
          type: "sine",
          gain: (isChain ? 0.11 : 0.085) * gainScale,
          attack: 0.003,
          toRoom: true,
        });
      });
    },

    playSprigTap() {
      safeRun(true, (g, t0) => {
        // Grounded in Mint's `breeze` voice (`lib/ui/sound.ts`): botanical leaf rustle + cool high chime
        mintNoise(g, t0, 0.22, 1900, 3600, 0.85, 0.24, { swell: 0.045, decayExp: 1.9, toRoom: true });
        tone(g, 3135.96, t0 + 0.055, 0.48, { type: "sine", gain: 0.14, attack: 0.004, toRoom: true });
        tone(g, 4698.64, t0 + 0.095, 0.34, { type: "sine", gain: 0.065, attack: 0.004, toRoom: true });

        // Two tiny dew drops shaking off the mint sprig leaves
        microPop(g, 783.99, t0 + 0.02, 0.16);
        microPop(g, 1046.5, t0 + 0.075, 0.12);
      });
    },

    playIceCubeTap() {
      safeRun(true, (g, t0) => {
        // Crisp glacial ice-cube clink + frosty shiver sparkle
        iceClink(g, 1975.53, t0, 0.19);
        iceClink(g, 2637.02, t0 + 0.052, 0.11);
        // Subtle icy sub-knock for physical weight
        tone(g, 290, t0, 0.042, {
          type: "triangle",
          gain: 0.16,
          attack: 0.001,
          glideTo: 165,
          glideAt: 0.7,
        });
        // Cool frosted air shimmer
        mintNoise(g, t0 + 0.01, 0.12, 5200, 7400, 1.4, 0.1, {
          filterType: "bandpass",
          swell: 0.02,
          decayExp: 2.2,
          toRoom: true,
        });
      });
    },

    playBodyTap(clickCount, fizzPressure) {
      safeRun(true, (g, t0) => {
        const pressure = Math.max(0, Math.min(1, fizzPressure));
        const stepIdx = Math.max(0, (Math.floor(clickCount) - 1) % 5);
        const stepRatio = MINT_POP_COMBO_RATIOS[stepIdx] ?? 1;
        const base = 310 * (1 + pressure * 0.25) * (0.95 + (stepRatio - 1) * 0.35);

        // 1. Juicy carbonated glass squish / liquid bloop
        tone(g, base, t0, 0.11, {
          type: "sine",
          gain: 0.32,
          attack: 0.002,
          glideTo: base * 1.95,
          glideAt: 0.5,
          toRoom: true,
        });
        // 2. Soft crystal tap body resonance
        tone(g, 1567.98 * (1 + pressure * 0.18), t0 + 0.004, 0.14, {
          type: "sine",
          gain: 0.085,
          attack: 0.002,
          toRoom: true,
        });
        // 3. Effervescent fizz burst + two micro-bubbles escaping the cluster
        mintNoise(g, t0, 0.095, 2600 + pressure * 1600, 4800 + pressure * 1200, 1.1, 0.17 + pressure * 0.07, {
          filterType: "bandpass",
          swell: 0.014,
          decayExp: 2.1,
        });
        microPop(g, 659.25 * stepRatio, t0 + 0.032, 0.14);
        microPop(g, 880.0 * stepRatio, t0 + 0.068, 0.11);
      });
    },

    playMintGeyser() {
      safeRun(true, (g, t0) => {
        // 1. Fizzy cork/carbonation pop thump
        tone(g, 210, t0, 0.13, {
          type: "sine",
          gain: 0.36,
          attack: 0.002,
          glideTo: 540,
          glideAt: 0.42,
          toRoom: true,
        });
        // 2. Joyful effervescent soda-geyser hiss whoosh
        mintNoise(g, t0, 0.46, 1200, 5600, 0.9, 0.28, {
          filterType: "bandpass",
          swell: 0.06,
          decayExp: 1.7,
          toRoom: true,
        });
        // 3. Sparkling cascade of 5 rapid micro-bubble pops matching the 16-bubble eruption
        const popFreqs = [523.25, 659.25, 783.99, 987.77, 1174.66];
        popFreqs.forEach((f, i) => {
          microPop(g, f, t0 + 0.045 + i * 0.048, 0.17 - i * 0.015);
        });
        // 4. Refreshing G-major crystalline arpeggio culminating in Mint's signature breeze chime
        MINT_GEYSER_CHORD_FREQS.forEach((f, i) => {
          const noteT = t0 + 0.04 + i * 0.052;
          tone(g, f, noteT, 0.48 - i * 0.025, {
            type: i < 3 ? "triangle" : "sine",
            gain: 0.13 - i * 0.009,
            attack: 0.004,
            toRoom: true,
          });
        });
      });
    },

    playFizzDrag(speed, fizzPressure, nowMs) {
      if (nowMs - lastDragFizzMs < DRAG_FIZZ_COOLDOWN_MS) return;
      lastDragFizzMs = nowMs;
      safeRun(true, (g, t0) => {
        const speedNorm = Math.max(0, Math.min(1, (speed - 5) / 28));
        const pressure = Math.max(0, Math.min(1, fizzPressure));
        const centerFreq = 2200 + pressure * 2400 + speedNorm * 1100;
        // Crisp effervescent fizz swirl rising in brightness as carbonation charges
        mintNoise(g, t0, 0.052, centerFreq * 0.85, centerFreq * 1.25, 1.5, 0.08 + speedNorm * 0.08 + pressure * 0.06, {
          filterType: "bandpass",
          swell: 0.012,
          decayExp: 2.0,
        });
        // Tiny rising carbonation micro-bubble tick
        const tickFreq = 680 + pressure * 640 + (dragStep % 3) * 110;
        dragStep++;
        tone(g, tickFreq, t0 + 0.004, 0.036, {
          type: "sine",
          gain: 0.055 + pressure * 0.045,
          attack: 0.002,
          glideTo: tickFreq * 1.55,
          glideAt: 0.55,
          toRoom: true,
        });
      });
    },

    playHover(nowMs, isBubble = false) {
      if (nowMs - lastHoverMs < HOVER_COOLDOWN_MS) return;
      lastHoverMs = nowMs;
      // Passive hover cue: only plays once a direct click/drag has already unlocked audio
      safeRun(false, (g, t0) => {
        if (isBubble) {
          tone(g, 1567.98, t0, 0.085, {
            type: "sine",
            gain: 0.055,
            attack: 0.005,
            glideTo: 1975.53,
            glideAt: 0.65,
            toRoom: true,
          });
        } else {
          mintNoise(g, t0, 0.068, 2400, 3500, 1.4, 0.065, { swell: 0.018, decayExp: 2.0 });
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
