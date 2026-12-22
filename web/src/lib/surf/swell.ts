// The big waves, once in numbers (the rider) and once in GLSL (the water).
// `s` runs out to sea. The waves come in at SPEED; in their own frame `w = s + SPEED t`, one every GAP metres.
export const GAP = 125;
export const SPEED = 7.5;
/** How long the front is, foot to crest. */
export const FRONT = 28;
export const PEEL = 280;
/** How far an open crest leans over its face. */
export const LEAN = 0.9;

const fract = (v: number) => v - Math.floor(v);
const sm = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const crest = (x: number, k: number) => 7 * Math.sin(x * 0.0125 + k * 1.7) + 2.2 * Math.sin(x * 0.041 + k * 4.1);
export const tall = (x: number, k: number) => (14.4 + 2 * Math.sin(k * 2.4)) * (0.82 + 0.18 * Math.sin(x * 0.015 + k * 2.3));
export const peelWay = (k: number) => (((k % 2) + 2) % 2 < 0.5 ? 1 : -1);
/** Metres along the wave to the curl: above 0 still open, below 0 already broken. */
export const peel = (x: number, k: number, t: number) => fract((x * peelWay(k) - 9 * t) / PEEL + k * 0.377 + 0.55) * PEEL - 90 + 5 * Math.sin(x * 0.093 + k * 2.1 + t * 0.35) + 2.6 * Math.sin(x * 0.23 + k * 5.3 - t * 0.5);
export function breaking(x: number, k: number, t: number) {
  const m = peel(x, k, t);
  const broken = sm(2, -26, m) * sm(-90, -50, m);
  return { m, lip: sm(46, 3, m) * sm(-44, -16, m), broken };
}
/** Smooth minimum: rounds the crest. */
function smin(a: number, b: number, k: number) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
/** How near to the lip's edge, 0 … 1: `lipAt` of the shader. */
const lipAt = (u: number) => Math.max(0, 1 - Math.abs(u - 0.2) / (u < 0.2 ? 3.8 : 6));
export function swell(x: number, s: number, t: number) {
  const w = s + SPEED * t;
  const k = Math.floor(w / GAP);
  const u = w - (k + 0.5) * GAP - crest(x, k);
  const { broken, lip } = breaking(x, k, t);
  // Every crest leans forward, an open one too: the water here is the water that would lie a little further back.
  let from = u;
  for (let i = 0; i < 4; i++) from = u + LEAN * (1 - lip) * lipAt(from) ** 1.55;
  const q = Math.max(0, (from + FRONT) / FRONT);
  const front = Math.min(q ** 2.7, 4);
  const back = 1 - sm(-4, 50, from);
  // The rolling heap of a broken wave: the board rides on the tops of its lumps (they are the shader's).
  const heap = broken * Math.exp(-(((u + 9) / 9) ** 2)) * 2.3;
  return { h: tall(x, k) * (1 - 0.4 * broken) * smin(front, back, 0.16) + heap, u, k, w };
}

/** The thrown lip `d` metres before the crest line, as the shader draws it: the height of its sheet there; null: none. */
export function curtain(x: number, k: number, t: number, d: number) {
  const { lip, broken } = breaking(x, k, t);
  const reach = 11 * lip;
  if (lip < 0.36 || broken > 0.7 || d < 0 || d > reach) return null;
  return tall(x, k) * (1 - 0.4 * broken) * (0.97 - 0.74 * lip * lip * (d / reach) ** 2);
}

export const SWELL = /* glsl */ `
const float GAP = ${GAP.toFixed(1)}, SPEED = ${SPEED.toFixed(1)}, FRONT = ${FRONT.toFixed(1)}, PEEL = ${PEEL.toFixed(1)}, LEAN = ${LEAN.toFixed(1)};
float crest(float x, float k) { return 7.0 * sin(x * 0.0125 + k * 1.7) + 2.2 * sin(x * 0.041 + k * 4.1); }
float tall(float x, float k) { return (14.4 + 2.0 * sin(k * 2.4)) * (0.82 + 0.18 * sin(x * 0.015 + k * 2.3)); }
float peel(float x, float k) { float way = mod(k, 2.0) < 0.5 ? 1.0 : -1.0; return fract((x * way - 9.0 * uTime) / PEEL + k * 0.377 + 0.55) * PEEL - 90.0 + 5.0 * sin(x * 0.093 + k * 2.1 + uTime * 0.35) + 2.6 * sin(x * 0.23 + k * 5.3 - uTime * 0.5); }
float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
/** x: how far the lip is thrown, y: how broken, by the metres to the curl. */
vec2 breakAt(float m) { return vec2(smoothstep(46.0, 3.0, m) * smoothstep(-44.0, -16.0, m), smoothstep(2.0, -26.0, m) * smoothstep(-90.0, -50.0, m)); }
vec2 breaking(float x, float k) { return breakAt(peel(x, k)); }
float high(float x, float k, float broken) { return tall(x, k) * (1.0 - 0.4 * broken); }
/** The edge of the lip: it flies forward and falls. (u, y) */
const float REACH = 11.0, FALL = 0.74;
vec2 tip(float thrown, float h) { return vec2(0.2 - REACH * thrown, h * (0.97 - FALL * thrown * thrown)); }
float profile(float u) { float q = max(0.0, (u + FRONT) / FRONT); return smin(min(pow(q, 2.7), 4.0), 1.0 - smoothstep(-4.0, 50.0, u), 0.16); }
`;
