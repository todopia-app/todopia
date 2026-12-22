// What the rider is put together from: springs for its joints, legs, the board. Local axes: -z ahead, +x right, y up; the
// origin is on the deck.
import * as THREE from "three";

export class Spring {
  v = 0;
  constructor(public x: number, private readonly k: number, private readonly damp: number) {}
  to(goal: number, dt: number) {
    const n = Math.max(1, Math.ceil(dt / 0.008));
    for (let i = 0; i < n; i++) {
      const h = dt / n;
      this.v += ((goal - this.x) * this.k - this.v * this.damp) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

/** The board's pixels are marked (alpha 0): the camera's motion blur leaves them alone. */
const marked = <T extends THREE.Material>(m: T) => {
  m.onBeforeCompile = (s) => (s.fragmentShader = s.fragmentShader.replace("#include <dithering_fragment>", "#include <dithering_fragment>\n gl_FragColor.a = 0.0;"));
  return m;
};

const RINGS = 14;
const SIDES = 12;
/** A soft tube from hip to foot. */
export class Limb {
  readonly mesh: THREE.Mesh;
  private readonly pos = new Float32Array((RINGS + 1) * SIDES * 3);
  private readonly nor = new Float32Array((RINGS + 1) * SIDES * 3);
  constructor(material: THREE.Material, private readonly length: number, private readonly r0: number, private readonly r1: number) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(this.nor, 3));
    const index: number[] = [];
    for (let i = 0; i < RINGS; i++) for (let j = 0; j < SIDES; j++) {
      const [a, b, c, d] = [i * SIDES + j, i * SIDES + ((j + 1) % SIDES), (i + 1) * SIDES + j, (i + 1) * SIDES + ((j + 1) % SIDES)];
      index.push(a, b, c, c, b, d);
    }
    g.setIndex(index);
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
  }
  private static readonly c = new THREE.Vector3();
  private static readonly t = new THREE.Vector3();
  private static readonly n = new THREE.Vector3();
  private static readonly b = new THREE.Vector3();
  /** Returns where the end really is (a leg is only so long). */
  set(a: THREE.Vector3, end: THREE.Vector3, pole: THREE.Vector3) {
    const { c, t, n, b } = Limb;
    t.copy(end).sub(a);
    const d = t.length();
    if (d > this.length) end.copy(a).addScaledVector(t, this.length / d);
    const l = Math.min(d, this.length);
    c.copy(a).add(end).multiplyScalar(0.5).addScaledVector(pole, Math.sqrt(Math.max(0, this.length ** 2 - l * l)) * 0.85);
    for (let i = 0; i <= RINGS; i++) {
      const q = i / RINGS;
      const [w0, w1, w2] = [(1 - q) ** 2, 2 * q * (1 - q), q * q];
      t.set(0, 0, 0).addScaledVector(a, -2 * (1 - q)).addScaledVector(c, 2 * (1 - 2 * q)).addScaledVector(end, 2 * q).normalize();
      n.set(-t.y, t.x, 0.001).addScaledVector(pole, 0.3);
      b.crossVectors(t, n).normalize();
      n.crossVectors(b, t);
      const r = this.r0 + (this.r1 - this.r0) * q;
      for (let j = 0; j < SIDES; j++) {
        const an = (j / SIDES) * Math.PI * 2;
        const [ca, sa] = [Math.cos(an), Math.sin(an)];
        const o = (i * SIDES + j) * 3;
        for (const [k, ax] of ["x", "y", "z"].entries() as IterableIterator<[number, "x" | "y" | "z"]>) {
          const m = n[ax] * ca + b[ax] * sa;
          this.nor[o + k] = m;
          this.pos[o + k] = a[ax] * w0 + c[ax] * w1 + end[ax] * w2 + m * r;
        }
      }
    }
    this.mesh.geometry.attributes.position!.needsUpdate = this.mesh.geometry.attributes.normal!.needsUpdate = true;
  }
}

export interface Pose {
  /** 0 tall … 1 folded. */
  crouch: number;
  /** Into the turn, −1 left … 1 right. */
  lean: number;
  /** 0 on the water … 1 in the air. */
  air: number;
  /** Folded over the board. */
  grab: number;
  /** Over which part: 0 the near rail, 1 the nose, 2 the tail. */
  hold: number;
  /** Tumbling. */
  lost: number;
  /** How much of the sun is behind it: its glass lets the light through. */
  glow: number;
  t: number;
}

function boardGeometry() {
  // Half width and rocker along the length, as a shaper would draw them.
  const N = 40;
  const M = 14;
  const L = 1.22;
  const pos: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= N; i++) {
    const q = i / N;
    const z = -L + q * 2 * L;
    const w = 0.285 * Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0.0001, q * 0.93 + 0.004))), 0.62);
    const lift = 0.2 * Math.max(0, 1 - q * 2.4) ** 2 + 0.05 * Math.max(0, q * 3 - 2.2) ** 2;
    const thick = 0.042 * Math.sin(Math.PI * (0.08 + q * 0.86));
    for (let j = 0; j <= M * 2; j++) {
      const a = (j / (M * 2)) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      pos.push(w * Math.sign(c) * Math.abs(c) ** 0.7, lift - 0.04 + thick * Math.sign(s) * Math.abs(s) ** 0.8, z);
      uv.push(c * 0.5 + 0.5, s > 0 ? q : -q);
    }
  }
  const W = M * 2 + 1;
  for (let i = 0; i < N; i++) for (let j = 0; j < W - 1; j++) {
    const a = i * W + j;
    index.push(a, a + W, a + 1, a + 1, a + W, a + W + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

function boardPicture() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 1024;
  const g = c.getContext("2d")!;
  // v 0 … 1 is the deck, −1 … 0 (wrapped) the bottom: one picture for both, nose at v = 0.
  g.fillStyle = "#fbf4e6";
  g.fillRect(0, 0, 256, 1024);
  g.fillStyle = "#e8452f";
  g.beginPath();
  g.moveTo(0, 1024);
  g.lineTo(256, 1024);
  g.lineTo(256, 700);
  g.quadraticCurveTo(128, 560, 0, 700);
  g.fill();
  g.fillStyle = "#18a37c";
  g.beginPath();
  g.moveTo(0, 660);
  g.quadraticCurveTo(128, 520, 256, 660);
  g.lineTo(256, 610);
  g.quadraticCurveTo(128, 470, 0, 610);
  g.fill();
  g.fillStyle = "rgba(40,30,20,.35)";
  g.fillRect(126, 0, 4, 1024);
  g.fillStyle = "#25303a";
  g.fillRect(60, 60, 136, 150);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

export function makeBoard() {
  const rubber = marked(new THREE.MeshStandardMaterial({ color: 0x1b242b, roughness: 0.7 }));
  const board = new THREE.Group();
  const picture = boardPicture();
  board.add(new THREE.Mesh(boardGeometry(), marked(new THREE.MeshPhysicalMaterial({ map: picture, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08, side: THREE.DoubleSide }))));
  for (const [x, z] of [[-0.13, 0.86], [0.13, 0.86], [0, 1.0]] as const) {
    const fin = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.17, 4), rubber);
    fin.position.set(x, -0.12, z);
    fin.rotation.x = Math.PI + 0.35;
    fin.scale.x = 0.14;
    board.add(fin);
  }
  return {
    group: board,
    dispose() {
      picture.dispose();
      board.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      });
    },
  };
}
