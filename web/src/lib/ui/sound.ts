import { STREAK_RATIOS, nextStreak, type Streak } from "./streak";

/** The completion sounds, a lazy chunk (`app/sound-chunk.ts`). Bubble and Glass are the user's choice, synthesized with
 * Web Audio; the others are themes' own voices (`ThemeInfo.voice`), never a setting: Snowball (Christmas) a receding
 * throw whoosh, snowy-wood impact thwack, cold-snow crunch and frost sparkles; Ghost (Halloween) a theremin; Drop (Paper)
 * a drop of ink landing on paper; Sparkle (Ann) a shimmer of tiny bells; Koto (Blossom) a koto's three notes in the
 * sakura scale; Breeze (Mint) a breeze through mint leaves with a cool chime; Bowl (Lavender) a singing bowl; Compass
 * (Nordic) a compass's ratchet and ping; Spoon (Espresso) a teaspoon on a cup; Oil (Olive) a slow drop of olive oil;
 * Meteor (Midnight) a shooting star's shimmer; Hum (Forest) a firefly's warm glow; Stutter (OLED) four digital blips on
 * its glitch's four steps. */
export type SoundName = "bubble" | "glass" | "snowball" | "ghost" | "drop" | "sparkle" | "breeze" | "bowl" | "compass" | "spoon" | "oil" | "meteor" | "hum" | "stutter" | "koto";

/** The master gain (the design playground's volume 0.6 x 0.4). */
const MASTER_GAIN = 0.24;

interface Graph {
  ctx: AudioContext;
  master: GainNode;
}

/** Sounds start this far ahead of the context clock (s): an event at `currentTime` itself can land in the past and clip the attack. */
const LOOKAHEAD = 0.005;

let graph: Graph | undefined;
let streak: Streak | undefined;

/** The one context and master gain, built on first use; resumed when the browser suspended it (iOS Safari: "interrupted" too). A refused resume is not an error. */
function audio(): Graph | undefined {
  if (!graph) {
    const ctx = new AudioContext();
    const master = ctx.createGain();
    master.gain.value = MASTER_GAIN;
    master.connect(ctx.destination);
    graph = { ctx, master };
  }
  // `state` is typed "suspended" | "running" | "closed"; Safari on iOS also reports "interrupted" (a call, the lock screen).
  const state: string = graph.ctx.state;
  if (state === "suspended" || state === "interrupted") graph.ctx.resume().catch(() => {});
  return graph;
}

interface ToneOptions {
  type?: OscillatorType;
  gain?: number;
  attack?: number;
  glideTo?: number;
  /** When the glide arrives, as a share of `dur` (0.8 by default). */
  glideAt?: number;
  /** Also send into the soft hall reverb. */
  wet?: boolean;
}

function tone(graph: Graph, freq: number, t0: number, dur: number, { type = "sine", gain = 0.5, attack = 0.004, glideTo, glideAt = 0.8, wet = false }: ToneOptions = {}): void {
  const { ctx, master } = graph;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t0 + dur * glideAt);
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(master);
  if (wet) g.connect(hall(graph));
  o.start(t0);
  o.stop(t0 + dur + 0.02);
}

/** Readies a theme's voice ahead of its first completion (Shell, when the theme is shown); all voices are synthesized now. */
export function prepareVoice(_sound: SoundName): void {}

/**
 * A theremin's note (Ghost): a sine that swoops up to `freq` and settles, with a wide slow vibrato and a soft octave
 * above it: the ghost's "woo-oo" of a thousand old films. `dur` is the note's length (s).
 */
