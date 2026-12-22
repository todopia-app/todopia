// The reef: black rocks that stand out of the flat water. The waves roll over them.
// Where they are is a function of the place, so they are still there on the way back.
import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export interface Rock { x: number; s: number; r: number; top: number; turn: number; shape: number; key: string }
/** Metres of a square that holds one rock or none. */
const CELL = 62;
export const NEAREST = 8;
const MAX = 40;
const hash = (a: number, b: number, c: number) => {
  const v = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
  return v - Math.floor(v);
};
/** The rocks within `far` of a place. `many` 0..1: how much of the reef there is; `seed`: another reef in every run. */
export function rocksAround(x: number, s: number, far: number, many: (s: number, x: number) => number, seed: number) {
  const list: (Rock & { d: number })[] = [];
  const [cx, cs, n] = [Math.floor(x / CELL), Math.floor(s / CELL), Math.ceil(far / CELL)];
  for (let i = cx - n; i <= cx + n; i++) for (let j = cs - n; j <= cs + n; j++) {
    const q = hash(i, j, seed);
    const rx = (i + 0.2 + 0.6 * hash(i, j, seed + 1)) * CELL;
    const rs = (j + 0.2 + 0.6 * hash(i, j, seed + 2)) * CELL;
    if (q > many(rs, rx)) continue;
    const d = Math.hypot(rx - x, rs - s);
    if (d > far) continue;
    const size = hash(i, j, seed + 3);
    list.push({ x: rx, s: rs, r: 2.3 + size * 2.6, top: 1.9 + size * 2.4 + hash(i, j, seed + 4), turn: q * 91, shape: Math.floor(hash(i, j, seed + 5) * 3), key: `${i},${j}`, d });
  }
  return list.sort((a, b) => a.d - b.d);
}
/** How high the rock stands this far from its middle. */
export const rockHeight = (rock: Rock, d: number) => (d >= rock.r ? -9 : rock.top * (1 - (d / rock.r) ** 2.6));

function rockGeometry(seed: number, detail: number) {
  const g = mergeVertices(new THREE.IcosahedronGeometry(1, detail).deleteAttribute("uv").deleteAttribute("normal"), 1e-4);
  const p = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  // Broken stone: cut by planes, then worn.
  const cuts = Array.from({ length: 15 }, (_, i) => ({ n: new THREE.Vector3(hash(i, 1, seed) - 0.5, hash(i, 2, seed) * 0.75 - 0.15, hash(i, 3, seed) - 0.5).normalize(), at: 0.62 + 0.3 * hash(i, 4, seed) }));
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    for (const c of cuts) {
      const over = v.dot(c.n) - c.at;
      if (over > 0) v.addScaledVector(c.n, -over * 0.94);
    }
    let bump = 0;
    for (let o = 0, f = 3.1, a = 0.06; o < 4; o++, f *= 2.1, a *= 0.52) bump += a * Math.sin(v.x * f + seed * 3 + Math.sin(v.z * f * 1.3)) * Math.sin(v.y * f * 1.2 + o) * Math.cos(v.z * f + seed);
    v.multiplyScalar(1 + bump);
    // Narrow at the top, wide where it goes under.
    v.x *= 1.12 - 0.3 * Math.max(0, v.y);
    v.z *= 1.12 - 0.3 * Math.max(0, v.y);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

export function makeRocks(noise: THREE.Texture) {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
  mat.onBeforeCompile = (s) => {
    s.uniforms.uNoise = { value: noise };
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vAt; varying float vUp;").replace("#include <begin_vertex>", "#include <begin_vertex>\n vec4 at_ = modelMatrix * instanceMatrix * vec4(position, 1.0); vAt = at_.xyz; vUp = position.y;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nprecision highp sampler3D; uniform sampler3D uNoise; varying vec3 vAt; varying float vUp;\nfloat stone(vec3 p) { return texture(uNoise, p * vec3(0.07, 0.16, 0.07)).x * 0.55 + texture(uNoise, p * vec3(0.33, 0.5, 0.33)).y * 0.3 + texture(uNoise, p * 1.1).y * 0.15; }")
      .replace("#include <color_fragment>", "#include <color_fragment>\n float st_ = stone(vAt); float wet_ = 1.0 - smoothstep(0.7, 2.6, vAt.y + st_ * 1.2);\n diffuseColor.rgb = mix(vec3(0.052, 0.05, 0.048), vec3(0.2, 0.175, 0.15), smoothstep(0.35, 0.8, st_)) * mix(1.0, 0.34, wet_); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.04, 0.075, 0.022), wet_ * smoothstep(0.5, 0.75, st_) * 0.7);")
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n roughnessFactor = mix(0.72, 0.2, wet_);")
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n vec2 e_ = vec2(0.07, 0.0); vec3 g_ = vec3(stone(vAt + e_.xyy), stone(vAt + e_.yxy), stone(vAt + e_.yyx)) - st_; normal = normalize(normal - (viewMatrix * vec4(g_, 0.0)).xyz * 5.0);");
  };
  // Three shapes near by, the same three with few faces further off.
  const meshes = [14, 5].flatMap((detail) => [1, 2, 3].map((seed) => {
    const m = new THREE.InstancedMesh(rockGeometry(seed, detail), mat, MAX);
    m.frustumCulled = false;
    m.count = 0;
    group.add(m);
    return m;
  }));
  const o = new THREE.Object3D();
  return {
    group,
    show(list: (Rock & { d: number })[]) {
      for (const m of meshes) m.count = 0;
      for (const k of list.slice(0, MAX)) {
        const m = meshes[k.shape + (k.d > 70 ? 3 : 0)]!;
        o.position.set(k.x, k.top * 0.12 - 0.6, -k.s);
        o.rotation.set(0, k.turn, 0);
        o.scale.set(k.r, k.top * 1.35 + 0.6, k.r * 0.92);
        o.updateMatrix();
        m.setMatrixAt(m.count++, o.matrix);
      }
      for (const m of meshes) m.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      for (const m of meshes) {
        m.geometry.dispose();
        m.dispose();
      }
      mat.dispose();
    },
  };
}
