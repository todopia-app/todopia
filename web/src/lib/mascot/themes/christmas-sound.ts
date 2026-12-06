/**
 * Synthesized Web Audio soundscape for the landing page's 3D Christmas mascot:
 * a warm, festive felt-piano & celesta-bell waltz of "We Wish You a Merry Christmas"
 * with stereo room reverb, plus tactile snowball SFX that layer cleanly without
 * interrupting the music.
 *
 * The melody only starts when the visitor actively plays with the mascot (clicks
 * to throw a snowball or drags/spins it) and fades out gently once they stop
 * playing, leave the mascot, switch themes, or hide the tab.
 */

import { createMascotAudioContext } from "../audio";
const MASTER_GAIN = 0.42;
const MUSIC_GAIN = 0.42;
const SFX_GAIN = 1.0;
const LOOKAHEAD_S = 0.01;
const SCHEDULE_AHEAD_S = 0.28;
const SCHEDULER_POLL_MS = 85;
const EIGHTH_S = 0.215;

/** Fade out gently shortly after the pointer leaves (aligned with snow melting at ~5 s). */
export const MELODY_LEAVE_FADE_MS = 5500;
/** Fade out gently after prolonged inactivity even if the pointer stays parked over the mascot. */
export const MELODY_IDLE_FADE_MS = 12000;
const MELODY_FADE_OUT_S = 1.35;

interface PianoEvent {
  /** Offset in eighth notes from the start of the bar. */
  atEighth: number;
  /** Pitch in Hz. */
  freq: number;
  /** Duration in eighth notes. */
  lenEighths: number;
  /** Relative velocity (0..1) for expressive phrasing. */
  vel: number;
  /** Hand role: melody sings with warm piano + subtle bell sparkle; accomp plays soft waltz chords. */
  role: "melody" | "accomp";
}

interface PianoBar {
  /** Length of the bar in eighth notes (6 for 3/4 waltz, 2 for pickup). */
  eighths: number;
  /** Subtle tempo stretch for natural phrase breathing (1.0 = normal, >1 = gentle ritardando). */
  rubato?: number;
  events: readonly PianoEvent[];
}

// Bright, warm G major Christmas register (C3 .. D6)
const C3 = 130.81;
const D3 = 146.83;
const E3 = 164.81;
const G3 = 196.0;
const A3 = 220.0;
const B3 = 246.94;
const C4 = 261.63;
const Cs4 = 277.18;
const D4 = 293.66;
const Ds4 = 311.13;
const E4 = 329.63;
const Fs4 = 369.99;
const G4 = 392.0;
const A4 = 440.0;
const D5 = 587.33;
const E5 = 659.25;
const Fs5 = 739.99;
const G5 = 783.99;
const A5 = 880.0;
const B5 = 987.77;
const C6 = 1046.5;
const D6 = 1174.66;

/** Classic 3/4 Christmas waltz left-hand pattern: warm bass on beat 1, soft rolled chords on beats 2 & 3. */
function waltz(bass: number, chord: readonly number[], vel = 0.42): PianoEvent[] {
  const out: PianoEvent[] = [{ atEighth: 0, freq: bass, lenEighths: 4.5, vel: vel * 1.05, role: "accomp" }];
  chord.forEach((f, idx) => {
    out.push({ atEighth: 2 + idx * 0.08, freq: f, lenEighths: 2.0, vel: vel * 0.72, role: "accomp" });
    out.push({ atEighth: 4 + idx * 0.08, freq: f, lenEighths: 1.8, vel: vel * 0.62, role: "accomp" });
  });
  return out;
}

