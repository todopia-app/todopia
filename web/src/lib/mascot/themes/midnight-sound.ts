/**
 * Synthesized Web Audio soundscape for the landing page's 3D Midnight mascot:
 * crystalline celesta star-chimes in a dreamy night-sky Lydian/pentatonic scale,
 * descending shooting-star shimmers (echoing Midnight's in-app `meteor` voice in
 * `lib/ui/sound.ts`), an expressive two-syllable little owl hoot, and velvety
 * night-wind stardust swirls inside a deep stereo night-hall reverb.
 *
 * Zero external assets; lazy-initialized on the first direct interaction with the
 * mascot so theme activation, page load, and hovering stay completely silent.
 * Audio silences cleanly when switching themes, scrolling the hero out of the
 * viewport, or hiding the tab.
 */

import { createMascotAudioContext } from "../audio";
const MASTER_GAIN = 0.34;
const LOOKAHEAD_S = 0.008;
const DRAG_SWIRL_COOLDOWN_MS = 120;
const METEOR_COOLDOWN_MS = 180;

/**
 * Dreamy night-sky celesta scale (D5 -> E5 -> F#5 -> A5 -> B5 -> C#6 -> D6 -> E6)
 * climbed as the user paints constellation stars on the sapphire crystal.
 */
export const MIDNIGHT_STAR_FREQS: readonly number[] = [
  587.33, 659.25, 739.99, 880.0, 987.77, 1108.73, 1174.66, 1318.51,
];

/** Celebratory ascending starlight arpeggio when closing a constellation loop (D5..F#6). */
export const MIDNIGHT_CONSTELLATION_FREQS: readonly number[] = [
  587.33, 739.99, 880.0, 1108.73, 1174.66, 1479.98,
];

/** Shooting-star primary shimmer start pitch (Hz), echoing Midnight's in-app `meteor` voice. */
export const MIDNIGHT_METEOR_BASE_FREQ = 3200;

/** Two-syllable perched little owl hoot pitch targets: short "hoo" + melodic "hooo". */
export const MIDNIGHT_OWL_FREQS: readonly [number, number, number, number] = [620, 560, 585, 465];

interface AudioGraph {
  ctx: AudioContext;
  master: GainNode;
  dryBus: GainNode;
  wetBus?: AudioNode;
  airBus: GainNode;
}

export interface MidnightMascotSound {
  setActive(active: boolean): void;
  setViewportVisible(visible: boolean): void;
  playStarPlace(chainIndex: number, hasBonusLink?: boolean): void;
  playConstellationComplete(): void;
  playOwlHoot(): void;
  playMeteor(nowMs?: number): void;
  playDragSwirl(speed: number, nowMs: number): void;
  dispose(): void;
}

/** Generates a deep, velvety stereo night-sky impulse response so star chimes and meteors bloom. */
function buildNightSkyHallIR(ctx: AudioContext, durationS = 1.65): AudioBuffer {
  const sr = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.ceil(sr * durationS));
  const ir = ctx.createBuffer(2, length, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const progress = i / length;
      const attack = Math.min(1, i / (sr * 0.016));
      const decay = Math.pow(1 - progress, 2.65);
      const white = Math.random() * 2 - 1;
      lp = lp * 0.74 + white * 0.26;
      data[i] = lp * attack * decay * 0.54;
    }
  }
  return ir;
}

/** Pure oscillator tone with optional pitch glide, routed through dry + stereo night-sky reverb. */
function skyTone(
  { ctx, dryBus, wetBus }: AudioGraph,
  freq: number,
  t0: number,
  durS: number,
  gain: number,
  {
    type = "sine",
    attack = 0.004,
    glideTo,
    glideAt = 0.85,
  }: { type?: OscillatorType; attack?: number; glideTo?: number; glideAt?: number } = {},
): void {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (glideTo !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, glideTo), t0 + durS * glideAt);
  }
  env.gain.setValueAtTime(0, t0);
  env.gain.linearRampToValueAtTime(gain, t0 + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + durS);
  osc.connect(env).connect(dryBus);
  if (wetBus) env.connect(wetBus);
  osc.start(t0);
  osc.stop(t0 + durS + 0.03);
}

/** Bandpass-filtered airy noise burst for stardust twinkles, owl wing flutters, and night-wind swirls. */
function stardustAir(
  { ctx, airBus }: AudioGraph,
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
      rise > 0 ? Math.min(1, i / rise) * Math.pow(1 - progress, 1.75) : Math.pow(1 - progress, 2.5);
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
  src.connect(filter).connect(env).connect(airBus);
  src.start(t0);
}

/** Crystalline celesta star chime: warm sine core + glassy octave + delicate upper sparkle partial. */
function celestaStar(g: AudioGraph, freq: number, t0: number, gain: number, durS = 0.92): void {
  skyTone(g, freq, t0, durS, gain * 0.62, { attack: 0.003 });
  skyTone(g, freq * 2, t0, durS * 0.58, gain * 0.24, { attack: 0.002 });
  skyTone(g, freq * 4, t0 + 0.004, durS * 0.24, gain * 0.075, { attack: 0.0015 });
}

/** Shooting-star descending shimmer echoing Midnight's in-app `meteor` voice. */
function meteorShimmer(g: AudioGraph, t0: number, pitchRatio = 1, gain = 0.3): void {
  const f1 = MIDNIGHT_METEOR_BASE_FREQ * pitchRatio;
  const f2 = 4800 * pitchRatio;
  skyTone(g, f1, t0, 0.34, gain * 0.88, { attack: 0.005, glideTo: 1400 * pitchRatio, glideAt: 0.9 });
  skyTone(g, f2, t0, 0.24, gain * 0.38, { attack: 0.004, glideTo: 2100 * pitchRatio, glideAt: 0.9 });
  stardustAir(g, t0, 0.26, 7200 * pitchRatio, 3800 * pitchRatio, 0.7, gain * 0.42, 0.015);
}

