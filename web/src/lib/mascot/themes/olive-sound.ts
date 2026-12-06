/**
 * Synthesized Web Audio soundscape for the landing page's 3D Olive mascot:
 * warm, viscous golden-oil blups (echoing Olive's in-app `oil` voice in
 * `lib/ui/sound.ts`), blown-glass vessel resonance, Tuscan cruet pours,
 * Mediterranean olive plucks & leaf rustles, and a celebratory harvest-overflow
 * cascade inside a warm stereo courtyard reverb.
 *
 * Zero external assets; lazy-initialized on the first direct press/click or drag
 * on the mascot so page load, theme activation, and hovering stay completely
 * silent. Audio silences cleanly when switching themes, scrolling the hero out
 * of the viewport, or hiding the tab.
 */

import { createMascotAudioContext } from "../audio";
const MASTER_GAIN = 0.34;
const LOOKAHEAD_S = 0.008;
const DRAG_SLOSH_COOLDOWN_MS = 125;
const OVERFLOW_DRIP_COOLDOWN_MS = 220;

/** Base frequency (Hz) for Olive's signature round golden-oil "blup" voice (matches `lib/ui/sound.ts`). */
export const OLIVE_BLUP_BASE_FREQ = 180;

/** Rising major arpeggio ratios for the 100% Golden Oil Harvest Overflow climax (matches `playDayClosed("oil")`). */
export const OLIVE_HARVEST_RATIOS: readonly number[] = [1, 1.26, 1.5, 2];

/** Subtle pitch multipliers per Mediterranean olive cultivar (Spanish, Castelvetrano, Kalamata). */
export const OLIVE_CULTIVAR_PITCHES: readonly number[] = [1.0, 1.12, 0.9];

interface AudioGraph {
  ctx: AudioContext;
  master: GainNode;
  dryBus: GainNode;
  wetBus?: AudioNode;
  liquidBus: GainNode;
}

export interface OliveMascotSound {
  setActive(active: boolean): void;
  setViewportVisible(visible: boolean): void;
  playCruetPour(fillProgress?: number): void;
  playOrbPop(fillProgress?: number): void;
  playOrbSwallow(fillProgress?: number): void;
  playOlivePluck(cultivarIndex?: number): void;
  playOliveSwallow(cultivarIndex?: number, fillProgress?: number): void;
  playBranchRustle(): void;
  playBodySlosh(clickCount: number, fillProgress?: number): void;
  playDragSlosh(speed: number, fillProgress: number, nowMs: number): void;
  playHarvestOverflow(): void;
  playOverflowDrip(nowMs: number): void;
  dispose(): void;
}

/** Generates a warm, compact stereo stone-courtyard impulse response for blown glass and liquid resonance. */
function buildCourtyardIR(ctx: AudioContext, durationS = 0.95): AudioBuffer {
  const sr = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.ceil(sr * durationS));
  const ir = ctx.createBuffer(2, length, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const progress = i / length;
      const attack = Math.min(1, i / (sr * 0.01));
      const decay = Math.pow(1 - progress, 3.1);
      const white = Math.random() * 2 - 1;
      lp = lp * 0.74 + white * 0.26;
      data[i] = lp * attack * decay * 0.48;
    }
  }
  return ir;
}

/**
 * Olive's signature round viscous "blup": a warm sine sweeping upward with a soft
 * harmonic overtone, routed to dry + subtle courtyard reverb.
 */
function oilBlup(
  { ctx, dryBus, wetBus }: AudioGraph,
  baseFreq: number,
  peakFreq: number,
  t0: number,
  durS: number,
  gain: number,
  glideAt = 0.52,
): void {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(Math.max(40, baseFreq), t0);
  osc.frequency.exponentialRampToValueAtTime(Math.max(50, peakFreq), t0 + durS * glideAt);
  env.gain.setValueAtTime(0, t0);
  env.gain.linearRampToValueAtTime(gain, t0 + 0.005);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + durS);
  osc.connect(env).connect(dryBus);
  if (wetBus) env.connect(wetBus);
  osc.start(t0);
  osc.stop(t0 + durS + 0.02);

  // Soft 2x liquid overtone echoing Olive's in-app `oil` voice
  const over = ctx.createOscillator();
  const overEnv = ctx.createGain();
  over.type = "sine";
  over.frequency.setValueAtTime(Math.max(80, baseFreq * 2), t0 + 0.018);
  over.frequency.exponentialRampToValueAtTime(Math.max(100, peakFreq * 1.85), t0 + Math.min(durS, 0.09));
  overEnv.gain.setValueAtTime(0, t0 + 0.018);
  overEnv.gain.linearRampToValueAtTime(gain * 0.22, t0 + 0.022);
  overEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.max(0.06, durS * 0.68));
  over.connect(overEnv).connect(dryBus);
  if (wetBus) overEnv.connect(wetBus);
  over.start(t0 + 0.018);
  over.stop(t0 + Math.max(0.08, durS * 0.72) + 0.02);
}

