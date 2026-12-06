/**
 * Synthesized Web Audio soundscape for the landing page's 3D Sakura mascot:
 * a Karplus-Strong plucked koto in the Japanese Hirajōshi / Sakura scale
 * (echoing Sakura's in-app `koto` voice in `lib/ui/sound.ts`), hand-blown
 * Edo glass furin wind chimes, and airy spring-breeze petal rustles inside
 * a warm stereo garden-hall reverb.
 *
 * Zero external assets; lazy-initialized on the first direct press/click on the
 * mascot so theme activation, page load, and hovering stay completely silent.
 * Audio silences cleanly when switching themes, scrolling the hero out of the
 * viewport, or hiding the tab.
 */

import { createMascotAudioContext } from "../audio";
const MASTER_GAIN = 0.34;
const LOOKAHEAD_S = 0.008;
const DRAG_SWIRL_COOLDOWN_MS = 115;
const PETAL_SHED_COOLDOWN_MS = 180;

/**
 * Ascending Hirajōshi / Sakura scale across combo clicks 1..4 (A5 -> B5 -> C6 -> E6),
 * echoing Sakura's in-app `koto` voice and building toward the 5th-click Mankai Fubuki.
 */
export const SAKURA_CLICK_FREQS: readonly number[] = [880.0, 987.77, 1046.5, 1318.51];

/** Celebratory cascading koto arpeggio for the 5-click Mankai Sakura Fubuki blizzard (A5..A6). */
export const SAKURA_FUBUKI_FREQS: readonly number[] = [880.0, 987.77, 1046.5, 1318.51, 1396.91, 1760.0];

/** Glass furin wind-chime fundamental pitch (D7, ~2349 Hz) for crisp Edo-glass clarity. */
export const SAKURA_FURIN_BASE_FREQ = 2349.32;

interface AudioGraph {
  ctx: AudioContext;
  master: GainNode;
  dryBus: GainNode;
  wetBus?: AudioNode;
  breezeBus: GainNode;
}

export interface SakuraMascotSound {
  setActive(active: boolean): void;
  setViewportVisible(visible: boolean): void;
  playBloomClick(comboLevel: number): void;
  playFurinChime(intensity?: number): void;
  playBranchShake(): void;
  playSakuraFubuki(): void;
  playDragSwirl(speed: number, nowMs: number): void;
  playPetalShed(nowMs: number): void;
  dispose(): void;
}

/** Generates a warm stereo courtyard impulse response so koto plucks and glass chimes bloom naturally. */
function buildGardenHallIR(ctx: AudioContext, durationS = 1.35): AudioBuffer {
  const sr = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.ceil(sr * durationS));
  const ir = ctx.createBuffer(2, length, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const progress = i / length;
      const attack = Math.min(1, i / (sr * 0.012));
      const decay = Math.pow(1 - progress, 2.85);
      const white = Math.random() * 2 - 1;
      lp = lp * 0.68 + white * 0.32;
      data[i] = lp * attack * decay * 0.52;
    }
  }
  return ir;
}

/**
 * Karplus-Strong plucked koto string at `freq` Hz: a gently warmed burst of noise one
 * period long, averaged and damped each pass, routed to dry + stereo garden reverb.
 */
function kotoPluck(
  { ctx, dryBus, wetBus }: AudioGraph,
  freq: number,
  t0: number,
  gain: number,
  durS = 1.05,
  damping = 0.4978,
): void {
  const sr = ctx.sampleRate || 44100;
  const n = Math.max(1, Math.floor(sr * durS));
  const period = Math.max(2, Math.round(sr / Math.max(60, freq)));
  const buf = ctx.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  const line = new Float32Array(period);
  let lp = 0;
  for (let i = 0; i < period; i++) {
    lp += 0.78 * (Math.random() * 2 - 1 - lp);
    line[i] = lp;
  }
  for (let i = 0; i < n; i++) {
    const j = i % period;
    d[i] = line[j]!;
    line[j] = damping * (line[j]! + line[(j + 1) % period]!);
  }
  const src = ctx.createBufferSource();
  const level = ctx.createGain();
  src.buffer = buf;
  level.gain.setValueAtTime(gain, t0);
  src.connect(level).connect(dryBus);
  if (wetBus) level.connect(wetBus);
  src.start(t0);
}

