/**
 * Synthesized Web Audio soundscape for the landing page's 3D Default (Light & Dark) mascot:
 * a warm, tactile glass-marimba and precision-dial voice — mid-register resonant mallet
 * strikes (fundamental + authentic 4th-harmonic marimba overtone + crisp mallet tap), playful
 * elastic hop thumps, woozy wobble + orbiting dizzy stars, and subtle tactile detent ticks on
 * drag-spins inside an intimate studio room.
 *
 * Zero external assets; lazy-initialized strictly on direct user interaction with the mascot
 * (click/tap, keyboard press, or drag-spin) so page load, theme activation, and hovering stay
 * completely silent. Audio silences cleanly when switching themes, scrolling the hero out of
 * the viewport, or hiding the tab.
 */

import { createMascotAudioContext } from "../audio";
const MASTER_GAIN = 0.34;
const LOOKAHEAD_S = 0.008;
const DRAG_SPIN_COOLDOWN_MS = 78;

/** Warm F-major triad marimba fundamentals across clicks 1..3 (F4 -> A4 -> C5). */
export const DEFAULT_CLICK_FREQS: readonly number[] = [349.23, 440.0, 523.25];

/** Nimble rolled marimba flourish for the 4th-click or fast-fling dizzy spin (C5..C6). */
export const DEFAULT_DIZZY_FREQS: readonly number[] = [523.25, 587.33, 659.25, 698.46, 880.0, 1046.5];

/** Tiny orbiting "dizzy stars" glass-marimba twinkles while the mascot's head wobbles. */
export const DEFAULT_DIZZY_STAR_FREQS: readonly number[] = [1318.51, 1567.98, 1174.66, 1046.5];

/** Subtle precision-dial detent pitches cycled while spinning the mascot (F5..C6). */
export const DEFAULT_DIAL_FREQS: readonly number[] = [698.46, 783.99, 880.0, 1046.5];

interface AudioGraph {
  ctx: AudioContext;
  master: GainNode;
  dryBus: GainNode;
  wetBus?: AudioNode;
  airBus: GainNode;
}

export interface DefaultMascotSound {
  setActive(active: boolean): void;
  setViewportVisible(visible: boolean): void;
  playHopClick(clickCount: number): void;
  playDizzySpin(): void;
  playDragSpin(speed: number, nowMs: number): void;
  dispose(): void;
}

/** Generates a short, warm studio-room impulse response for intimate tactile presence. */
function buildWarmStudioIR(ctx: AudioContext, durationS = 0.72): AudioBuffer {
  const sr = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.ceil(sr * durationS));
  const ir = ctx.createBuffer(2, length, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const progress = i / length;
      const attack = Math.min(1, i / (sr * 0.006));
      const decay = Math.pow(1 - progress, 3.4);
      const white = Math.random() * 2 - 1;
      lp = lp * 0.78 + white * 0.22;
      data[i] = lp * attack * decay * 0.42;
    }
  }
  return ir;
}

/** Pure resonant sine partial routed through dry + warm studio reverb. */
function resonantTone(
  { ctx, dryBus, wetBus }: AudioGraph,
  freq: number,
  t0: number,
  durS: number,
  gain: number,
  attack = 0.0025,
  glideTo?: number,
): void {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq, t0);
  if (glideTo !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, glideTo), t0 + durS * 0.72);
  }
  env.gain.setValueAtTime(0, t0);
  env.gain.linearRampToValueAtTime(gain, t0 + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + durS);
  osc.connect(env).connect(dryBus);
  if (wetBus) env.connect(wetBus);
  osc.start(t0);
  osc.stop(t0 + durS + 0.02);
}

/** Filtered short transient burst for mallet-head contact, ceramic ticks, and soft spin air. */
function tactileBurst(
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
      rise > 0 ? Math.min(1, i / rise) * Math.pow(1 - progress, 1.8) : Math.pow(1 - progress, 3.0);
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

/**
 * One warm glass-marimba mallet strike: resonant fundamental, authentic 4th-harmonic bar
 * overtone (3.98x), and a subtle percussive mallet-head contact transient.
 */
function marimbaStrike(g: AudioGraph, freq: number, t0: number, peak: number, durS = 0.42): void {
  tactileBurst(g, t0, 0.009, Math.min(4800, freq * 3.4), freq * 2.1, 1.4, peak * 0.22);
  resonantTone(g, freq, t0, durS, peak * 0.58, 0.0025);
  resonantTone(g, freq * 3.98, t0, Math.min(0.11, durS * 0.28), peak * 0.14, 0.0015);
}

/** Soft elastic spring bounce under the mascot's hop/dizzy motion. */
function elasticBounce(g: AudioGraph, t0: number, startHz: number, peakHz: number, gain: number): void {
  resonantTone(g, startHz, t0, 0.075, gain, 0.003, peakHz);
}

/**
 * Playful woozy "spinning head" wobble tone: a warm rounded sine gliding gently down while an
 * LFO modulates its pitch like circling dizzy stars, tapering smoothly as the mascot recovers.
 */
function dizzyWobbleTone(
  { ctx, dryBus, wetBus }: AudioGraph,
  startHz: number,
  endHz: number,
  t0: number,
  durS: number,
  gain: number,
): void {
  const osc = ctx.createOscillator();
  const lfo = ctx.createOscillator();
  const lfoDepth = ctx.createGain();
  const env = ctx.createGain();

  osc.type = "sine";
  osc.frequency.setValueAtTime(startHz, t0);
  osc.frequency.exponentialRampToValueAtTime(Math.max(80, endHz), t0 + durS);

  // Fast playful spin wobble that slows down as the mascot regains balance
  lfo.type = "sine";
  lfo.frequency.setValueAtTime(9.5, t0);
  lfo.frequency.exponentialRampToValueAtTime(4.2, t0 + durS);

  lfoDepth.gain.setValueAtTime(startHz * 0.06, t0);
  lfoDepth.gain.exponentialRampToValueAtTime(Math.max(1, endHz * 0.018), t0 + durS);

  env.gain.setValueAtTime(0, t0);
  env.gain.linearRampToValueAtTime(gain, t0 + 0.045);
  env.gain.setValueAtTime(gain * 0.85, t0 + durS * 0.45);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + durS);

  lfo.connect(lfoDepth).connect(osc.frequency);
  osc.connect(env).connect(dryBus);
  if (wetBus) env.connect(wetBus);

  osc.start(t0);
  lfo.start(t0);
  osc.stop(t0 + durS + 0.025);
  lfo.stop(t0 + durS + 0.025);
}