/** Pure resonant blown-glass tone for crystal vessel taps, cruet clinks, and golden shimmer. */
function glassTone(
  { ctx, dryBus, wetBus }: AudioGraph,
  freq: number,
  t0: number,
  durS: number,
  gain: number,
  attack = 0.0025,
): void {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq, t0);
  env.gain.setValueAtTime(0, t0);
  env.gain.linearRampToValueAtTime(gain, t0 + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + durS);
  osc.connect(env).connect(dryBus);
  if (wetBus) env.connect(wetBus);
  osc.start(t0);
  osc.stop(t0 + durS + 0.025);
}

/** Bandpass-filtered noise burst for silky oil pours, viscous sloshes, stem snaps, and olive-leaf rustles. */
function liquidNoise(
  { ctx, liquidBus }: AudioGraph,
  t0: number,
  durS: number,
  freqStart: number,
  freqEnd: number,
  q: number,
  gain: number,
  swellS = 0,
): void {
  const sr = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.ceil(sr * durS));
  const buf = ctx.createBuffer(1, length, sr);
  const data = buf.getChannelData(0);
  const rise = swellS > 0 ? Math.max(1, Math.ceil(sr * swellS)) : 0;
  for (let i = 0; i < length; i++) {
    const progress = i / length;
    const shape =
      rise > 0 ? Math.min(1, i / rise) * Math.pow(1 - progress, 1.55) : Math.pow(1 - progress, 2.5);
    data[i] = (Math.random() * 2 - 1) * shape;
  }
  const src = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const env = ctx.createGain();
  src.buffer = buf;
  filter.type = "bandpass";
  filter.frequency.setValueAtTime(freqStart, t0);
  if (freqEnd !== freqStart) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(80, freqEnd), t0 + durS);
  }
  filter.Q.setValueAtTime(q, t0);
  env.gain.setValueAtTime(gain, t0);
  src.connect(filter).connect(env).connect(liquidBus);
  src.start(t0);
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
}

