import "./moments.css";
import { COMPLETE_MS } from "./motion";

/**
 * A theme's own completion moment (themes spec, Moments): `--moment` names it (`rays`, the default, is the Checkbox's
 * own and never reaches this module). A lazy chunk (preloaded at idle by `app/main.ts`, loaded by the Checkbox on its
 * first themed completion), so the moments cost the shell nothing. Each draws in a layer of its own over the page,
 * centred on the box and scaled to its size, so a card or row that clips its content does not cut it; the layer leaves
 * when the moment ends. Colours come from the theme's tokens (`--brand`, `--spark-flake`), never from a theme's name.
 */
export function playMoment(name: string, box: HTMLElement): void {
  const draw = MOMENTS[name];
  if (!draw || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const r = box.getBoundingClientRect();
  const layer = document.createElement("span");
  layer.className = `tp-moment tp-${name}`;
  layer.setAttribute("aria-hidden", "true");
  layer.style.left = `${r.left + r.width / 2}px`;
  layer.style.top = `${r.top + r.height / 2}px`;
  layer.style.scale = String(r.width / 18);
  const ms = draw(layer, ++serial, box);
  document.body.append(layer);
  setTimeout(() => layer.remove(), ms);
}

/** Draws a moment into its layer (`n` makes its SVG ids unique; `box` is the checkbox's label); answers how long the
 * layer lives (ms). */
type Draw = (layer: HTMLElement, n: number, box: HTMLElement) => number;
let serial = 0;

/**
 * Appends a span per item to the layer, its own style (offsets, delay) set through the CSSOM and its markup `inner`:
 * the app's CSP (`style-src 'self'`, no `'unsafe-inline'`, deploy/Caddyfile) refuses a `style` attribute parsed from
 * markup, so the particles never carry one in `innerHTML`.
 */
const particles = <T extends readonly number[]>(layer: HTMLElement, items: readonly T[], style: (v: T) => string, inner = ""): void => {
  for (const v of items) {
    const span = document.createElement("span");
    span.style.cssText = style(v);
    span.innerHTML = inner;
    layer.append(span);
  }
};

/** Christmas's snow: seven flakes, each its burst offset (px) and start delay (ms). */
const FLAKES = [[6.8, -22, 0], [25.1, -9.8, 18], [26.8, 15.5, 36], [3.4, 22.7, 54], [-18.4, 19.8, 72], [-30.9, -2.3, 90], [-12.9, -19, 108]] as const;

/** Paper's blot's edge (a 40 px box around the 18 px checkbox) and its four drops: offset (px), size and delay (ms). */
const BLOB =
  "M20 5.5c3.6-.2 4.6 3.4 7.6 3.6 3.2.2 6.4 2.2 5.6 6-.6 2.6 2.4 4.6 1 8.2-1.2 3-4.6 3.2-6.4 6-1.8 3-5.4 2.4-8.2 1.4-2.8-1-5.6 1-7.8-2-1.8-2.4-5.2-3.4-4.6-7.4.4-2.8-2-5.2.2-8.4 1.6-2.4 4.8-2.2 6.8-4.4 1.6-1.8 3.4-3 5.8-3z";
const DROPS = [[17, -14, 1, 0], [-16, 12, 0.8, 30], [19, 13, 0.7, 15], [-13, -16, 0.6, 45]] as const;

/** Blossom's sparkles: six four-point stars around the box, each its place (px from the centre), size and delay (ms). */
const STARS = [[-12, -12, 1, 0], [20, -10, 0.8, 36], [24, 16, 1.1, 18], [-8, 22, 0.7, 66], [-18, 6, 0.9, 90], [8, -20, 0.6, 54]] as const;
const STAR = `<svg viewBox="-5 -5 10 10"><path d="M0-4.6C.5-1 1-.5 4.6 0 1 .5.5 1 0 4.6-.5 1-1 .5-4.6 0-1-.5-.5-1 0-4.6z"/></svg>`;

/** Mint's leaves: four mint leaves, each its burst offset (px), turn (deg) and delay (ms). */
const LEAVES = [[-20, -14, -120, 0], [18, -16, 130, 30], [20, 14, 220, 60], [-16, 16, -200, 90]] as const;
const LEAF = `<svg viewBox="-3 -5 6 10"><path d="M0-4.6C2.6-2.8 3.2.6 1.6 3 1 3.8.4 4.2 0 4.4-.4 4.2-1 3.8-1.6 3-3.2.6-2.6-2.8 0-4.6z"/><path class="vein" d="M0-3.6V4"/></svg>`;

/** Nordic's compass dial: a ring with twelve ticks (the cardinal ones longer) and a red north. */
const DIAL = `<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="17.6"/><path class="n" d="M20.00 3.00L20.00 6.40" stroke-width="1.4"/><path d="M28.50 5.28L27.50 7.01" stroke-width="0.7"/><path d="M34.72 11.50L32.99 12.50" stroke-width="0.7"/><path d="M37.00 20.00L33.60 20.00" stroke-width="1.4"/><path d="M34.72 28.50L32.99 27.50" stroke-width="0.7"/><path d="M28.50 34.72L27.50 32.99" stroke-width="0.7"/><path d="M20.00 37.00L20.00 33.60" stroke-width="1.4"/><path d="M11.50 34.72L12.50 32.99" stroke-width="0.7"/><path d="M5.28 28.50L7.01 27.50" stroke-width="0.7"/><path d="M3.00 20.00L6.40 20.00" stroke-width="1.4"/><path d="M5.28 11.50L7.01 12.50" stroke-width="0.7"/><path d="M11.50 5.28L12.50 7.01" stroke-width="0.7"/><text x="20" y="1.2">N</text></svg>`;

/** Espresso's latte heart, the box's 40 px frame (the cursor's foam heart). */
const LATTE = "M20 33C6 24 6 11 13.4 9.6 16.6 9 19 11 20 13.4 21 11 23.4 9 26.6 9.6 34 11 34 24 20 33z";

/** Olive's oil surface: a wave across three box widths, scrolled sideways while it rises. */
const WAVE = "M-18 9q4.5-2.4 9 0t9 0 9 0 9 0 9 0";

/** Halloween's little ghost: a sheet with a wavy hem, two eyes and an "oo" mouth. */
const GHOST = `<svg viewBox="0 0 16 20"><path d="M8 1C3.8 1 1.4 4.4 1.4 8.4V19l2.2-1.8 2.2 1.8 2.2-1.8 2.2 1.8 2.2-1.8 2.2 1.8V8.4C14.6 4.4 12.2 1 8 1z"/><ellipse cx="5.6" cy="8" rx="1.1" ry="1.6"/><ellipse cx="10.4" cy="8" rx="1.1" ry="1.6"/><ellipse cx="8" cy="12" rx="1.2" ry="1.6"/></svg>`;
/** Forest's fireflies: six, each where it drifts to (px from the centre) and its delay (ms). */
const FIREFLIES = [[-12, -24, 0], [6, -30, 50], [14, -18, 90], [-4, -34, 130], [-16, -12, 70], [10, -8, 110]] as const;

/** Blossom's petals on the wind: five sakura petals, each its start and end height (px from the centre), turn (deg)
 * and delay (ms). */
const PETALS = [[-6, -14, 200, 0], [2, -4, -160, 40], [-2, 8, 240, 80], [6, 2, -200, 30], [-10, -2, 180, 110]] as const;
const PETAL = `<svg viewBox="-4 -5 8 10"><path d="M0 4.6C-3.4 2.6-3.6-1.6-1.6-4.2-.8-3.4-.4-3.4 0-4.2c.4.8.8.8 1.6 0 2 2.6 1.8 6.8-1.6 8.8z"/><path class="vein" d="M0 4C-1.6 2.4-1.8.4-1.2-1.6"/></svg>`;

const MOMENTS: Record<string, Draw> = {
  // Snowflakes puff out, turn and settle (Christmas).
  snow: (layer) => {
    particles(layer, FLAKES, ([x, y, d]) => `--x:${x}px;--y:${y}px;animation-delay:${d}ms`);
    return COMPLETE_MS;
  },
  // An ink blot spreads from under the box, breathes and fades; drops fly out (Paper). The box stays crisp: the blot
  // has a hole where the box is, so it reads as ink under it.
  blot: (layer, n) => {
    layer.innerHTML =
      `<svg viewBox="0 0 40 40"><mask id="tp-blot-${n}"><rect width="40" height="40" fill="#fff"/><rect x="10.5" y="10.5" width="19" height="19" rx="3"/></mask>` +
      `<path d="${BLOB}" mask="url(#tp-blot-${n})"/></svg>`;
    particles(layer, DROPS, ([x, y, s, d]) => `--x:${x}px;--y:${y}px;--s:${s};animation-delay:${d}ms`);
    return COMPLETE_MS;
  },
  // Mint leaves spin out from the box and drift (Mint).
  leaves: (layer) => {
    particles(layer, LEAVES, ([x, y, r, d]) => `--x:${x}px;--y:${y}px;--r:${r}deg;animation-delay:${d}ms`, LEAF);
    return COMPLETE_MS;
  },
  // A calm glow of the theme's brand spreads around the box, like a singing bowl's ring (Lavender). It has a hole where
  // the box is, so the box stays crisp.
  glow: (layer, n) => {
    layer.innerHTML =
      `<svg viewBox="0 0 52 52"><radialGradient id="tp-glow-g-${n}"><stop offset="0" class="a"/><stop offset=".5" class="b"/><stop offset="1" class="c"/></radialGradient>` +
      `<mask id="tp-glow-m-${n}"><rect width="52" height="52" fill="#fff"/><rect x="16.5" y="16.5" width="19" height="19" rx="5"/></mask>` +
      `<rect width="52" height="52" rx="16" fill="url(#tp-glow-g-${n})" mask="url(#tp-glow-m-${n})"/></svg>`;
    return COMPLETE_MS;
  },
  // A compass dial appears around the box, turns and settles north up with a damped swing, landing with the voice's
  // ping (Nordic).
  compass: (layer) => {
    layer.innerHTML = DIAL;
    return COMPLETE_MS;
  },
  // A milk-foam heart is poured under the box, swells and fades (Espresso). It has a hole where the box is, so it reads
  // as under it.
  latte: (layer, n) => {
    layer.innerHTML =
      `<svg viewBox="0 0 40 40"><mask id="tp-latte-${n}"><rect width="40" height="40" fill="#fff"/><rect x="10.5" y="10.5" width="19" height="19" rx="3"/></mask>` +
      `<path d="${LATTE}" mask="url(#tp-latte-${n})"/></svg>`;
    return COMPLETE_MS;
  },
  // The box fills with golden oil from the bottom like a little jar, sloshes once and settles; the oil then leaves the
  // box's own fill (Olive). An empty box with the box's own corner is drawn over it while the oil rises.
  fill: (layer, n, box) => {
    const input = box.querySelector("input");
    const scale = box.getBoundingClientRect().width / 18;
    const rx = input ? parseFloat(getComputedStyle(input).borderTopLeftRadius) / scale || 0 : 0;
    const r = Math.min(rx, 9);
    layer.innerHTML =
      `<svg viewBox="0 0 18 18"><defs><clipPath id="tp-fill-${n}"><rect x=".75" y=".75" width="16.5" height="16.5" rx="${r}"/></clipPath>` +
      `<linearGradient id="tp-oil-${n}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="top"/><stop offset="1" class="bottom"/></linearGradient></defs>` +
      `<g clip-path="url(#tp-fill-${n})"><rect class="jar" width="18" height="18"/><g class="tilt"><g class="oil"><path class="wave" fill="url(#tp-oil-${n})" d="${WAVE}V30H-18z"/>` +
      `<path class="wave shine" d="${WAVE}"/></g></g></g><rect class="rim" x=".75" y=".75" width="16.5" height="16.5" rx="${r}"/></svg>`;
    return COMPLETE_MS;
  },
  // A shooting star streaks past just above the box with a glowing tail (Midnight).
  meteor: (layer) => {
    layer.innerHTML = "<b></b>";
    return COMPLETE_MS;
  },
  // A little ghost rises out of the box, sways to the theremin's "woo" and fades (Halloween).
  ghost: (layer) => {
    layer.innerHTML = GHOST;
    return COMPLETE_MS;
  },
  // Fireflies rise from the box, blinking their soft light on and off (Forest).
  fireflies: (layer) => {
    particles(layer, FIREFLIES, ([x, y, d]) => `--x:${x}px;--y:${y}px;animation-delay:${d}ms`);
    return COMPLETE_MS;
  },
  // The box glitches: cyan and magenta copies of it jump out to its sides in a few hard steps and snap back, an RGB
  // split (OLED). A hole where the box is keeps the box itself crisp; only the colour fringes show.
  glitch: (layer, n, box) => {
    const input = box.querySelector("input");
    const scale = box.getBoundingClientRect().width / 18;
    const r = Math.min(input ? parseFloat(getComputedStyle(input).borderTopLeftRadius) / scale || 0 : 0, 9);
    layer.innerHTML =
      `<svg viewBox="0 0 18 18"><mask id="tp-glitch-${n}" maskUnits="userSpaceOnUse" x="-9" y="-9" width="36" height="36"><rect x="-9" y="-9" width="36" height="36" fill="#fff"/><rect width="18" height="18" rx="${r}"/></mask>` +
      `<g mask="url(#tp-glitch-${n})"><rect class="c" width="18" height="18" rx="${r}"/><rect class="m" width="18" height="18" rx="${r}"/></g></svg>`;
    return COMPLETE_MS;
  },
  // A gust carries a few sakura petals past the box, left to right, turning (Blossom).
  petals: (layer) => {
    particles(layer, PETALS, ([y0, y1, r, d]) => `--y0:${y0}px;--y1:${y1}px;--r:${r}deg;animation-delay:${d}ms`, PETAL);
    return COMPLETE_MS;
  },
  // Pink stars twinkle around the box, one after another (Blossom).
  sparkle: (layer) => {
    particles(layer, STARS, ([x, y, s, d]) => `left:${x}px;top:${y}px;--s:${s};animation-delay:${d}ms`, STAR);
    return COMPLETE_MS;
  },
};
