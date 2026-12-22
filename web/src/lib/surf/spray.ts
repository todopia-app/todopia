// Spray. Billboards of torn water, stretched along their flight as a shutter
// would, lit by the sun behind them; drawn at half size over the depth of the sea.
import * as THREE from "three";
import { NOISE, pass } from "./gpu";
import { SUN } from "./sky";

/**
 * 4 × 4 pictures: r how much water, g how much sun gets into it. The first eight are mist, small clouds marched through once;
 * then seven of torn water, a web of threads that breaks into drops; the last is one drop.
 */
const ATLAS = /* glsl */ `
precision highp sampler3D;
varying vec2 vUv; uniform sampler3D uNoise;
${NOISE}
float puff(vec3 p, float s) {
  float b = 1.0 - length(p * vec3(1.08, 1.08, 1.0));
  if (b < 0.0) return 0.0;
  float d = b * 1.35 - (1.0 - texture(uNoise, p * 0.36 + s).x) * 0.8 - (1.0 - texture(uNoise, p * 0.8 + s * 1.7).y) * 0.5 - (1.0 - texture(uNoise, p * 2.1 + s * 2.3).y) * 0.34;
  return clamp((d + 0.34) * 1.7, 0.0, 1.0);
}
/** Mist: how much, how lit. */
vec2 cloud(vec2 q, float s) {
  float tr = 1.0, lit = 0.0; vec3 sun = normalize(vec3(0.25, 0.8, -0.5));
  for (int n = 0; n < 26; n++) {
    vec3 p = vec3(q, 1.0 - (float(n) + 0.5) / 13.0); float d = puff(p, s); if (d <= 0.0) continue;
    float tau = 0.0; for (int l = 1; l < 5; l++) tau += puff(p + sun * float(l) * 0.13, s);
    float a = 1.0 - exp(-d * 0.3); lit += tr * a * (0.72 * exp(-tau * 0.75) + 0.28 * exp(-tau * 0.18)); tr *= 1.0 - a;
  }
  return vec2(1.0 - tr, 1.0 - tr > 0.001 ? lit / (1.0 - tr) : 0.5);
}
/** Torn water, its flight up the picture. Each part is as strong as it is thick: the thin ones go first when it ages. */
vec2 torn(vec2 q, float s) {
  // Where it is: ragged, thicker in the middle, no outline.
  vec2 bent = q + (vec2(vnoise(q * 1.7 + s * 91.0), vnoise(q * 1.7 + s * 57.0 + 9.0)) - 0.5) * 0.9;
  float here = smoothstep(1.0, 0.1, length(bent * vec2(1.25, 1.05))) * smoothstep(0.98, 0.72, max(abs(q.x), abs(q.y)));
  // Threads: where a stretched noise crosses its middle, broken along their length.
  vec2 w = q * vec2(6.4, 1.7) + s * 40.0; w.x += vnoise(q * 2.2 + s * 13.0) * 1.3;
  float line = 1.0 - smoothstep(0.0, 0.085, abs(vnoise(w) - 0.5)), fine = 1.0 - smoothstep(0.0, 0.11, abs(vnoise(w * 2.3 + 7.0) - 0.5));
  float web = max(line * 0.62, fine * 0.5) * smoothstep(0.3, 0.75, vnoise(q * 5.0 + s * 71.0) * 0.55 + here * 0.6) * smoothstep(0.12, 0.6, here);
  float a = web, g = 0.45 + 0.4 * line;
  // Drops of many sizes, few of them big, a little drawn out along the flight.
  for (int k = 0; k < 4; k++) {
    float n = 5.0 * pow(1.75, float(k)); vec2 c = q * vec2(n, n * 0.62) + s * 130.0, i = floor(c);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 o = i + vec2(x, y), h = hash2(o + float(k) * 19.0); float big = hash1(o * 1.7 + float(k) * 5.0 + 3.0), t = hash1(o * 2.3 + 11.0);
      if (t > here * 1.5 + 0.03) continue;
      float r = mix(0.1, 0.42, big * big), d = 1.0 - smoothstep(r * 0.35, r, length(c - o - 0.2 - h * 0.6));
      d *= mix(0.35, 1.0, hash1(o * 3.1 + 5.0)) * smoothstep(0.98, 0.84, max(abs(q.x), abs(q.y)));
      if (d > a) { a = d; g = 0.62 + 0.38 * d; }
    }
  }
  // The finest of it is a haze between them.
  float haze = here * here * 0.2 * texture(uNoise, vec3(q * vec2(0.5, 0.3), s)).x;
  return vec2(max(a, haze), g);
}
void main() {
  vec2 g = vUv * 4.0, i = floor(g), q = fract(g) * 2.0 - 1.0; float id = i.x + i.y * 4.0, s = id * 0.173 + 0.07;
  vec2 o = id < 7.5 ? cloud(q, s) : id < 14.5 ? torn(q, s) : vec2(1.0 - smoothstep(0.35, 0.9, length(q)), 0.95);
  o.x *= 1.0 - smoothstep(0.86, 0.98, max(abs(q.x), abs(q.y)));
  gl_FragColor = vec4(o.x, clamp(o.y, 0.0, 1.0), 0.0, 1.0);
}`;

