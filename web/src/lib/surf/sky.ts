// The sky, its clouds and the coast, ray-marched once into a panorama.
import * as THREE from "three";
import { NOISE, pass } from "./gpu";

/** Where the sun is: ahead over the open sea, low. */
const AZ = 0.16;
const EL = 0.4;
export const SUN = new THREE.Vector3(Math.sin(AZ) * Math.cos(EL), Math.sin(EL), -Math.cos(AZ) * Math.cos(EL));

/** The panorama holds elevations from just under the horizon to the zenith. */
export const SKY_LOOKUP = /* glsl */ `
uniform sampler2D uSky;
vec2 skyUv(vec3 d) { return vec2(atan(d.x, -d.z) * 0.15915494 + 0.5, (asin(clamp(d.y, -1.0, 1.0)) + 0.08) / 1.6507963); }
vec3 sky(vec3 d, float lod) { return textureLod(uSky, skyUv(d), lod).rgb; }
`;

const NOISE3 = /* glsl */ `
varying vec2 vUv; uniform float uZ;
${NOISE}
vec3 wrapHash(vec3 i, float n) { return hash3(mod(i, n) + n * 7.0); }
float worley(vec3 p, float n) { p *= n; vec3 i = floor(p), f = fract(p); float d = 1.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) { vec3 o = vec3(x, y, z); vec3 r = o + wrapHash(i + o, n) - f; d = min(d, dot(r, r)); }
  return 1.0 - sqrt(d); }
float grad(vec3 i, vec3 f, float n) { vec3 g = wrapHash(i, n) * 2.0 - 1.0; return dot(normalize(g + 0.001), f); }
float perlin(vec3 p, float n) { p *= n; vec3 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); vec2 e = vec2(0, 1);
  return mix(mix(mix(grad(i, f, n), grad(i + e.yxx, f - e.yxx, n), u.x), mix(grad(i + e.xyx, f - e.xyx, n), grad(i + e.yyx, f - e.yyx, n), u.x), u.y),
    mix(mix(grad(i + e.xxy, f - e.xxy, n), grad(i + e.yxy, f - e.yxy, n), u.x), mix(grad(i + e.xyy, f - e.xyy, n), grad(i + 1.0, f - 1.0, n), u.x), u.y), u.z); }
void main() {
  vec3 p = vec3(vUv, uZ);
  float w = worley(p, 4.0) * 0.625 + worley(p, 8.0) * 0.25 + worley(p, 16.0) * 0.125;
  float h = worley(p, 8.0) * 0.55 + worley(p, 16.0) * 0.3 + worley(p, 32.0) * 0.15;
  float n = perlin(p, 4.0) * 0.6 + perlin(p, 8.0) * 0.3 + perlin(p, 16.0) * 0.15;
  gl_FragColor = vec4(w, h, n * 0.5 + 0.5, worley(p + 0.37, 5.0));
}`;

/** The coast's height by bearing (across) and distance from the shore (up), kilometres: a ray meets it along one bearing. */
const LAND = /* glsl */ `
varying vec2 vUv;
${NOISE}
// ---- the coast: height by bearing and distance, so a ray meets it along one bearing ----
float shore(float az) { return 2.3 + 0.35 * sin(az * 3.0) + 0.12 * sin(az * 11.0); }
float mass(float az) {
  float left = smoothstep(-0.46, -0.72, az) * smoothstep(-2.7, -2.1, az);
  float right = smoothstep(0.98, 1.5, az) * smoothstep(2.75, 2.2, az);
  return left * 1.0 + right * 0.82 + 0.0;
}
float hill(float az) { return smoothstep(0.62, 0.86, az) * smoothstep(1.32, 1.02, az); }
float ground(float az, float r) {
  float d = r - shore(az);
  float m = mass(az);
  float q = az * 2.6;
  vec2 p = vec2(q + 0.16 * fbm(vec2(q * 3.0, r * 2.0)), r * 0.55);
  float ridge = ridged(p * vec2(2.3, 0.9) + 2.0);
  float flute = ridged(vec2(az * 17.0 + 0.7 * fbm(vec2(az * 9.0, r * 3.0)), r * 0.9 + 4.0));
  float up = smoothstep(0.0, 1.15, d);
  float h = m * (0.2 + 1.25 * ridge) * (up * 0.72 + 0.1 * smoothstep(0.0, 0.16, d));
  h += m * (flute - 0.4) * 0.3 * smoothstep(0.0, 0.3, d) * (1.0 - 0.5 * up);
  h += hill(az) * smoothstep(0.0, 1.6, d - 1.2) * (0.24 + 0.16 * fbm(vec2(az * 8.0, r))) ;
  h += m * 0.025 * fbm(vec2(az * 160.0, r * 60.0));
  return d < 0.0 ? -0.02 : h;
}
void main() { float az = (vUv.x - 0.5) * 6.2831853; gl_FragColor = vec4(ground(az, shore(az) + (vUv.y - 0.01) * 4.0)); }`;

