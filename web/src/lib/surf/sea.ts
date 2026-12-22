// The water. One strip of mesh per wave, dense at its crest, so the lip can be
// thrown over; the fragment works the light out: sky and sun in the ripples, light through the wave, foam.
import * as THREE from "three";
import { NOISE, pass } from "./gpu";
import { SKY_LOOKUP, SUN } from "./sky";
import { RIPPLES, type Ripples } from "./spectrum";
import { GAP, SPEED, SWELL } from "./swell";

/** Foam as tiling pictures: r lace, g fine bubbles, b soft patches, a streaks. */
const FOAM = /* glsl */ `
varying vec2 vUv;
${NOISE}
vec2 cellHash(vec2 i, float n) { return hash2(mod(i, n) + n * 3.0); }
vec2 cells(vec2 p, float n) { p *= n; vec2 i = floor(p), f = fract(p); float a = 8.0, b = 8.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) { vec2 o = vec2(x, y); vec2 r = o + cellHash(i + o, n) - f; float d = dot(r, r); if (d < a) { b = a; a = d; } else if (d < b) b = d; }
  return sqrt(vec2(a, b)); }
float tnoise(vec2 p, float n) { p *= n; vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash1(mod(i, n) + n), hash1(mod(i + vec2(1, 0), n) + n), f.x), mix(hash1(mod(i + vec2(0, 1), n) + n), hash1(mod(i + 1.0, n) + n), f.x), f.y); }
float tfbm(vec2 p, float n) { float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++) { s += a * tnoise(p, n); n *= 2.0; a *= 0.5; } return s; }
void main() {
  vec2 w = vUv + 0.035 * (vec2(tfbm(vUv + 0.3, 6.0), tfbm(vUv + 0.7, 6.0)) - 0.5);
  float lace = 0.0, a = 0.5, n = 7.0;
  for (int i = 0; i < 5; i++) { vec2 c = cells(w + float(i) * 0.137, n); lace += a * (1.0 - smoothstep(0.0, 0.42, c.y - c.x)); a *= 0.62; n *= 2.0; }
  float soft = tfbm(vUv, 4.0);
  float bubbles = 0.0; { vec2 c = cells(w, 42.0); vec2 e = cells(w + 0.21, 90.0); bubbles = 0.6 * (1.0 - smoothstep(0.0, 0.5, c.y - c.x)) + 0.4 * (1.0 - smoothstep(0.0, 0.5, e.y - e.x)); }
  float streak = 0.55 * tnoise(vec2(vUv.x, vUv.y * 0.125) + 0.05 * tfbm(vUv, 3.0), 48.0) + 0.45 * tfbm(vec2(vUv.x, vUv.y), 8.0);
  gl_FragColor = vec4(clamp(lace * 0.62 + (soft - 0.5) * 0.7, 0.0, 1.0), bubbles, soft, streak);
}`;