const MAX = 5200;
/** The picture of one drop. */
const BEAD = 15;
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
    uniforms: { uAtlas: { value: atlas.texture }, uDepth: depth, uView: view, uSun: { value: SUN }, uCamV: { value: new THREE.Vector3() }, uShutter: { value: 0.022 }, uDot: { value: 0.002 } },
    vertexShader: /* glsl */ `
attribute vec4 aP, aV; attribute vec3 aA; uniform vec3 uCamV; uniform float uShutter, uDot; varying vec2 vUvA; varying vec4 vC; varying float vZ; varying vec2 vScr; varying float vSoft;
void main() {
  vec4 m = viewMatrix * vec4(aP.xyz, 1.0);
  // The path on the picture while the shutter is open, the camera's own move included.
  vec3 fly = (viewMatrix * vec4((aV.xyz - uCamV * 0.45) * uShutter, 0.0)).xyz;
  vec2 dir = fly.xy - m.xy * (fly.z / min(m.z, -0.5)) ;
  float l = length(dir); vec2 d = l > 1e-4 ? dir / l : vec2(0.0, 1.0);
  float c = cos(aV.w), s = sin(aV.w); vec2 q = position.xy;
  bool mist = aA.y < 7.5, bead = aA.y > 14.5;
  // Mist lies as it likes, water along its flight.
  vec2 turned = mist ? mix(vec2(q.x * c - q.y * s, q.x * s + q.y * c), q, smoothstep(0.3, 1.2, l / aP.w)) : q;
  // A drop smaller than a dot of the picture is a fainter dot.
  float least = bead ? uDot * -m.z : 0.0, size = max(aP.w, least);
  float st = bead ? min(l, 0.9) : min(l, size * 1.6);
  m.xy += vec2(-d.y, d.x) * turned.x * size + d * turned.y * (size + st * 0.5);
  float id = aA.y; if (!mist && s > 0.0) q.x = -q.x;
  vUvA = (vec2(mod(id, 4.0), floor(id / 4.0)) + q * 0.49 + 0.5) / 4.0;
  float thin = bead ? min(1.0, aP.w / size) * size / (size + st * 0.35) : size / (size + l * 0.2);
  vC = vec4(aP.y, aA.x * smoothstep(2.0, 8.5, -m.z) * thin, aA.z, id); vZ = -m.z; vSoft = mist ? size * 0.6 + 0.15 : 0.12;
  gl_Position = projectionMatrix * m; vScr = gl_Position.xy / gl_Position.w * 0.5 + 0.5;
}`,
    fragmentShader: /* glsl */ `
uniform sampler2D uAtlas, uDepth; uniform vec4 uView; uniform vec3 uSun; varying vec2 vUvA; varying vec4 vC; varying float vZ; varying vec2 vScr; varying float vSoft;
void main() {
  vec4 t = texture2D(uAtlas, vUvA); if (t.r * vC.y < 0.004) discard;
  float zb = texture2D(uDepth, gl_FragCoord.xy * uView.zw).r; float z = uView.x * uView.y / (uView.y - zb * (uView.y - uView.x));
  // It thins out from its thin places, so it tears and does not fade.
  float gone = vC.w > 14.5 ? 0.0 : vC.z * (vC.w > 7.5 ? 0.92 : 0.75); t.r = clamp((t.r - gone) / (1.0 - gone * 0.8), 0.0, 1.0);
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
  /** How far (in 1/16 m²) and which, in one number: sorts without a comparison of ours. */
  const order = new Float64Array(MAX);
  const WHICH = 8192;
  return {
    scene,
    bake() {
      bake.draw(r, atlas);
      bake.dispose();
      r.setRenderTarget(null);
    },
    camV: mat.uniforms.uCamV!.value as THREE.Vector3,
    shutter: mat.uniforms.uShutter!,
    /** One drop, thrown and falling. */
    bead(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, secs: number) {
      this.add(x, y, z, vx, vy, vz, size, secs, 1, true, 1, 0);
      kind[((next + MAX - 1) % MAX) * 4] = BEAD;
    },
    /** `drops`: threads and drops instead of mist. World coordinates (z = -s). */
    add(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, secs: number, strength: number, drops = false, weight = drops ? 1 : 0.45, grow = drops ? 0.8 : 1.6) {
      const i = next;
      next = (next + 1) % MAX;
      p.set([x, y, z], i * 3);
      v.set([vx, vy, vz], i * 3);
      life.set([0, secs, size, strength], i * 4);
      kind.set([drops ? 8 + Math.floor(Math.random() * 7) : Math.floor(Math.random() * 8), Math.random() * 6.28, grow, weight], i * 4);
    },
    /** `dot`: half a dot of the picture this is drawn on, in metres at a metre. */
    step(dt: number, cam: THREE.Vector3, dot: number) {
      mat.uniforms.uDot!.value = dot;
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
        order[n++] = Math.round(((p[a]! - cam.x) ** 2 + (p[a + 2]! - cam.z) ** 2) * 16) * WHICH + i;
      }
      // Far ones first.
      const list = order.subarray(0, n).sort();
      for (let m = 0; m < n; m++) {
        const i = list[n - 1 - m]! % WHICH;
        const o = i * 4;
        const age = life[o]!;
        iP.setXYZW(m, p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!, life[o + 2]! * (kind[o] === BEAD ? 1 : 0.55 + age * kind[o + 2]!));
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
