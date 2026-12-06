/**
 * Synthesized Web Audio soundscape for the landing page's 3D OLED mascot.
 *
 * Zero external assets; lazy-initialized on the first user gesture so page load
 * stays silent and autoplay-safe. Passive cues (hover, idle scanline, dizzy)
 * only fire once the AudioContext is already running.
 */

import { createMascotAudioContext } from "../audio";
const MASTER_GAIN = 0.22;
const LOOKAHEAD_S = 0.005;
const DRAG_TICK_COOLDOWN_MS = 65;
const HOVER_COOLDOWN_MS = 260;
const DIZZY_COOLDOWN_MS = 450;

/** Pentatonic climb across combo clicks 1..6 (C5 -> C6) building toward the 7th-click overclock. */
export const OLED_CLICK_FREQS: readonly number[] = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];

/** 4-step digital glitch frequencies echoing OLED's `stutter` voice in `lib/ui/sound.ts`. */
const OVERCLOCK_STUTTER_FREQS: readonly number[] = [1568, 2349, 1175, 1760];
const OVERCLOCK_MID_FREQS: readonly number[] = [1760, 1318.5, 2093];
const REBOOT_TICK_FREQS: readonly number[] = [659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51];

interface AudioGraph {
  ctx: AudioContext;
  master: GainNode;
}

interface ToneOpts {
  type?: OscillatorType;
  gain?: number;
  attack?: number;
  glideTo?: number;
  glideAt?: number;
}

export interface OledMascotSound {
  setViewportVisible(visible: boolean): void;
  playClick(comboStreak: number): void;
  playOverclock(): void;
  playRebootComplete(): void;
  playDragTick(speed: number, nowMs: number): void;
  playDizzy(nowMs: number): void;
  playActivate(): void;
  playNudge(): void;
  playHover(nowMs: number): void;
  playScanline(): void;
  dispose(): void;
}

function tone(
  { ctx, master }: AudioGraph,
  freq: number,
  t0: number,
  dur: number,
  { type = "sine", gain = 0.25, attack = 0.004, glideTo, glideAt = 0.8 }: ToneOpts = {},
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
  osc.connect(env).connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

/** Soft-edged digital square blip under a lowpass filter (crisp micro-LED character without harshness). */
function blip(
  { ctx, master }: AudioGraph,
  freq: number,
  t0: number,
  dur: number,
  gain: number,
  cutoff = 3500,
): void {
  const osc = ctx.createOscillator();
  const lp = ctx.createBiquadFilter();
  const env = ctx.createGain();
  osc.type = "square";
  osc.frequency.setValueAtTime(freq, t0);
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(cutoff, t0);
  const attack = Math.min(0.003, dur * 0.15);
  const hold = Math.max(attack, dur * 0.72);
  env.gain.setValueAtTime(0, t0);
  env.gain.linearRampToValueAtTime(gain, t0 + attack);
  env.gain.setValueAtTime(gain, t0 + hold);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(lp).connect(env).connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.015);
}

/** Short bandpass noise transient for tactile glass/crystal tap feel. */
function noiseTick(
  { ctx, master }: AudioGraph,
  t0: number,
  dur: number,
  freq: number,
  q: number,
  gain: number,
): void {
  const sampleRate = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.ceil(sampleRate * dur));
  const buf = ctx.createBuffer(1, length, sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < length; i++) {
    const decay = 1 - i / length;
    data[i] = (Math.random() * 2 - 1) * decay * decay * decay;
  }
  const src = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const env = ctx.createGain();
  src.buffer = buf;
  filter.type = "bandpass";
  filter.frequency.setValueAtTime(freq, t0);
  filter.Q.setValueAtTime(q, t0);
  env.gain.setValueAtTime(gain, t0);
  src.connect(filter).connect(env).connect(master);
  src.start(t0);
}