export function createDefaultMascotSound(initiallyActive = true): DefaultMascotSound {
  let graph: AudioGraph | undefined;
  let disposed = false;
  let active = initiallyActive;
  let viewportVisible = true;
  let lastDragSpinMs = -Infinity;
  let dialStep = 0;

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
        dryBus.gain.value = 0.82;
        dryBus.connect(master);

        let wetBus: AudioNode | undefined;
        if (typeof ctx.createConvolver === "function") {
          const reverb = ctx.createConvolver();
          reverb.buffer = buildWarmStudioIR(ctx);
          const wetGain = ctx.createGain();
          wetGain.gain.value = 0.22;
          reverb.connect(wetGain).connect(master);
          wetBus = reverb;
        }

        const airBus = ctx.createGain();
        airBus.gain.value = 0.78;
        airBus.connect(master);
        if (wetBus) {
          const airWet = ctx.createGain();
          airWet.gain.value = 0.1;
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

  function triggerDizzySpin(g: AudioGraph, t0: number): void {
    // Soft airy spin whoosh + playful elastic spring lift
    tactileBurst(g, t0, 0.28, 950, 2200, 0.9, 0.14, 0.05);
    elasticBounce(g, t0, 185, 340, 0.22);

    // Nimble rolled glass-marimba flourish launching the spin (C5..C6)
    DEFAULT_DIZZY_FREQS.forEach((f, i) => {
      marimbaStrike(g, f, t0 + i * 0.045, 0.4 - i * 0.02, 0.3);
    });

    // Unmistakable warm "spinning head" woozy wobble spanning the dizzy recovery
    dizzyWobbleTone(g, 783.99, 523.25, t0 + 0.14, 1.25, 0.18);
    // Soft octave-below harmonic body so the wobble feels warm and tactile, not shrill
    dizzyWobbleTone(g, 392.0, 261.63, t0 + 0.16, 1.15, 0.1);

    // Orbiting "little dizzy stars" delicate high marimba twinkles as the head wobbles
    DEFAULT_DIZZY_STAR_FREQS.forEach((f, i) => {
      const offset = 0.34 + i * 0.24;
      resonantTone(g, f, t0 + offset, 0.26, 0.11 - i * 0.016, 0.002);
    });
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

    playHopClick(clickCount) {
      safeRun((g, t0) => {
        if (clickCount >= 4) {
          triggerDizzySpin(g, t0);
          return;
        }

        const idx = Math.max(0, Math.min(DEFAULT_CLICK_FREQS.length - 1, Math.floor(clickCount) - 1));
        const baseFreq = DEFAULT_CLICK_FREQS[idx]!;

        // Subtle elastic hop thump underneath the mallet note
        elasticBounce(g, t0, 145 + idx * 24, 235 + idx * 36, 0.2);

        if (idx === 0) {
          // Click 1 (happy hop): warm emerald glass-marimba strike + soft octave bloom
          marimbaStrike(g, baseFreq, t0, 0.62, 0.44);
          resonantTone(g, baseFreq * 2, t0 + 0.012, 0.28, 0.08, 0.003);
        } else if (idx === 1) {
          // Click 2 (wink spin): cheeky two-note marimba grace-note ("ba-ding!")
          marimbaStrike(g, baseFreq, t0, 0.5, 0.26);
          marimbaStrike(g, baseFreq * 1.1892, t0 + 0.056, 0.58, 0.4);
        } else {
          // Click 3 (momentum hop): warm radiant major-third dyad building toward dizzy
          marimbaStrike(g, baseFreq, t0, 0.56, 0.42);
          marimbaStrike(g, baseFreq * 1.2599, t0 + 0.026, 0.44, 0.46);
        }
      });
    },

    playDizzySpin() {
      safeRun((g, t0) => {
        triggerDizzySpin(g, t0);
      });
    },

    playDragSpin(speed, nowMs) {
      if (nowMs - lastDragSpinMs < DRAG_SPIN_COOLDOWN_MS) return;
      lastDragSpinMs = nowMs;
      safeRun((g, t0) => {
        const clamped = Math.max(0, Math.min(1, (speed - 3.5) / 26));
        const dialFreq = DEFAULT_DIAL_FREQS[dialStep % DEFAULT_DIAL_FREQS.length]!;
        dialStep++;

        // Precision-dial tactile detent tick (crisp ceramic micro-click + muted marimba ping)
        tactileBurst(g, t0, 0.007, 2600 + clamped * 1400, 1700, 2.2, 0.075 + clamped * 0.08);
        resonantTone(g, dialFreq, t0, 0.042, 0.1 + clamped * 0.1, 0.0015);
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
