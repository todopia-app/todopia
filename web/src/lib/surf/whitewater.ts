// The white water: where a wave breaks, a cloud of foam and spray with a volume of
// its own, marched through at half size and lit by the sun, as the clouds in the sky are. No surface, so no polygons.
import * as THREE from "three";
import { NOISE, pass } from "./gpu";
import { SKY_LOOKUP, SUN } from "./sky";
import { SPEED, SWELL } from "./swell";

const CLOUD = /* glsl */ `
precision highp sampler3D;
layout(location = 1) out highp vec4 oFar;
varying vec2 vUv; uniform sampler2D uDepth; uniform sampler3D uNoise; uniform vec2 uRange; uniform mat4 uInv; uniform vec3 uEye, uAhead, uSun; uniform float uTime, uFrame, uSteps;
${NOISE}
${SKY_LOOKUP}
${SWELL}
/** How much foam there is u past the crest line, y up, where the wave is h high, b broken and its curl m away. z: how open the place is. */
vec2 foam(float x, float u, float y, float k, float m, vec2 b, float h, bool fine) {
  // The burst where the lip comes down, then the roller it leaves.
  float burst = smoothstep(9.0, -7.0, m) * smoothstep(-52.0, -18.0, m);
  float top = h * profile(u) + b.y * 2.2 * exp(-pow((u + 9.0) / 9.0, 2.0));
  float rise = b.y * 3.0 * exp(-pow((u + 8.0) / 9.0, 2.0)) + burst * 7.0 * exp(-pow((u + 9.0) / 8.0, 2.0)) + b.y * 1.1 * smoothstep(-8.0, 0.0, u) * smoothstep(18.0, 2.0, u);
  // Thrown up here more, there less.
  rise *= 1.02 + 0.3 * sin(x * 0.23 + k * 3.1 - uTime * 0.7) + 0.2 * sin(x * 0.61 + k + uTime * 1.1);
  float body = rise > 0.05 ? min((top + rise - y) / (0.7 + rise * 0.5), 1.15) * smoothstep(0.05, 0.9, rise) : 0.0;
  // Along the edge of the lip.
  vec2 e = vec2(u, y) - tip(b.x, h) + vec2(0.3, 0.45) * b.x; float r = 0.5 + 1.15 * b.x;
  float edge = smoothstep(0.2, 0.75, b.x) * (1.0 - length(e * vec2(1.0, 0.7)) / r);
  body = max(body, edge * 1.1);
  if (body <= 0.0) return vec2(0.0);
  // It goes with the wave, tumbles down its front and lifts behind it.
  vec3 p = vec3(x, y - uTime * 1.1, u + uTime * 3.4 + k * 37.0);
  float w = texture(uNoise, p * 0.043).x;
  float d = body - (1.0 - w) * mix(1.15, 0.75, step(0.001, edge)) + 0.08;
  if (d < -0.1) return vec2(0.0);
  float v = w;
  if (fine) { float f = texture(uNoise, p * 0.115 + 0.3).y, g = texture(uNoise, p * 0.41 + 0.6).y; d += 0.2 - (1.0 - f) * 0.42 - (1.0 - g) * 0.2; v = w * 0.45 + f * 0.35 + g * 0.2; }
  return vec2(clamp(d * 5.5, 0.0, 1.0) * mix(1.0, 0.2, step(body, edge * 1.1 + 0.0001) * step(0.001, edge)), v);
}
void main() {
  vec4 f = uInv * vec4(vUv * 2.0 - 1.0, 1.0, 1.0); vec3 rd = normalize(f.xyz / f.w - uEye);
  float z = texture2D(uDepth, vUv).r; float end = uRange.x * uRange.y / (uRange.y - z * (uRange.y - uRange.x)) / max(dot(rd, uAhead), 0.05);
  float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy + 5.588238 * uFrame, vec2(0.06711056, 0.00583715))));
  vec3 sum = vec3(0.0); float trans = 1.0, far = 0.0;
  float ds = -rd.z, s0 = -uEye.z, k0 = floor((s0 + SPEED * uTime) / GAP);
  float mu = dot(rd, uSun), phase = 0.75 + 0.75 * pow(max(mu, 0.0), 3.0);
  vec3 sunC = vec3(1.42, 1.16, 0.86) * phase;
  for (int i = 0; i < 4; i++) {
    float k = k0 + (ds > 0.0 ? float(i) : -float(i));
    float c = (k + 0.5) * GAP - SPEED * uTime;
    // The part of the ray inside this wave's slab.
    float is = 1.0 / (abs(ds) < 1e-4 ? 1e-4 : ds), iy = 1.0 / (abs(rd.y) < 1e-4 ? 1e-4 : rd.y);
    // Close around its crest, which wanders little over the ray's way through.
    float bend = crest(uEye.x + rd.x * max((c - s0) * is, 0.0), k), pad = min(9.0, abs(rd.x * is) * 6.0);
    vec2 a = (vec2(c + bend - 29.0 - pad, c + bend + 20.0 + pad) - s0) * is, b = (vec2(-1.5, 23.0) - uEye.y) * iy;
    float t0 = max(max(min(a.x, a.y), min(b.x, b.y)), 0.5), t1 = min(min(max(a.x, a.y), max(b.x, b.y)), end); t1 = min(t1, t0 + 170.0);
    if (t1 <= t0 || trans < 0.02) continue;
    float st = max((t1 - t0) / uSteps, 0.55), t = t0 + st * jit;
    for (int j = 0; j < 26; j++) {
      if (t > t1 || trans < 0.02) break;
      vec3 p = uEye + rd * t; float s = -p.z, u = s - c - crest(p.x, k);
      float m = peel(p.x, k); vec2 b2 = breakAt(m), fo = vec2(0.0); float h = 0.0;
      if (m < 40.0 && m > -92.0) { h = high(p.x, k, b2.y); fo = foam(p.x, u, p.y, k, m, b2, h, true); }
      float d = fo.x;
      if (d > 0.0) {
        float tau = 0.0;
        for (int l = 1; l < 3; l++) { float q = float(l * l) * 0.8; tau += foam(p.x + uSun.x * q, u - uSun.z * q, p.y + uSun.y * q, k, m, b2, h, l < 2).x * (0.2 + float(l) * 1.15); }
        float near = smoothstep(1.5, 9.0, t);
        float al = 1.0 - exp(-d * st * 2.4 * near);
        vec3 l = sunC * (0.72 * exp(-tau * 1.5) + 0.28 * exp(-tau * 0.35)) + mix(vec3(0.2, 0.31, 0.46), vec3(0.36, 0.47, 0.63), clamp(p.y / 14.0, 0.0, 1.0)) * mix(0.46, 1.36, smoothstep(0.4, 0.74, fo.y));
        l = mix(l, sky(normalize(vec3(rd.x, 0.015, rd.z)), 4.0), 1.0 - exp(-pow(t * 0.00042, 1.35)));
        sum += trans * al * l; far += trans * al * t; trans *= 1.0 - al;
      }
      t += st;
    }
  }
  gl_FragColor = vec4(sum, 1.0 - trans); oFar = vec4(trans < 0.995 ? far / (1.0 - trans) : 0.0, 0.0, 0.0, 1.0);
}`;
/** This frame's march is grainy, and the grain is new in every frame: it is added to what the frames before saw in the same
 *  foam, found again after the camera's move and the wave's. */