/** One soft woody ocarina-like syllable of the perched little Midnight Owl's hoot. */
function owlSyllable(
  g: AudioGraph,
  freqStart: number,
  freqEnd: number,
  t0: number,
  durS: number,
  gain: number,
): void {
  skyTone(g, freqStart, t0, durS, gain, { attack: 0.024, glideTo: freqEnd, glideAt: 0.82 });
  skyTone(g, freqStart * 2, t0, durS * 0.72, gain * 0.14, {
    type: "triangle",
    attack: 0.028,
    glideTo: freqEnd * 2,
    glideAt: 0.82,
  });
  stardustAir(g, t0, durS * 0.65, freqStart * 2.2, freqEnd * 1.9, 3.2, gain * 0.18, 0.025);
}

export function createMidnightMascotSound(initiallyActive = true): MidnightMascotSound {
  let graph: AudioGraph | undefined;
  let disposed = false;
  let active = initiallyActive;
  let viewportVisible = true;
  let lastDragSwirlMs = -Infinity;
  let lastMeteorMs = -Infinity;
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
        dryBus.gain.value = 0.68;
        dryBus.connect(master);

        let wetBus: AudioNode | undefined;
        if (typeof ctx.createConvolver === "function") {
          const reverb = ctx.createConvolver();
          reverb.buffer = buildNightSkyHallIR(ctx);
          const wetGain = ctx.createGain();
          wetGain.gain.value = 0.38;
          reverb.connect(wetGain).connect(master);
          wetBus = reverb;
        }

        const airBus = ctx.createGain();
        airBus.gain.value = 0.82;
        airBus.connect(master);
        if (wetBus) {
          const airWet = ctx.createGain();
          airWet.gain.value = 0.2;
          airBus.connect(airWet).connect(wetBus);
        }

        graph = { ctx, master, dryBus, wetBus, airBus };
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

    playStarPlace(chainIndex, hasBonusLink = false) {
      safeRun((g, t0) => {
        const normalized = Math.max(0, Math.floor(chainIndex) - 1);
        const freq = MIDNIGHT_STAR_FREQS[normalized % MIDNIGHT_STAR_FREQS.length]!;
        celestaStar(g, freq, t0, 0.44, 0.92);
        // Tiny stardust sparkle puff on star placement
        stardustAir(g, t0, 0.055, 4200, 6200, 1.8, 0.09, 0.008);
        // Warm harmonic shimmer when a glowing constellation thread snaps to a nearby star
        if (hasBonusLink) {
          skyTone(g, freq * 1.5, t0 + 0.032, 0.56, 0.14, { attack: 0.004 });
        }
      });
    },

    playConstellationComplete() {
      safeRun((g, t0) => {
        // Ascending celestial harp / celesta arpeggio across the completed constellation
        MIDNIGHT_CONSTELLATION_FREQS.forEach((f, i) => {
          celestaStar(g, f, t0 + i * 0.072, 0.36 - i * 0.02, 1.2);
        });
        // Twin shooting-star shimmers arcing across the night sky
        meteorShimmer(g, t0 + 0.09, 1.0, 0.28);
        meteorShimmer(g, t0 + 0.27, 1.18, 0.22);
      });
    },

    playOwlHoot() {
      safeRun((g, t0) => {
        const [s1Start, s1End, s2Start, s2End] = MIDNIGHT_OWL_FREQS;
        // Soft feathery wing-flutter rustle as the perched owl hops and spins
        stardustAir(g, t0, 0.14, 1400, 920, 1.1, 0.13, 0.02);
        // Expressive little "hoo — hooo" owl call
        owlSyllable(g, s1Start, s1End, t0 + 0.01, 0.13, 0.34);
        owlSyllable(g, s2Start, s2End, t0 + 0.17, 0.26, 0.38);
        // Gold shooting star launched by the owl's spin
        meteorShimmer(g, t0 + 0.12, 1.06, 0.2);
      });
    },

    playMeteor(nowMs) {
      if (nowMs !== undefined) {
        if (nowMs - lastMeteorMs < METEOR_COOLDOWN_MS) return;
        lastMeteorMs = nowMs;
      }
      safeRun((g, t0) => {
        meteorShimmer(g, t0, 1.0, 0.3);
      });
    },

    playDragSwirl(speed, nowMs) {
      if (nowMs - lastDragSwirlMs < DRAG_SWIRL_COOLDOWN_MS) return;
      lastDragSwirlMs = nowMs;
      safeRun((g, t0) => {
        const clamped = Math.max(0, Math.min(1, (speed - 3.5) / 28));
        const freqStart = 1100 + clamped * 1200;
        const freqEnd = freqStart * 1.45;
        stardustAir(g, t0, 0.15, freqStart, freqEnd, 1.25, 0.08 + clamped * 0.12, 0.03);
        // Delicate starlight twinkle every few swirls on brisk drags
        if (clamped > 0.34 && swirlStep % 3 === 0) {
          const twinkleFreq = MIDNIGHT_STAR_FREQS[swirlStep % MIDNIGHT_STAR_FREQS.length]! * 2;
          skyTone(g, twinkleFreq, t0 + 0.012, 0.36, 0.07 + clamped * 0.04, { attack: 0.004 });
        }
        swirlStep++;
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