/** Public-domain "We Wish You a Merry Christmas" (3/4 waltz, G major) for felt piano + winter bells. */
export const CHRISTMAS_BARS: readonly PianoBar[] = [
  // Pickup: "We"
  {
    eighths: 2,
    events: [{ atEighth: 0, freq: D5, lenEighths: 1.9, vel: 0.7, role: "melody" }],
  },
  // Bar 1 (G): "wish you a Mer-ry"
  {
    eighths: 6,
    events: [
      ...waltz(G3, [B3, D4, G4]),
      { atEighth: 0, freq: G5, lenEighths: 2.1, vel: 0.84, role: "melody" },
      { atEighth: 2, freq: G5, lenEighths: 1.1, vel: 0.72, role: "melody" },
      { atEighth: 3, freq: A5, lenEighths: 1.1, vel: 0.76, role: "melody" },
      { atEighth: 4, freq: G5, lenEighths: 1.1, vel: 0.74, role: "melody" },
      { atEighth: 5, freq: Fs5, lenEighths: 1.1, vel: 0.7, role: "melody" },
    ],
  },
  // Bar 2 (C): "Christ-mas, we"
  {
    eighths: 6,
    events: [
      ...waltz(C3, [E4, G4]),
      { atEighth: 0, freq: E5, lenEighths: 2.1, vel: 0.8, role: "melody" },
      { atEighth: 2, freq: E5, lenEighths: 2.0, vel: 0.72, role: "melody" },
      { atEighth: 4, freq: E5, lenEighths: 1.9, vel: 0.74, role: "melody" },
    ],
  },
  // Bar 3 (A7): "wish you a Mer-ry"
  {
    eighths: 6,
    events: [
      ...waltz(A3, [Cs4, E4, G4]),
      { atEighth: 0, freq: A5, lenEighths: 2.1, vel: 0.86, role: "melody" },
      { atEighth: 2, freq: A5, lenEighths: 1.1, vel: 0.74, role: "melody" },
      { atEighth: 3, freq: B5, lenEighths: 1.1, vel: 0.8, role: "melody" },
      { atEighth: 4, freq: A5, lenEighths: 1.1, vel: 0.76, role: "melody" },
      { atEighth: 5, freq: G5, lenEighths: 1.1, vel: 0.72, role: "melody" },
    ],
  },
  // Bar 4 (D): "Christ-mas, we"
  {
    eighths: 6,
    events: [
      ...waltz(D3, [A3, D4, Fs4]),
      { atEighth: 0, freq: Fs5, lenEighths: 2.1, vel: 0.8, role: "melody" },
      { atEighth: 2, freq: D5, lenEighths: 2.0, vel: 0.72, role: "melody" },
      { atEighth: 4, freq: D5, lenEighths: 1.9, vel: 0.74, role: "melody" },
    ],
  },
  // Bar 5 (B7): "wish you a Mer-ry"
  {
    eighths: 6,
    events: [
      ...waltz(B3, [Ds4, Fs4, A4]),
      { atEighth: 0, freq: B5, lenEighths: 2.1, vel: 0.88, role: "melody" },
      { atEighth: 2, freq: B5, lenEighths: 1.1, vel: 0.76, role: "melody" },
      { atEighth: 3, freq: C6, lenEighths: 1.1, vel: 0.84, role: "melody" },
      { atEighth: 4, freq: B5, lenEighths: 1.1, vel: 0.78, role: "melody" },
      { atEighth: 5, freq: A5, lenEighths: 1.1, vel: 0.74, role: "melody" },
    ],
  },
  // Bar 6 (Em): "Christ-mas and a"
  {
    eighths: 6,
    events: [
      ...waltz(E3, [B3, E4, G4]),
      { atEighth: 0, freq: G5, lenEighths: 2.1, vel: 0.82, role: "melody" },
      { atEighth: 2, freq: E5, lenEighths: 2.0, vel: 0.74, role: "melody" },
      { atEighth: 4, freq: D5, lenEighths: 1.0, vel: 0.68, role: "melody" },
      { atEighth: 5, freq: D5, lenEighths: 1.0, vel: 0.7, role: "melody" },
    ],
  },
  // Bar 7 (C -> D7): "Hap-py New"
  {
    eighths: 6,
    rubato: 1.04,
    events: [
      { atEighth: 0, freq: C3, lenEighths: 2.2, vel: 0.44, role: "accomp" },
      { atEighth: 0.1, freq: G4, lenEighths: 2.0, vel: 0.3, role: "accomp" },
      { atEighth: 2, freq: A3, lenEighths: 2.0, vel: 0.4, role: "accomp" },
      { atEighth: 2.1, freq: C4, lenEighths: 2.0, vel: 0.3, role: "accomp" },
      { atEighth: 4, freq: D3, lenEighths: 2.2, vel: 0.44, role: "accomp" },
      { atEighth: 4.1, freq: Fs4, lenEighths: 2.0, vel: 0.32, role: "accomp" },
      { atEighth: 0, freq: E5, lenEighths: 2.0, vel: 0.78, role: "melody" },
      { atEighth: 2, freq: A5, lenEighths: 2.0, vel: 0.84, role: "melody" },
      { atEighth: 4, freq: Fs5, lenEighths: 2.1, vel: 0.8, role: "melody" },
    ],
  },
  // Bar 8 (G): "Year! Good"
  {
    eighths: 6,
    rubato: 1.05,
    events: [
      ...waltz(G3, [B3, D4, G4], 0.38),
      { atEighth: 0, freq: G5, lenEighths: 4.0, vel: 0.84, role: "melody" },
      { atEighth: 4, freq: D5, lenEighths: 1.9, vel: 0.7, role: "melody" },
    ],
  },
  // Bar 9 (G): "ti-dings we"
  {
    eighths: 6,
    events: [
      ...waltz(G3, [B3, D4, G4]),
      { atEighth: 0, freq: G5, lenEighths: 2.0, vel: 0.8, role: "melody" },
      { atEighth: 2, freq: G5, lenEighths: 2.0, vel: 0.76, role: "melody" },
      { atEighth: 4, freq: G5, lenEighths: 2.0, vel: 0.78, role: "melody" },
    ],
  },
  // Bar 10 (D): "bring to"
  {
    eighths: 6,
    events: [
      ...waltz(D3, [A3, D4, Fs4]),
      { atEighth: 0, freq: Fs5, lenEighths: 3.9, vel: 0.82, role: "melody" },
      { atEighth: 4, freq: Fs5, lenEighths: 1.9, vel: 0.74, role: "melody" },
    ],
  },
  // Bar 11 (Em -> A7): "you and your"
  {
    eighths: 6,
    events: [
      { atEighth: 0, freq: E3, lenEighths: 2.2, vel: 0.42, role: "accomp" },
      { atEighth: 0.1, freq: B3, lenEighths: 2.0, vel: 0.3, role: "accomp" },
      { atEighth: 2, freq: B3, lenEighths: 2.0, vel: 0.38, role: "accomp" },
      { atEighth: 2.1, freq: D4, lenEighths: 2.0, vel: 0.28, role: "accomp" },
      { atEighth: 4, freq: A3, lenEighths: 2.2, vel: 0.42, role: "accomp" },
      { atEighth: 4.1, freq: Cs4, lenEighths: 2.0, vel: 0.3, role: "accomp" },
      { atEighth: 0, freq: G5, lenEighths: 2.0, vel: 0.8, role: "melody" },
      { atEighth: 2, freq: Fs5, lenEighths: 2.0, vel: 0.76, role: "melody" },
      { atEighth: 4, freq: E5, lenEighths: 2.0, vel: 0.74, role: "melody" },
    ],
  },
  // Bar 12 (D): "kin; Good"
  {
    eighths: 6,
    rubato: 1.04,
    events: [
      ...waltz(D3, [A3, D4, Fs4], 0.38),
      { atEighth: 0, freq: D5, lenEighths: 3.9, vel: 0.76, role: "melody" },
      { atEighth: 4, freq: A5, lenEighths: 2.0, vel: 0.8, role: "melody" },
    ],
  },
  // Bar 13 (G -> D7): "ti-dings for"
  {
    eighths: 6,
    events: [
      ...waltz(G3, [B3, D4, G4]),
      { atEighth: 0, freq: B5, lenEighths: 2.0, vel: 0.86, role: "melody" },
      { atEighth: 2, freq: A5, lenEighths: 2.0, vel: 0.8, role: "melody" },
      { atEighth: 4, freq: G5, lenEighths: 2.0, vel: 0.78, role: "melody" },
    ],
  },
  // Bar 14 (Em): "Christ-mas and a"
  {
    eighths: 6,
    events: [
      ...waltz(E3, [B3, E4, G4]),
      { atEighth: 0, freq: D6, lenEighths: 2.1, vel: 0.88, role: "melody" },
      { atEighth: 2, freq: D5, lenEighths: 2.0, vel: 0.72, role: "melody" },
      { atEighth: 4, freq: D5, lenEighths: 1.0, vel: 0.68, role: "melody" },
      { atEighth: 5, freq: D5, lenEighths: 1.0, vel: 0.72, role: "melody" },
    ],
  },
  // Bar 15 (C -> D7): "Hap-py New"
  {
    eighths: 6,
    rubato: 1.06,
    events: [
      { atEighth: 0, freq: C3, lenEighths: 2.2, vel: 0.44, role: "accomp" },
      { atEighth: 0.1, freq: G4, lenEighths: 2.0, vel: 0.3, role: "accomp" },
      { atEighth: 2, freq: A3, lenEighths: 2.0, vel: 0.42, role: "accomp" },
      { atEighth: 2.1, freq: C4, lenEighths: 2.0, vel: 0.3, role: "accomp" },
      { atEighth: 4, freq: D3, lenEighths: 2.4, vel: 0.44, role: "accomp" },
      { atEighth: 4.1, freq: Fs4, lenEighths: 2.2, vel: 0.32, role: "accomp" },
      { atEighth: 0, freq: E5, lenEighths: 2.0, vel: 0.8, role: "melody" },
      { atEighth: 2, freq: A5, lenEighths: 2.0, vel: 0.86, role: "melody" },
      { atEighth: 4, freq: Fs5, lenEighths: 2.2, vel: 0.82, role: "melody" },
    ],
  },
  // Bar 16 (G): "Year!" — warm rolled cadence + gentle pause before looping
  {
    eighths: 8,
    rubato: 1.12,
    events: [
      { atEighth: 0, freq: G3, lenEighths: 6.5, vel: 0.44, role: "accomp" },
      { atEighth: 0.2, freq: B3, lenEighths: 6.3, vel: 0.36, role: "accomp" },
      { atEighth: 0.4, freq: D4, lenEighths: 6.1, vel: 0.38, role: "accomp" },
      { atEighth: 0.6, freq: G5, lenEighths: 6.0, vel: 0.82, role: "melody" },
    ],
  },
];