const KEEP = /* glsl */ `
varying vec2 vUv; uniform sampler2D uT, uFar, uOld; uniform vec2 uPx; uniform mat4 uInv, uBefore; uniform vec3 uEye; uniform float uNew, uCame;
void main() {
  vec4 now = texture2D(uT, vUv), m = vec4(0.0), q = vec4(0.0); float far = 0.0, n = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 o = vUv + vec2(x, y) * uPx; vec4 c = texture2D(uT, o); m += c; q += c * c; float d = texture2D(uFar, o).r; far += d * c.a; n += c.a; }
  m /= 9.0; vec4 dev = sqrt(max(q / 9.0 - m * m, 0.0)) * 2.2 + 0.012;
  far = n > 0.01 ? far / n : 400.0;
  vec4 f = uInv * vec4(vUv * 2.0 - 1.0, 1.0, 1.0); vec3 at = uEye + normalize(f.xyz / f.w - uEye) * far;
  at.z -= uCame; vec4 b = uBefore * vec4(at, 1.0); vec2 was = b.xy / b.w * 0.5 + 0.5;
  float fresh = uNew > 0.5 || b.w < 0.0 || was != clamp(was, 0.0, 1.0) ? 1.0 : 0.11;
  gl_FragColor = mix(clamp(texture2D(uOld, was), m - dev, m + dev), now, fresh);
}`;
/** Takes the grain of the march out. */
const SOFT = /* glsl */ `
varying vec2 vUv; uniform sampler2D uT; uniform vec2 uPx;
void main() { vec4 c = vec4(0.0); float n = 0.0; for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) { vec2 o = vec2(x, y) - 1.5; float w = exp(-dot(o, o) * 0.5); c += vec4(texture2D(uT, vUv + o * uPx * 1.15)) * w; n += w; } gl_FragColor = c / n; }`;