export function createOledMascotSound(): OledMascotSound {
  let graph: AudioGraph | undefined;
  let disposed = false;
  let viewportVisible = true;
  let lastDragTickMs = -Infinity;
  let lastHoverMs = -Infinity;
  let lastDizzyMs = -Infinity;
  let dragStep = 0;

  function getGraph(allowCreate: boolean): AudioGraph | undefined {
    if (disposed) return undefined;
    if (!graph) {
      if (!allowCreate || typeof AudioContext === "undefined") return undefined;
      try {
        const ctx = createMascotAudioContext();
        const master = ctx.createGain();
        master.gain.value = MASTER_GAIN;
        master.connect(ctx.destination);
        graph = { ctx, master };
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
    if (!viewportVisible) return;
    try {
      const g = getGraph(allowCreate);
      if (!g) return;
      fn(g, g.ctx.currentTime + LOOKAHEAD_S);
    } catch {
      // Never break the 3D mascot if Web Audio fails or is blocked.
    }
  }

  return {
    setViewportVisible(visible) {
      viewportVisible = visible;
      if (!graph || graph.ctx.state === "closed") return;
      try {
        const t = graph.ctx.currentTime;
        graph.master.gain.setValueAtTime(visible ? MASTER_GAIN : 0, t);
      } catch {
        // Ignore gain errors on restricted audio contexts.
      }
    },

    playClick(comboStreak) {
      safeRun(true, (g, t0) => {
        const idx = Math.max(0, Math.min(OLED_CLICK_FREQS.length - 1, Math.floor(comboStreak) - 1));
        const baseFreq = OLED_CLICK_FREQS[idx]!;
        noiseTick(g, t0, 0.008, 4200, 1.4, 0.14);
        blip(g, baseFreq, t0, 0.036, 0.15, 3400);
        tone(g, baseFreq * 2, t0 + 0.004, 0.15, {
          type: "sine",
          gain: 0.17,
          attack: 0.003,
          glideTo: baseFreq * 2.025,
          glideAt: 0.6,
        });
        if (comboStreak >= 4) {
          // Star-eyes sparkle overtone
          tone(g, baseFreq * 3, t0 + 0.028, 0.18, {
            type: "sine",
            gain: 0.095,
            attack: 0.004,
          });
        }
      });
    },

    playOverclock() {
      safeRun(true, (g, t0) => {
        // Phase 1: 4-step RGB chromatic glitch stutter + punchy sub drop
        OVERCLOCK_STUTTER_FREQS.forEach((f, i) => {
          blip(g, f, t0 + i * 0.065, 0.032, 0.19 - i * 0.02, 3800);
        });
        tone(g, 150, t0, 0.24, {
          type: "sine",
          gain: 0.34,
          attack: 0.004,
          glideTo: 52,
          glideAt: 0.85,
        });
        noiseTick(g, t0, 0.018, 2800, 0.9, 0.2);

        // Phase 2: secondary mid-overclock glitch beat (aligned with 0.58 s visual glitch)
        OVERCLOCK_MID_FREQS.forEach((f, i) => {
          blip(g, f, t0 + 0.58 + i * 0.055, 0.026, 0.13 - i * 0.015, 3400);
        });

        // Phase 3: ascending micro-LED reboot progress bar ticks (0.90 s .. 1.55 s)
        REBOOT_TICK_FREQS.forEach((f, i) => {
          blip(g, f, t0 + 0.92 + i * 0.115, 0.022, 0.095 + i * 0.008, 3200);
        });
      });
    },

    playRebootComplete() {
      safeRun(false, (g, t0) => {
        // Clean "system online" major triad chime
        const notes = [1046.5, 1318.51, 1567.98];
        notes.forEach((f, i) => {
          tone(g, f, t0 + i * 0.038, 0.34 - i * 0.03, {
            type: "sine",
            gain: 0.16 - i * 0.02,
            attack: 0.004,
          });
        });
      });
    },

    playDragTick(speed, nowMs) {
      if (nowMs - lastDragTickMs < DRAG_TICK_COOLDOWN_MS) return;
      lastDragTickMs = nowMs;
      safeRun(true, (g, t0) => {
        const clamped = Math.max(0, Math.min(1, (speed - 4.5) / 28));
        const freq = 920 + clamped * 1150 + (dragStep % 3) * 140;
        dragStep++;
        blip(g, freq, t0, 0.018, 0.055 + clamped * 0.04, 2800);
      });
    },

    playDizzy(nowMs) {
      if (nowMs - lastDizzyMs < DIZZY_COOLDOWN_MS) return;
      lastDizzyMs = nowMs;
      safeRun(false, (g, t0) => {
        const { ctx, master } = g;
        const osc = ctx.createOscillator();
        const vib = ctx.createOscillator();
        const vibDepth = ctx.createGain();
        const env = ctx.createGain();

        osc.type = "triangle";
        osc.frequency.setValueAtTime(580, t0);
        osc.frequency.exponentialRampToValueAtTime(340, t0 + 0.34);

        vib.type = "sine";
        vib.frequency.setValueAtTime(11, t0);
        vibDepth.gain.setValueAtTime(42, t0);
        vib.connect(vibDepth).connect(osc.frequency);

        env.gain.setValueAtTime(0, t0);
        env.gain.linearRampToValueAtTime(0.14, t0 + 0.02);
        env.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.36);

        osc.connect(env).connect(master);
        osc.start(t0);
        vib.start(t0);
        osc.stop(t0 + 0.38);
        vib.stop(t0 + 0.38);
      });
    },

    playActivate() {
      safeRun(true, (g, t0) => {
        const notes = [523.25, 783.99, 1046.5];
        notes.forEach((f, i) => {
          blip(g, f, t0 + i * 0.045, 0.028, 0.11, 3400);
          tone(g, f * 2, t0 + i * 0.045, 0.18, {
            type: "sine",
            gain: 0.09,
            attack: 0.004,
          });
        });
      });
    },

    playNudge() {
      safeRun(true, (g, t0) => {
        blip(g, 783.99, t0, 0.024, 0.1, 3200);
        blip(g, 1046.5, t0 + 0.045, 0.028, 0.11, 3400);
      });
    },

    playHover(nowMs) {
      if (nowMs - lastHoverMs < HOVER_COOLDOWN_MS) return;
      lastHoverMs = nowMs;
      safeRun(false, (g, t0) => {
        tone(g, 1760, t0, 0.09, {
          type: "sine",
          gain: 0.05,
          attack: 0.008,
          glideTo: 2093,
          glideAt: 0.7,
        });
      });
    },

    playScanline() {
      safeRun(false, (g, t0) => {
        tone(g, 1320, t0, 0.75, {
          type: "sine",
          gain: 0.065,
          attack: 0.04,
          glideTo: 330,
          glideAt: 0.95,
        });
      });
    },

    dispose() {
      disposed = true;
      const current = graph;
      graph = undefined;
      if (current && current.ctx.state !== "closed") {
        current.ctx.close().catch(() => {});
      }
    },
  };
}