interface AudioGraph {
  ctx: AudioContext;
  master: GainNode;
  sfxBus: GainNode;
  musicGain: GainNode;
  musicInput: AudioNode;
  feltBuffer: AudioBuffer;
}

export interface ChristmasMascotSound {
  setActive(active: boolean): void;
  /** Called by the mascot engine when the hero scrolls out of the viewport or the tab hides. */
  setViewportVisible(visible: boolean): void;
  /** False keeps the background melody off (the app's small mascot in the bar); the short sounds still play. */
  setMusicAllowed(allowed: boolean): void;
  /** Called when the visitor actively interacts with the mascot (drag/spin) to wake/keep the melody alive. */
  notifyPlay(): void;
  /** Called when the pointer leaves the mascot so the melody fades out gracefully shortly after. */
  notifyPointerLeave(): void;
  /** Called when the pointer returns to the mascot; keeps an already-playing melody alive. */
  notifyPointerEnter(): void;
  playThrow(): void;
  playSnowballImpact(): void;
  dispose(): void;
}

/** Generates a warm stereo wooden-room impulse response for natural acoustic reverb. */
function buildWarmRoomIR(ctx: AudioContext, durationS = 1.55): AudioBuffer {
  const sr = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.ceil(sr * durationS));
  const ir = ctx.createBuffer(2, length, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const attack = Math.min(1, i / (sr * 0.014));
      const decay = Math.pow(1 - t, 2.7);
      const white = Math.random() * 2 - 1;
      lp = lp * 0.72 + white * 0.28;
      data[i] = lp * attack * decay * 0.55;
    }
  }
  return ir;
}