const VERT = /* glsl */ `
uniform float uTime, uCell; uniform vec2 uSnap; uniform sampler2DArray uMoveA, uMoveB; uniform sampler2D uFoam; uniform vec4 uBoard;
varying vec3 vPos; varying vec3 vN; varying vec4 vAt; varying vec3 vWave;
${RIPPLES}
${SWELL}
float lipAt(float u) { return clamp(1.0 - abs(u - 0.2) / (u < 0.2 ? 3.8 : 6.0), 0.0, 1.0); }
/** The water that would lie at (x, u metres past the crest line), moved to where it is. */
vec3 water(float x, float u, float k, vec2 brk, float s, float chop, float lod) {
  float h = high(x, k, brk.y);
  vec3 p = vec3(0.0, h * profile(u), 0.0);
  // The lip: a thin sheet from the crest to its edge, on the arc of water thrown forward and falling.
  float e = lipAt(u), L = brk.x * (0.86 + 0.22 * textureLod(uFoam, vec2(x * 0.013, k * 0.37 + uTime * 0.012), 3.0).b + 0.12 * textureLod(uFoam, vec2(x * 0.05, k * 0.7 - uTime * 0.03), 2.0).b);
  float thin = L * smoothstep(0.0, 0.75, e);
  p.y = mix(p.y, h * 0.97, thin * 0.86);
  p.z += (0.2 - u) * thin * 0.8;
  p.z -= (REACH * L + LEAN * (1.0 - L)) * pow(e, 1.55);
  p.y -= FALL * h * L * L * pow(e, 3.1);
  // Broken: a roller before the crest. Its foam is in whitewater.ts.
  p.y += brk.y * exp(-pow((u + 9.0) / 9.0, 2.0)) * 2.2;
  vec4 a = BANDV0(uMoveA, vec2(x, s), lod), b = BANDV1(uMoveB, vec2(x, s), lod);
  float quiet = chop * (1.0 - 0.9 * thin);
  // The board presses the chop flat and carries the water under it at its own height (hull.ts).
  float under = uBoard.w * (1.0 - smoothstep(1.7, 7.0, distance(vec2(x, s), uBoard.xy)));
  p += mix((a.xyz + b.xyz) * vec3(0.9, 1.0, 0.9) * quiet, vec3(0.0, uBoard.z, 0.0), under);
  return p;
}
void main() {
  // position: x across, y metres past the crest line. The strip's ends stay put while its crest line bends.
  float k = uCell, x = (floor((position.x + uSnap.x) / position.z + 0.5)) * position.z, r = position.y;
  float c = crest(x, k), hold = 1.0 - abs(r) / (GAP * 0.5);
  float u = r - c * (1.0 - hold);
  float s = (k + 0.5) * GAP + r + c * hold - SPEED * uTime;
  vec2 brk = breaking(x, k);
  float far = length(vec2(x, s) - uSnap);
  float chop = 1.0 - smoothstep(500.0, 1200.0, far) * 0.7, lod = clamp(log2(max(far, 1.0) / 60.0), 0.0, 5.0);
  vec3 m = water(x, u, k, brk, s, chop, lod);
  float e = 0.35 + far * 0.004;
  float eu = u < 0.2 ? -min(e, 0.5) : min(e, 0.5);
  vec3 mx = water(x + e, u, k, breaking(x + e, k), s, chop, lod) + vec3(e, 0.0, 0.0);
  vec3 ms = water(x, u + eu, k, brk, s + eu, chop, lod) + vec3(0.0, 0.0, eu);
  vec3 n = cross((ms - m) * sign(eu), mx - m);
  // (x, y, s) to the world's (x, y, -s): the hand flips, so does the cross.
  vN = normalize(vec3(n.x, n.y, -n.z));
  if (vN.y < 0.0 && brk.x < 0.05) vN = -vN;
  vPos = vec3(x + m.x, m.y, -(s + m.z));
  vAt = vec4(x, s, u, k);
  vWave = vec3(brk, tall(x, k));
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
}`;

