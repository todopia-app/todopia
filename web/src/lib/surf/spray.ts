// Spray. Billboards of torn water, stretched along their flight as a shutter
// would, lit by the sun behind them; drawn at half size over the depth of the sea.
import * as THREE from "three";
import { NOISE, pass } from "./gpu";
import { SUN } from "./sky";

/** 4 × 4 splashes, each a small cloud marched through once: r how much water, g how much sun gets into it. */
const ATLAS = /* glsl */ `
precision highp sampler3D;
varying vec2 vUv; uniform sampler3D uNoise;
${NOISE}
float puff(vec3 p, float s, bool torn) {
  if (torn) {
    // A finger of thrown water: thick at its foot, drawn out and split along its flight (up).
    float up = p.y * 0.5 + 0.5; vec3 w = p; w.x += (texture(uNoise, vec3(p.x * 0.2, p.y * 0.16, s)).z - 0.5) * 0.7 * up;
    float b = 1.0 - length(vec2(w.x, w.z)) / mix(0.55, 0.85, up) - smoothstep(0.2, 1.0, up) * 0.5 - smoothstep(0.25, 0.0, up) * 0.9;
    if (b < -0.2) return 0.0;
    float d = b * 1.3 - (1.0 - texture(uNoise, w * vec3(0.55, 0.11, 0.55) + s).x) * 0.8 - (1.0 - texture(uNoise, w * vec3(1.3, 0.2, 1.3) + s * 1.7).y) * 0.6 - (1.0 - texture(uNoise, w * vec3(2.6, 0.7, 2.6) + s * 2.3).y) * 0.3;
    return clamp((d + 0.5) * 1.9, 0.0, 1.0);
  }
  float b = 1.0 - length(p * vec3(1.08, 1.08, 1.0));
  if (b < 0.0) return 0.0;
  float d = b * 1.35 - (1.0 - texture(uNoise, p * 0.36 + s).x) * 0.8 - (1.0 - texture(uNoise, p * 0.8 + s * 1.7).y) * 0.5 - (1.0 - texture(uNoise, p * 2.1 + s * 2.3).y) * 0.34;
  return clamp((d + 0.34) * 1.7, 0.0, 1.0);
}
void main() {
  vec2 g = vUv * 4.0, i = floor(g), q = fract(g) * 2.0 - 1.0; float id = i.x + i.y * 4.0, s = id * 0.173 + 0.07; bool torn = i.y > 1.5;
  float tr = 1.0, lit = 0.0; vec3 sun = normalize(vec3(0.25, 0.8, -0.5));
  for (int n = 0; n < 26; n++) {
    vec3 p = vec3(q, 1.0 - (float(n) + 0.5) / 13.0); float d = puff(p, s, torn); if (d <= 0.0) continue;
    float tau = 0.0; for (int l = 1; l < 5; l++) tau += puff(p + sun * float(l) * 0.13, s, torn);
    float a = 1.0 - exp(-d * 0.3); lit += tr * a * (0.72 * exp(-tau * 0.75) + 0.28 * exp(-tau * 0.18)); tr *= 1.0 - a;
  }
  float a = 1.0 - tr; float g1 = a > 0.001 ? lit / a : 0.5;
  if (torn) {
    // A few drops fly with it.
    float d = 0.0; for (int k = 0; k < 16; k++) { vec2 h = hash2(vec2(float(k) * 3.7 + id * 17.3, id * 22.1)); vec2 c = (h * 2.0 - 1.0) * 0.86; float z = mix(0.006, 0.02, pow(hash1(h * 37.0 + id), 3.0)); d = max(d, 1.0 - smoothstep(z * 0.4, z, length(q - c))); }
    a = max(a, d * 0.8); g1 = mix(g1, 0.9, d);
  }
  a *= 1.0 - smoothstep(0.82, 0.98, max(abs(q.x), abs(q.y)));
  gl_FragColor = vec4(a, clamp(g1, 0.0, 1.0), 0.0, 1.0);
}`;