function theremin({ ctx, master }: Graph, freq: number, t0: number, dur: number, gain: number): void {
  const o = ctx.createOscillator();
  const over = ctx.createOscillator();
  const vib = ctx.createOscillator();
  const depth = ctx.createGain();
  const env = ctx.createGain();
  const overLevel = ctx.createGain();
  o.type = "sine";
  over.type = "sine";
  o.frequency.setValueAtTime(freq * 0.74, t0);
  o.frequency.exponentialRampToValueAtTime(freq * 1.06, t0 + dur * 0.42);
  o.frequency.exponentialRampToValueAtTime(freq, t0 + dur * 0.7);
  over.frequency.setValueAtTime(freq * 1.48, t0);
  over.frequency.exponentialRampToValueAtTime(freq * 2.12, t0 + dur * 0.42);
  over.frequency.exponentialRampToValueAtTime(freq * 2, t0 + dur * 0.7);
  vib.frequency.value = 5.2;
  depth.gain.value = freq * 0.022;
  vib.connect(depth);
  depth.connect(o.frequency);
  depth.connect(over.frequency);
  env.gain.setValueAtTime(0, t0);
  env.gain.linearRampToValueAtTime(gain, t0 + 0.07);
  env.gain.setValueAtTime(gain, t0 + dur * 0.6);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  overLevel.gain.value = 0.18;
  o.connect(env);
  over.connect(overLevel).connect(env);
  env.connect(master);
  for (const n of [o, over, vib]) {
    n.start(t0);
    n.stop(t0 + dur + 0.02);
  }
}

/**
 * A burst of white noise through a band-pass filter: `freq` / `q` the filter's (ramping exponentially to `freqEnd` when
 * set), `dur` its length (s). Without `swell` it decays at once (Drop's impact, Snowball's crunch grains); with it, it
 * rises over `swell` s and dies away (Breeze's gust, Snowball's whoosh and powder tail).
 */
function noiseBurst({ ctx, master }: Graph, t0: number, dur: number, freq: number, q: number, gain: number, swell = 0, freqEnd?: number): void {
  const n = Math.ceil(ctx.sampleRate * dur);
  const rise = swell * ctx.sampleRate;
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (swell ? Math.min(1, i / rise) * (1 - i / n) : (1 - i / n) ** 3);
  const src = ctx.createBufferSource();
  const f = ctx.createBiquadFilter();
  const g = ctx.createGain();
  src.buffer = buf;
  f.type = "bandpass";
  if (freqEnd !== undefined) {
    f.frequency.setValueAtTime(freq, t0);
    f.frequency.exponentialRampToValueAtTime(freqEnd, t0 + dur);
  } else {
    f.frequency.value = freq;
  }
  f.Q.value = q;
  g.gain.value = gain;
  src.connect(f).connect(g).connect(master);
  src.start(t0);
}

/** A teaspoon's clink on porcelain (Spoon): a bright tone with two inharmonic partials and a tiny tick of contact. */
function clink(g: Graph, f: number, t: number, gain: number): void {
  tone(g, f, t, 0.4, { gain, attack: 0.001 });
  tone(g, f * 2.32, t, 0.18, { gain: gain * 0.45, attack: 0.001 });
  tone(g, f * 4.1, t, 0.06, { gain: gain * 0.25, attack: 0.001 });
  noiseBurst(g, t, 0.005, 6000, 1, gain * 0.6);
}

/** A digital blip (Stutter): a square wave under a 3.5 kHz lowpass, soft-edged rather than harsh, on for 25 ms. */
function blip({ ctx, master }: Graph, f: number, t0: number, gain: number): void {
  const o = ctx.createOscillator();
  const lp = ctx.createBiquadFilter();
  const g = ctx.createGain();
  o.type = "square";
  o.frequency.value = f;
  lp.frequency.value = 3500;
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.002);
  g.gain.setValueAtTime(gain, t0 + 0.022);
  g.gain.linearRampToValueAtTime(0, t0 + 0.025);
  o.connect(lp).connect(g).connect(master);
  o.start(t0);
  o.stop(t0 + 0.035);
}

/** A soft hall, built once: a generated impulse (darkened noise decaying over 1.2 s), so a plucked note blooms and lingers (Koto). */
let hallIn: ConvolverNode | undefined;
function hall({ ctx, master }: Graph): ConvolverNode {
  if (!hallIn) {
    const n = (ctx.sampleRate * 1.2) | 0;
    const ir = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < n; i++) d[i] = (lp += 0.35 * (Math.random() * 2 - 1 - lp)) * (1 - i / n) ** 3;
    }
    const wet = ctx.createGain();
    wet.gain.value = 0.28;
    hallIn = ctx.createConvolver();
    hallIn.buffer = ir;
    hallIn.connect(wet).connect(master);
  }
  return hallIn;
}

