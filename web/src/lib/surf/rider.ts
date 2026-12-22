// The mascot as a surfer. It stays the mascot: the square pad with its rings and
// pill eyes, on short legs in boots, with one-piece mittens for arms. Every part is on a spring. Local axes: -z ahead, +x right, y up; the origin is on the deck.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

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

/** The rider's pixels are marked (alpha 0): the camera's motion blur leaves them alone. */
const marked = <T extends THREE.Material>(m: T) => {
  m.onBeforeCompile = (s) => (s.fragmentShader = s.fragmentShader.replace("#include <dithering_fragment>", "#include <dithering_fragment>\n gl_FragColor.a = 0.0;"));
  return m;
};

const RINGS = 14;
const SIDES = 12;
/** A soft tube from shoulder to hand or hip to foot. */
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
  /** Returns where the end really is (an arm is only so long). */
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
  /** Hand on the board. */
  grab: number;
  /** Which grab: 0 the near rail, 1 the nose, 2 the tail. */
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

/** A mitten, shoulder at 0, tip at 1 along y: narrow, then full, then round. */
function mittenGeometry() {
  const at: THREE.Vector2[] = [];
  const N = 26;
  for (let i = 0; i <= N; i++) {
    const q = i / N;
    const t = Math.min(1, q / 0.62);
    const wide = 0.072 + 0.05 * t * t * (3 - 2 * t);
    const round = q < 0.72 ? 1 : Math.sqrt(Math.max(0, 1 - ((q - 0.72) / 0.28) ** 2));
    at.push(new THREE.Vector2(Math.max(0.0001, wide * round), q));
  }
  return new THREE.LatheGeometry(at, 24);
}