const PANORAMA = /* glsl */ `
precision highp sampler3D;
varying vec2 vUv; uniform vec3 uSun; uniform sampler3D uNoise;
${NOISE}
const vec3 WARM = vec3(1.0, 0.84, 0.54);
vec3 air(vec3 d) {
  float mu = dot(d, uSun), e = max(d.y, 0.0), s = max(mu, 0.0);
  vec3 c = mix(vec3(0.13, 0.33, 0.58), vec3(0.016, 0.1, 0.33), smoothstep(0.0, 0.85, pow(e, 0.7)));
  // Haze: pale gold low down, wider and brighter under the sun.
  float low = exp(-e * 9.0);
  c = mix(c, mix(vec3(0.5, 0.52, 0.52), vec3(0.98, 0.77, 0.52), 0.35 + 0.65 * smoothstep(-0.4, 0.95, mu)), low * (0.6 + 0.3 * s));
  // The warm light takes the place of the blue near the sun; added to it, it would turn mauve.
  c = mix(c, vec3(0.93, 0.8, 0.58), 0.5 * pow(s, 17.0));
  c += WARM * (0.12 * pow(s, 7.0) + 0.38 * pow(s, 30.0) + 0.75 * pow(s, 190.0) + 2.6 * pow(s, 1500.0));
  return c;
}
uniform sampler2D uLand;
float shore(float az) { return 2.3 + 0.35 * sin(az * 3.0) + 0.12 * sin(az * 11.0); }
float ground(float az, float r) { return texture(uLand, vec2(az * 0.15915494 + 0.5, (r - shore(az)) / 4.0 + 0.01)).r; }
float land(float az) { return max(smoothstep(-0.42, -0.5, az), smoothstep(0.58, 0.64, az)); }
float hill(float az) { return smoothstep(0.62, 0.86, az) * smoothstep(1.32, 1.02, az); }
vec3 coast(vec3 d, float az, vec3 bg, out float hit) {
  hit = 0.0;
  if (land(az) < 0.001 || d.y > 0.55 || d.y < -0.004) return bg;
  float r0 = shore(az), t = d.y / length(d.xz), pr = r0;
  float r = r0, st = 0.012;
  for (int i = 0; i < 320; i++) { r = r0 + float(i) * st; if (ground(az, r) > r * t + 0.004) { hit = 1.0; break; } pr = r; }
  if (hit < 0.5) return bg;
  for (int i = 0; i < 6; i++) { float m = (pr + r) * 0.5; if (ground(az, m) > m * t + 0.004) r = m; else pr = m; }
  float e = 0.004, h = ground(az, r);
  float dr = (ground(az, r + e) - h) / e, da = (ground(az + e / r, r) - h) / e;
  vec3 rad = vec3(sin(az), 0.0, -cos(az)), tan_ = vec3(cos(az), 0.0, sin(az));
  vec3 n = normalize(vec3(0, 1, 0) - rad * dr - tan_ * da);
  vec3 p = rad * r + vec3(0, h, 0);
  float lit = 1.0;
  for (int i = 1; i < 22; i++) { vec3 q = p + uSun * float(i) * 0.05; lit = min(lit, smoothstep(-0.03, 0.02, q.y - ground(atan(q.x, -q.z), length(q.xz)))); }
  vec2 tex = vec2(az * r * 46.0, h * 46.0 + r * 20.0);
  float trees = fbm(tex) , fine = fbm(tex * 4.3);
  float rock = smoothstep(0.35, 0.62, 1.0 - n.y + (trees - 0.5) * 0.5) * 0.55;
  vec3 green = mix(vec3(0.028, 0.075, 0.012), vec3(0.12, 0.19, 0.03), trees * 0.6 + fine * 0.5);
  vec3 dry = mix(vec3(0.12, 0.1, 0.045), vec3(0.22, 0.17, 0.08), trees);
  vec3 alb = mix(mix(green, vec3(0.085, 0.06, 0.04), rock), dry, smoothstep(0.02, 0.6, hill(az)));
  float ndl = max(dot(n, uSun), 0.0) * (0.55 + 0.9 * fine);
  vec3 c = alb * (vec3(2.6, 2.05, 1.4) * ndl * lit + vec3(0.32, 0.42, 0.55) * (0.5 + 0.5 * n.y) * (0.45 + fine));
  float beach = smoothstep(0.02, 0.0, h) ;
  c = mix(c, vec3(0.62, 0.54, 0.42), beach);
  float mu = max(dot(d, uSun), 0.0);
  vec3 hz = mix(vec3(0.34, 0.44, 0.52), vec3(0.92, 0.74, 0.52), 0.25 + 0.75 * mu * mu);
  c = mix(c, hz, 1.0 - exp(-r * (0.035 + 0.1 * mu * mu * mu * mu)));
  // Sea mist where the surf breaks under the cliffs.
  c = mix(c, hz * 1.05, exp(-h * 16.0) * (0.35 + 0.5 * fbm(vec2(az * 26.0, h * 9.0))));
  return c;
}
// ---- cumulus, kilometres ----
const float BASE = 0.85;
float cover(vec2 p) {
  float l = length(p), far = smoothstep(8.0, 15.0, l);
  float c = texture(uNoise, vec3(p * 0.027 + 0.13, 0.3)).z * 0.62 + texture(uNoise, vec3(p * 0.075 + 0.4, 0.7)).z * 0.42;
  c = (c - 0.52) * 2.6 + 0.5;
  return smoothstep(mix(0.62, 0.4, far), mix(1.02, 0.86, far), c) * smoothstep(2.2, 3.6, l);
}
float cloud(vec3 p, bool fine) {
  float c = cover(p.xz);
  if (c <= 0.0) return 0.0;
  float far = smoothstep(8.0, 20.0, length(p.xz));
  float top = mix(0.6, mix(1.5, 4.4, far), c);
  float h = (p.y - BASE) / top;
  if (h < 0.0 || h > 1.0) return 0.0;
  float body = (0.35 + 0.65 * c) * smoothstep(0.0, 0.05, h) * (1.0 - pow(h, 1.7)) * smoothstep(0.0, 0.25, c);
  float w = texture(uNoise, p * 0.36).x;
  float d = body - (1.0 - w) * 0.72;
  if (d <= -0.12) return 0.0;
  if (fine) { float f = texture(uNoise, p * 1.35 + 0.2).y; d -= (1.0 - f) * 0.3 * (1.0 - 0.3 * h); float g = texture(uNoise, p * 4.6).y; d -= (1.0 - g) * 0.1; }
  return clamp(d * 5.0, 0.0, 1.0);
}
vec4 cumulus(vec3 d, vec2 px) {
  if (d.y < 0.008) return vec4(0.0);
  float t0 = BASE / d.y, t1 = min((BASE + 4.4) / d.y, 60.0);
  if (t0 > 58.0) return vec4(0.0);
  float mu = dot(d, uSun);
  float trans = 1.0; vec3 sum = vec3(0.0);
  float t = t0 + hash1(px) * 0.05, near = 0.0;
  float phase = 0.36 + 1.3 * pow(max(mu, 0.0), 9.0) + 0.2 * max(-mu, 0.0);
  for (int i = 0; i < 420; i++) {
    if (t > t1 || trans < 0.01) break;
    float small = 0.022 + t * 0.0016;
    vec3 p = d * t;
    float c = cloud(p, true);
    if (c > 0.0) {
      if (near == 0.0) near = t;
      float tau = 0.0;
      for (int j = 0; j < 7; j++) { float l = 0.03 * pow(1.62, float(j)); tau += cloud(p + uSun * l * 1.6, j < 3) * l; }
      float ext = 24.0;
      float sunT = 0.62 * exp(-tau * ext) + 0.27 * exp(-tau * ext * 0.24) + 0.11 * exp(-tau * ext * 0.06);
      float h = clamp((p.y - BASE) / 1.5, 0.0, 1.0);
      vec3 l = vec3(3.3, 2.7, 2.0) * sunT * phase * (1.0 - 0.55 * exp(-c * 6.0)) + mix(vec3(0.2, 0.26, 0.37), vec3(0.34, 0.45, 0.62), h);
      float a = 1.0 - exp(-c * ext * small);
      sum += trans * a * l; trans *= 1.0 - a;
      t += small;
    } else t += small * (cover(p.xz) > 0.0 ? 1.4 : 5.0);
  }
  float haze = 1.0 - exp(-near * mix(0.009, 0.022, pow(max(mu, 0.0), 3.0)));
  vec3 horizon = mix(vec3(0.66, 0.68, 0.7), vec3(1.05, 0.82, 0.56), 0.3 + 0.7 * smoothstep(-0.2, 0.95, mu));
  sum = mix(sum, horizon * (1.0 - trans), haze);
  return vec4(sum, 1.0 - trans);
}
void main() {
  float az = (vUv.x - 0.5) * 6.2831853, el = vUv.y * 1.6507963 - 0.08;
  vec3 d = vec3(sin(az) * cos(el), sin(el), -cos(az) * cos(el));
  vec3 c = air(vec3(d.x, max(d.y, 0.0), d.z));
  float mu = max(dot(d, uSun), 0.0);
  // Cirrus combed out by the wind.
  if (el > 0.03) {
    vec2 w = d.xz / (d.y + 0.1);
    w = mat2(0.82, 0.57, -0.57, 0.82) * w;
    vec2 q = vec2(w.x * 0.55, w.y * 2.6) + 0.5 * fbm(w * 1.4);
    float f = fbm(q + 7.0) * 0.65 + fbm(q * vec2(2.0, 5.0)) * 0.4;
    float a = smoothstep(0.55, 0.92, f) * smoothstep(0.5, 0.74, fbm(w * 0.7 + 3.0)) * smoothstep(0.03, 0.22, el);
    c = mix(c, mix(vec3(0.55, 0.62, 0.72), vec3(1.25, 1.02, 0.78), 0.3 + 0.7 * mu * mu), a * 0.5);
  }
  vec4 k = cumulus(d, gl_FragCoord.xy);
  c = c * (1.0 - k.a) + k.rgb;
  float hit;
  c = coast(d, az, c, hit);
  if (el < 0.0) c = mix(c, vec3(0.02, 0.16, 0.22) + vec3(0.5, 0.4, 0.27) * pow(mu, 8.0), smoothstep(0.0, -0.02, el));
  gl_FragColor = vec4(min(c, vec3(24.0)), 1.0);
}`;