const FRAG = /* glsl */ `
uniform float uTime; uniform vec3 uSun, uSunCol; uniform sampler2DArray uSlopeA, uSlopeB, uSlopeC; uniform sampler2D uFoam, uWake; uniform vec3 uWakeAt; uniform vec4 uFeet, uHead; uniform vec4 uRocks[8];
varying vec3 vPos; varying vec3 vN; varying vec4 vAt; varying vec3 vWave;
${RIPPLES}
${SKY_LOOKUP}
${SWELL}
void main() {
  vec3 eye = cameraPosition - vPos; float dist = length(eye); vec3 v = eye / dist;
  float x = vAt.x, s = vAt.y, u = vAt.z, k = vAt.w; vec2 p = vec2(x, s); vec2 brk = vWave.xy;
  vec3 base = normalize(vN); if (!gl_FrontFacing) base = -base;
  if (dot(base, v) < 0.0) base = normalize(base - 1.02 * dot(base, v) * v);
  // ---- ripples ----
  vec4 a = BAND0(uSlopeA, p), b = BAND1(uSlopeB, p), c = BAND2(uSlopeC, p), c2 = BAND2(uSlopeC, mat2(0.8, 0.6, -0.6, 0.8) * p * 0.37 + 3.7);
  float face = smoothstep(-FRONT, -6.0, u) * step(u, 0.3);
  float eL = clamp(1.0 - abs(u - 0.2) / (u < 0.2 ? 3.8 : 6.0), 0.0, 1.0), lipE = brk.x * smoothstep(0.0, 0.7, eL);
  float fine = 1.0 - smoothstep(60.0, 420.0, dist) * 0.55;
  // What adds nothing here is not read (its weight is 0 where the branch begins, so no edge shows).
  vec4 c3 = vec4(0.0); if (dist < 90.0) c3 = BAND2(uSlopeC, mat2(0.6, -0.8, 0.8, 0.6) * p * 2.3 + 1.3);
  vec2 sl = a.rg * 0.35 + b.rg * 1.0 + (c.rg * 1.3 + c2.rg * 0.8 + c3.rg * 0.85 * (1.0 - smoothstep(25.0, 90.0, dist))) * fine;
  sl *= 1.0 - 0.45 * lipE;
  vec3 T = normalize(vec3(1.0, 0.0, 0.0) - base * base.x), B = cross(base, T);
  vec3 n = normalize(base - T * sl.x + B * sl.y * -1.0);
  float ndv = clamp(dot(n, v), 0.0, 1.0);
  if (dot(n, v) < 0.05) n = normalize(n + v * (0.05 - dot(n, v)));
  // ---- shadows: the wave ahead against the low sun, clouds, the rider ----
  float reach = max(-u, 0.0) / max(0.2, -uSun.z) * uSun.y / 0.94;
  float topH = vWave.z * (1.0 - 0.4 * brk.y);
  float shade = u < 0.0 ? smoothstep(-0.8, 2.6, vPos.y + reach - topH * 0.97) : 1.0;
  float cl = texture2D(uFoam, p * 0.0021 + uTime * 0.0009).b * 0.62 + texture2D(uFoam, p * 0.0067 + 0.31).b * 0.38;
  shade *= mix(0.12, 1.0, smoothstep(0.4, 0.47, cl));
  float fly = 0.0; if (dist < 60.0) {
    vec3 L = uSun, q0 = uFeet.xyz - vPos, q1 = uHead.xyz - vPos;
    for (int i = 0; i < 4; i++) { vec3 q = mix(q0, q1, float(i) / 3.0); float al = dot(q, L); float d = length(q - L * al); fly = max(fly, (1.0 - smoothstep(0.35, 0.62 + al * 0.012, d)) * step(0.0, al)); }
    shade *= 1.0 - fly * 0.85;
  }
  // ---- the water's own light ----
  float up = clamp(vPos.y / max(topH, 1.0), 0.0, 1.0);
  float toSun = max(dot(normalize(vec3(-v.x, 0.0, -v.z)), normalize(vec3(uSun.x, 0.0, uSun.z))), 0.0);
  vec3 flatCol = mix(vec3(0.002, 0.052, 0.088), vec3(0.002, 0.135, 0.172), shade);
  vec3 navy = vec3(0.0012, 0.03, 0.054);
  vec3 body = mix(flatCol, navy, face * (1.0 - smoothstep(0.25, 0.75, up)) * 0.8);
  // Light through the wave: the thinner, the brighter.
  float thin = face * smoothstep(0.3, 1.02, up + (a.b + b.b) * 0.05);
  float through = thin * thin * (0.45 + 0.65 * toSun) + lipE * 0.6;
  float mott = 0.62 + 0.76 * texture2D(uFoam, vec2(x * 0.021, u * 0.012 + k * 0.31)).b * 1.2 + b.b * 0.9;
  body += (vec3(0.0, 0.105, 0.14) * through + vec3(0.02, 0.15, 0.135) * through * through * through * (0.35 + 0.65 * toSun)) * mott;
  body += vec3(0.0, 0.05, 0.055) * max(0.0, a.b * 0.35 + b.b * 1.6) * (0.4 + 0.6 * shade);
  body *= 0.86 + 0.8 * clamp(dot(n - base, uSun) + 0.1, -0.2, 0.5);
  // ---- what it mirrors ----
  float rough = 0.115 + 0.07 * (1.0 - smoothstep(3.0, 16.0, dist)) + 0.13 * smoothstep(15.0, 600.0, dist);
  float F = 0.02 + 0.98 * pow(1.0 - ndv, 5.0 * exp(-2.2 * rough)) / (1.0 + 18.0 * pow(rough, 1.5));
  vec3 r = reflect(-v, n); r.y = r.y < 0.0 ? -r.y * 0.6 : r.y;
  vec3 mir = sky(normalize(r + vec3(0.0, 0.02, 0.0)), 5.2 + rough * 6.0);
  mir = mix(mir, body * 2.0 + vec3(0.0, 0.02, 0.03), face * (1.0 - smoothstep(0.0, 0.35, r.y)) * 0.6);
  // Sea water takes the grey out of the sky it mirrors.
  mir *= vec3(0.46, 0.82, 0.92);
  vec3 col = mix(body, mir, F * 0.72);
  // The sun in the ripples.
  vec3 h = normalize(uSun + v); float nh = max(dot(n, h), 0.0);
  float al = rough * rough * 1.7 + 0.004; float dn = nh * nh * (al * al - 1.0) + 1.0;
  float D = al * al / (3.1416 * dn * dn + 1e-7);
  float Fs = 0.02 + 0.98 * pow(1.0 - max(dot(h, v), 0.0), 5.0);
  col += uSunCol * min(D * Fs * 0.36 * smoothstep(0.0, 0.1, dot(n, uSun)), 5.0) * shade * (1.0 - 0.8 * lipE) * mix(0.16, 1.0, smoothstep(5.0, 26.0, dist));
  // ---- foam ----
  vec3 f1 = texture2D(uFoam, p * 0.043 + b.xy * 0.02).rgb, f2 = texture2D(uFoam, p.yx * 0.17 + c.xy * 0.01).rgb; float f3 = texture2D(uFoam, p * 0.71).g;
  float lace = f1.r * 0.6 + f2.r * 0.36 + f3 * 0.14;
  float soft = texture2D(uFoam, p * 0.0113).b;
  float dens = smoothstep(0.32, 0.72, a.a * 0.75 + b.a * 0.55) * 0.55;
  dens = max(dens, smoothstep(0.6, 0.78, soft) * 0.42);
  // Drawn up the face in veins, combed down the lip.
  if (face > 0.0) { float vein = texture2D(uFoam, vec2(x * 0.03 + 0.02 * b.x, u * 0.0042 + k * 0.21 + s * 0.002)).a;
  dens = max(dens, face * smoothstep(0.55, 0.8, vein) * 0.52 * smoothstep(0.1, 0.5, up)); }
  dens = max(dens, exp(-abs(u - 0.2) * 2.6) * 0.3 * (1.0 - brk.x));
  // Left behind by the broken wave: thick at first, then lace, then gone.
  float age = clamp(u / 58.0, 0.0, 1.0);
  dens = max(dens, brk.y * smoothstep(-25.0, -12.0, u) * (1.0 - smoothstep(-2.0, 6.0, u)) * 1.25);
  dens = max(dens, brk.y * smoothstep(-3.0, 3.0, u) * mix(1.15, 0.0, pow(age, 0.6)) * (0.72 + 0.6 * f1.b));
  float ahead = smoothstep(70.0, 10.0, peel(x, k)) * brk.x;
  dens = max(dens, ahead * smoothstep(-21.0, -13.0, u) * (1.0 - smoothstep(-13.0, -3.5, u)) * 0.85);
  // The wake: r foam, g air in the water.
  vec2 wq = (vec2(x, s) - uWakeAt.xy) / uWakeAt.z + 0.5; vec2 inWake = step(abs(wq - 0.5), vec2(0.49));
  vec4 wk = texture2D(uWake, wq) * inWake.x * inWake.y;
  dens = max(dens, wk.r * (0.42 + 0.75 * smoothstep(0.3, 0.72, f1.r * 0.6 + f2.r * 0.4)));
  col += vec3(0.02, 0.17, 0.175) * wk.g * (0.35 + 0.65 * shade) * (0.5 + 0.8 * f1.b);
  // Round the rocks: a collar that breathes, and a tail where the water goes past.
  for (int i = 0; i < 8; i++) {
    vec4 k_ = uRocks[i]; if (k_.w <= 0.0) continue; vec2 q_ = vPos.xz - k_.xy; float l_ = length(q_); if (l_ > k_.z * 5.0) continue;
    float edge_ = l_ - k_.z * (0.82 + 0.1 * sin(atan(q_.y, q_.x) * 3.0 + k_.x)); float breathe_ = 0.5 + 0.5 * sin(uTime * 1.7 + k_.x);
    float tail_ = smoothstep(k_.z * 5.0, 0.0, q_.y) * step(0.0, q_.y) * smoothstep(k_.z * 1.05, k_.z * 0.3, abs(q_.x));
    // Only on the water that lies round it: a wave going over covers the rock, and is no whiter for it.
    dens = max(dens, k_.w * (1.0 - smoothstep(1.4, 4.0, vPos.y)) * max(exp(-max(edge_, 0.0) / (0.5 + 0.55 * breathe_)) * 1.15, tail_ * 0.6));
  }
  float foam = smoothstep(1.02 - dens * 0.98, 1.3 - dens * 0.72, lace + dens * 0.34);
  foam = clamp(foam + smoothstep(0.92, 1.3, dens) * 0.6, 0.0, 1.0);
  float relief = (f2.r * 0.8 + f3 * 0.6 + f1.r * 0.7 - 1.05) * 0.8;
  float ndl = clamp(dot(normalize(base + vec3(sl.x, 0.0, -sl.y) * -1.4), uSun) * 0.75 + 0.25 + relief * 0.5, 0.0, 1.0);
  vec3 white = vec3(0.86, 0.9, 0.92) * (uSunCol * 0.36 * ndl * mix(0.16, 1.0, shade) + vec3(0.17, 0.26, 0.34) * (0.72 + 0.45 * base.y) * (1.0 + relief * 0.9));
  white += uSunCol * 0.12 * through;
  col = mix(col, white, foam * (0.55 + 0.45 * smoothstep(0.1, 0.9, dens)));
  // ---- the lip: strands of foam drawn along the sheet, closing up to white at its edge ----
  if (brk.x > 0.0 && eL > 0.0) {
  float run = eL * 13.0 - uTime * 6.5, way = mod(k, 2.0) < 0.5 ? 1.0 : -1.0;
  // The curl runs along the wave, so the strands lean; the water under them is not even, so they wander and part.
  float lx = x + way * eL * eL * 4.5 + 1.5 * (texture2D(uFoam, vec2(x * 0.019, run * 0.013)).b - 0.5) + 0.7 * (texture2D(uFoam, vec2(x * 0.07 + 0.3, run * 0.045)).b - 0.5);
  float hair = texture2D(uFoam, vec2(lx * 0.036, run * 0.0065)).a * 0.34 + texture2D(uFoam, vec2(lx * 0.12, run * 0.017 + 0.4)).a * 0.26 + texture2D(uFoam, vec2(lx * 0.4, run * 0.05 + 0.7)).a * 0.16;
  hair += texture2D(uFoam, vec2(lx * 0.075, run * 0.021)).r * 0.3 + texture2D(uFoam, vec2(lx * 0.23 + 0.2, run * 0.07)).r * 0.16;
  // In bunches: some of the sheet is clear.
  float bunch = texture2D(uFoam, vec2(lx * 0.021, run * 0.009 + k * 0.3)).b - 0.5;
  float close = pow(eL, 3.0);
  float th = 0.6 - close * 0.3 - bunch * 0.5;
  float strand = brk.x * smoothstep(0.0, 0.3, eL) * smoothstep(th - 0.06, th + 0.26, hair) * mix(0.8, 1.0, close);
  vec3 lipWhite = vec3(0.88, 0.91, 0.93) * (uSunCol * 0.36 * mix(0.3, 1.0, clamp(dot(base, uSun) * 0.6 + 0.4, 0.0, 1.0)) * mix(0.35, 1.0, shade) + vec3(0.2, 0.29, 0.37)) * (0.62 + 0.75 * hair);
  col = mix(col, lipWhite + uSunCol * 0.1 * toSun, clamp(strand, 0.0, 1.0) * 0.92);
  }
  // ---- air ----
  vec3 hd = normalize(vec3(-v.x, 0.015, -v.z));
  col = mix(col, sky(hd, 4.0), 1.0 - exp(-pow(dist * 0.00042, 1.35)));
  gl_FragColor = vec4(col, 1.0);
}`;

