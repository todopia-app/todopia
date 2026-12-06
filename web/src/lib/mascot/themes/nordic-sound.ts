/**
 * Synthesized Web Audio soundscape for the landing page's 3D Nordic mascot:
 * machined Scandinavian pocket-compass ratchets, clear True-North crystalline
 * pings (grounded in Nordic's `compass` voice in `lib/ui/sound.ts`), frosted
 * glass-and-graphite body taps, tactile watchmaker bezel detents on drag, and
 * a rapid magnetic-compass whir + Aurora recalibration chord on dizzy spin.
 *
 * Zero external assets; lazy-initialized on the first direct user interaction
 * with the mascot so page load, theme switches, and idle animations stay
 * completely silent and autoplay-safe. Passive hover cues only fire once the
 * AudioContext is already running.
 */

import { createMascotAudioContext } from "../audio";
const MASTER_GAIN = 0.28;
const LOOKAHEAD_S = 0.005;
const DRAG_DETENT_COOLDOWN_MS = 65;
const HOVER_COOLDOWN_MS = 240;

/** Clean Scandinavian quartal/pentatonic intervals (C, D, F, G) for sequential body taps. */
export const NORDIC_DETENT_RATIOS: readonly number[] = [1, 1.122, 1.335, 1.498];

/** Decelerating ratchet timing (s) grounded in Nordic's `compass` voice (`lib/ui/sound.ts`). */
export const NORDIC_RATCHET_OFFSETS_S: readonly number[] = [0, 0.024, 0.054, 0.09, 0.132];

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

export interface NordicMascotSound {
  setActive(active: boolean): void;
  setViewportVisible(visible: boolean): void;
  playCompassTap(spinDir?: number): void;
  playBodyTap(clickCount: number): void;
  playDizzySpin(): void;
  stopDizzy(): void;
  playBezelDrag(speed: number, nowMs: number): void;
  playHover(nowMs: number, isCompass?: boolean): void;
  dispose(): void;
}