/** A koto's plucked string (Karplus-Strong) at `f`, computed into a 1.1 s buffer: a bright burst of noise one period long, averaged and damped each pass; dry and into the hall. */
function pluck(g: Graph, f: number, t0: number, gain: number): void {
  const { ctx, master } = g;
  const sr = ctx.sampleRate;
  const n = (sr * 1.1) | 0;
  const p = Math.round(sr / f);
  const buf = ctx.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  const line = new Float32Array(p);
  let lp = 0;
  for (let i = 0; i < p; i++) line[i] = lp += 0.8 * (Math.random() * 2 - 1 - lp);
  for (let i = 0; i < n; i++) {
    const j = i % p;
    d[i] = line[j]!;
    line[j] = 0.4975 * (line[j]! + line[(j + 1) % p]!);
  }
  const src = ctx.createBufferSource();
  const level = ctx.createGain();
  src.buffer = buf;
  level.gain.value = gain;
  src.connect(level).connect(master);
  level.connect(hall(g));
  src.start(t0);
}

/** Sparkle's five tiny bells: each its delay (s) and pitch (Hz), scattered over 160 ms. */
const SPARKLE = [[0, 2794], [0.035, 3520], [0.07, 3136], [0.11, 4186], [0.16, 3729]] as const;
/** Snowball's impact delay (s, matching moments.ts's 185 ms looming flight), its six cold-snow crunch grains
 * (delay, start Hz, end Hz, Q, gain, dur) and three frost-crystal sparkles (delay from hit, Hz, gain). */
const SNOWBALL_HIT = 0.185;
const SNOWBALL_GRAINS = [
  [0, 2832, 1770, 2.1, 0.42, 0.017],
  [0.006, 4602, 3068, 2.5, 0.36, 0.015],
  [0.014, 3658, 2242, 2.0, 0.34, 0.02],
  [0.023, 5782, 3658, 2.7, 0.3, 0.016],
  [0.033, 3186, 1652, 1.8, 0.24, 0.024],
  [0.045, 4956, 2596, 2.2, 0.16, 0.022],
] as const;
const SNOWBALL_SPARKLES = [[0.015, 2637, 0.22], [0.052, 3136, 0.17], [0.095, 3951, 0.13]] as const;