/** Soft pure harmonic tone routed through dry + reverb for glass bell partials and warm overtones. */
function bellPartial(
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

/** Filtered airy noise burst for spring breeze, petal rustles, and tiny glass-clapper clicks. */
function airBurst(
  { ctx, breezeBus }: AudioGraph,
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
      rise > 0 ? Math.min(1, i / rise) * Math.pow(1 - progress, 1.65) : Math.pow(1 - progress, 2.6);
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
  src.connect(filter).connect(env).connect(breezeBus);
  src.start(t0);
}

/** Synthesizes one hand-blown Edo glass furin bell strike with subtle beating shimmer and clapper tink. */
function strikeFurin(g: AudioGraph, t0: number, baseFreq: number, peak: number): void {
  // Tiny glass-clapper contact transient
  airBurst(g, t0, 0.007, 6800, 5200, 2.2, peak * 0.45);
  // Shimmering glass fundamental pair (3.4 Hz beating evokes gentle bell sway)
  bellPartial(g, baseFreq, t0, 1.15, peak * 0.42, 0.0018);
  bellPartial(g, baseFreq + 3.4, t0, 1.05, peak * 0.3, 0.0022);
  // Characteristic glassy inharmonic overtone
  bellPartial(g, baseFreq * 2.756, t0, 0.36, peak * 0.12, 0.0015);
}

export function createSakuraMascotSound(initiallyActive = true): SakuraMascotSound {
  let graph: AudioGraph | undefined;
  let disposed = false;
  let active = initiallyActive;
  let viewportVisible = true;
  let lastDragSwirlMs = -Infinity;
  let lastPetalShedMs = -Infinity;
  let swirlStep = 0;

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
        dryBus.gain.value = 0.72;
        dryBus.connect(master);

        let wetBus: AudioNode | undefined;
        if (typeof ctx.createConvolver === "function") {
          const reverb = ctx.createConvolver();
          reverb.buffer = buildGardenHallIR(ctx);
          const wetGain = ctx.createGain();
          wetGain.gain.value = 0.34;
          reverb.connect(wetGain).connect(master);
          wetBus = reverb;
        }

        const breezeBus = ctx.createGain();
        breezeBus.gain.value = 0.85;
        breezeBus.connect(master);
        if (wetBus) {
          const breezeWet = ctx.createGain();
          breezeWet.gain.value = 0.16;
          breezeBus.connect(breezeWet).connect(wetBus);
        }

        graph = { ctx, master, dryBus, wetBus, breezeBus };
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

    playBloomClick(comboLevel) {
      safeRun((g, t0) => {
        const idx = Math.max(0, Math.min(SAKURA_CLICK_FREQS.length - 1, Math.floor(comboLevel) - 1));
        const freq = SAKURA_CLICK_FREQS[idx]!;
        // Delicate petal-unfold pop + ascending koto string in Sakura scale
        airBurst(g, t0, 0.045, 2200, 3400, 1.4, 0.11, 0.008);
        kotoPluck(g, freq, t0, 0.48, 1.0);
        // Soft octave-below sympathetic string resonance on higher combo clicks
        if (comboLevel >= 2) {
          kotoPluck(g, freq * 0.5, t0 + 0.032, 0.2, 0.95);
        }
        // Bright glass bloom shimmer as Mankai approaches
        if (comboLevel >= 3) {
          bellPartial(g, freq * 2, t0 + 0.025, 0.42, 0.085, 0.004);
        }
      });
    },

    playFurinChime(intensity = 1) {
      safeRun((g, t0) => {
        const clamped = Math.max(0.4, Math.min(1.5, intensity));
        const pitch = SAKURA_FURIN_BASE_FREQ * (clamped > 1.05 ? 1.059 : 1.0);
        strikeFurin(g, t0, pitch, 0.34 * clamped);
        // Gentle secondary clapper swing as the glass bell rocks back
        strikeFurin(g, t0 + 0.165, pitch * 1.004, 0.14 * clamped);
        airBurst(g, t0, 0.14, 1500, 2500, 1.2, 0.075 * clamped, 0.03);
      });
    },

    playBranchShake() {
      safeRun((g, t0) => {
        // Soft woody bough rustle + fluttering cascade of cherry petals
        airBurst(g, t0, 0.24, 1950, 980, 0.9, 0.22, 0.035);
        airBurst(g, t0 + 0.07, 0.28, 2800, 1500, 1.15, 0.14, 0.05);
        // Delicate falling koto flutter (E6 -> C6 -> B5)
        kotoPluck(g, 1318.51, t0 + 0.02, 0.28, 0.85);
        kotoPluck(g, 1046.5, t0 + 0.095, 0.24, 0.85);
        kotoPluck(g, 987.77, t0 + 0.175, 0.2, 0.9);
      });
    },

    playSakuraFubuki() {
      safeRun((g, t0) => {
        // Sweeping spring wind gust launching the cherry-blossom blizzard
        airBurst(g, t0, 0.65, 1100, 2600, 0.85, 0.24, 0.16);
        airBurst(g, t0 + 0.28, 0.85, 2400, 1250, 0.75, 0.18, 0.18);

        // Celebratory koto arpeggio climbing the Sakura scale (A5 -> B5 -> C6 -> E6 -> F6 -> A6)
        SAKURA_FUBUKI_FREQS.forEach((f, i) => {
          kotoPluck(g, f, t0 + i * 0.088, 0.44 - i * 0.025, 1.25);
        });

        // Two shimmering glass furin chimes sparkling over the blizzard
        strikeFurin(g, t0 + 0.14, SAKURA_FURIN_BASE_FREQ, 0.28);
        strikeFurin(g, t0 + 0.48, SAKURA_FURIN_BASE_FREQ * 1.122, 0.22);
      });
    },

    playDragSwirl(speed, nowMs) {
      if (nowMs - lastDragSwirlMs < DRAG_SWIRL_COOLDOWN_MS) return;
      lastDragSwirlMs = nowMs;
      safeRun((g, t0) => {
        const clamped = Math.max(0, Math.min(1, (speed - 3) / 28));
        const freqStart = 1250 + clamped * 1100;
        const freqEnd = freqStart * 1.35;
        airBurst(g, t0, 0.14, freqStart, freqEnd, 1.1, 0.09 + clamped * 0.13, 0.03);
        // Subtle wind-chime shimmer every few swirls on fast spins
        if (clamped > 0.38 && swirlStep % 3 === 0) {
          const shimmerFreq = SAKURA_CLICK_FREQS[swirlStep % SAKURA_CLICK_FREQS.length]! * 2;
          bellPartial(g, shimmerFreq, t0 + 0.01, 0.34, 0.065 + clamped * 0.04, 0.005);
        }
        swirlStep++;
      });
    },

    playPetalShed(nowMs) {
      if (nowMs - lastPetalShedMs < PETAL_SHED_COOLDOWN_MS) return;
      lastPetalShedMs = nowMs;
      safeRun((g, t0) => {
        const freq = SAKURA_CLICK_FREQS[swirlStep % SAKURA_CLICK_FREQS.length]!;
        kotoPluck(g, freq, t0, 0.22, 0.65);
        airBurst(g, t0, 0.12, 2600, 1700, 1.3, 0.085, 0.02);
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
