/**
 * Synthesized Web Audio soundscape for the landing page's 3D Espresso mascot:
 * crisp roasted coffee-bean cracks, warm golden espresso-shot splashes,
 * Espresso's signature porcelain teaspoon clinks (grounded in `spoon` in
 * `lib/ui/sound.ts`), resonant brass milk-pitcher pings with silky steamed-milk
 * latte-art pours, velvety foam body stamps, circular teaspoon stirring on drag,
 * and a celebratory Double-Shot Barista Rush fanfare.
 *
 * Zero external assets; lazy-initialized on the first direct user interaction
 * with the mascot so page load, theme switches, and idle animations stay
 * completely silent and autoplay-safe. Passive hover cues and delayed shot
 * splashes only fire once the AudioContext is already running.
 */

import { createMascotAudioContext } from "../audio";
const MASTER_GAIN = 0.3;
const LOOKAHEAD_S = 0.005;
const DRAG_STIR_COOLDOWN_MS = 95;
const HOVER_COOLDOWN_MS = 240;

/** Espresso's signature porcelain teaspoon fundamental (matches `spoon` in `lib/ui/sound.ts`). */
export const ESPRESSO_SPOON_CLINK_HZ = 2650;

/** Warm D-major pentatonic bloom tones across the 5 latte-art patterns (heart, tulip, rosetta, star, crown). */
export const ESPRESSO_LATTE_ART_FREQS: readonly number[] = [
  587.33, 659.25, 739.99, 880.0, 1174.66,
];

/** Rising pitch ratios across brew charge 1..6 as roasted beans crack. */
export const ESPRESSO_BEAN_RATIOS: readonly number[] = [
  1, 1.06, 1.122, 1.26, 1.335, 1.498,
];

/** Warm café Dmaj9 arpeggio for the Double-Shot Barista Rush climax. */
export const ESPRESSO_RUSH_CHORD_FREQS: readonly number[] = [
  587.33, 739.99, 880.0, 1108.73, 1318.51, 1479.98, 1760.0,
];

export type EspressoHoverTarget = "body" | "bean" | "pitcher" | "cup";
export type EspressoPourSource = "pitcher" | "cup";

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

export interface EspressoMascotSound {
  setActive(active: boolean): void;
  setViewportVisible(visible: boolean): void;
  playBeanCrack(brewCharge: number, beanIdx?: number): void;
  playShotSplash(brewNorm: number): void;
  playLattePour(source: EspressoPourSource, latteArtIndex: number): void;
  playBodyStamp(clickCount: number, brewNorm: number): void;
  playStirDrag(speed: number, brewNorm: number, nowMs: number): void;
  playBaristaRush(): void;
  playHover(nowMs: number, target?: EspressoHoverTarget): void;
  dispose(): void;
}