export function makeWhitewater(noise: THREE.Texture, sky: THREE.Texture, depth: THREE.IUniform) {
  const to = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: false, count: 2 });
  let [kept, old] = [0, 0].map(() => new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: false })) as [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  const march = pass(CLOUD, { uDepth: depth, uNoise: { value: noise }, uSky: { value: sky }, uSun: { value: SUN }, uTime: { value: 0 }, uFrame: { value: 0 }, uSteps: { value: 26 }, uRange: { value: new THREE.Vector2() }, uInv: { value: new THREE.Matrix4() }, uEye: { value: new THREE.Vector3() }, uAhead: { value: new THREE.Vector3() } });
  const keep = pass(KEEP, { uT: { value: to.textures[0] }, uFar: { value: to.textures[1] }, uOld: { value: null }, uPx: { value: new THREE.Vector2() }, uInv: march.uniforms.uInv!, uBefore: { value: new THREE.Matrix4() }, uEye: march.uniforms.uEye!, uNew: { value: 1 }, uCame: { value: 0 } });
  const view = new THREE.Matrix4();
  const before = new THREE.Matrix4();
  let then = 0;
  let part = 0.68;
  const soft = pass(SOFT, { uT: { value: kept.texture }, uPx: { value: new THREE.Vector2() } }, THREE.CustomBlending);
  return {
    time: march.uniforms.uTime!,
    quality([size, steps]: readonly [number, number]) {
      part = size;
      march.uniforms.uSteps!.value = steps;
    },
    /** The camera is somewhere else now. */
    cut: () => (keep.uniforms.uNew!.value = 1),
    /** Over what is in `target`, which is half the picture. */
    draw(r: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera, target: THREE.WebGLRenderTarget) {
      // Foam is soft: it needs a third of the picture's pixels each way, and the grain moves so that the eye evens it out.
      const [w, h] = [Math.round(target.width * part), Math.round(target.height * part)];
      if (to.width !== w || to.height !== h) {
        for (const t of [to, kept, old]) t.setSize(w, h);
        keep.uniforms.uNew!.value = 1;
      }
      const u = march.uniforms;
      u.uFrame!.value = ((u.uFrame!.value as number) + 1) % 64;
      (u.uRange!.value as THREE.Vector2).set(cam.near, cam.far);
      view.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      (u.uInv!.value as THREE.Matrix4).copy(view).invert();
      (u.uEye!.value as THREE.Vector3).copy(cam.position);
      cam.getWorldDirection(u.uAhead!.value as THREE.Vector3);
      march.draw(r, to);
      const k = keep.uniforms;
      const now = u.uTime!.value as number;
      k.uCame!.value = SPEED * (now - then);
      if (Math.abs(now - then) > 0.2) k.uNew!.value = 1;
      then = now;
      (k.uBefore!.value as THREE.Matrix4).copy(before);
      before.copy(view);
      (k.uPx!.value as THREE.Vector2).set(1 / w, 1 / h);
      [kept, old] = [old, kept];
      k.uOld!.value = old.texture;
      keep.draw(r, kept);
      k.uNew!.value = 0;
      soft.uniforms.uT!.value = kept.texture;
      (soft.uniforms.uPx!.value as THREE.Vector2).set(1 / to.width, 1 / to.height);
      soft.draw(r, target);
    },
    dispose() {
      for (const t of [to, kept, old]) t.dispose();
      march.dispose();
      keep.dispose();
      soft.dispose();
    },
  };
}