const REACH = 0.43;
export function makeRider() {
  const root = new THREE.Group();
  const glass = { roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.08, sheen: 0.5, sheenColor: new THREE.Color(0xc9ffe9) };
  const skin = marked(new THREE.MeshPhysicalMaterial({ ...glass, color: 0xa9f2c6, emissive: 0x9ad68a }));
  const front = marked(new THREE.MeshPhysicalMaterial({ ...glass, color: 0xd2fbe0, emissive: 0xc0eda0 }));
  const boots = marked(new THREE.MeshPhysicalMaterial({ ...glass, color: 0x5fcf9a, emissive: 0x4f9f58 }));
  const pale = marked(new THREE.MeshPhysicalMaterial({ color: 0xe9fff6, roughness: 0.16, clearcoat: 1 }));
  const ink = marked(new THREE.MeshPhysicalMaterial({ color: 0x050d0a, roughness: 0.2, clearcoat: 0.6 }));
  const glint = marked(new THREE.MeshBasicMaterial({ color: 0xffffff }));

  const { group: board, dispose: dropBoard } = makeBoard();
  const body = new THREE.Group();
  const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, to: THREE.Object3D = body) => {
    const o = new THREE.Mesh(g, m);
    o.position.set(x, y, z);
    to.add(o);
    return o;
  };
  add(new RoundedBoxGeometry(0.94, 0.92, 0.42, 10, 0.2), skin, 0, 0.46, 0);
  // The page: a lighter plate let into the front.
  const page = new THREE.Shape();
  const [pw, ph, pr] = [0.36, 0.335, 0.15];
  page.moveTo(-pw + pr, -ph);
  page.lineTo(pw - pr, -ph).quadraticCurveTo(pw, -ph, pw, -ph + pr);
  page.lineTo(pw, ph - pr).quadraticCurveTo(pw, ph, pw - pr, ph);
  page.lineTo(-pw + pr, ph).quadraticCurveTo(-pw, ph, -pw, ph - pr);
  page.lineTo(-pw, -ph + pr).quadraticCurveTo(-pw, -ph, -pw + pr, -ph);
  add(new THREE.ExtrudeGeometry(page, { depth: 0.012, bevelThickness: 0.016, bevelSize: 0.02, bevelSegments: 5, curveSegments: 14 }), front, 0, 0.44, 0.19);
  const eyes = [-0.135, 0.135].map((x) => {
    const e = new THREE.Group();
    e.position.set(x, 0.5, 0.222);
    body.add(e);
    add(new THREE.CapsuleGeometry(0.06, 0.135, 10, 20), ink, 0, 0, 0, e).scale.z = 0.4;
    add(new THREE.SphereGeometry(0.021, 12, 10), glint, 0.02, 0.045, 0.02, e).scale.z = 0.4;
    add(new THREE.SphereGeometry(0.01, 10, 8), glint, -0.018, -0.045, 0.021, e).scale.z = 0.4;
    return e;
  });
  const lips = new THREE.CatmullRomCurve3([[-0.075, 0.018], [-0.035, -0.012], [0, -0.022], [0.035, -0.012], [0.075, 0.018]].map(([x, y]) => new THREE.Vector3(x, y, 0)));
  const smile = add(new THREE.TubeGeometry(lips, 24, 0.0145, 10), ink, 0, 0.325, 0.222);
  const mouth = new THREE.Shape();
  mouth.moveTo(-0.09, 0.02);
  mouth.quadraticCurveTo(0, 0.04, 0.09, 0.02);
  mouth.bezierCurveTo(0.085, -0.095, -0.085, -0.095, -0.09, 0.02);
  const grin = add(new THREE.ShapeGeometry(mouth, 20), ink, 0, 0.33, 0.226);
  for (const x of [-0.25, 0, 0.25]) {
    const ring = add(new THREE.TorusGeometry(0.105, 0.03, 14, 32), pale, x, 0.93, 0.05);
    ring.rotation.y = Math.PI / 2;
    ring.scale.y = 1.35;
  }

  const legs = [new Limb(skin, 0.36, 0.105, 0.085), new Limb(skin, 0.36, 0.105, 0.085)] as const;
  const boot = new THREE.CapsuleGeometry(0.1, 0.12, 10, 20);
  boot.rotateX(Math.PI / 2);
  const feet = [new THREE.Mesh(boot, boots), new THREE.Mesh(boot, boots)] as const;
  for (const f of feet) f.scale.set(1.05, 0.78, 1);
  const mitten = mittenGeometry();
  const arms = [new THREE.Mesh(mitten, skin), new THREE.Mesh(mitten, skin)] as const;
  const person = new THREE.Group();
  person.add(body, ...legs.map((l) => l.mesh), ...feet, ...arms);
  root.add(board, person);

  const s = {
    hip: new Spring(0.3, 190, 17), roll: new Spring(0, 120, 15), twist: new Spring(0.85, 90, 13), pitch: new Spring(0, 110, 14), side: new Spring(0, 110, 15), squash: new Spring(1, 320, 14),
    arms: [0, 1].map(() => [new Spring(0, 110, 9), new Spring(0, 110, 9), new Spring(0, 110, 9)] as const),
    joy: new Spring(0, 60, 14),
  };
  const [a, b, pole, y] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(0, 1, 0)];
  let last = 0.3;
  return {
    root,
    board,
    person,
    /** Moves every joint towards the pose. */
    pose(p: Pose, dt: number) {
      const { t, air, grab, lean, lost } = p;
      skin.emissiveIntensity = front.emissiveIntensity = 0.1 + p.glow * 0.42;
      boots.emissiveIntensity = 0.1 + p.glow * 0.3;
      const bob = Math.sin(t * 7.3) * 0.01 + Math.sin(t * 11.1) * 0.006;
      const hip = s.hip.to(0.33 - p.crouch * 0.15 - grab * 0.03 + bob * (1 - air), dt);
      const roll = s.roll.to(-lean * 0.24, dt);
      const twist = s.twist.to(0.82 - lean * 0.4 + grab * (p.hold === 1 ? 0.3 : 0), dt);
      const pitch = s.pitch.to(p.crouch * 0.14 + grab * 0.22, dt);
      const side = s.side.to(-lean * 0.08, dt);
      const quick = (hip - last) / Math.max(dt, 0.004);
      last = hip;
      // Soft: it flattens as it lands and stretches as it leaps.
      const sq = s.squash.to(1 - p.crouch * 0.07 + Math.max(-0.2, Math.min(0.14, quick * 0.09)), dt);
      body.position.set(side, hip, 0.02);
      body.rotation.set(0, 0, 0);
      body.rotateZ(roll);
      body.rotateY(twist);
      body.rotateX(pitch);
      body.scale.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq));
      body.updateMatrix();
      const joy = s.joy.to(lost > 0 ? 0.6 : air > 0.5 ? 1 : 0, dt);
      grin.visible = joy > 0.3;
      smile.visible = !grin.visible;
      grin.scale.set(0.6 + joy * 0.45, 0.35 + joy * 0.75, 1);
      const wink = t % 3.9;
      for (const e of eyes) e.scale.y = wink < 0.13 ? 0.12 + Math.abs(wink - 0.065) * 13 : 1 + joy * 0.1;

      const flap = Math.sin(t * 5.1) * 0.05;
      for (const i of [0, 1] as const) {
        // It stands sideways, facing right: its right side (1) is ahead, its left (0) behind.
        const w = i ? 1 : -1;
        a.set(w * 0.43, 0.44, 0).applyMatrix4(body.matrix);
        // Where the mitten points: out for balance, the inner one down into the turn, both up in the air.
        const dip = (i ? lean : -lean) * 0.75;
        b.set(w * 0.5, 0.12 - dip + flap * w, 0.1);
        if (air > 0) b.lerp(pole.set(w * 0.62, 0.85 + flap * 2, 0.05), air);
        if (lost > 0) b.set(w * 0.8, Math.sin(t * 19 + i * 2) * 0.9, Math.cos(t * 15 + i));
        b.normalize().applyQuaternion(body.quaternion).multiplyScalar(REACH);
        const grabs = p.hold === 2 ? i === 0 : i === 1;
        if (grab > 0 && grabs) {
          const at = p.hold === 0 ? [0.27, 0.04, -0.12] : p.hold === 1 ? [0.08, 0.14, -0.86] : [0.1, 0.05, 0.8];
          b.lerp(pole.set(at[0]!, at[1]!, at[2]!).sub(a), grab);
        }
        const q = s.arms[i]!;
        b.set(q[0].to(b.x, dt), q[1].to(b.y, dt), q[2].to(b.z, dt));
        const l = Math.min(0.8, Math.max(0.2, b.length()));
        const arm = arms[i];
        // It starts inside the body, so the shoulder has no seam; a long reach thins it.
        b.normalize();
        arm.position.copy(a).addScaledVector(b, -0.07);
        arm.quaternion.setFromUnitVectors(y, b);
        const thin = Math.sqrt(REACH / Math.max(REACH, l));
        arm.scale.set(thin, l + 0.07, thin);

        a.set(w * 0.24, 0.1, 0).applyMatrix4(body.matrix);
        b.set(i ? -0.01 : 0.02, 0.085, i ? -0.27 : 0.31);
        if (lost > 0) b.set(a.x + w * 0.08, a.y - 0.26, a.z + Math.sin(t * 15 + i * 3) * 0.16);
        // Knees over the toes: the way the body faces.
        pole.set(w * 0.3, 0, 0.9).applyQuaternion(body.quaternion).normalize();
        legs[i].set(a, b, pole);
        feet[i].position.copy(b).addScaledVector(pole.set(Math.sin(i ? 0.95 : 1.25), 0, Math.cos(i ? 0.95 : 1.25)), 0.035);
        feet[i].rotation.y = i ? 0.95 : 1.25;
      }
    },
    dispose() {
      root.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      });
      dropBoard();
    },
  };
}
