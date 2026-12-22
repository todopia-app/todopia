// The camera's glass: what is drawn becomes a picture. Motion blur from the depth,
// spray over it, glow, light shafts, water drops on the lens, the film's curve.
import * as THREE from "three";
import { NOISE, pass } from "./gpu";
import { SUN } from "./sky";

const half = { type: THREE.HalfFloatType, depthBuffer: false } as const;

const BLUR = /* glsl */ `
varying vec2 vUv; uniform sampler2D uScene, uDepth; uniform mat4 uBack; uniform float uShutter, uTaps; uniform vec2 uPx;
${NOISE}
void main() {
  vec4 c = texture2D(uScene, vUv); float z = texture2D(uDepth, vUv).r;
  // Where this point was a moment ago. The rider (alpha 0) moves with the camera and stays sharp.
  vec4 w = uBack * vec4(vec3(vUv, z) * 2.0 - 1.0, 1.0); vec2 d = (vUv - (w.xy / w.w * 0.5 + 0.5)) * uShutter;
  float l = length(d); d *= min(1.0, 0.075 / max(l, 1e-5)); if (c.a < 0.5) d *= 0.0;
  vec3 sum = c.rgb; float n = 1.0; float j = hash1(gl_FragCoord.xy) - 0.5;
  if (uTaps > 0.0 && length(d / uPx) > 0.7) for (int i = 0; i < 14; i++) { if (float(i) >= uTaps) break; float t = (float(i) + 0.5 + j) / uTaps - 0.5; vec4 q = texture2D(uScene, vUv + d * t); sum += q.rgb * q.a; n += q.a; }
  gl_FragColor = vec4(sum / n, 1.0);
}`;
const OVER = /* glsl */ `varying vec2 vUv; uniform sampler2D uT; void main() { gl_FragColor = texture2D(uT, vUv); }`;
const DOWN = /* glsl */ `
varying vec2 vUv; uniform sampler2D uT; uniform vec2 uPx; uniform float uFirst;
vec3 s(float x, float y) { vec3 c = texture2D(uT, vUv + vec2(x, y) * uPx).rgb; return uFirst > 0.5 ? c / (1.0 + max(c.r, max(c.g, c.b)) * 0.25) : c; }
void main() { vec3 c = s(0.0, 0.0) * 0.125 + (s(-2.0, -2.0) + s(2.0, -2.0) + s(-2.0, 2.0) + s(2.0, 2.0)) * 0.03125 + (s(0.0, -2.0) + s(0.0, 2.0) + s(-2.0, 0.0) + s(2.0, 0.0)) * 0.0625 + (s(-1.0, -1.0) + s(1.0, -1.0) + s(-1.0, 1.0) + s(1.0, 1.0)) * 0.125; gl_FragColor = vec4(c, 1.0); }`;
const UP = /* glsl */ `
varying vec2 vUv; uniform sampler2D uT; uniform vec2 uPx; uniform float uK;
vec3 s(float x, float y) { return texture2D(uT, vUv + vec2(x, y) * uPx).rgb; }
void main() { gl_FragColor = vec4((s(0.0, 0.0) * 4.0 + (s(-1.0, 0.0) + s(1.0, 0.0) + s(0.0, -1.0) + s(0.0, 1.0)) * 2.0 + s(-1.0, -1.0) + s(1.0, -1.0) + s(-1.0, 1.0) + s(1.0, 1.0)) / 16.0 * uK, 1.0); }`;
const RAYS = /* glsl */ `
varying vec2 vUv; uniform sampler2D uT; uniform vec3 uSunAt;
${NOISE}
void main() { vec2 d = (uSunAt.xy - vUv) * 0.62 / 20.0; vec2 q = vUv + d * hash1(gl_FragCoord.xy); vec3 c = vec3(0.0); float k = 1.0, n = 0.0;
  for (int i = 0; i < 20; i++) { vec3 t = texture2D(uT, q).rgb; c += max(t - 0.62, 0.0) * k; n += k; k *= 0.94; q += d; } gl_FragColor = vec4(min(c / n, vec3(2.0)) * uSunAt.z, 1.0); }`;