/** Tiny soft muted felt-hammer transient shared across piano notes. */
function buildFeltHammerBuffer(ctx: AudioContext): AudioBuffer {
  const sr = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.ceil(sr * 0.022));
  const buf = ctx.createBuffer(1, length, sr);
  const data = buf.getChannelData(0);
  let lp = 0;
  for (let i = 0; i < length; i++) {
    const env = Math.pow(1 - i / length, 2.2);
    lp = lp * 0.78 + (Math.random() * 2 - 1) * 0.22;
    data[i] = lp * env;
  }
  return buf;
}

function playFestiveNote(
  { ctx, musicInput, feltBuffer }: AudioGraph,
  freq: number,
  t0: number,
  durS: number,
  vel: number,
  isMelody: boolean,
): void {
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  const brightCutoff = Math.min(4800, freq * (isMelody ? 4.8 : 3.2));
  const warmCutoff = Math.max(340, freq * (isMelody ? 1.65 : 1.25));
  filter.frequency.setValueAtTime(brightCutoff, t0);
  filter.frequency.exponentialRampToValueAtTime(warmCutoff, t0 + Math.min(0.55, durS * 0.55));
  filter.Q.setValueAtTime(0.6, t0);

  const env = ctx.createGain();
  const peak = vel * (isMelody ? 0.23 : 0.14);
  const attack = isMelody ? 0.01 : 0.018;
  const sustainDur = Math.max(0.38, durS * 1.15);
  env.gain.setValueAtTime(0, t0);
  env.gain.linearRampToValueAtTime(peak, t0 + attack);
  env.gain.exponentialRampToValueAtTime(Math.max(0.0001, peak * 0.44), t0 + attack + 0.2);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + sustainDur);

  filter.connect(env).connect(musicInput);

  const oscA = ctx.createOscillator();
  oscA.type = "triangle";
  oscA.frequency.setValueAtTime(freq * 0.9986, t0);
  oscA.connect(filter);
  oscA.start(t0);
  oscA.stop(t0 + sustainDur + 0.04);

  const oscB = ctx.createOscillator();
  oscB.type = "sine";
  oscB.frequency.setValueAtTime(freq * 1.0014, t0);
  const oscBGain = ctx.createGain();
  oscBGain.gain.setValueAtTime(0.75, t0);
  oscB.connect(oscBGain).connect(filter);
  oscB.start(t0);
  oscB.stop(t0 + sustainDur + 0.04);

  const overtone = ctx.createOscillator();
  overtone.type = "sine";
  overtone.frequency.setValueAtTime(freq * 2, t0);
  const overEnv = ctx.createGain();
  const overDur = Math.min(0.5, sustainDur * 0.55);
  overEnv.gain.setValueAtTime(0, t0);
  overEnv.gain.linearRampToValueAtTime(isMelody ? 0.28 : 0.12, t0 + 0.008);
  overEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + overDur);
  overtone.connect(overEnv).connect(filter);
  overtone.start(t0);
  overtone.stop(t0 + overDur + 0.03);

  if (isMelody) {
    const hammer = ctx.createBufferSource();
    hammer.buffer = feltBuffer;
    const hFilter = ctx.createBiquadFilter();
    hFilter.type = "bandpass";
    hFilter.frequency.setValueAtTime(Math.min(1500, freq * 1.5), t0);
    hFilter.Q.setValueAtTime(0.9, t0);
    const hGain = ctx.createGain();
    hGain.gain.setValueAtTime(vel * 0.08, t0);
    hammer.connect(hFilter).connect(hGain).connect(musicInput);
    hammer.start(t0);
  }
}