/** Each sound at pitch ratio `r`, starting at audio time `t`. */
const SOUNDS: Record<SoundName, (g: Graph, r: number, t: number) => void> = {
  bubble: (g, r, t) => {
    tone(g, 480 * r, t, 0.08, { glideTo: 950 * r, gain: 0.5 });
    tone(g, 720 * r, t + 0.065, 0.1, { glideTo: 1400 * r, gain: 0.4 });
  },
  glass: (g, r, t) => {
    tone(g, 2093 * r, t, 1.1, { gain: 0.2 });
    tone(g, 3136 * r, t + 0.015, 0.8, { gain: 0.08 });
    tone(g, 5274 * r, t, 0.25, { gain: 0.025 });
  },
  // Snowball (Christmas): receding throw whoosh -> punchy snowy-wood target thwack, six-grain cold-snow crunch and three
  // frost-crystal sparkles that climb gently with the streak.
  snowball: (g, r, t) => {
    noiseBurst(g, t, 0.135, 1746, 1.3, 0.34, 0.026, 661);
    noiseBurst(g, t, 0.032, 920, 0.9, 0.14, 0.006, 480);
    const hit = t + SNOWBALL_HIT;
    tone(g, 210, hit, 0.055, { type: "triangle", gain: 0.58, attack: 0.0015, glideTo: 82, glideAt: 0.7 });
    tone(g, 166, hit, 0.082, { gain: 0.68, attack: 0.003, glideTo: 54, glideAt: 0.78 });
    for (const [dt, f0, f1, q, gain, dur] of SNOWBALL_GRAINS) noiseBurst(g, hit + dt, dur, f0, q, gain, 0, f1);
    noiseBurst(g, hit + 0.008, 0.128, 2006, 0.75, 0.34, 0.014, 760);
    const lift = r ** 0.6;
    for (const [dt, f, gain] of SNOWBALL_SPARKLES) tone(g, f * lift, hit + dt, 0.22, { gain, attack: 0.0015, wet: true });
  },
  // A ghost's theremin "woo-oo" (A4, the streak climbs from it).
  ghost: (g, r, t) => theremin(g, 440 * r, t, 0.62, 0.13),
  // A firefly's warm glow (Forest's fireflies): a soft low chord swelling, a faint shimmer on top.
  hum: (g, r, t) => {
    tone(g, 523 * r, t, 0.55, { gain: 0.23, attack: 0.1 });
    tone(g, 784 * r, t + 0.02, 0.5, { gain: 0.11, attack: 0.1 });
    tone(g, 2093 * r, t + 0.12, 0.3, { gain: 0.045, attack: 0.02 });
  },
  // A drop of ink landing on paper (Paper's blot): a soft tap, the drop's bubble rising, the desk's thump under it.
  drop: (g, r, t) => {
    noiseBurst(g, t, 0.012, 1800 * r, 0.8, 0.65);
    tone(g, 260 * r, t + 0.004, 0.09, { gain: 1.4, attack: 0.002, glideTo: 720 * r, glideAt: 0.45 });
    tone(g, 110, t, 0.05, { gain: 0.9, attack: 0.001, glideTo: 66, glideAt: 0.6 });
  },
  // A shimmer of glitter (Blossom's sparkles): five tiny high bells, each a little softer.
  // A breeze through mint leaves and a cool high chime (Mint's leaves).
  breeze: (g, r, t) => {
    noiseBurst(g, t, 0.25, 2400 * r, 0.5, 0.5, 0.08);
    tone(g, 3136 * r, t + 0.08, 0.6, { gain: 0.21, attack: 0.004 });
    tone(g, 4699 * r, t + 0.12, 0.4, { gain: 0.09, attack: 0.004 });
  },
  // A singing bowl's calm ring (Lavender's glow): two close tones beating slowly, an overtone and the striker's tap.
  bowl: (g, r, t) => {
    tone(g, 523 * r, t, 1.2, { gain: 0.18, attack: 0.02 });
    tone(g, 526.5 * r, t, 1.2, { gain: 0.144, attack: 0.02 });
    tone(g, 1417 * r, t, 0.6, { gain: 0.036, attack: 0.02 });
    noiseBurst(g, t, 0.01, 1500, 1, 0.06);
  },
  // A compass needle's ratchet ticking to a stop and a small clear ping as it finds north (Nordic's dial).
  compass: (g, r, t) => {
    [0, 0.025, 0.055, 0.09, 0.13].forEach((dt, i) => noiseBurst(g, t + dt, 0.008, 3200 * r, 3, 0.54 - i * 0.054));
    tone(g, 2093 * r, t + 0.16, 0.5, { gain: 0.25, attack: 0.002 });
  },
  // A teaspoon clinking twice on a porcelain cup (Espresso's latte heart).
  spoon: (g, r, t) => {
    clink(g, 2650 * r, t, 0.27);
    clink(g, 2650 * r, t + 0.11, 0.18);
  },
  // A drop of olive oil, a slow round "blup" (Olive's filling box).
  oil: (g, r, t) => {
    tone(g, 180 * r, t, 0.14, { gain: 1.41, attack: 0.004, glideTo: 380 * r, glideAt: 0.5 });
    tone(g, 360 * r, t + 0.02, 0.08, { gain: 0.26, attack: 0.003, glideTo: 700 * r });
  },
  // A shooting star's bright shimmer sliding down, with a sparkle of air (Midnight's meteor).
  meteor: (g, r, t) => {
    tone(g, 3200 * r, t, 0.3, { gain: 0.29, attack: 0.005, glideTo: 1400 * r, glideAt: 0.9 });
    tone(g, 4800 * r, t, 0.2, { gain: 0.12, attack: 0.005, glideTo: 2100 * r, glideAt: 0.9 });
    noiseBurst(g, t, 0.25, 7000, 0.6, 0.12, 0.01);
  },
  // Four short digital blips on the glitch's four hard steps, 80 ms apart, jumping in pitch (OLED's glitch).
  stutter: (g, r, t) => [1568, 2349, 1175, 1760].forEach((f, i) => blip(g, f * r, t + i * 0.08, 0.19 - i * 0.024)),
  // A koto in the sakura scale (Blossom's petals on the wind): A5, B5, E6 plucked one after another and left to ring in a soft hall.
  koto: (g, r, t) => {
    pluck(g, 880 * r, t, 0.64);
    pluck(g, 988 * r, t + 0.09, 0.575);
    pluck(g, 1319 * r, t + 0.2, 0.51);
  },
  sparkle: (g, r, t) => SPARKLE.forEach(([dt, f], i) => tone(g, f * r, t + dt, 0.35, { gain: 0.195 - i * 0.021, attack: 0.002 })),
};