export function makeSea(r: THREE.WebGLRenderer, scene: THREE.Scene, sky: THREE.Texture, ripples: Ripples, wake: THREE.IUniform) {
  const foam = new THREE.WebGLRenderTarget(1024, 1024, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: 8 });
  const make = pass(FOAM, {});

  const shared = {
    uTime: { value: 0 }, uSnap: { value: new THREE.Vector2() }, uSky: { value: sky }, uSun: { value: SUN }, uSunCol: { value: new THREE.Color(3.0, 2.42, 1.68) },
    uMoveA: { value: ripples.move[0] }, uMoveB: { value: ripples.move[1] }, uSlopeA: { value: ripples.slope[0] }, uSlopeB: { value: ripples.slope[1] }, uSlopeC: { value: ripples.slope[2] },
    uFoam: { value: foam.texture }, uWake: wake, uWakeAt: { value: new THREE.Vector3(0, 0, 1) }, uFeet: { value: new THREE.Vector4() },
    /** x, s, the height of the wind waves under it, how much it lies on the water. */
    uBoard: { value: new THREE.Vector4() }, uHead: { value: new THREE.Vector4() },
    /** x, z, radius, strength */
    uRocks: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) },
  };
  /** Columns first in the index, so that a part of them, side by side, is one range to draw. */
  const strip = ([step, fine]: readonly [number, number], half: number) => {
    const xs: number[] = [];
    for (let i = -Math.round(half / step); i <= Math.round(half / step); i++) xs.push(i * step);
    const ws = xs.map(() => step);
    // Wider and wider, by doubling. The shader puts every column on a multiple of its width: it stays at its place in the
    // water while the rider goes by, or the far waves would tremble.
    for (let x = xs.at(-1)!, w = step * 2; x < 9000; w *= 2) for (let i = 0; i < 14; i++) {
      x += w;
      xs.push(x);
      ws.push(w);
      xs.unshift(-x);
      ws.unshift(w);
    }
    const rows: number[] = [];
    // Even over the lip (6 m each way), then wider.
    for (let u = 0.2; u < GAP / 2 - 0.3; u += Math.min(3, fine * (1 + 6 * Math.min(1, Math.max(0, u - 6) / 22)))) rows.push(u);
    const ys = [-GAP / 2, ...rows.map((u) => 0.2 - u).reverse(), ...rows, GAP / 2];
    const pos = new Float32Array(xs.length * ys.length * 3);
    const index = new Uint32Array((xs.length - 1) * (ys.length - 1) * 6);
    let n = 0;
    xs.forEach((x, i) =>
      ys.forEach((y, j) => {
        const at = i * ys.length + j;
        pos.set([x, y, ws[i]!], at * 3);
        if (!i || !j) return;
        index.set([at - ys.length - 1, at - 1, at, at - ys.length - 1, at, at - ys.length], n);
        n += 6;
      }),
    );
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    return { g, xs, ws, column: (ys.length - 1) * 6 };
  };
  type Strip = ReturnType<typeof strip>;
  let meshes: Strip[] = [];
  /** What of each wave the camera sees: metres across from the camera. */
  const seen = Array.from({ length: 17 }, () => [0, 0] as [number, number]);
  const strips = seen.map((range, i) => {
    const m = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({ uniforms: { ...shared, uCell: { value: 0 } }, vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, toneMapped: false }));
    m.frustumCulled = false;
    m.onBeforeRender = () => {
      const { g, xs, ws, column } = meshes[lod(i)]!;
      let [from, to] = [0, xs.length - 1];
      while (from < to && xs[from + 1]! + ws[from + 1]! < range[0]) from++;
      while (to > from && xs[to - 1]! - ws[to - 1]! > range[1]) to--;
      g.setDrawRange(from * column, (to - from) * column);
    };
    scene.add(m);
    return m;
  });
  const lod = (i: number) => (i < 3 ? 0 : i < 5 ? 1 : 2);
  const wedge: [number, number][] = [[0, 0], [0, 0], [0, 0]];
  /** The part across of the band [a, b] (metres ahead of the camera, along s) that lies in the camera's wedge; null: none of it. */
  const across = (a: number, b: number): [number, number] | null => {
    let [lo, hi] = [Infinity, -Infinity];
    const take = (x: number) => ((lo = Math.min(lo, x)), (hi = Math.max(hi, x)));
    wedge.forEach(([x0, s0], i) => {
      const [x1, s1] = wedge[(i + 1) % 3]!;
      if (s0 >= a && s0 <= b) take(x0);
      for (const c of [a, b]) if (s0 < c !== s1 < c) take(x0 + ((x1 - x0) * (c - s0)) / (s1 - s0));
    });
    return lo <= hi ? [lo, hi] : null;
  };
  // Beyond the last strip: flat, to the horizon.
  const beyond = new THREE.Mesh(
    new THREE.RingGeometry(1, 30000, 96, 1),
    new THREE.ShaderMaterial({
      uniforms: { uSky: shared.uSky, uSun: shared.uSun },
      vertexShader: "varying vec3 vPos; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vPos = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
      fragmentShader: `varying vec3 vPos; uniform vec3 uSun; ${SKY_LOOKUP} void main() { vec3 v = cameraPosition - vPos; float d = length(v); v /= d; float mu = max(dot(normalize(vec3(-v.x, 0.0, -v.z)), normalize(vec3(uSun.x, 0.0, uSun.z))), 0.0); vec3 c = mix(vec3(0.004, 0.08, 0.125), sky(normalize(vec3(-v.x, 0.12, -v.z)), 5.0), 0.3) + vec3(1.0, 0.8, 0.55) * 0.3 * pow(mu, 14.0); c = mix(c, sky(normalize(vec3(-v.x, 0.015, -v.z)), 4.0), 1.0 - exp(-pow(d * 0.0001, 1.1))); gl_FragColor = vec4(c, 1.0); }`,
      side: THREE.DoubleSide, toneMapped: false,
    }),
  );
  beyond.rotation.x = -Math.PI / 2;
  beyond.position.y = -4;
  beyond.frustumCulled = false;
  scene.add(beyond);

  return {
    uniforms: shared,
    strips,
    bake() {
      make.draw(r, foam);
      make.dispose();
      r.setRenderTarget(null);
    },
    foam: foam.texture,
    /** The meshes, from the finest: see `quality.ts`. */
    mesh(sizes: readonly (readonly [number, number])[]) {
      for (const m of meshes) m.g.dispose();
      meshes = sizes.map((z, i) => strip(z, [60, 110, 160][i]!));
      strips.forEach((m, i) => (m.geometry = meshes[lod(i)]!.g));
    },
    /** `half`: half the camera's angle across. */
    update(t: number, x: number, s: number, yaw: number, half: number) {
      shared.uTime.value = t;
      shared.uSnap.value.set(x, s);
      const k = Math.floor((s + SPEED * t) / GAP);
      // The camera leans and shakes: a little wider than it sees, from a little behind it.
      const wide = Math.min(1.45, half * 1.2 + 0.08);
      wedge[0] = [-Math.sin(yaw) * 12, -Math.cos(yaw) * 12];
      wedge[1] = [Math.sin(yaw - wide) * 9000, Math.cos(yaw - wide) * 9000];
      wedge[2] = [Math.sin(yaw + wide) * 9000, Math.cos(yaw + wide) * 9000];
      // This wave and its neighbours in detail, the rest coarser; the ones behind the camera rest.
      const order = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7, 8, -8];
      strips.forEach((m, i) => {
        const o = order[i]!;
        // The crest line bends 9 m each way and the lip flies 11.
        const at = (k + o + 0.5) * GAP - SPEED * t - s;
        const part = across(at - GAP / 2 - 12, at + GAP / 2 + 12);
        m.visible = part !== null;
        if (part) seen[i] = Object.assign(seen[i]!, [part[0] - 14, part[1] + 14]);
        (m.material as THREE.ShaderMaterial).uniforms.uCell!.value = k + o;
      });
      beyond.position.set(x, -4, -s);
    },
    dispose() {
      for (const m of meshes) m.g.dispose();
      for (const m of strips) (m.material as THREE.Material).dispose();
      beyond.geometry.dispose();
      foam.dispose();
      for (const x of [...ripples.move, ...ripples.slope]) x.dispose();
    },
  };
}