/** Bandpass-filtered noise burst for airy snowball whoosh and powdery snow splat. */
function snowNoise(
  { ctx, sfxBus }: AudioGraph,
  t0: number,
  dur: number,
  freqStart: number,
  freqEnd: number,
  q: number,
  gain: number,
  swell = 0,
): void {
  const sampleRate = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.ceil(sampleRate * dur));
  const buf = ctx.createBuffer(1, length, sampleRate);
  const data = buf.getChannelData(0);
  const rise = swell > 0 ? Math.max(1, Math.ceil(sampleRate * swell)) : 0;
  for (let i = 0; i < length; i++) {
    const progress = i / length;
    const shape =
      rise > 0 ? Math.min(1, i / rise) * Math.pow(1 - progress, 1.5) : Math.pow(1 - progress, 2.4);
    data[i] = (Math.random() * 2 - 1) * shape;
  }
  const src = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const env = ctx.createGain();
  src.buffer = buf;
  filter.type = "bandpass";
  filter.frequency.setValueAtTime(freqStart, t0);
  if (freqEnd !== freqStart) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(60, freqEnd), t0 + dur);
  }
  filter.Q.setValueAtTime(q, t0);
  env.gain.setValueAtTime(gain, t0);
  src.connect(filter).connect(env).connect(sfxBus);
  src.start(t0);
}