function play(sound: SoundName, ratio: number): void {
  try {
    const g = audio();
    if (g) SOUNDS[sound](g, ratio, g.ctx.currentTime + LOOKAHEAD);
  } catch {
    // No Web Audio, or the browser refuses a context: the completion is silent, never an error.
  }
}

/** The cue of a completion at `now` (a monotonic ms clock): advances the streak and plays one step higher inside it. */
export function playCompletion(sound: SoundName, now: number): void {
  streak = nextStreak(streak, now);
  play(sound, STREAK_RATIOS[streak.step] ?? 1);
}

/** Opens the audio device ahead of a sound: the first context of a page can take 150 ms, a visible stop in an animation. */
export function prepareAudio(): void {
  try {
    audio();
  } catch {
    // No Web Audio: the sounds stay silent, as everywhere here.
  }
}

/** The day-closed fanfare in a sound's voice (UX polish 2): a rising major arpeggio, after the completion's own cue. */
const FANFARE = [1, 1.26, 1.5, 2];
const FANFARE_GAP: Record<Exclude<SoundName, "snowball">, number> = { bubble: 0.085, glass: 0.07, ghost: 0.2, drop: 0.1, sparkle: 0.1, breeze: 0.14, bowl: 0.18, compass: 0.12, spoon: 0.12, oil: 0.12, meteor: 0.12, hum: 0.16, stutter: 0.1, koto: 0.12 };
/** Ghost's fanfare climbs a minor arpeggio (A C E A), the spooky twin of the major one. */
const FANFARE_MINOR = [1, 1.19, 1.5, 2];
/** Christmas's day-closed fanfare: seven ascending crystal pings blooming into the hall after the final snowball lands. */
const SNOWBALL_FANFARE = [783.99, 987.77, 1174.66, 1567.98, 1975.53, 2349.32, 3135.96] as const;
export function playDayClosed(sound: SoundName): void {
  try {
    const g = audio();
    if (!g) return;
    if (sound === "snowball") {
      const t = g.ctx.currentTime + LOOKAHEAD + 0.3;
      SNOWBALL_FANFARE.forEach((f, i) => {
        const last = i === SNOWBALL_FANFARE.length - 1;
        tone(g, f, t + i * 0.048, last ? 0.78 : 0.36, { gain: 0.22 + (last ? 0.08 : i * 0.012), attack: 0.0015, wet: true });
      });
      noiseBurst(g, t + 0.24, 0.32, 6200, 1.4, 0.14, 0.04, 3400);
      return;
    }
    const t = g.ctx.currentTime + LOOKAHEAD + 0.12;
    (sound === "ghost" ? FANFARE_MINOR : FANFARE).forEach((r, i) => SOUNDS[sound](g, r, t + i * FANFARE_GAP[sound]));
  } catch {
    // Silent, never an error (as a completion).
  }
}

/** A sound for the settings' picker: the base pitch, the streak untouched. */
export function playPreview(sound: SoundName): void {
  play(sound, 1);
}