export function createOliveMascotSound(initiallyActive = true): OliveMascotSound {
  let graph: AudioGraph | undefined;
  let disposed = false;
  let active = initiallyActive;
  let viewportVisible = true;
  let lastDragSloshMs = -Infinity;
  let lastOverflowDripMs = -Infinity;
  let sloshStep = 0;
  let dripStep = 0;

  function canSound(): boolean {
    if (disposed || !active || !viewportVisible) return false;
    if (typeof document !== "undefined" && document.hidden) return false;
    return true;
  }

  function syncMasterGain(rampS = 0): void {
    if (!graph || graph.ctx.state === "closed") return;
    try {
      const target = canSound() ? MASTER_GAIN : 0;
      const t = graph.ctx.currentTime;
      graph.master.gain.cancelScheduledValues?.(t);
      if (rampS > 0 && target === 0) {
        const current = Math.max(0.0001, graph.master.gain.value || MASTER_GAIN);
        graph.master.gain.setValueAtTime(current, t);
        graph.master.gain.exponentialRampToValueAtTime(0.0001, t + rampS);
        graph.master.gain.setValueAtTime(0, t + rampS + 0.01);
      } else {
        graph.master.gain.setValueAtTime(target, t);
      }
    } catch {
      // Ignore gain errors on restricted audio contexts.
    }
  }

  function getGraph(): AudioGraph | undefined {
    if (!canSound()) return undefined;
    if (!graph) {
      if (typeof AudioContext === "undefined") return undefined;
      try {
        const ctx = createMascotAudioContext();
        const master = ctx.createGain();
        master.gain.value = MASTER_GAIN;
        master.connect(ctx.destination);

        const dryBus = ctx.createGain();
        dryBus.gain.value = 0.78;
        dryBus.connect(master);

        let wetBus: AudioNode | undefined;
        if (typeof ctx.createConvolver === "function") {
          const reverb = ctx.createConvolver();
          reverb.buffer = buildCourtyardIR(ctx);
          const wetGain = ctx.createGain();
          wetGain.gain.value = 0.28;
          reverb.connect(wetGain).connect(master);
          wetBus = reverb;
        }

        const liquidBus = ctx.createGain();
        liquidBus.gain.value = 0.84;
        liquidBus.connect(master);
        if (wetBus) {
          const liquidWet = ctx.createGain();
          liquidWet.gain.value = 0.14;
          liquidBus.connect(liquidWet).connect(wetBus);
        }

        graph = { ctx, master, dryBus, wetBus, liquidBus };
      } catch {
        return undefined;
      }
    }
    const state: string = graph.ctx.state;
    if (state === "closed") return undefined;
    if (state === "suspended" || state === "interrupted") {
      graph.ctx.resume().catch(() => {});
    }
    return graph;
  }

  function safeRun(fn: (g: AudioGraph, t0: number) => void): void {
    if (!canSound()) return;
    try {
      const g = getGraph();
      if (!g) return;
      fn(g, g.ctx.currentTime + LOOKAHEAD_S);
    } catch {
      // Never break the 3D mascot if Web Audio fails or is blocked.
    }
  }

  const onDocumentVisibilityChange = () => {
    syncMasterGain(0.12);
  };
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onDocumentVisibilityChange);
  }

  return {
    setActive(nextActive) {
      active = nextActive;
      syncMasterGain(nextActive ? 0 : 0.15);
    },

    setViewportVisible(visible) {
      viewportVisible = visible;
      syncMasterGain(visible ? 0 : 0.15);
    },

    playCruetPour(fillProgress = 0) {
      safeRun((g, t0) => {
        const fill = clamp01(fillProgress);
        const pitchLift = 1 + fill * 0.24;

        // Delicate brass-spout & glass-cruet tilt clink
        glassTone(g, 1568 * pitchLift, t0, 0.24, 0.11, 0.002);
        glassTone(g, 2489 * pitchLift, t0 + 0.008, 0.14, 0.045, 0.002);

        // Silky golden oil pouring stream rising gently as the vessel fills
        liquidNoise(g, t0 + 0.09, 0.86, 620 * pitchLift, 1120 * pitchLift, 1.4, 0.16, 0.16);

        // Three warm viscous gulps while the oil arcs into the open mouth
        const gulpOffsets = [0.2, 0.44, 0.68];
        gulpOffsets.forEach((dt, i) => {
          const stepLift = pitchLift * (1 + i * 0.09);
          oilBlup(g, OLIVE_BLUP_BASE_FREQ * stepLift, 390 * stepLift, t0 + dt, 0.15, 0.36 - i * 0.03);
        });
      });
    },

    playOrbPop(fillProgress = 0) {
      safeRun((g, t0) => {
        const fill = clamp01(fillProgress);
        const lift = 1.18 + fill * 0.28;
        // Glossy floating oil-drop pop + tiny sunlit glass sparkle
        oilBlup(g, OLIVE_BLUP_BASE_FREQ * lift, 460 * lift, t0, 0.12, 0.42, 0.45);
        glassTone(g, 1318.5 * lift, t0 + 0.008, 0.26, 0.09, 0.003);
        liquidNoise(g, t0, 0.045, 1600, 2600, 1.6, 0.08, 0.005);
      });
    },

    playOrbSwallow(fillProgress = 0) {
      safeRun((g, t0) => {
        const fill = clamp01(fillProgress);
        const lift = 0.96 + fill * 0.24;
        // Soft round golden gulp when the oil streak lands in the mouth
        oilBlup(g, OLIVE_BLUP_BASE_FREQ * lift, 375 * lift, t0, 0.14, 0.34, 0.52);
      });
    },

    playOlivePluck(cultivarIndex = 0) {
      safeRun((g, t0) => {
        const idx = ((Math.floor(cultivarIndex) % OLIVE_CULTIVAR_PITCHES.length) + OLIVE_CULTIVAR_PITCHES.length) %
          OLIVE_CULTIVAR_PITCHES.length;
        const mult = OLIVE_CULTIVAR_PITCHES[idx]!;
        // Crisp woody stem snap + soft olive-leaf rustle + light toss pop
        liquidNoise(g, t0, 0.022, 2400 * mult, 1300 * mult, 2.2, 0.2, 0.002);
        liquidNoise(g, t0 + 0.015, 0.15, 1900, 1150, 1.1, 0.11, 0.025);
        oilBlup(g, 240 * mult, 420 * mult, t0 + 0.008, 0.085, 0.2, 0.45);
      });
    },

    playOliveSwallow(cultivarIndex = 0, fillProgress = 0) {
      safeRun((g, t0) => {
        const idx = ((Math.floor(cultivarIndex) % OLIVE_CULTIVAR_PITCHES.length) + OLIVE_CULTIVAR_PITCHES.length) %
          OLIVE_CULTIVAR_PITCHES.length;
        const mult = OLIVE_CULTIVAR_PITCHES[idx]! * (0.94 + clamp01(fillProgress) * 0.2);
        // Deep, juicy submerged "ploop!" as the olive drops into the belly oil
        oilBlup(g, 155 * mult, 360 * mult, t0, 0.17, 0.46, 0.5);
        liquidNoise(g, t0 + 0.01, 0.09, 980, 1650, 1.4, 0.1, 0.012);
        // Gentle blown-glass belly resonance
        glassTone(g, 587.33 * mult, t0 + 0.015, 0.34, 0.085, 0.006);
      });
    },

    playBranchRustle() {
      safeRun((g, t0) => {
        // Warm Mediterranean breeze through silvery-green olive leaves
        liquidNoise(g, t0, 0.22, 2100, 1050, 0.95, 0.19, 0.035);
        liquidNoise(g, t0 + 0.06, 0.24, 2900, 1550, 1.2, 0.12, 0.045);
      });
    },

    playBodySlosh(clickCount, fillProgress = 0) {
      safeRun((g, t0) => {
        const fill = clamp01(fillProgress);
        // Blown-glass vessel tap: fuller glass resonates slightly deeper & warmer
        const baseGlass = (clickCount % 2 === 1 ? 659.25 : 783.99) * (1.06 - fill * 0.14);
        glassTone(g, baseGlass, t0, 0.42, 0.16, 0.0025);
        glassTone(g, baseGlass * 2.02, t0 + 0.006, 0.22, 0.055, 0.002);
        // Viscous internal oil slosh + cheerful mini blup
        liquidNoise(g, t0 + 0.01, 0.18, 540 + fill * 240, 1180 + fill * 220, 1.25, 0.16, 0.035);
        oilBlup(g, OLIVE_BLUP_BASE_FREQ * (1 + fill * 0.18), 360 * (1 + fill * 0.18), t0 + 0.025, 0.12, 0.3, 0.5);
      });
    },

    playDragSlosh(speed, fillProgress, nowMs) {
      if (nowMs - lastDragSloshMs < DRAG_SLOSH_COOLDOWN_MS) return;
      lastDragSloshMs = nowMs;
      safeRun((g, t0) => {
        const clamped = Math.max(0, Math.min(1, (speed - 3) / 26));
        const fill = clamp01(fillProgress);
        const fStart = 420 + clamped * 480 + fill * 180;
        const fEnd = fStart * 1.42;
        liquidNoise(g, t0, 0.15, fStart, fEnd, 1.2, 0.08 + clamped * 0.14, 0.035);
        // Soft swirling oil bubble blup on brisk drags
        if (clamped > 0.35 && sloshStep % 2 === 0) {
          const mult = 0.95 + (sloshStep % 4) * 0.09 + fill * 0.15;
          oilBlup(g, OLIVE_BLUP_BASE_FREQ * mult, 340 * mult, t0 + 0.015, 0.1, 0.16 + clamped * 0.1, 0.48);
        }
        sloshStep++;
      });
    },

    playHarvestOverflow() {
      safeRun((g, t0) => {
        // Silky brimming golden-oil cascade pouring over the glass rim
        liquidNoise(g, t0, 0.72, 680, 1420, 0.95, 0.2, 0.14);
        liquidNoise(g, t0 + 0.32, 0.9, 1280, 740, 0.85, 0.15, 0.18);

        // Celebratory rising golden-oil blup arpeggio (1, 1.26, 1.5, 2) echoing `playDayClosed("oil")`
        OLIVE_HARVEST_RATIOS.forEach((ratio, i) => {
          oilBlup(g, OLIVE_BLUP_BASE_FREQ * ratio, 385 * ratio, t0 + i * 0.115, 0.16, 0.42 - i * 0.03);
        });

        // Warm sunlit blown-glass chord blooming over the overflow
        glassTone(g, 587.33, t0 + 0.12, 0.95, 0.11, 0.01);
        glassTone(g, 739.99, t0 + 0.22, 0.9, 0.095, 0.01);
        glassTone(g, 880.0, t0 + 0.32, 1.05, 0.085, 0.01);
      });
    },

    playOverflowDrip(nowMs) {
      if (nowMs - lastOverflowDripMs < OVERFLOW_DRIP_COOLDOWN_MS) return;
      lastOverflowDripMs = nowMs;
      safeRun((g, t0) => {
        const mult = 1.22 + (dripStep % 3) * 0.11;
        dripStep++;
        oilBlup(g, OLIVE_BLUP_BASE_FREQ * mult, 430 * mult, t0, 0.095, 0.18, 0.45);
      });
    },

    dispose() {
      disposed = true;
      active = false;
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onDocumentVisibilityChange);
      }
      const current = graph;
      graph = undefined;
      if (current && current.ctx.state !== "closed") {
        current.ctx.close().catch(() => {});
      }
    },
  };
}