export function createChristmasMascotSound(initiallyActive = true): ChristmasMascotSound {
  let graph: AudioGraph | undefined;
  let disposed = false;
  let active = initiallyActive;

  let schedulerTimer: ReturnType<typeof setInterval> | undefined;
  let fadeTimer: ReturnType<typeof setTimeout> | undefined;
  let barIdx = 0;
  let nextBarStartTime = 0;

  function clearFadeTimer(): void {
    if (fadeTimer !== undefined) {
      clearTimeout(fadeTimer);
      fadeTimer = undefined;
    }
  }

  function stopMelody(fadeOutS: number): void {
    clearFadeTimer();
    if (schedulerTimer !== undefined) {
      clearInterval(schedulerTimer);
      schedulerTimer = undefined;
    }
    if (fadeOutS > 0 && graph && graph.ctx.state !== "closed") {
      try {
        const t = graph.ctx.currentTime;
        graph.musicGain.gain.cancelScheduledValues?.(t);
        graph.musicGain.gain.setValueAtTime(Math.max(0.0001, graph.musicGain.gain.value || MUSIC_GAIN), t);
        graph.musicGain.gain.exponentialRampToValueAtTime(0.0001, t + fadeOutS);
      } catch {
        // Ignore fade errors on restricted audio contexts.
      }
    }
  }

  function scheduleFadeOut(delayMs: number): void {
    clearFadeTimer();
    if (schedulerTimer === undefined || disposed) return;
    fadeTimer = setTimeout(() => {
      fadeTimer = undefined;
      stopMelody(MELODY_FADE_OUT_S);
    }, delayMs);
  }

  function scheduleBarsAhead(): void {
    if (disposed || !active || !graph) {
      stopMelody(0);
      return;
    }
    const state: string = graph.ctx.state;
    if (state !== "running") {
      stopMelody(0);
      return;
    }

    const now = graph.ctx.currentTime;
    if (nextBarStartTime < now - 0.5) {
      nextBarStartTime = now + LOOKAHEAD_S;
    }

    while (nextBarStartTime < now + SCHEDULE_AHEAD_S) {
      const bar = CHRISTMAS_BARS[barIdx % CHRISTMAS_BARS.length]!;
      const eighthDur = EIGHTH_S * (bar.rubato ?? 1);
      const barDur = bar.eighths * eighthDur;

      try {
        for (const ev of bar.events) {
          const humanJitter = (Math.random() - 0.5) * 0.014;
          const noteTime = Math.max(now + 0.004, nextBarStartTime + ev.atEighth * eighthDur + humanJitter);
          const humanVel = ev.vel * (0.94 + Math.random() * 0.12);
          playFestiveNote(graph, ev.freq, noteTime, ev.lenEighths * eighthDur, humanVel, ev.role === "melody");
        }
      } catch {
        // Never break the mascot if scheduling fails.
      }

      nextBarStartTime += barDur;
      barIdx = (barIdx + 1) % CHRISTMAS_BARS.length;
    }
  }

  let musicAllowed = true;

  function startMelodyAndRefreshIdle(): void {
    if (disposed || !active || !musicAllowed || !graph) return;
    if (graph.ctx.state !== "running") return;
    if (schedulerTimer === undefined) {
      try {
        const t = graph.ctx.currentTime;
        graph.musicGain.gain.cancelScheduledValues?.(t);
        graph.musicGain.gain.setValueAtTime(0.0001, t);
        graph.musicGain.gain.linearRampToValueAtTime(MUSIC_GAIN, t + 0.45);
      } catch {
        // Ignore ramp errors on restricted audio contexts.
      }
      nextBarStartTime = graph.ctx.currentTime + 0.03;
      scheduleBarsAhead();
      schedulerTimer = setInterval(scheduleBarsAhead, SCHEDULER_POLL_MS);
    }
    scheduleFadeOut(MELODY_IDLE_FADE_MS);
  }

  function getGraph(): AudioGraph | undefined {
    if (disposed) return undefined;
    if (!graph) {
      if (typeof AudioContext === "undefined") return undefined;
      try {
        const ctx = createMascotAudioContext();
        const master = ctx.createGain();
        master.gain.value = MASTER_GAIN;
        master.connect(ctx.destination);

        const sfxBus = ctx.createGain();
        sfxBus.gain.value = SFX_GAIN;
        sfxBus.connect(master);

        const musicGain = ctx.createGain();
        musicGain.gain.value = MUSIC_GAIN;
        musicGain.connect(master);

        const musicInput = ctx.createBiquadFilter();
        musicInput.type = "lowpass";
        musicInput.frequency.setValueAtTime(3600, ctx.currentTime);

        const dry = ctx.createGain();
        dry.gain.value = 0.7;
        musicInput.connect(dry).connect(musicGain);

        if (typeof ctx.createConvolver === "function") {
          const reverb = ctx.createConvolver();
          reverb.buffer = buildWarmRoomIR(ctx);
          const wet = ctx.createGain();
          wet.gain.value = 0.35;
          musicInput.connect(reverb).connect(wet).connect(musicGain);
        }

        const feltBuffer = buildFeltHammerBuffer(ctx);
        graph = { ctx, master, sfxBus, musicGain, musicInput, feltBuffer };
      } catch {
        return undefined;
      }
    }
    const state: string = graph.ctx.state;
    if (state === "closed") return undefined;
    if (state === "suspended" || state === "interrupted") {
      graph.ctx
        .resume()
        .then(() => {
          startMelodyAndRefreshIdle();
        })
        .catch(() => {});
    } else {
      startMelodyAndRefreshIdle();
    }
    return graph;
  }

  function safeRun(fn: (g: AudioGraph, t0: number) => void): void {
    try {
      const g = getGraph();
      if (!g) return;
      fn(g, g.ctx.currentTime + LOOKAHEAD_S);
    } catch {
      // Never break the 3D mascot if Web Audio fails or is blocked.
    }
  }

  const onVisibilityChange = () => {
    if (typeof document !== "undefined" && document.hidden) {
      stopMelody(0.25);
    }
  };
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }

  return {
    setActive(nextActive) {
      active = nextActive;
      if (!nextActive) {
        stopMelody(0.35);
        barIdx = 0;
      }
    },

    setViewportVisible(visible) {
      if (!visible) {
        stopMelody(0.4);
      }
    },

    setMusicAllowed(allowed) {
      const was = musicAllowed;
      musicAllowed = allowed;
      if (!allowed) {
        if (was) stopMelody(0.4);
        return;
      }
      // Allowed (the app's mascot lifted into its big mode): the melody starts now, not at the next play; a repeat
      // call (from a user gesture) may resume a suspended audio context.
      if (schedulerTimer === undefined) safeRun(() => {});
    },

    notifyPlay() {
      safeRun(() => {
        // Wakes the melody on drag/spin play and resets the idle fade-out timer.
      });
    },

    notifyPointerEnter() {
      if (schedulerTimer !== undefined) {
        scheduleFadeOut(MELODY_IDLE_FADE_MS);
      }
    },

    notifyPointerLeave() {
      if (schedulerTimer !== undefined) {
        scheduleFadeOut(MELODY_LEAVE_FADE_MS);
      }
    },

    playThrow() {
      safeRun((g, t0) => {
        snowNoise(g, t0, 0.085, 820, 1850, 1.65, 0.28, 0.022);
      });
    },

    playSnowballImpact() {
      safeRun((g, t0) => {
        const osc = g.ctx.createOscillator();
        const env = g.ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(165, t0);
        osc.frequency.exponentialRampToValueAtTime(62, t0 + 0.075);
        env.gain.setValueAtTime(0, t0);
        env.gain.linearRampToValueAtTime(0.42, t0 + 0.004);
        env.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.09);
        osc.connect(env).connect(g.sfxBus);
        osc.start(t0);
        osc.stop(t0 + 0.11);

        snowNoise(g, t0, 0.08, 2200, 950, 1.0, 0.34);
      });
    },

    dispose() {
      disposed = true;
      active = false;
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
      stopMelody(0);
      const current = graph;
      graph = undefined;
      if (current && current.ctx.state !== "closed") {
        current.ctx.close().catch(() => {});
      }
    },
  };
}