/** From light to the picture's colours. */
const GRADE = /* glsl */ `
vec3 film(vec3 c) {
  // Straight up to the middle, a long soft shoulder after it.
  c = max(c, 0.0); vec3 hi = 0.42 + 0.58 * (1.0 - exp(-(c - 0.42) / 0.72)); return mix(c, hi, step(0.42, c));
}
vec3 grade(vec3 c) {
  // Warm lights, teal shadows, a touch more contrast.
  float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = max(mix(vec3(y), c, 1.3), 0.0); c *= mix(0.72, 1.06, smoothstep(0.0, 0.34, y)); c *= mix(vec3(0.93, 1.0, 1.06), vec3(1.06, 1.0, 0.92), smoothstep(0.03, 0.7, y));
  c = film(c * 1.04); c = pow(c, vec3(1.0 / 2.2)); return mix(c, c * c * (3.0 - 2.0 * c), 0.42);
}
`;
const FINAL = /* glsl */ `
varying vec2 vUv; uniform sampler2D uT, uGlow, uRays, uDrops; uniform vec3 uSunAt; uniform float uTime, uAspect, uFade;
${NOISE}
${GRADE}void main() {
  vec4 d = texture2D(uDrops, vUv); vec2 bend = (d.rg - 0.5) * 2.0 * d.b;
  vec2 q = vUv + bend * vec2(0.09 / uAspect, 0.09);
  vec2 c0 = vUv - 0.5; float edge = dot(c0, c0);
  vec3 c = vec3(texture2D(uT, q + c0 * edge * 0.006).r, texture2D(uT, q).g, texture2D(uT, q - c0 * edge * 0.006).b);
  vec3 glow = texture2D(uGlow, vUv).rgb / 4.15;
  c = mix(c, glow * 1.02, d.b * 0.5) * (1.0 - 0.28 * d.b * smoothstep(0.35, 1.0, length(bend))) + d.b * smoothstep(0.55, 0.9, bend.y) * glow * 0.35;
  c = mix(c, glow, 0.035) + texture2D(uRays, vUv).rgb * 0.3;
  // The sun washes over the glass.
  vec2 s = (vUv - uSunAt.xy) * vec2(uAspect, 1.0); float l = length(s);
  c += vec3(1.0, 0.8, 0.55) * uSunAt.z * (0.13 * exp(-l * 4.2) + 0.015 * exp(-l * 1.2));
  vec2 g = vUv - 0.5 + (uSunAt.xy - 0.5) * 0.55; float gh = smoothstep(0.075, 0.06, length(g * vec2(uAspect, 1.0))); c += vec3(0.5, 0.75, 0.6) * gh * 0.018 * uSunAt.z;
  c = grade(c);
  c *= 1.0 - edge * 0.42; c += (hash1(gl_FragCoord.xy + fract(uTime) * 517.0) - 0.5) * 0.018;
  gl_FragColor = vec4(c * uFade, 1.0);
}`;
const LEVELS = 6;