/** Generates a short, cool Scandinavian gallery impulse response for crisp architectural clarity. */
function buildNordicRoomIR(ctx: AudioContext, durationS = 0.48): AudioBuffer {
  const sr = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.ceil(sr * durationS));
  const ir = ctx.createBuffer(2, length, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const attack = Math.min(1, i / (sr * 0.004));
      const decay = Math.pow(1 - t, 3.6);
      const white = Math.random() * 2 - 1;
      // Clean, cool stone/glass early reflections with gentle smoothing
      lp += 0.55 * (white - lp);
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
  { type = "sine", gain = 0.22, attack = 0.002, glideTo, glideAt = 0.75, toRoom = false }: ToneOpts = {},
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

/** Crisp filtered noise burst for machined compass ratchet ticks and watchmaker detents. */
function nordicNoise(
  { ctx, dryBus, roomBus }: AudioGraph,
  t0: number,
  dur: number,
  freqStart: number,
  freqEnd: number,
  q: number,
  gain: number,
  { filterType = "bandpass", swell = 0, decayExp = 3.0, toRoom = false }: NoiseOpts = {},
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

/** Precision machined watchmaker / compass escapement tick. */
function ratchetTick(g: AudioGraph, freq: number, t0: number, gain: number, q = 3.0): void {
  nordicNoise(g, t0, 0.0085, freq, freq * 0.88, q, gain, { decayExp: 3.2 });
  tone(g, freq * 0.72, t0, 0.014, { type: "triangle", gain: gain * 0.22, attack: 0.0008 });
}

/** Clear Nordic tuning-fork / True-North lock ping with crystalline fifth overtone. */
function northPing(g: AudioGraph, freq: number, t0: number, dur: number, gain: number): void {
  tone(g, freq, t0, dur, { type: "sine", gain, attack: 0.0018, toRoom: true });
  tone(g, freq * 1.5, t0 + 0.003, dur * 0.52, { type: "sine", gain: gain * 0.24, attack: 0.002, toRoom: true });
}

export function createNordicMascotSound(initiallyActive = true): NordicMascotSound {
  let graph: AudioGraph | undefined;
  let disposed = false;
  let active = initiallyActive;
  let viewportVisible = true;
  let lastDragDetentMs = -Infinity;
  let lastHoverMs = -Infinity;
  let dragDetentStep = 0;
  let activeDizzyStop: (() => void) | undefined;

  function stopActiveDizzy(): void {
    const stop = activeDizzyStop;
    activeDizzyStop = undefined;
    stop?.();
  }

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
          reverb.buffer = buildNordicRoomIR(ctx);
          const wet = ctx.createGain();
          wet.gain.value = 0.2;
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
      if (!nextActive) stopActiveDizzy();
      syncMasterGain();
    },

    setViewportVisible(visible) {
      viewportVisible = visible;
      if (!visible) stopActiveDizzy();
      syncMasterGain();
    },

    playCompassTap(spinDir = 1) {
      safeRun(true, (g, t0) => {
        const pitchTint = spinDir >= 0 ? 1.0 : 0.96;

        // 1. Machined graphite bezel release click
        tone(g, 520 * pitchTint, t0, 0.028, {
          type: "triangle",
          gain: 0.16,
          attack: 0.001,
          glideTo: 280 * pitchTint,
          glideAt: 0.7,
        });

        // 2. Signature Nordic decelerating compass ratchet (`lib/ui/sound.ts` compass voice)
        NORDIC_RATCHET_OFFSETS_S.forEach((dt, i) => {
          const tickFreq = (3200 + i * 95) * pitchTint;
          ratchetTick(g, tickFreq, t0 + dt, 0.42 - i * 0.045, 3.2);
        });

        // 3. Clear True-North lock ping (C7 = 2093 Hz) as the crimson needle settles
        northPing(g, 2093.0, t0 + 0.162, 0.52, 0.22);
      });
    },

    playBodyTap(clickCount) {
      safeRun(true, (g, t0) => {
        const idx = Math.max(0, (Math.floor(clickCount) - 1) % NORDIC_DETENT_RATIOS.length);
        const ratio = NORDIC_DETENT_RATIOS[idx]!;
        const isWink = Math.floor(clickCount) % 2 === 0;

        // 1. Cool frosted-glass + machined-graphite body knock
        tone(g, 420 * ratio, t0, 0.072, {
          type: "sine",
          gain: 0.24,
          attack: 0.0015,
          glideTo: 295 * ratio,
          glideAt: 0.6,
          toRoom: true,
        });
        tone(g, 1320 * ratio, t0, 0.045, {
          type: "triangle",
          gain: 0.075,
          attack: 0.001,
          toRoom: true,
        });

        // 2. Three crisp compass-needle recoil ratchet ticks
        [0.012, 0.042, 0.078].forEach((dt, i) => {
          ratchetTick(g, (3050 + i * 160) * ratio, t0 + dt, 0.28 - i * 0.045, 2.9);
        });

        // 3. Clean Scandinavian harmonic north ping (higher crystalline octave on happy, warm fifth on wink)
        const pingFreq = (isWink ? 1567.98 : 2093.0) * (0.94 + (ratio - 1) * 0.35);
        northPing(g, pingFreq, t0 + 0.095, 0.42, 0.16);
      });
    },

    playDizzySpin() {
      stopActiveDizzy();
      safeRun(true, (g, t0) => {
        const { ctx, dryBus, roomBus } = g;
        const dizzyBus = ctx.createGain();
        dizzyBus.gain.setValueAtTime(1, t0);
        dizzyBus.connect(roomBus);

        const dizzyGraph: AudioGraph = { ctx, master: g.master, dryBus: dizzyBus, roomBus: dizzyBus };
        const oscs: OscillatorNode[] = [];

        // 1. Woozy spinning-head wobble: cool frosted-glass tones modulated by a decelerating spin LFO
        const wobbleDur = 1.48;
        const carrier1 = ctx.createOscillator();
        const carrier2 = ctx.createOscillator();
        const lfo = ctx.createOscillator();
        const lfoDepth1 = ctx.createGain();
        const lfoDepth2 = ctx.createGain();
        const wobbleEnv = ctx.createGain();
        const overEnv = ctx.createGain();

        carrier1.type = "sine";
        carrier1.frequency.setValueAtTime(587.33, t0);
        carrier1.frequency.exponentialRampToValueAtTime(440.0, t0 + 1.15);
        carrier1.frequency.exponentialRampToValueAtTime(523.25, t0 + wobbleDur);

        carrier2.type = "triangle";
        carrier2.frequency.setValueAtTime(880.0, t0);
        carrier2.frequency.exponentialRampToValueAtTime(659.25, t0 + 1.15);
        carrier2.frequency.exponentialRampToValueAtTime(783.99, t0 + wobbleDur);

        // Fast head-spin vibrato (~8.6 Hz) slowing down (~3.1 Hz) as dizziness fades
        lfo.type = "sine";
        lfo.frequency.setValueAtTime(8.6, t0);
        lfo.frequency.exponentialRampToValueAtTime(3.1, t0 + wobbleDur);

        lfoDepth1.gain.setValueAtTime(54, t0);
        lfoDepth1.gain.exponentialRampToValueAtTime(10, t0 + wobbleDur);
        lfoDepth2.gain.setValueAtTime(78, t0);
        lfoDepth2.gain.exponentialRampToValueAtTime(14, t0 + wobbleDur);

        wobbleEnv.gain.setValueAtTime(0, t0);
        wobbleEnv.gain.linearRampToValueAtTime(0.19, t0 + 0.045);
        wobbleEnv.gain.setValueAtTime(0.16, t0 + 0.85);
        wobbleEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + wobbleDur);

        overEnv.gain.setValueAtTime(0.28, t0);

        lfo.connect(lfoDepth1).connect(carrier1.frequency);
        lfo.connect(lfoDepth2).connect(carrier2.frequency);
        carrier1.connect(wobbleEnv);
        carrier2.connect(overEnv).connect(wobbleEnv);
        wobbleEnv.connect(dizzyBus);

        for (const osc of [carrier1, carrier2, lfo]) {
          osc.start(t0);
          osc.stop(t0 + wobbleDur + 0.03);
          oscs.push(osc);
        }

        // 2. Whirling compass-needle escapement ticks decelerating over the spin
        const whirOffsets = [0.01, 0.05, 0.095, 0.145, 0.205, 0.275, 0.36, 0.46, 0.58, 0.72, 0.89, 1.09];
        whirOffsets.forEach((dt, i) => {
          const arc = Math.sin((i / (whirOffsets.length - 1)) * Math.PI);
          const freq = 2750 + arc * 1350;
          ratchetTick(dizzyGraph, freq, t0 + dt, 0.28 - i * 0.014, 3.2);
        });

        // 3. Swirling Nordic frost air whoosh
        nordicNoise(dizzyGraph, t0 + 0.02, 0.92, 1400, 3600, 1.4, 0.11, {
          filterType: "bandpass",
          swell: 0.12,
          decayExp: 1.8,
          toRoom: true,
        });

        // 4. Clean True-North recovery ping as dizziness clears and the needle re-locks north
        northPing(dizzyGraph, 2093.0, t0 + 1.32, 0.48, 0.18);

        // Keep dryBus reference used and allow immediate fade-out if interrupted
        void dryBus;
        activeDizzyStop = () => {
          if (ctx.state === "closed") return;
          try {
            const now = ctx.currentTime;
            dizzyBus.gain.setValueAtTime(dizzyBus.gain.value, now);
            dizzyBus.gain.linearRampToValueAtTime(0, now + 0.04);
            for (const osc of oscs) {
              try {
                osc.stop(now + 0.05);
              } catch {
                // Oscillator may already have stopped.
              }
            }
          } catch {
            // Ignore cleanup errors on restricted contexts.
          }
        };
      });
    },

    stopDizzy() {
      stopActiveDizzy();
    },

    playBezelDrag(speed, nowMs) {
      if (nowMs - lastDragDetentMs < DRAG_DETENT_COOLDOWN_MS) return;
      lastDragDetentMs = nowMs;
      safeRun(true, (g, t0) => {
        const speedNorm = Math.max(0, Math.min(1, (speed - 2) / 24));
        const nuance = (dragDetentStep % 4) * 90;
        dragDetentStep++;
        const clickFreq = 2900 + speedNorm * 1150 + nuance;

        // Tactile machined Scandinavian watch-bezel detent click
        ratchetTick(g, clickFreq, t0, 0.15 + speedNorm * 0.12, 3.4);
        // Subtle crisp metallic ring overtone
        tone(g, 1567.98 + speedNorm * 525, t0 + 0.002, 0.038, {
          type: "sine",
          gain: 0.035 + speedNorm * 0.03,
          attack: 0.001,
          toRoom: true,
        });
      });
    },

    playHover(nowMs, isCompass = false) {
      if (nowMs - lastHoverMs < HOVER_COOLDOWN_MS) return;
      lastHoverMs = nowMs;
      // Passive hover cue: only plays once a direct click/drag has already unlocked audio
      safeRun(false, (g, t0) => {
        if (isCompass) {
          ratchetTick(g, 3550, t0, 0.09, 3.6);
        } else {
          ratchetTick(g, 3100, t0, 0.065, 3.2);
          tone(g, 2093.0, t0 + 0.004, 0.065, { type: "sine", gain: 0.025, attack: 0.003, toRoom: true });
        }
      });
    },

    dispose() {
      disposed = true;
      active = false;
      stopActiveDizzy();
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