const MAX = 3400;
export function makeSpray(r: THREE.WebGLRenderer, depth: THREE.IUniform, view: THREE.IUniform, noise: THREE.Texture) {
  const atlas = new THREE.WebGLRenderTarget(2048, 2048, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const bake = pass(ATLAS, { uNoise: { value: noise } });
  const p = new Float32Array(MAX * 3);
  const v = new Float32Array(MAX * 3);
  /** age 0..1, life s, size m, strength */
  const life = new Float32Array(MAX * 4).fill(1);
  /** sprite, spin, growth, weight */
  const kind = new Float32Array(MAX * 4);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const iP = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  const iV = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  const iA = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
  for (const [n, a] of [["aP", iP], ["aV", iV], ["aA", iA]] as const) geo.setAttribute(n, a.setUsage(THREE.DynamicDrawUsage));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uAtlas: { value: atlas.texture }, uDepth: depth, uView: view, uSun: { value: SUN }, uCamV: { value: new THREE.Vector3() }, uShutter: { value: 0.022 } },
    vertexShader: /* glsl */ `
attribute vec4 aP, aV; attribute vec3 aA; uniform vec3 uCamV; uniform float uShutter; varying vec2 vUvA; varying vec4 vC; varying float vZ; varying vec2 vScr; varying float vSoft;
void main() {
  vec4 m = viewMatrix * vec4(aP.xyz, 1.0);
  // The path on the picture while the shutter is open, the camera's own move included.
  vec3 fly = (viewMatrix * vec4((aV.xyz - uCamV * 0.45) * uShutter, 0.0)).xyz;
  vec2 dir = fly.xy - m.xy * (fly.z / min(m.z, -0.5)) ;
  float l = length(dir); vec2 d = l > 1e-4 ? dir / l : vec2(0.0, 1.0);
  float c = cos(aV.w), s = sin(aV.w); vec2 q = position.xy;
  vec2 turned = mix(vec2(q.x * c - q.y * s, q.x * s + q.y * c), q, aA.y > 7.5 ? 1.0 : smoothstep(0.3, 1.2, l / aP.w));
  // Fingers are long already; they lie along their flight.
  float st = min(l, aP.w * 5.0 + 1.2) + (aA.y > 7.5 ? aP.w * 1.7 : 0.0);
  vec2 off = vec2(-d.y, d.x) * turned.x * aP.w + d * turned.y * (aP.w + st * 0.5);
  m.xy += off;
  float id = aA.y; vUvA = (vec2(mod(id, 4.0), floor(id / 4.0)) + q * 0.49 + 0.5) / 4.0;
  vC = vec4(aP.y, aA.x * smoothstep(2.0, 8.5, -m.z) * aP.w / (aP.w + l * 0.2), aA.z, id); vZ = -m.z; vSoft = aP.w * 0.6 + 0.15;
  gl_Position = projectionMatrix * m; vScr = gl_Position.xy / gl_Position.w * 0.5 + 0.5;
}`,
    fragmentShader: /* glsl */ `
uniform sampler2D uAtlas, uDepth; uniform vec4 uView; uniform vec3 uSun; varying vec2 vUvA; varying vec4 vC; varying float vZ; varying vec2 vScr; varying float vSoft;
void main() {
  vec4 t = texture2D(uAtlas, vUvA); if (t.r * vC.y < 0.004) discard;
  float zb = texture2D(uDepth, gl_FragCoord.xy * uView.zw).r; float z = uView.x * uView.y / (uView.y - zb * (uView.y - uView.x));
  // It thins out from its thin places, so it tears and does not fade.
  float gone = vC.z * 0.75; t.r = clamp((t.r - gone) / (1.0 - gone * 0.8), 0.0, 1.0);
  float a = t.r * vC.y * clamp((z - vZ) / vSoft, 0.0, 1.0);
  // Forward scatter: spray against the sun glows, its thick parts less.
  vec3 light = mix(vec3(0.56, 0.6, 0.66), vec3(1.22, 1.05, 0.85), smoothstep(0.05, 0.9, t.g));
  gl_FragColor = vec4(light * a, a);
}`,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    transparent: true, side: THREE.DoubleSide, depthTest: false, depthWrite: false, toneMapped: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  let next = 0;
  const order = new Uint16Array(MAX);
  return {
    scene,
    bake() {
      bake.draw(r, atlas);
      bake.dispose();
      r.setRenderTarget(null);
    },
    camV: mat.uniforms.uCamV!.value as THREE.Vector3,
    shutter: mat.uniforms.uShutter!,
    /** `drops`: threads and drops instead of mist. World coordinates (z = -s). */
    add(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, secs: number, strength: number, drops = false, weight = drops ? 1 : 0.45, grow = drops ? 0.8 : 1.6) {
      const i = next;
      next = (next + 1) % MAX;
      p.set([x, y, z], i * 3);
      v.set([vx, vy, vz], i * 3);
      life.set([0, secs, size, strength], i * 4);
      kind.set([Math.floor(Math.random() * 8) + (drops ? 8 : 0), Math.random() * 6.28, grow, weight], i * 4);
    },
    step(dt: number, cam: THREE.Vector3) {
      let n = 0;
      for (let i = 0; i < MAX; i++) {
        const o = i * 4;
        if (life[o]! >= 1) continue;
        life[o]! += dt / life[o + 1]!;
        if (life[o]! >= 1) continue;
        const a = i * 3;
        const drag = 1 - Math.min(0.5, dt * (kind[o + 3]! > 0.8 ? 0.5 : 1.7));
        v[a]! *= drag;
        v[a + 2]! *= drag;
        v[a + 1] = v[a + 1]! * drag - 11 * kind[o + 3]! * dt;
        for (let c = 0; c < 3; c++) p[a + c]! += v[a + c]! * dt;
        order[n++] = i;
      }
      // Far ones first.
      const list = order.subarray(0, n);
      const d = (i: number) => (p[i * 3]! - cam.x) ** 2 + (p[i * 3 + 2]! - cam.z) ** 2;
      list.sort((q, w) => d(w) - d(q));
      for (let m = 0; m < n; m++) {
        const i = list[m]!;
        const o = i * 4;
        const age = life[o]!;
        iP.setXYZW(m, p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!, life[o + 2]! * (0.55 + age * kind[o + 2]!));
        iV.setXYZW(m, v[i * 3]!, v[i * 3 + 1]!, v[i * 3 + 2]!, kind[o + 1]! + age * 0.6);
        iA.setXYZ(m, life[o + 3]! * Math.min(1, age * 9) * (1 - age) ** 0.7, kind[o]!, age);
      }
      geo.instanceCount = n;
      iP.needsUpdate = iV.needsUpdate = iA.needsUpdate = true;
    },
    clear: () => life.fill(1),
    dispose() {
      geo.dispose();
      mat.dispose();
      atlas.dispose();
    },
  };
}