const TILES = 32;
/** Bakes the panorama a tile at a time: `step()` draws the next one, true when it is done. */
export function makeSky(r: THREE.WebGLRenderer) {
  const N = 128;
  const noise = new THREE.WebGL3DRenderTarget(N, N, N, { depthBuffer: false });
  Object.assign(noise.texture, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, wrapR: THREE.RepeatWrapping, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  const slice = pass(NOISE3, { uZ: { value: 0 } });
  const land = new THREE.WebGLRenderTarget(8192, 512, { type: THREE.HalfFloatType, format: THREE.RedFormat, depthBuffer: false, wrapS: THREE.RepeatWrapping });
  const raise = pass(LAND, {});
  const target = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, generateMipmaps: true });
  target.texture.anisotropy = 4;
  const paint = pass(PANORAMA, { uSun: { value: SUN }, uNoise: { value: noise.texture }, uLand: { value: land.texture } });
  let tile = 0;
  let [width, height] = [0, 0];
  target.scissorTest = true;
  return {
    target,
    /** The noise and the coast, for the shaders' first draws. */
    bake() {
      for (let z = 0; z < N; z++) {
        slice.uniforms.uZ!.value = (z + 0.5) / N;
        slice.draw(r, noise as unknown as THREE.WebGLRenderTarget, z);
      }
      slice.dispose();
      raise.draw(r, land);
      raise.dispose();
    },
    size(w: number) {
      [width, height] = [w, Math.round(w / 5.4)];
      target.setSize(width, height);
      target.scissorTest = true;
    },
    /** One piece of it; true when it was the last. */
    step() {
      if (tile >= TILES) return true;
      const w = width / TILES;
      target.scissor.set(tile * w, 0, w, height);
      const last = ++tile === TILES;
      // The smaller sizes are made with the first piece (they are laid out then) and once more from the whole picture.
      target.texture.generateMipmaps = tile === 1 || last;
      paint.draw(r, target);
      r.setRenderTarget(null);
      if (last) {
        paint.dispose();
        land.dispose();
      }
      return last;
    },
    /** Tiling, 3D: x billows, y finer billows, z soft. */
    noise: noise.texture as THREE.Texture,
    dispose() {
      target.dispose();
      noise.dispose();
    },
  };
}

export function makeDome(sky: THREE.Texture) {
  const m = new THREE.Mesh(
    new THREE.SphereGeometry(10, 32, 16),
    new THREE.ShaderMaterial({
      uniforms: { uSky: { value: sky }, uSun: { value: SUN } },
      vertexShader: "varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }",
      fragmentShader: `varying vec3 vDir; uniform vec3 uSun; ${SKY_LOOKUP}
void main() { vec3 d = normalize(vDir); vec3 c = textureLod(uSky, skyUv(d), 0.0).rgb; c += vec3(1.0, 0.86, 0.66) * 22.0 * smoothstep(0.99972, 0.99984, dot(d, uSun)); gl_FragColor = vec4(c, 1.0); }`,
      side: THREE.BackSide, depthWrite: false, toneMapped: false,
    }),
  );
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}