export function makeLens(r: THREE.WebGLRenderer) {
  let [w, h] = [2, 2];
  const rt = (o: object = {}) => new THREE.WebGLRenderTarget(2, 2, { ...half, ...o });
  const scene = rt({ depthBuffer: true, samples: 4 });
  scene.depthTexture = new THREE.DepthTexture(2, 2, THREE.FloatType);
  const sharp = rt();
  const mist = rt();
  const glow = Array.from({ length: LEVELS }, () => rt());
  const rays = rt();
  const drops = new THREE.WebGLRenderTarget(640, 640, { depthBuffer: false });
  const uDepth = { value: scene.depthTexture };
  const uSunAt = { value: new THREE.Vector3() };
  const blur = pass(BLUR, { uScene: { value: scene.texture }, uDepth, uBack: { value: new THREE.Matrix4() }, uShutter: { value: 1 }, uTaps: { value: 14 }, uPx: { value: new THREE.Vector2() } });
  const over = pass(OVER, { uT: { value: mist.texture } }, THREE.CustomBlending);
  const down = pass(DOWN, { uT: { value: null }, uPx: { value: new THREE.Vector2() }, uFirst: { value: 0 } });
  const up = pass(UP, { uT: { value: null }, uPx: { value: new THREE.Vector2() }, uK: { value: 1 } }, THREE.AdditiveBlending);
  const shafts = pass(RAYS, { uT: { value: glow[1]!.texture }, uSunAt });
  const final = pass(FINAL, { uT: { value: sharp.texture }, uGlow: { value: glow[0]!.texture }, uRays: { value: rays.texture }, uDrops: { value: drops.texture }, uSunAt, uTime: { value: 0 }, uAspect: { value: 1 }, uFade: { value: 0 } }, THREE.NoBlending, true);

  // Drops on the glass.
  const N = 70;
  const list = Array.from({ length: N }, () => ({ x: 0, y: 0, r: 0, age: 1, life: 1, v: 0, seed: 0 }));
  const dg = new THREE.InstancedBufferGeometry();
  dg.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  dg.setIndex([0, 1, 2, 0, 2, 3]);
  const da = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4);
  const db = new THREE.InstancedBufferAttribute(new Float32Array(N * 2), 2);
  dg.setAttribute("aD", da);
  dg.setAttribute("aE", db);
  const uAsp = { value: 1 };
  const dm = new THREE.ShaderMaterial({
    uniforms: { uAsp },
    vertexShader: "attribute vec4 aD; attribute vec2 aE; uniform float uAsp; varying vec2 vQ; varying vec2 vE; void main() { vQ = position.xy; vE = aE; vec2 q = position.xy * aD.z * vec2(1.0, 1.0 + aD.w); gl_Position = vec4(aD.xy * 2.0 - 1.0 + q * vec2(2.0 / uAsp, 2.0), 0.0, 1.0); }",
    fragmentShader: `varying vec2 vQ; varying vec2 vE; ${NOISE} void main() { float a = atan(vQ.y, vQ.x); float r = length(vQ) * (1.0 + 0.16 * sin(a * 2.0 + vE.y * 9.0) + 0.09 * sin(a * 3.0 + vE.y * 21.0)); float m = 1.0 - smoothstep(0.3, 0.95, r); if (m < 0.01) discard; vec2 n = -vQ * (0.35 + 0.65 * r); gl_FragColor = vec4(n * 0.5 + 0.5, m * vE.x, 1.0); }`,
    blending: THREE.NoBlending, depthTest: false, depthWrite: false, toneMapped: false,
  });
  const dmesh = new THREE.Mesh(dg, dm);
  dmesh.frustumCulled = false;
  const dscene = new THREE.Scene();
  dscene.add(dmesh);
  const dcam = new THREE.Camera();

  const now = new THREE.Matrix4();
  const before = new THREE.Matrix4();
  const at = new THREE.Vector4();
  let first = true;
  return {
    scene,
    uDepth,
    /** near, far, 1 / size of the half picture */
    view: { value: new THREE.Vector4() } as THREE.IUniform<THREE.Vector4>,
    fade: final.uniforms.uFade!,
    size(width: number, height: number) {
      [w, h] = [Math.max(2, Math.round(width)), Math.max(2, Math.round(height))];
      scene.setSize(w, h);
      sharp.setSize(w, h);
      mist.setSize(w >> 1, h >> 1);
      rays.setSize(w >> 2, h >> 2);
      glow.forEach((g, i) => g.setSize(Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1))));
      (blur.uniforms.uPx!.value as THREE.Vector2).set(1 / w, 1 / h);
      final.uniforms.uAspect!.value = uAsp.value = w / h;
    },
    quality(samples: number, taps: number) {
      blur.uniforms.uTaps!.value = taps;
      if (scene.samples === samples) return;
      scene.samples = samples;
      scene.dispose();
    },
    drop(n: number, big = 1) {
      for (let i = 0; i < n; i++) {
        const d = list.reduce((a, b) => (b.age > a.age ? b : a));
        const small = Math.random() ** 2.4;
        Object.assign(d, { x: Math.random(), y: Math.random(), r: (0.006 + small * 0.026) * big, age: 0, life: 1.2 + Math.random() * 3.2, v: small * 0.05 * Math.random(), seed: Math.random() });
      }
    },
    dry: () => list.forEach((d) => (d.age = 1)),
    cut: () => (first = true),
    draw(cam: THREE.PerspectiveCamera, dt: number, t: number, drawScene: () => void, spray: THREE.Scene, cloud: (to: THREE.WebGLRenderTarget) => void) {
      r.setRenderTarget(scene);
      r.setClearColor(0, 1);
      r.clear();
      drawScene();
      now.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      if (first) before.copy(now);
      (blur.uniforms.uBack!.value as THREE.Matrix4).copy(now).invert().premultiply(before);
      blur.uniforms.uShutter!.value = first ? 0 : 0.0145 / Math.max(dt, 0.004);
      first = false;
      before.copy(now);
      blur.draw(r, sharp);
      this.view.value.set(cam.near, cam.far, 1 / (w >> 1), 1 / (h >> 1));
      r.setRenderTarget(mist);
      r.setClearColor(0, 0);
      r.clear();
      const auto = r.autoClear;
      r.autoClear = false;
      cloud(mist);
      r.setRenderTarget(mist);
      r.render(spray, cam);
      over.draw(r, sharp);
      let from: THREE.WebGLRenderTarget = sharp;
      glow.forEach((g, i) => {
        down.uniforms.uT!.value = from.texture;
        (down.uniforms.uPx!.value as THREE.Vector2).set(1 / from.width, 1 / from.height);
        down.uniforms.uFirst!.value = i ? 0 : 1;
        down.draw(r, g);
        from = g;
      });
      // Where the sun is on the picture and how much of it shows.
      at.set(SUN.x, SUN.y, SUN.z, 0).applyMatrix4(cam.matrixWorldInverse);
      const ahead = at.z < 0;
      at.set(SUN.x * 1e4 + cam.position.x, SUN.y * 1e4 + cam.position.y, SUN.z * 1e4 + cam.position.z, 1).applyMatrix4(now);
      const [sx, sy] = [(at.x / at.w) * 0.5 + 0.5, (at.y / at.w) * 0.5 + 0.5];
      const out = Math.max(0, Math.abs(sx - 0.5) - 0.5, Math.abs(sy - 0.5) - 0.5);
      uSunAt.value.set(sx, sy, ahead ? Math.max(0, 1 - out * 2.2) : 0);
      shafts.draw(r, rays);
      for (let i = LEVELS - 1; i > 0; i--) {
        up.uniforms.uT!.value = glow[i]!.texture;
        (up.uniforms.uPx!.value as THREE.Vector2).set(1 / glow[i]!.width, 1 / glow[i]!.height);
        up.uniforms.uK!.value = 0.85;
        up.draw(r, glow[i - 1]!);
      }
      final.uniforms.uTime!.value = t;
      let n = 0;
      for (const d of list) {
        d.age += dt / d.life;
        if (d.age >= 1) continue;
        d.y -= d.v * dt;
        da.setXYZW(n, d.x, d.y, d.r * (1 - d.age * 0.35), d.v * 8);
        db.setXY(n++, Math.min(1, (1 - d.age) * 2.5) * 0.9, d.seed);
      }
      dg.instanceCount = n;
      da.needsUpdate = db.needsUpdate = true;
      r.setRenderTarget(drops);
      r.setClearColor(0x808000, 0);
      r.clear();
      if (n) r.render(dscene, dcam);
      final.draw(r, null);
      r.autoClear = auto;
    },
    dispose() {
      for (const x of [scene, sharp, mist, rays, drops, ...glow]) x.dispose();
      for (const x of [blur, over, down, up, shafts, final]) x.dispose();
      dg.dispose();
      dm.dispose();
    },
  };
}