/** Generates a short, warm wood-and-porcelain café impulse response. */
function buildCafeRoomIR(ctx: AudioContext, durationS = 0.52): AudioBuffer {
  const sr = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.ceil(sr * durationS));
  const ir = ctx.createBuffer(2, length, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const attack = Math.min(1, i / (sr * 0.006));
      const decay = Math.pow(1 - t, 3.2);
      const white = Math.random() * 2 - 1;
      // Warm café room darkening via one-pole lowpass
      lp += 0.34 * (white - lp);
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

/** Filtered noise burst with optional swell and frequency sweep for steam, microfoam pours, and bean snaps. */
function cafeNoise(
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

/** Brass teaspoon clinking on porcelain (grounded in Espresso's `spoon` voice in `lib/ui/sound.ts`). */
function spoonClink(g: AudioGraph, baseFreq: number, t0: number, gain: number): void {
  tone(g, baseFreq, t0, 0.36, { type: "sine", gain, attack: 0.001, toRoom: true });
  tone(g, baseFreq * 2.32, t0, 0.16, { type: "sine", gain: gain * 0.44, attack: 0.001, toRoom: true });
  tone(g, baseFreq * 4.1, t0, 0.055, { type: "sine", gain: gain * 0.24, attack: 0.001, toRoom: true });
  cafeNoise(g, t0, 0.006, 6000, 4200, 1.1, gain * 0.58, { decayExp: 3.1 });
}

export function createEspressoMascotSound(initiallyActive = true): EspressoMascotSound {
  let graph: AudioGraph | undefined;
  let disposed = false;
  let active = initiallyActive;
  let viewportVisible = true;
  let lastDragStirMs = -Infinity;
  let lastHoverMs = -Infinity;
  let stirStep = 0;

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
          reverb.buffer = buildCafeRoomIR(ctx);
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

    playBeanCrack(brewCharge, beanIdx = 0) {
      safeRun(true, (g, t0) => {
        const idx = Math.max(0, Math.min(ESPRESSO_BEAN_RATIOS.length - 1, Math.floor(brewCharge) - 1));
        const ratio = ESPRESSO_BEAN_RATIOS[idx]!;
        const slotDetune = 1 + ((beanIdx % 5) - 2) * 0.025;
        const pitchScale = ratio * slotDetune;

        // 1. Dry roasted coffee-bean shell crack (two crisp woody snaps 14 ms apart)
        cafeNoise(g, t0, 0.014, 2900 * pitchScale, 1350, 2.2, 0.34, { decayExp: 3.4 });
        cafeNoise(g, t0 + 0.014, 0.012, 3600 * pitchScale, 1900, 2.0, 0.22, { decayExp: 3.2 });

        // 2. Hollow roasted-bean woody knock transient
        tone(g, 245 * pitchScale, t0, 0.045, {
          type: "triangle",
          gain: 0.28,
          attack: 0.001,
          glideTo: 118 * pitchScale,
          glideAt: 0.65,
          toRoom: true,
        });

        // 3. Warm golden espresso shot launch hiss as the droplet arcs toward the cup
        cafeNoise(g, t0 + 0.016, 0.085, 1750 * ratio, 3100 * ratio, 1.3, 0.14, {
          swell: 0.018,
          decayExp: 2.1,
          toRoom: true,
        });
      });
    },

    playShotSplash(brewNorm) {
      // Triggered when a cracked bean's shot droplet lands in the cup; never creates an AudioContext on its own
      safeRun(false, (g, t0) => {
        const norm = Math.max(0, Math.min(1, brewNorm));
        const plopBase = 310 * (1 + norm * 0.18);

        // 1. Warm liquid espresso plop into crema
        tone(g, plopBase, t0, 0.085, {
          type: "sine",
          gain: 0.26,
          attack: 0.002,
          glideTo: plopBase * 2.05,
          glideAt: 0.48,
          toRoom: true,
        });
        // 2. Brief crema ripple sizzle
        cafeNoise(g, t0, 0.036, 2500, 1500, 1.4, 0.12, { decayExp: 2.6 });
        // 3. Soft single brass teaspoon clink as the saucer hops
        spoonClink(g, ESPRESSO_SPOON_CLINK_HZ * (1 + norm * 0.1), t0 + 0.02, 0.12);
      });
    },

    playLattePour(source, latteArtIndex) {
      safeRun(true, (g, t0) => {
        const artIdx = ((Math.floor(latteArtIndex) % ESPRESSO_LATTE_ART_FREQS.length) + ESPRESSO_LATTE_ART_FREQS.length) %
          ESPRESSO_LATTE_ART_FREQS.length;
        const artFreq = ESPRESSO_LATTE_ART_FREQS[artIdx]!;

        if (source === "pitcher") {
          // Warm brass pitcher metallic tap + walnut handle knock
          tone(g, 880, t0, 0.26, { type: "sine", gain: 0.16, attack: 0.0015, toRoom: true });
          tone(g, 1318.51, t0 + 0.004, 0.19, { type: "sine", gain: 0.095, attack: 0.0015, toRoom: true });
          tone(g, 195, t0, 0.048, {
            type: "triangle",
            gain: 0.2,
            attack: 0.001,
            glideTo: 108,
            glideAt: 0.7,
          });
        } else {
          // Espresso's signature double porcelain teaspoon clink (`lib/ui/sound.ts` `spoon`)
          spoonClink(g, ESPRESSO_SPOON_CLINK_HZ, t0, 0.22);
          spoonClink(g, ESPRESSO_SPOON_CLINK_HZ, t0 + 0.11, 0.14);
        }

        // Silky steamed-milk pour stream arching into crema
        cafeNoise(g, t0 + 0.035, 0.44, 920, 2280, 0.95, 0.21, {
          filterType: "bandpass",
          swell: 0.075,
          decayExp: 1.85,
          toRoom: true,
        });

        // Warm creamy latte-art bloom harmonic chord as the foam pattern rises
        tone(g, artFreq, t0 + 0.16, 0.38, {
          type: "sine",
          gain: 0.14,
          attack: 0.012,
          toRoom: true,
        });
        tone(g, artFreq * 1.5, t0 + 0.19, 0.3, {
          type: "triangle",
          gain: 0.07,
          attack: 0.015,
          toRoom: true,
        });
      });
    },

    playBodyStamp(clickCount, brewNorm) {
      safeRun(true, (g, t0) => {
        const norm = Math.max(0, Math.min(1, brewNorm));
        const artFreq = ESPRESSO_LATTE_ART_FREQS[Math.abs(Math.floor(clickCount)) % ESPRESSO_LATTE_ART_FREQS.length]!;

        // 1. Warm roasted-glass / ceramic body thump
        tone(g, 185, t0, 0.06, {
          type: "triangle",
          gain: 0.26,
          attack: 0.0015,
          glideTo: 102,
          glideAt: 0.72,
        });
        // 2. Creamy latte-foam heart stamp bloop
        const bloopBase = 275 * (1 + norm * 0.2);
        tone(g, bloopBase, t0 + 0.006, 0.095, {
          type: "sine",
          gain: 0.28,
          attack: 0.002,
          glideTo: bloopBase * 1.85,
          glideAt: 0.5,
          toRoom: true,
        });
        // 3. Soft velvety microfoam puff + warm café overtone
        cafeNoise(g, t0, 0.052, 1500 + norm * 700, 2600 + norm * 800, 1.2, 0.15, {
          swell: 0.01,
          decayExp: 2.3,
        });
        tone(g, artFreq, t0 + 0.018, 0.22, {
          type: "sine",
          gain: 0.09,
          attack: 0.005,
          toRoom: true,
        });
        // 4. Subtle saucer teaspoon rattle rising with brew charge
        spoonClink(g, ESPRESSO_SPOON_CLINK_HZ * (0.96 + norm * 0.12), t0 + 0.032, 0.085);
      });
    },

    playStirDrag(speed, brewNorm, nowMs) {
      if (nowMs - lastDragStirMs < DRAG_STIR_COOLDOWN_MS) return;
      lastDragStirMs = nowMs;
      safeRun(true, (g, t0) => {
        const speedNorm = Math.max(0, Math.min(1, (speed - 4) / 26));
        const norm = Math.max(0, Math.min(1, brewNorm));
        // Alternating porcelain-cup stirring chime as the brass teaspoon orbits inside the cup
        const orbitPitch = ESPRESSO_SPOON_CLINK_HZ * (0.92 + (stirStep % 4) * 0.045 + norm * 0.08);
        stirStep++;
        spoonClink(g, orbitPitch, t0, 0.065 + speedNorm * 0.055);

        // Velvety swirling espresso & crema liquid whisper
        const swirlFreq = 780 + speedNorm * 680 + norm * 320;
        cafeNoise(g, t0, 0.064, swirlFreq * 0.85, swirlFreq * 1.25, 1.4, 0.08 + speedNorm * 0.07, {
          swell: 0.014,
          decayExp: 2.0,
        });

        // Fast flicks sling coffee beans outward — add a light roasted-bean rattle click
        if (speed > 12) {
          cafeNoise(g, t0 + 0.008, 0.018, 2400, 1250, 2.0, 0.13 + speedNorm * 0.06, { decayExp: 3.0 });
        }
      });
    },

    playBaristaRush() {
      safeRun(true, (g, t0) => {
        // 1. Espresso machine steam-wand pressure release whoosh
        cafeNoise(g, t0, 0.58, 720, 3450, 0.85, 0.26, {
          filterType: "bandpass",
          swell: 0.08,
          decayExp: 1.75,
          toRoom: true,
        });
        // 2. Deep warm espresso crema pull thump
        tone(g, 196, t0, 0.14, {
          type: "sine",
          gain: 0.3,
          attack: 0.003,
          glideTo: 440,
          glideAt: 0.45,
          toRoom: true,
        });
        // 3. Celebratory double porcelain teaspoon clink
        spoonClink(g, ESPRESSO_SPOON_CLINK_HZ, t0 + 0.03, 0.22);
        spoonClink(g, ESPRESSO_SPOON_CLINK_HZ * 1.122, t0 + 0.14, 0.17);
        // 4. Warm golden café Dmaj9 arpeggio blooming into the crown latte art
        ESPRESSO_RUSH_CHORD_FREQS.forEach((f, i) => {
          const noteT = t0 + 0.05 + i * 0.058;
          tone(g, f, noteT, 0.54 - i * 0.025, {
            type: i < 3 ? "triangle" : "sine",
            gain: 0.135 - i * 0.009,
            attack: 0.006,
            toRoom: true,
          });
        });
      });
    },

    playHover(nowMs, target = "body") {
      if (nowMs - lastHoverMs < HOVER_COOLDOWN_MS) return;
      lastHoverMs = nowMs;
      // Passive hover cue: strictly silent until a direct click/drag has already unlocked audio
      safeRun(false, (g, t0) => {
        if (target === "cup") {
          tone(g, ESPRESSO_SPOON_CLINK_HZ, t0, 0.11, {
            type: "sine",
            gain: 0.045,
            attack: 0.004,
            toRoom: true,
          });
        } else if (target === "pitcher") {
          tone(g, 1318.51, t0, 0.12, {
            type: "sine",
            gain: 0.045,
            attack: 0.005,
            glideTo: 1479.98,
            glideAt: 0.65,
            toRoom: true,
          });
        } else if (target === "bean") {
          cafeNoise(g, t0, 0.015, 2100, 1150, 2.0, 0.065, { decayExp: 3.0 });
        } else {
          cafeNoise(g, t0, 0.072, 1200, 1950, 1.3, 0.055, { swell: 0.018, decayExp: 2.0 });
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
