import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  Raycaster,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from "three";
import { PAD_RX, PAD_RY, PAD_Y, stepSpring, superellipsoidNormal, superellipsoidZ } from "../math";
import type {
  EnvPanelSpec,
  MascotHost,
  MascotThemeDefinition,
  MascotThemePlugin,
  MascotThemeSpec,
  Spring1D,
} from "../types";
import {
  classifyPaperHit,
  evaluateBlotSpread,
  evaluateGlassesGlint,
  evaluatePagePeel,
  nextPaperInk,
  PAPER_EUREKA_CLICKS,
  PAPER_EUREKA_DURATION_S,
  PAPER_GLASSES_GLINT_DURATION_S,
  PAPER_INK_PALETTE,
  PAPER_PAGE_TURN_DELAY_S,
  PAPER_PAGE_TURN_DURATION_S,
  pickPaperMarkKind,
  samplePaperAirplanePose,
  type PaperMarkKind,
} from "./paper-model";
import { createPaperMascotSound, type PaperPageTurnSource } from "./paper-sound";

// Paper (`paper.css`): a bookish ivory sketchbook creature — archival rag-paper glass,
// sepia-ink binder rings, subtle ruled notebook lines & curled dog-ear corner, clickable
// antique-brass reading glasses with golden lens glints, a cursor-guided fountain pen that
// inks organic blots/checkmarks/stars/wax seals, a pullable crimson ribbon bookmark that
// turns a crisp 3D parchment page, poppable ink-reservoir drops, and a 7-click Eureka
// origami paper-airplane flock.

const PAPER_PANELS: EnvPanelSpec[] = [
  { pos: [-5.2, 6.4, 5.8], scale: [8.4, 2.8, 0.2], color: 0xfffdf5, intensity: 5.0 },
  { pos: [7.6, 2.0, 4.0], scale: [2.6, 8.0, 0.2], color: 0xf4e8d1, intensity: 4.4 },
  { pos: [-8.5, -2.0, 3.2], scale: [3.6, 7.0, 0.2], color: 0xe3d1ae, intensity: 3.7 },
  { pos: [4.2, 8.4, -1.5], scale: [6.8, 2.8, 0.2], color: 0xfff5db, intensity: 4.3 },
  { pos: [0.2, -8.2, 4.5], scale: [9.0, 2.8, 0.2], color: 0xd9c296, intensity: 3.5 },
  { pos: [-1.5, 3.8, -8.6], scale: [8.8, 3.6, 0.2], color: 0xfffaf0, intensity: 4.6 },
  { pos: [7.2, -5.0, -3.2], scale: [4.4, 3.0, 0.2], color: 0xcfb688, intensity: 3.0 },
];

const SPEC: MascotThemeSpec = {
  id: "paper",
  glassColor: 0xf7efe0,
  attenuationColor: 0xc9b084,
  attenuationDistance: 1.02,
  ringColor: 0x332a21,
  ringAttenuationColor: 0x130f0b,
  coreColor: 0xf0e3c8,
  coreEmissive: 0xcfa96c,
  coreEmissiveIntensity: 0.54,
  envDomeColor: 0x261e15,
  envMapIntensity: 2.1,
  ringEnvMapIntensity: 1.9,
  ambientColor: 0xfff9ee,
  ambientIntensity: 0.58,
  keyIntensity: 2.3,
  rimColor: 0xffebc6,
  rimIntensity: 2.75,
  bounceColor: 0xdfc79d,
  bounceIntensity: 2.75,
  sparkleColor: 0xfff4de,
  sparkleIntensity: 2.2,
  iridescenceThickness: [115, 360],
  envPanels: PAPER_PANELS,
  floatSpeed: 1.8,
  floatAmp: 0.056,
  useSereneHappy: true,
  customCoreGlow: true,
  returnStrength: 6.2,
};

// Five archival ink droplets orbiting cleanly outside the silhouette (one per archival ink hue):
// [x, y, z, scale, phase, inkIndex]
const INK_DROP_SLOTS: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
  [-1.26, 0.62, 0.26, 0.98, 0.0, 0], // Sumi charcoal
  [-1.22, -0.56, 0.28, 0.9, 1.4, 1], // Iron-gall blue-black
  [1.26, -0.54, 0.26, 0.92, 2.8, 2], // Rubric crimson
  [-0.84, 1.14, -0.14, 0.82, 4.1, 3], // Archival emerald
  [0.86, 1.12, -0.16, 0.84, 5.2, 4], // Sepia walnut
];

const MAX_SURFACE_MARKS = 36;
const MAX_WAX_SEALS = 8;
const MAX_AIRPLANES = 7;
const MAX_PARTICLES = 36;

const PEEL_SEG_X = 14;
const PEEL_SEG_Y = 14;
const RIBBON_SEG_Y = 10;

const UP_Z = new Vector3(0, 0, 1);
const UP_Y = new Vector3(0, 1, 0);

interface SurfaceMarkState {
  active: boolean;
  kind: Exclude<PaperMarkKind, "wax">;
  mesh: Mesh;
  mat: MeshBasicMaterial;
  u: number;
  v: number;
  age: number;
  baseScale: number;
  color: Color;
  spinZ: number;
  pos: Vector3;
  normal: Vector3;
  baseQuat: Quaternion;
}

interface WaxSealState {
  active: boolean;
  group: Group;
  u: number;
  v: number;
  age: number;
  baseScale: number;
  pos: Vector3;
  normal: Vector3;
  quat: Quaternion;
}

interface InkOrbState {
  mesh: Mesh;
  mat: MeshPhysicalMaterial;
  inkColor: number;
  regrow: number; // 1 = full, 0 = popped -> regrows to 1
  hoverBoost: number;
}

interface AirplaneState {
  active: boolean;
  mesh: Mesh;
  mat: MeshStandardMaterial;
  lane: number;
  age: number;
  duration: number;
  origin: Vector3;
}

interface ParticleState {
  active: boolean;
  mesh: Mesh;
  mat: MeshStandardMaterial;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  age: number;
  life: number;
  baseScale: number;
  isSpark: boolean;
}

function createCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D | null] {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  return [c, c.getContext("2d")];
}

/** Procedural ruled archival notebook page texture (soft squircle mask, ruled lines, red margin). */
function createRuledPageTexture(forPeelSheet: boolean): CanvasTexture {
  const size = 512;
  const [canvas, ctx] = createCanvas(size);
  if (ctx) {
    ctx.clearRect(0, 0, size, size);

    // Squircle clip matching the front pad silhouette
    const pad = 26;
    const w = size - pad * 2;
    const r = 82;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(pad, pad, w, w, r);
    ctx.clip();

    if (forPeelSheet) {
      // Warm cream rag-paper body for the animated peeling page sheet
      const grad = ctx.createLinearGradient(0, 0, size, size);
      grad.addColorStop(0, "rgba(252, 247, 234, 0.96)");
      grad.addColorStop(0.65, "rgba(245, 235, 214, 0.95)");
      grad.addColorStop(1, "rgba(232, 216, 188, 0.96)");
      ctx.fillStyle = grad;
      ctx.fillRect(pad, pad, w, w);

      // Subtle paper border hairline so the peeling sheet reads crisply against both light and dark pages
      ctx.strokeStyle = "rgba(82, 62, 40, 0.42)";
      ctx.lineWidth = 6;
      ctx.strokeRect(pad + 3, pad + 3, w - 6, w - 6);
    }

    // Horizontal ruled ledger lines (light slate-sepia, clear of binder holes at very top)
    ctx.strokeStyle = forPeelSheet ? "rgba(88, 108, 134, 0.30)" : "rgba(88, 108, 134, 0.24)";
    ctx.lineWidth = 2.2;
    for (let y = 128; y <= size - 54; y += 38) {
      ctx.beginPath();
      ctx.moveTo(pad + 18, y);
      ctx.lineTo(size - pad - 18, y);
      ctx.stroke();
    }

    // Classic archival crimson vertical margin rule
    ctx.strokeStyle = forPeelSheet ? "rgba(176, 48, 44, 0.36)" : "rgba(176, 48, 44, 0.28)";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(106, pad + 24);
    ctx.lineTo(106, size - pad - 24);
    ctx.stroke();

    // Faint double header rule under the punch holes
    ctx.strokeStyle = "rgba(122, 98, 72, 0.22)";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(pad + 18, 96);
    ctx.lineTo(size - pad - 18, 96);
    ctx.stroke();

    // Subtle tiny corner date bracket in top-right
    ctx.strokeStyle = "rgba(92, 74, 54, 0.24)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(size - pad - 54, 72);
    ctx.lineTo(size - pad - 22, 72);
    ctx.stroke();

    ctx.restore();
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Organic multi-lobed fountain-pen ink blot decal (white silhouette tinted via material color). */
function createInkBlotTexture(): CanvasTexture {
  const size = 256;
  const [canvas, ctx] = createCanvas(size);
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const cx = size / 2;
    const cy = size / 2;

    // Soft feathered outer soak halo
    const soak = ctx.createRadialGradient(cx, cy, 24, cx, cy, 78);
    soak.addColorStop(0, "rgba(255,255,255,0.96)");
    soak.addColorStop(0.7, "rgba(255,255,255,0.85)");
    soak.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = soak;
    ctx.beginPath();
    ctx.arc(cx, cy, 78, 0, Math.PI * 2);
    ctx.fill();

    // Organic lobed ink core
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    const lobes = 11;
    for (let i = 0; i <= 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      const r =
        54 +
        Math.sin(a * 3 + 0.4) * 11 +
        Math.cos(a * 5 - 0.8) * 8 +
        Math.sin(a * lobes) * 4.5;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();

    // Satellite fountain-pen splash droplets around the main blot
    const satellites: ReadonlyArray<readonly [number, number, number]> = [
      [0.35, 86, 10],
      [1.42, 92, 7.5],
      [2.28, 84, 11.5],
      [3.15, 96, 6.5],
      [4.22, 88, 9.5],
      [5.35, 94, 7],
      [0.92, 108, 4.5],
      [3.78, 106, 5],
    ];
    for (const [ang, dist, rad] of satellites) {
      const sx = cx + Math.cos(ang) * dist;
      const sy = cy + Math.sin(ang) * dist;
      ctx.beginPath();
      ctx.ellipse(sx, sy, rad * 1.25, rad * 0.88, ang, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Hand-inked calligraphic checkmark decal (white silhouette tinted via material color). */
function createCheckmarkTexture(): CanvasTexture {
  const size = 256;
  const [canvas, ctx] = createCanvas(size);
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    ctx.strokeStyle = "#ffffff";
    ctx.fillStyle = "#ffffff";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Thick-to-thin fountain-pen stroke feel using layered paths
    ctx.lineWidth = 26;
    ctx.beginPath();
    ctx.moveTo(46, 134);
    ctx.quadraticCurveTo(80, 166, 104, 198);
    ctx.stroke();

    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.moveTo(102, 196);
    ctx.quadraticCurveTo(148, 118, 214, 58);
    ctx.stroke();

    // Tiny calligraphic exit flick + ink dot
    ctx.beginPath();
    ctx.arc(218, 54, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(54, 104, 5.5, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Calligraphic archival 4-point marginalia star decal (white silhouette tinted via material color). */
function createStarMarkTexture(): CanvasTexture {
  const size = 256;
  const [canvas, ctx] = createCanvas(size);
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const cx = size / 2;
    const cy = size / 2;
    ctx.fillStyle = "#ffffff";

    // Crisp 4-point ink sparkle star
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
      const r = i % 2 === 0 ? 96 : 24;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();

    // Two tiny diagonal accent dots
    ctx.beginPath();
    ctx.arc(cx + 58, cy - 58, 9, 0, Math.PI * 2);
    ctx.arc(cx - 56, cy + 56, 7.5, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Build a curved front-surface mesh conforming smoothly to the superellipsoid pad. */
function createCurvedSheetGeometry(
  width: number,
  height: number,
  segX: number,
  segY: number,
  zLift: number,
): { geo: PlaneGeometry; restPositions: Float32Array; uvCoords: Float32Array } {
  const geo = new PlaneGeometry(width, height, segX, segY);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const count = pos ? pos.count : 0;
  const restPositions = new Float32Array(count * 3);
  const uvCoords = new Float32Array(count * 2);

  if (pos && uv) {
    for (let i = 0; i < count; i++) {
      const lx = pos.getX(i);
      const ly = pos.getY(i);
      const z = superellipsoidZ(lx, ly);
      const n = superellipsoidNormal(lx, ly, z);
      const rx = lx + n.x * zLift;
      const ry = ly + PAD_Y + n.y * zLift;
      const rz = z + n.z * zLift;
      pos.setXYZ(i, rx, ry, rz);
      restPositions[i * 3] = rx;
      restPositions[i * 3 + 1] = ry;
      restPositions[i * 3 + 2] = rz;
      uvCoords[i * 2] = uv.getX(i);
      uvCoords[i * 2 + 1] = uv.getY(i);
    }
    geo.computeVertexNormals();
  }
  return { geo, restPositions, uvCoords };
}

/** Circular-clipped diagonal golden specular sheen for the brass reading-glass lenses. */
function createLensGlintTexture(): CanvasTexture {
  const size = 128;
  const [canvas, ctx] = createCanvas(size);
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 4, 0, Math.PI * 2);
    ctx.clip();

    ctx.translate(size / 2, size / 2);
    ctx.rotate(-0.52);
    const grad = ctx.createLinearGradient(-30, 0, 30, 0);
    grad.addColorStop(0, "rgba(255, 245, 198, 0)");
    grad.addColorStop(0.35, "rgba(255, 248, 212, 0.85)");
    grad.addColorStop(0.5, "rgba(255, 255, 245, 1.0)");
    grad.addColorStop(0.65, "rgba(255, 242, 186, 0.85)");
    grad.addColorStop(1, "rgba(255, 245, 198, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(-30, -size, 60, size * 2);
    ctx.restore();
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Notebook-paper texture for folded 3D origami airplanes (ruled lines + sepia border for high contrast). */
function createPaperAirplaneTexture(): CanvasTexture {
  const size = 256;
  const [canvas, ctx] = createCanvas(size);
  if (ctx) {
    // Warm archival cream base
    const bg = ctx.createLinearGradient(0, 0, size, size);
    bg.addColorStop(0, "#fdf7e6");
    bg.addColorStop(1, "#e8d7b7");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size, size);

    // Notebook ruled lines across the wings
    ctx.strokeStyle = "rgba(74, 98, 128, 0.42)";
    ctx.lineWidth = 3;
    for (let y = 26; y < size; y += 28) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }

    // Crisp crimson accent margin stripe
    ctx.strokeStyle = "rgba(176, 46, 44, 0.65)";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(0, 52);
    ctx.lineTo(size, 52);
    ctx.stroke();

    // Dark sepia ink trim along edges & central fold so silhouette pops on light and dark backgrounds
    ctx.strokeStyle = "rgba(66, 48, 30, 0.72)";
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, size - 10, size - 10);
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Build a folded 3D origami dart paper airplane pointing along +Z with UVs. */
function createPaperAirplaneGeometry(): BufferGeometry {
  // Nose at +Z (0.27), tail at -Z (-0.2), wingspan ±0.19, central V-keel down to -0.068
  const nose = [0, 0.008, 0.27];
  const tailSpine = [0, 0.014, -0.195];
  const keelMid = [0, -0.068, -0.045];
  const keelTail = [0, -0.052, -0.185];
  const wingL = [-0.195, 0.036, -0.2];
  const wingR = [0.195, 0.036, -0.2];
  const foldL = [-0.042, 0.014, -0.195];
  const foldR = [0.042, 0.014, -0.195];

  const verts = new Float32Array([
    // Left outer wing
    ...nose, ...wingL, ...foldL,
    // Right outer wing
    ...nose, ...foldR, ...wingR,
    // Left inner keel wall
    ...nose, ...foldL, ...keelTail,
    ...nose, ...keelTail, ...keelMid,
    // Right inner keel wall
    ...nose, ...keelTail, ...foldR,
    ...nose, ...keelMid, ...keelTail,
    // Subtle central spine bridge
    ...nose, ...tailSpine, ...foldL,
    ...nose, ...foldR, ...tailSpine,
  ]);
  const uvs = new Float32Array([
    0.5, 1, 0, 0, 0.35, 0,
    0.5, 1, 0.65, 0, 1, 0,
    0.5, 1, 0.35, 0, 0.5, 0,
    0.5, 1, 0.5, 0, 0.5, 0.4,
    0.5, 1, 0.5, 0, 0.65, 0,
    0.5, 1, 0.5, 0.4, 0.5, 0,
    0.5, 1, 0.5, 0, 0.35, 0,
    0.5, 1, 0.65, 0, 0.5, 0,
  ]);
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(verts, 3));
  geo.setAttribute("uv", new BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

/** Build an articulated swallowtail ribbon geometry anchored at y=0 hanging downward to y=-0.42. */
function createArticulatedRibbonGeometry(): { geo: BufferGeometry; restPos: Float32Array; rowFracs: Float32Array } {
  const rows = RIBBON_SEG_Y;
  const cols = 2; // 3 vertices across: left, center, right (center forms the swallowtail notch!)
  const vertCount = (rows + 1) * (cols + 1);
  const positions = new Float32Array(vertCount * 3);
  const restPos = new Float32Array(vertCount * 3);
  const rowFracs = new Float32Array(vertCount);
  const indices: number[] = [];

  for (let r = 0; r <= rows; r++) {
    const frac = r / rows; // 0 at top anchor, 1 at swallowtail tip
    const halfW = 0.082 + frac * 0.016;
    for (let c = 0; c <= cols; c++) {
      const idx = r * (cols + 1) + c;
      const xNorm = c === 0 ? -1 : c === 1 ? 0 : 1;
      const x = xNorm * halfW;
      // Swallowtail notch pulls the bottom center vertex up cleanly
      const notchLift = r === rows && c === 1 ? 0.095 : r === rows - 1 && c === 1 ? 0.025 : 0;
      const y = -frac * 0.4 + notchLift;
      const z = 0.004 * Math.sin(frac * Math.PI);
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      restPos[idx * 3] = x;
      restPos[idx * 3 + 1] = y;
      restPos[idx * 3 + 2] = z;
      rowFracs[idx] = frac;
    }
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = r * (cols + 1) + c;
      const b = a + 1;
      const d = (r + 1) * (cols + 1) + c;
      const e = d + 1;
      indices.push(a, d, b, b, d, e);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return { geo, restPos, rowFracs };
}

function createPaperPlugin(host: MascotHost, initiallyActive: boolean): MascotThemePlugin {
  const disposables: Array<{ dispose(): void }> = [];
  const sound = createPaperMascotSound(initiallyActive);

  // ── Materials (all front-surface props keep `transparent: true` to stay out of the glass transmission pass) ──
  const brassFaceMat = new MeshPhysicalMaterial({
    color: new Color(0xcfa34c),
    emissive: new Color(0x634712),
    emissiveIntensity: 0.24,
    roughness: 0.16,
    metalness: 0.88,
    clearcoat: 0.92,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.85,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const lensGlassMat = new MeshPhysicalMaterial({
    color: new Color(0xfffaf0),
    emissive: new Color(0xf5dfad),
    emissiveIntensity: 0.08,
    roughness: 0.06,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 2.2,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
  });
  const lensGlintTex = createLensGlintTexture();
  const airplaneTex = createPaperAirplaneTexture();
  const lensGlintMat = new MeshBasicMaterial({
    map: lensGlintTex,
    color: new Color(0xfff4cf),
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const goldMat = new MeshPhysicalMaterial({
    color: new Color(0xe0b95a),
    emissive: new Color(0x6b4d12),
    emissiveIntensity: 0.24,
    roughness: 0.15,
    metalness: 0.9,
    clearcoat: 0.95,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.9,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const lacquerMat = new MeshPhysicalMaterial({
    color: new Color(0x28201a),
    emissive: new Color(0x120e0a),
    emissiveIntensity: 0.18,
    roughness: 0.1,
    metalness: 0.16,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    envMapIntensity: 1.95,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const nibInkMat = new MeshPhysicalMaterial({
    color: new Color(PAPER_INK_PALETTE[0] ?? 0x241d16),
    emissive: new Color(0x16110d),
    emissiveIntensity: 0.4,
    roughness: 0.05,
    metalness: 0.12,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const bookmarkMat = new MeshPhysicalMaterial({
    color: new Color(0xb52d2b),
    emissive: new Color(0x520d0c),
    emissiveIntensity: 0.24,
    roughness: 0.42,
    metalness: 0.04,
    clearcoat: 0.35,
    clearcoatRoughness: 0.26,
    envMapIntensity: 1.15,
    side: DoubleSide,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const waxRedMat = new MeshPhysicalMaterial({
    color: new Color(0xa82524),
    emissive: new Color(0x470c0b),
    emissiveIntensity: 0.22,
    roughness: 0.24,
    metalness: 0.05,
    clearcoat: 0.78,
    clearcoatRoughness: 0.14,
    envMapIntensity: 1.45,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const dogEarFrontMat = new MeshStandardMaterial({
    color: new Color(0xebd9b8),
    emissive: new Color(0x5a442a),
    emissiveIntensity: 0.14,
    roughness: 0.64,
    metalness: 0.04,
    side: DoubleSide,
    transparent: true,
    opacity: 0.96,
    depthWrite: false,
  });
  const dogEarShadowMat = new MeshBasicMaterial({
    color: new Color(0x3a2a19),
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });
  const nibCursorMat = new MeshBasicMaterial({
    color: new Color(PAPER_INK_PALETTE[0] ?? 0x241d16),
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });

  const ruledPageTex = createRuledPageTexture(false);
  const peelPageTex = createRuledPageTexture(true);
  const blotTex = createInkBlotTexture();
  const checkTex = createCheckmarkTexture();
  const starTex = createStarMarkTexture();

  const ruledPageMat = new MeshBasicMaterial({
    map: ruledPageTex,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const peelSheetMat = new MeshStandardMaterial({
    map: peelPageTex,
    roughness: 0.76,
    metalness: 0.02,
    side: DoubleSide,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });

  disposables.push(
    brassFaceMat,
    lensGlassMat,
    lensGlintTex,
    airplaneTex,
    lensGlintMat,
    goldMat,
    lacquerMat,
    nibInkMat,
    bookmarkMat,
    waxRedMat,
    dogEarFrontMat,
    dogEarShadowMat,
    nibCursorMat,
    ruledPageTex,
    peelPageTex,
    blotTex,
    checkTex,
    starTex,
    ruledPageMat,
    peelSheetMat,
  );

  // ── 1. Curved Ruled Notebook Lines Overlay on Front Pad ──
  const ruledSheet = createCurvedSheetGeometry(PAD_RX * 1.82, PAD_RY * 1.76, 14, 14, 0.005);
  const ruledOverlay = new Mesh(ruledSheet.geo, ruledPageMat);
  ruledOverlay.visible = initiallyActive;
  disposables.push(ruledSheet.geo);
  host.spinPivot.add(ruledOverlay);

  // ── 2. Curled Bottom-Right Dog-Ear Paper Corner ──
  const dogEarGroup = new Group();
  const dogEarTri = new BufferGeometry();
  dogEarTri.setAttribute(
    "position",
    new BufferAttribute(new Float32Array([0, 0, 0, -0.22, 0.02, 0.008, -0.02, 0.22, 0.008]), 3),
  );
  dogEarTri.computeVertexNormals();
  const dogEarFlapGeo = new BufferGeometry();
  dogEarFlapGeo.setAttribute(
    "position",
    new BufferAttribute(new Float32Array([-0.22, 0.02, 0.01, -0.02, 0.22, 0.01, -0.17, 0.17, 0.075]), 3),
  );
  dogEarFlapGeo.computeVertexNormals();
  const dogEarShadow = new Mesh(dogEarTri, dogEarShadowMat);
  const dogEarFlap = new Mesh(dogEarFlapGeo, dogEarFrontMat);
  dogEarGroup.add(dogEarShadow, dogEarFlap);
  const cornerX = 0.72;
  const cornerYLocal = -0.66;
  const cornerZ = superellipsoidZ(cornerX, cornerYLocal);
  const cornerN = superellipsoidNormal(cornerX, cornerYLocal, cornerZ);
  dogEarGroup.position.set(cornerX + cornerN.x * 0.01, cornerYLocal + PAD_Y + cornerN.y * 0.01, cornerZ + cornerN.z * 0.01);
  dogEarGroup.quaternion.setFromUnitVectors(UP_Z, cornerN);
  dogEarGroup.visible = initiallyActive;
  disposables.push(dogEarTri, dogEarFlapGeo);
  host.spinPivot.add(dogEarGroup);

  // ── 3. Animated 3D Page-Turn Peel Sheet ──
  const peelData = createCurvedSheetGeometry(PAD_RX * 1.84, PAD_RY * 1.78, PEEL_SEG_X, PEEL_SEG_Y, 0.016);
  const peelMesh = new Mesh(peelData.geo, peelSheetMat);
  peelMesh.visible = false;
  peelMesh.renderOrder = 4;
  disposables.push(peelData.geo);
  host.spinPivot.add(peelMesh);

  // ── 4. Antique-Brass Reading Glasses with Lenses & Golden Glint Bars ──
  const glasses = new Group();
  const rimGeo = new TorusGeometry(0.205, 0.018, 14, 34);
  const lensGeo = new CircleGeometry(0.194, 28);
  const glintGeo = new CircleGeometry(0.19, 28);

  const leftRim = new Mesh(rimGeo, brassFaceMat);
  leftRim.position.set(-0.235, 0, 0);
  const rightRim = new Mesh(rimGeo, brassFaceMat);
  rightRim.position.set(0.235, 0, 0);

  const leftLens = new Mesh(lensGeo, lensGlassMat);
  leftLens.position.set(-0.235, 0, 0.002);
  const rightLens = new Mesh(lensGeo, lensGlassMat);
  rightLens.position.set(0.235, 0, 0.002);

  const leftGlint = new Mesh(glintGeo, lensGlintMat);
  leftGlint.position.set(-0.235, 0, 0.012);
  const rightGlint = new Mesh(glintGeo, lensGlintMat);
  rightGlint.position.set(0.235, 0, 0.012);

  const bridgeCurve = new CatmullRomCurve3([
    new Vector3(-0.036, 0.012, 0),
    new Vector3(0, 0.044, 0.01),
    new Vector3(0.036, 0.012, 0),
  ]);
  const bridgeGeo = new TubeGeometry(bridgeCurve, 14, 0.014, 10, false);
  const bridge = new Mesh(bridgeGeo, brassFaceMat);
  const templeGeo = new CylinderGeometry(0.012, 0.012, 0.08, 10);
  templeGeo.rotateZ(Math.PI / 2);
  const leftTemple = new Mesh(templeGeo, brassFaceMat);
  leftTemple.position.set(-0.468, 0.02, -0.015);
  const rightTemple = new Mesh(templeGeo, brassFaceMat);
  rightTemple.position.set(0.468, 0.02, -0.015);

  glasses.add(leftRim, rightRim, leftLens, rightLens, leftGlint, rightGlint, bridge, leftTemple, rightTemple);
  disposables.push(rimGeo, lensGeo, glintGeo, bridgeGeo, templeGeo);

  const glassesBaseY = host.eyeY + 0.01;
  glasses.position.set(0, glassesBaseY, 0.045);
  glasses.visible = initiallyActive;
  host.faceGroup.add(glasses);

  // ── 5. Living Fountain Pen (pivoted at its golden nib tip so it aims cleanly at any 3D point!) ──
  const pen = new Group();
  const penBody = new Group();
  // Shift the whole pen upward by +0.59 so local (0, 0, 0) of `pen` is the exact tip of the gold nib!
  penBody.position.y = 0.59;
  pen.add(penBody);

  const barrelGeo = new CylinderGeometry(0.054, 0.045, 0.66, 20);
  const barrel = new Mesh(barrelGeo, lacquerMat);
  barrel.position.y = 0.08;
  const capTopGeo = new SphereGeometry(0.054, 16, 12);
  const capTop = new Mesh(capTopGeo, lacquerMat);
  capTop.position.y = 0.41;
  const bandGeo = new CylinderGeometry(0.059, 0.059, 0.05, 20);
  const band = new Mesh(bandGeo, goldMat);
  band.position.y = -0.05;
  const finialGeo = new CylinderGeometry(0.044, 0.052, 0.036, 18);
  const finial = new Mesh(finialGeo, goldMat);
  finial.position.y = 0.42;
  const clipGeo = new BoxGeometry(0.018, 0.27, 0.024);
  const clip = new Mesh(clipGeo, goldMat);
  clip.position.set(0.058, 0.24, 0.018);
  const gripGeo = new CylinderGeometry(0.045, 0.031, 0.14, 18);
  const grip = new Mesh(gripGeo, lacquerMat);
  grip.position.y = -0.32;
  const collarGeo = new CylinderGeometry(0.034, 0.032, 0.025, 16);
  const collar = new Mesh(collarGeo, goldMat);
  collar.position.y = -0.39;
  const nibGeo = new ConeGeometry(0.035, 0.22, 16);
  nibGeo.rotateX(Math.PI);
  const nib = new Mesh(nibGeo, goldMat);
  nib.scale.set(1.22, 1.0, 0.4);
  nib.position.y = -0.49;
  const nibBeadGeo = new SphereGeometry(0.019, 12, 10);
  const nibBead = new Mesh(nibBeadGeo, nibInkMat);
  nibBead.position.set(0, -0.59, 0);

  penBody.add(barrel, capTop, finial, band, clip, grip, collar, nib, nibBead);
  disposables.push(barrelGeo, capTopGeo, bandGeo, finialGeo, clipGeo, gripGeo, collarGeo, nibGeo, nibBeadGeo);

  // Rest position for the nib tip (keeps barrel centered gracefully on the right side of the pad)
  const penRestPos = new Vector3(1.09, PAD_Y - 0.23, 0.24);
  const penRestRot = new Vector3(0.08, -0.22, -0.26);
  const penCurrentPos = penRestPos.clone();
  const penTargetPos = penRestPos.clone();
  const penCurrentRot = penRestRot.clone();
  const penTargetRot = penRestRot.clone();

  pen.position.copy(penRestPos);
  pen.rotation.set(penRestRot.x, penRestRot.y, penRestRot.z);
  pen.visible = initiallyActive && !host.isCompact();
  host.spinPivot.add(pen);

  // Tiny wet ink cursor dot on the curved surface underneath the hovering fountain pen nib
  const nibCursorGeo = new TorusGeometry(0.036, 0.008, 10, 22);
  const nibCursor = new Mesh(nibCursorGeo, nibCursorMat);
  nibCursor.visible = false;
  disposables.push(nibCursorGeo);
  host.spinPivot.add(nibCursor);

  // ── 6. Articulated Oxblood-Crimson Ribbon Bookmark + Brass Charm ──
  const bookmarkGroup = new Group();
  const ribbonData = createArticulatedRibbonGeometry();
  const bookmarkMesh = new Mesh(ribbonData.geo, bookmarkMat);
  const charmGeo = new SphereGeometry(0.022, 12, 10);
  const bookmarkCharm = new Mesh(charmGeo, goldMat);
  bookmarkCharm.position.set(0, -0.32, 0.01);
  bookmarkGroup.add(bookmarkMesh, bookmarkCharm);
  bookmarkGroup.position.set(0.44, PAD_Y - PAD_RY + 0.05, -0.02);
  bookmarkGroup.visible = initiallyActive && !host.isCompact();
  disposables.push(ribbonData.geo, charmGeo);
  host.spinPivot.add(bookmarkGroup);

  // ── 7. Five Poppable Glossy Archival Ink-Reservoir Droplets ──
  const inkPts: Vector2[] = [];
  const segs = 20;
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const y = (u - 0.36) * 0.185;
    const r = Math.sin(u * Math.PI) * Math.pow(1 - u, 0.4) * 0.088;
    inkPts.push(new Vector2(Math.max(0.001, r), y));
  }
  const inkDropGeo = new LatheGeometry(inkPts, 18);
  disposables.push(inkDropGeo);

  const inkDropsGroup = new Group();
  const inkOrbs: InkOrbState[] = [];
  const inkOrbMeshes: Mesh[] = [];
  for (let i = 0; i < INK_DROP_SLOTS.length; i++) {
    const slot = INK_DROP_SLOTS[i]!;
    const inkColor = nextPaperInk(slot[5]);
    const mat = new MeshPhysicalMaterial({
      color: new Color(inkColor),
      emissive: new Color(inkColor).multiplyScalar(0.35),
      emissiveIntensity: 0.42,
      roughness: 0.07,
      metalness: 0.12,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      iridescence: 0.32,
      iridescenceIOR: 1.4,
      iridescenceThicknessRange: [160, 440],
      envMapIntensity: 2.1,
      transparent: true,
      opacity: 1,
      depthWrite: true,
    });
    const mesh = new Mesh(inkDropGeo, mat);
    inkDropsGroup.add(mesh);
    inkOrbMeshes.push(mesh);
    inkOrbs.push({ mesh, mat, inkColor, regrow: 1, hoverBoost: 0 });
    disposables.push(mat);
  }
  inkDropsGroup.visible = initiallyActive && !host.isCompact();
  host.mascotRoot.add(inkDropsGroup);

  // ── 8. Pre-allocated Surface Ink Blots / Checkmarks / Stars Pool ──
  const markPlaneGeo = new PlaneGeometry(0.28, 0.28);
  disposables.push(markPlaneGeo);
  const surfaceMarks: SurfaceMarkState[] = [];
  const marksGroup = new Group();
  marksGroup.visible = initiallyActive && !host.isCompact();
  host.spinPivot.add(marksGroup);

  for (let i = 0; i < MAX_SURFACE_MARKS; i++) {
    const mat = new MeshBasicMaterial({
      map: blotTex,
      color: new Color(PAPER_INK_PALETTE[0] ?? 0x241d16),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const mesh = new Mesh(markPlaneGeo, mat);
    mesh.visible = false;
    mesh.renderOrder = 2;
    marksGroup.add(mesh);
    disposables.push(mat);
    surfaceMarks.push({
      active: false,
      kind: "blot",
      mesh,
      mat,
      u: 0.5,
      v: 0.5,
      age: 0,
      baseScale: 1,
      color: new Color(PAPER_INK_PALETTE[0] ?? 0x241d16),
      spinZ: 0,
      pos: new Vector3(),
      normal: new Vector3(0, 0, 1),
      baseQuat: new Quaternion(),
    });
  }

  // ── 9. Pre-allocated 3D Embossed Crimson Wax Seals Pool ──
  const waxPuckGeo = new CylinderGeometry(0.112, 0.122, 0.026, 20);
  waxPuckGeo.rotateX(Math.PI / 2);
  const waxRimGeo = new TorusGeometry(0.088, 0.015, 10, 22);
  const waxGoldRingGeo = new TorusGeometry(0.056, 0.009, 8, 20);
  const waxDotGeo = new SphereGeometry(0.018, 10, 8);
  disposables.push(waxPuckGeo, waxRimGeo, waxGoldRingGeo, waxDotGeo);

  const waxSeals: WaxSealState[] = [];
  const waxGroup = new Group();
  waxGroup.visible = initiallyActive && !host.isCompact();
  host.spinPivot.add(waxGroup);
  for (let i = 0; i < MAX_WAX_SEALS; i++) {
    const g = new Group();
    const puck = new Mesh(waxPuckGeo, waxRedMat);
    const rim = new Mesh(waxRimGeo, waxRedMat);
    rim.position.z = 0.012;
    const innerGold = new Mesh(waxGoldRingGeo, goldMat);
    innerGold.position.z = 0.016;
    const centerDot = new Mesh(waxDotGeo, goldMat);
    centerDot.position.z = 0.017;
    g.add(puck, rim, innerGold, centerDot);
    g.visible = false;
    waxGroup.add(g);
    waxSeals.push({
      active: false,
      group: g,
      u: 0.5,
      v: 0.5,
      age: 0,
      baseScale: 1,
      pos: new Vector3(),
      normal: new Vector3(0, 0, 1),
      quat: new Quaternion(),
    });
  }

  // ── 10. Pre-allocated 3D Folded Paper Airplanes Pool ──
  const airplaneGeo = createPaperAirplaneGeometry();
  disposables.push(airplaneGeo);
  const airplanes: AirplaneState[] = [];
  const airplanesGroup = new Group();
  airplanesGroup.visible = initiallyActive && !host.isCompact();
  host.mascotRoot.add(airplanesGroup);
  for (let i = 0; i < MAX_AIRPLANES; i++) {
    const mat = new MeshStandardMaterial({
      map: airplaneTex,
      color: new Color(i % 2 === 0 ? 0xffffff : 0xf4e8d2),
      emissive: new Color(0x523f26),
      emissiveIntensity: 0.14,
      roughness: 0.58,
      metalness: 0.05,
      side: DoubleSide,
      transparent: true,
      opacity: 0,
      depthWrite: true,
    });
    const mesh = new Mesh(airplaneGeo, mat);
    mesh.visible = false;
    airplanesGroup.add(mesh);
    disposables.push(mat);
    airplanes.push({
      active: false,
      mesh,
      mat,
      lane: i,
      age: 0,
      duration: 1.85,
      origin: new Vector3(),
    });
  }

  // ── 11. Pre-allocated Ballistic Ink Droplet & Golden Spark Particle Pool ──
  const particleGeo = new SphereGeometry(0.032, 10, 8);
  disposables.push(particleGeo);
  const particles: ParticleState[] = [];
  const particlesGroup = new Group();
  particlesGroup.visible = initiallyActive && !host.isCompact();
  host.mascotRoot.add(particlesGroup);
  for (let i = 0; i < MAX_PARTICLES; i++) {
    const mat = new MeshStandardMaterial({
      color: new Color(0x241d16),
      emissive: new Color(0x241d16),
      emissiveIntensity: 0.45,
      roughness: 0.14,
      metalness: 0.25,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const mesh = new Mesh(particleGeo, mat);
    mesh.visible = false;
    particlesGroup.add(mesh);
    disposables.push(mat);
    particles.push({
      active: false,
      mesh,
      mat,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      gravity: 2.2,
      age: 0,
      life: 0.7,
      baseScale: 1,
      isSpark: false,
    });
  }

  // ── Springs & Interaction State ──
  const propsSpring: Spring1D = { value: initiallyActive ? 1 : 0, velocity: 0, target: initiallyActive ? 1 : 0 };
  const penFlourishSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const nibTapSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const inkSplashSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const bookmarkPullSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const bookmarkSwingSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const dogEarCurlSpring: Spring1D = { value: 0, velocity: 0, target: 0 };

  let isActive = initiallyActive;
  let inkIndex = 0;
  let markCursor = 0;
  let waxCursor = 0;
  let markStepCounter = 0;
  let activeInkHex = nextPaperInk(0);

  let comboCount = 0;
  let lastComboAt = 0;
  let inspirationGlow = 0;
  let eurekaRemaining = 0;
  let glassesGlintAge = -1;

  let peelActive = false;
  let peelProgress = 0;
  let idleSinceLeave = 0;
  let pointerIsInside = false;

  let hasHoverClient = false;
  let hoverClientX = 0;
  let hoverClientY = 0;
  let pointerDownActive = false;
  let dragMovedInGesture = false;
  let hoverOnPad = false;
  let hoverOnBookmark = false;
  let hoverOnCorner = false;
  let hoverOnGlasses = false;
  let hoverOrbIndex = -1;
  let spinFlickAccum = 0;
  let spinShakeCooldown = 0;
  let penLeaveGrace = 0;

  const hoverPadLocal = new Vector3();
  const hoverPadNormal = new Vector3(0, 0, 1);
  const penStrokeAnchorPos = new Vector3();
  const penStrokeAnchorNormal = new Vector3(0, 0, 1);
  let penStrokeKind: PaperMarkKind = "blot";
  let penStrokeAge = -1;
  const PEN_STROKE_DURATION_S = 0.28;

  const raycaster = new Raycaster();
  const pointerNdc = new Vector2();

  // Reusable scratch objects (zero per-frame allocations)
  const tmpVecA = new Vector3();
  const tmpVecB = new Vector3();
  const tmpVecC = new Vector3();
  const tmpQuatA = new Quaternion();
  const tmpQuatB = new Quaternion();
  const tmpMat4 = new Matrix4();
  const tmpOrigin = new Vector3(0, 0, 0);
  const tmpColor = new Color();

  const hoverTargetEl = host.canvas.parentElement ?? host.canvas;
  const onHoverPointerMove = (e: PointerEvent) => {
    if (!isActive || host.isCompact()) return;
    hoverClientX = e.clientX;
    hoverClientY = e.clientY;
    hasHoverClient = true;
  };
  const onHoverPointerDown = (e: PointerEvent) => {
    if (!isActive || host.isCompact()) return;
    hoverClientX = e.clientX;
    hoverClientY = e.clientY;
    hasHoverClient = true;
    pointerDownActive = hoverOnPad || hoverOnBookmark || hoverOnCorner || hoverOnGlasses || hoverOrbIndex >= 0;
    dragMovedInGesture = false;
  };
  const onHoverPointerUp = () => {
    pointerDownActive = false;
    dragMovedInGesture = false;
  };
  hoverTargetEl.addEventListener("pointermove", onHoverPointerMove, { passive: true });
  hoverTargetEl.addEventListener("pointerdown", onHoverPointerDown, { passive: true });
  hoverTargetEl.addEventListener("pointerup", onHoverPointerUp, { passive: true });
  hoverTargetEl.addEventListener("pointercancel", onHoverPointerUp, { passive: true });

  function hasAnySurfaceMarks(): boolean {
    for (const m of surfaceMarks) if (m.active) return true;
    for (const w of waxSeals) if (w.active) return true;
    return false;
  }

  function clearAllMarks() {
    for (const m of surfaceMarks) {
      m.active = false;
      m.mesh.visible = false;
    }
    for (const w of waxSeals) {
      w.active = false;
      w.group.visible = false;
    }
  }

  function setActiveInk(hex: number) {
    activeInkHex = hex;
    nibInkMat.color.setHex(hex);
    nibInkMat.emissive.setHex(hex).multiplyScalar(0.32);
    nibCursorMat.color.setHex(hex);
  }

  function setNdcFromClient(clientX: number, clientY: number): boolean {
    const rect = host.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    return true;
  }

  function spawnParticles(
    worldPos: Vector3,
    count: number,
    colorHex: number,
    isSpark: boolean,
    speedScale = 1,
  ) {
    const localOrigin = host.mascotRoot.worldToLocal(tmpVecA.copy(worldPos));
    let spawned = 0;
    for (let i = 0; i < particles.length && spawned < count; i++) {
      const p = particles[i]!;
      if (p.active) continue;
      p.active = true;
      p.isSpark = isSpark;
      p.age = 0;
      p.life = isSpark ? 0.55 + Math.random() * 0.35 : 0.45 + Math.random() * 0.35;
      p.baseScale = isSpark ? 0.65 + Math.random() * 0.65 : 0.55 + Math.random() * 0.85;
      p.x = localOrigin.x;
      p.y = localOrigin.y;
      p.z = localOrigin.z;
      const theta = Math.random() * Math.PI * 2;
      const spd = (0.9 + Math.random() * 1.4) * speedScale;
      p.vx = Math.cos(theta) * spd;
      p.vy = (isSpark ? 0.85 : 0.55) * spd + Math.random() * 0.9;
      p.vz = 0.45 + Math.random() * 0.85;
      p.gravity = isSpark ? 1.1 : 3.2;
      p.mat.color.setHex(colorHex);
      p.mat.emissive.setHex(colorHex);
      p.mat.emissiveIntensity = isSpark ? 1.45 : 0.35;
      p.mat.opacity = 1;
      p.mesh.position.set(p.x, p.y, p.z);
      p.mesh.scale.setScalar(p.baseScale);
      p.mesh.visible = true;
      spawned++;
    }
  }

  function launchAirplanes(count: number, originLocal?: Vector3) {
    let launched = 0;
    for (let i = 0; i < airplanes.length && launched < count; i++) {
      const a = airplanes[i]!;
      if (a.active) continue;
      a.active = true;
      a.lane = launched;
      a.age = -launched * 0.055; // crisp staggered wave launch
      a.duration = 1.65 + (launched % 3) * 0.22;
      if (originLocal) a.origin.copy(originLocal);
      else a.origin.set(0, PAD_Y + 0.05, 0.22);
      a.mesh.visible = false;
      launched++;
    }
  }

  function triggerPageTurn(celebrate = true, soundSource?: PaperPageTurnSource) {
    peelActive = true;
    peelProgress = 0;
    idleSinceLeave = 0;
    peelMesh.visible = true;
    dogEarCurlSpring.velocity = 8.5;
    if (soundSource) {
      sound.playPageTurn(soundSource);
    }
    if (celebrate) {
      host.hopSpring.velocity = 3.6;
      host.squashSpring.value = 0.88;
      host.squashSpring.velocity = 5.4;
      host.setExpression("happy", 1300);
    }
  }

  function placeSurfaceMark(localPos: Vector3, localNormal: Vector3, kind: PaperMarkKind, inkHex: number) {
    const u = Math.max(0, Math.min(1, (localPos.x / (PAD_RX * 1.84)) + 0.5));
    const v = Math.max(0, Math.min(1, ((localPos.y - PAD_Y) / (PAD_RY * 1.78)) + 0.5));

    if (kind === "wax") {
      const seal = waxSeals[waxCursor % waxSeals.length]!;
      waxCursor++;
      seal.active = true;
      seal.u = u;
      seal.v = v;
      seal.age = 0;
      seal.baseScale = 0.92 + Math.random() * 0.16;
      seal.pos.copy(localPos).addScaledVector(localNormal, 0.012);
      seal.normal.copy(localNormal);
      seal.quat.setFromUnitVectors(UP_Z, localNormal);
      tmpQuatB.setFromAxisAngle(UP_Z, (Math.random() - 0.5) * 0.45);
      seal.quat.multiply(tmpQuatB);
      seal.group.position.copy(seal.pos);
      seal.group.quaternion.copy(seal.quat);
      seal.group.scale.setScalar(0.2);
      seal.group.visible = true;
      return;
    }

    const slot = surfaceMarks[markCursor % surfaceMarks.length]!;
    markCursor++;
    slot.active = true;
    slot.kind = kind;
    slot.u = u;
    slot.v = v;
    slot.age = 0;
    slot.baseScale =
      kind === "blot"
        ? 0.84 + Math.random() * 0.42
        : kind === "check"
          ? 0.72 + Math.random() * 0.2
          : 0.68 + Math.random() * 0.24;
    slot.spinZ = kind === "blot" ? Math.random() * Math.PI * 2 : (Math.random() - 0.5) * 0.36;
    slot.color.setHex(inkHex);
    slot.pos.copy(localPos).addScaledVector(localNormal, 0.011 + (markCursor % 5) * 0.0005);
    slot.normal.copy(localNormal);
    slot.baseQuat.setFromUnitVectors(UP_Z, localNormal);
    tmpQuatB.setFromAxisAngle(UP_Z, slot.spinZ);
    slot.baseQuat.multiply(tmpQuatB);

    slot.mat.map = kind === "blot" ? blotTex : kind === "check" ? checkTex : starTex;
    slot.mat.color.copy(slot.color);
    slot.mat.opacity = 0.94;
    slot.mat.needsUpdate = true;

    slot.mesh.position.copy(slot.pos);
    slot.mesh.quaternion.copy(slot.baseQuat);
    slot.mesh.scale.setScalar(0.18 * slot.baseScale);
    slot.mesh.visible = true;
  }

  function triggerGlassesPushUp() {
    glassesGlintAge = 0;
    sound.playGlassesGlint();
    host.hopSpring.velocity = 3.2;
    host.squashSpring.value = 0.9;
    host.squashSpring.velocity = 4.8;
    host.spinVel.y = (Math.random() > 0.5 ? 1 : -1) * 4.4;
    host.spinVel.x = -1.6;
    penFlourishSpring.velocity = 7.2;
    host.setExpression(Math.random() > 0.4 ? "wink" : "happy", 1350);

    // Pop warm golden inspiration sparks right above the glasses
    tmpVecB.set(0, glassesBaseY + 0.26, 0.16);
    host.faceGroup.localToWorld(tmpVecB);
    spawnParticles(tmpVecB, 9, 0xf7d16a, true, 0.95);
  }

  function triggerEurekaMasterpiece() {
    eurekaRemaining = PAPER_EUREKA_DURATION_S;
    glassesGlintAge = 0;
    comboCount = 0;
    host.resetClickCount();
    inspirationGlow = 1;
    sound.playEureka();

    host.hopSpring.velocity = 5.4;
    host.squashSpring.value = 0.8;
    host.squashSpring.velocity = 7.8;
    host.spinVel.y = 14.2;
    host.spinVel.x = -1.8;
    penFlourishSpring.velocity = 16.5;
    inkSplashSpring.value = 1.0;
    inkSplashSpring.velocity = 3.4;
    host.setExpression("happy", 2100);

    // Peel the current filled sheet away and burst a flock of 6 folded origami paper airplanes!
    triggerPageTurn(false);
    launchAirplanes(6);

    // Golden inspiration + archival ink confetti burst
    tmpVecB.set(0, PAD_Y + 0.1, 0.42);
    host.spinPivot.localToWorld(tmpVecB);
    spawnParticles(tmpVecB, 14, 0xf6cf68, true, 1.25);
    spawnParticles(tmpVecB, 8, activeInkHex, false, 1.15);
  }

  function pickFallbackPagePoint(step: number): { pos: Vector3; normal: Vector3 } {
    // Distribute keyboard/fallback clicks around the margins & lower page clear of the glasses
    const angles = [-2.5, -0.65, 2.45, -1.9, -1.15, 0.85, 2.15];
    const ang = angles[step % angles.length] ?? -1.5;
    const rx = Math.cos(ang) * 0.62;
    const ry = Math.sin(ang) * 0.56;
    const clampedY = Math.abs(rx) < 0.46 && ry > -0.2 && ry < 0.28 ? -0.48 : ry;
    const z = superellipsoidZ(rx, clampedY);
    const pos = new Vector3(rx, clampedY + PAD_Y, z);
    const normal = superellipsoidNormal(rx, clampedY, z);
    return { pos, normal };
  }

  function updateInkOrbs(scale: number, timeSec: number, splash: number, dt: number) {
    const orbitBoost = eurekaRemaining > 0 ? 2.4 : 1 + inspirationGlow * 0.65;
    for (let i = 0; i < inkOrbs.length; i++) {
      const orb = inkOrbs[i]!;
      const slot = INK_DROP_SLOTS[i]!;
      const [bx, by, bz, baseScale, phase] = slot;

      if (orb.regrow < 1) {
        orb.regrow = Math.min(1, orb.regrow + dt * 0.48);
      }
      const targetHover = hoverOrbIndex === i ? 1 : 0;
      orb.hoverBoost += (targetHover - orb.hoverBoost) * (1 - Math.exp(-12 * dt));

      const burst = 1 + splash * 0.25 + (eurekaRemaining > 0 ? 0.14 : 0);
      const bobX = Math.cos(timeSec * 0.78 * orbitBoost + phase) * 0.055;
      const bobY = Math.sin(timeSec * 1.08 * orbitBoost + phase) * 0.085;
      orb.mesh.position.set(bx * burst + bobX, by * burst + bobY, bz);

      const pulse = 0.88 + 0.12 * Math.sin(timeSec * 1.65 + phase);
      const regrowEase = 1 - Math.pow(1 - orb.regrow, 3);
      const finalScale =
        scale * baseScale * regrowEase * (pulse + splash * 0.22 + orb.hoverBoost * 0.28);
      orb.mesh.scale.setScalar(Math.max(0.0001, finalScale));
      orb.mesh.visible = scale > 0.02 && regrowEase > 0.02;
      orb.mesh.rotation.set(0, 0, Math.sin(timeSec * 0.92 + phase) * 0.18);
      orb.mat.emissiveIntensity = 0.42 + orb.hoverBoost * 0.55 + (orb.inkColor === activeInkHex ? 0.22 : 0);
    }
  }

  function updateArticulatedRibbon(timeSec: number, dt: number, paperScale: number) {
    // Bookmark responds to spin inertia + gentle breeze + pull-cord stretch
    const spinForce = -host.spinVel.y * 0.032;
    bookmarkSwingSpring.target = Math.max(-0.55, Math.min(0.55, spinForce));
    const swing = stepSpring(bookmarkSwingSpring, 85, 6.2, dt);
    const pull = Math.max(-0.04, stepSpring(bookmarkPullSpring, 150, 9.5, dt));

    const posAttr = ribbonData.geo.attributes.position as BufferAttribute;
    const count = posAttr.count;
    const hoverWiggle = hoverOnBookmark ? Math.sin(timeSec * 9.5) * 0.028 : 0;

    for (let i = 0; i < count; i++) {
      const rx = ribbonData.restPos[i * 3]!;
      const ry = ribbonData.restPos[i * 3 + 1]!;
      const rz = ribbonData.restPos[i * 3 + 2]!;
      const f = ribbonData.rowFracs[i]!;
      const bend = f * f;

      const swayX =
        bend * (Math.sin(timeSec * 1.95 + 0.5) * 0.045 + swing * 0.22 + hoverWiggle);
      const swayZ =
        bend * (Math.sin(timeSec * 1.55) * 0.04 + host.spinVel.x * 0.008);
      const stretchY = ry * (1 + pull * 0.42) - pull * 0.08 * f;

      posAttr.setXYZ(i, rx + swayX, stretchY, rz + swayZ);
    }
    posAttr.needsUpdate = true;
    ribbonData.geo.computeVertexNormals();

    bookmarkCharm.position.set(
      Math.sin(timeSec * 1.95 + 0.5) * 0.03 + swing * 0.14 + hoverWiggle * 0.7,
      -0.31 * (1 + pull * 0.42) - pull * 0.06,
      0.016 + Math.sin(timeSec * 1.55) * 0.025,
    );
    bookmarkGroup.scale.setScalar(paperScale);
  }

  function updatePeelSheet(dt: number) {
    if (!peelActive) return;
    peelProgress += dt / PAPER_PAGE_TURN_DURATION_S;
    if (peelProgress >= 1) {
      peelActive = false;
      peelProgress = 0;
      peelMesh.visible = false;
      peelSheetMat.opacity = 0;
      clearAllMarks();
      return;
    }

    const posAttr = peelData.geo.attributes.position as BufferAttribute;
    const count = posAttr.count;
    let sheetOpacity = 0;
    for (let i = 0; i < count; i++) {
      const rx = peelData.restPositions[i * 3]!;
      const ry = peelData.restPositions[i * 3 + 1]!;
      const rz = peelData.restPositions[i * 3 + 2]!;
      const u = peelData.uvCoords[i * 2]!;
      const v = peelData.uvCoords[i * 2 + 1]!;
      const sample = evaluatePagePeel(u, v, peelProgress);
      sheetOpacity = sample.opacity;
      posAttr.setXYZ(i, rx + sample.shiftX, ry + sample.shiftY, rz + sample.liftZ);
    }
    posAttr.needsUpdate = true;
    peelData.geo.computeVertexNormals();
    peelSheetMat.opacity = sheetOpacity * 0.96;
    peelMesh.visible = sheetOpacity > 0.01;

    // Sweep away any ink blots / checkmarks / stars / wax seals as the curl front passes over them
    for (const m of surfaceMarks) {
      if (!m.active) continue;
      if (evaluatePagePeel(m.u, m.v, peelProgress).swept) {
        m.active = false;
        m.mesh.visible = false;
      }
    }
    for (const w of waxSeals) {
      if (!w.active) continue;
      if (evaluatePagePeel(w.u, w.v, peelProgress).swept) {
        w.active = false;
        w.group.visible = false;
      }
    }
  }

  function resetExteriorState() {
    clearAllMarks();
    peelActive = false;
    peelProgress = 0;
    peelMesh.visible = false;
    peelSheetMat.opacity = 0;
    nibCursor.visible = false;
    penStrokeAge = -1;
    penLeaveGrace = 0;
    eurekaRemaining = 0;
    comboCount = 0;
    inspirationGlow = 0;
    idleSinceLeave = 0;
    spinFlickAccum = 0;
    spinShakeCooldown = 0;
    glassesGlintAge = -1;
    lensGlintMat.opacity = 0;
    lensGlintTex.offset.x = 0;
    hoverOnPad = false;
    hoverOnBookmark = false;
    hoverOnCorner = false;
    hoverOnGlasses = false;
    hoverOrbIndex = -1;
    pointerDownActive = false;
    dragMovedInGesture = false;
    penFlourishSpring.value = 0;
    penFlourishSpring.velocity = 0;
    penFlourishSpring.target = 0;
    inkSplashSpring.value = 0;
    inkSplashSpring.velocity = 0;
    inkSplashSpring.target = 0;
    dogEarCurlSpring.value = 0;
    dogEarCurlSpring.velocity = 0;
    dogEarCurlSpring.target = 0;
    for (const a of airplanes) {
      a.active = false;
      a.mesh.visible = false;
    }
    for (const p of particles) {
      p.active = false;
      p.mesh.visible = false;
    }
    penCurrentPos.copy(penRestPos);
    penCurrentRot.copy(penRestRot);
    pen.position.copy(penRestPos);
    pen.rotation.set(penRestRot.x, penRestRot.y, penRestRot.z);
    for (const orb of inkOrbs) {
      orb.regrow = 1;
      orb.hoverBoost = 0;
    }
  }

  if (initiallyActive && !host.isCompact()) {
    updateInkOrbs(1, 0, 0, 0.016);
  }

  return {
    id: SPEC.id,
    setActive(nextActive, immediate) {
      isActive = nextActive;
      sound.setActive(nextActive);
      propsSpring.target = nextActive ? 1 : 0;
      if (!nextActive) {
        inkSplashSpring.target = 0;
        hoverOnPad = false;
        hoverOnBookmark = false;
        hoverOnCorner = false;
        hoverOnGlasses = false;
        hoverOrbIndex = -1;
        pointerDownActive = false;
        dragMovedInGesture = false;
        penStrokeAge = -1;
        penLeaveGrace = 0;
        nibCursor.visible = false;
      }
      if (immediate) {
        propsSpring.value = propsSpring.target;
        propsSpring.velocity = 0;
        const show = propsSpring.value > 0.02;
        const showExt = show && !host.isCompact();
        ruledOverlay.visible = show;
        dogEarGroup.visible = show;
        glasses.visible = show;
        pen.visible = showExt;
        bookmarkGroup.visible = showExt;
        inkDropsGroup.visible = showExt;
        marksGroup.visible = showExt;
        waxGroup.visible = showExt;
        airplanesGroup.visible = showExt;
        particlesGroup.visible = showExt;
        glasses.scale.setScalar(propsSpring.value);
        dogEarGroup.scale.setScalar(propsSpring.value);
        if (showExt) {
          pen.scale.setScalar(propsSpring.value);
          bookmarkGroup.scale.setScalar(propsSpring.value);
          updateInkOrbs(propsSpring.value, 0, 0, 0.016);
        } else {
          resetExteriorState();
        }
      }
    },
    onCompactChange(compact) {
      if (compact) {
        hoverOnPad = false;
        hoverOnBookmark = false;
        hoverOnCorner = false;
        hoverOnGlasses = false;
        hoverOrbIndex = -1;
        pointerDownActive = false;
        dragMovedInGesture = false;
        nibCursor.visible = false;
        glassesGlintAge = -1;
        lensGlintMat.opacity = 0;
        lensGlintTex.offset.x = 0;
      } else if (isActive) {
        updateInkOrbs(propsSpring.value, 0, 0, 0.016);
      }
    },
    onActivateSpin() {
      if (host.isCompact()) return;
      penFlourishSpring.velocity = 12.0;
      inkSplashSpring.value = 1.0;
      glassesGlintAge = 0;
      dogEarCurlSpring.velocity = 4.5;
      sound.playActivate();
    },
    onNudge() {
      if (host.isCompact()) return;
      penFlourishSpring.velocity += 7.5;
      inkSplashSpring.value = Math.max(inkSplashSpring.value, 0.65);
      glassesGlintAge = 0;
      sound.playNudge();
    },
    hitTestInteractive(clientX, clientY) {
      if (!isActive || host.isCompact() || !setNdcFromClient(clientX, clientY)) return false;
      host.scene.updateMatrixWorld(true);
      raycaster.setFromCamera(pointerNdc, host.camera);
      const orbHits = raycaster.intersectObjects(inkOrbMeshes, false);
      const orbHit = orbHits[0];
      if (orbHit) {
        const hitIdx = inkOrbMeshes.indexOf(orbHit.object as Mesh);
        const orb = inkOrbs[hitIdx];
        if (orb && orb.regrow > 0.35) return true;
      }
      return bookmarkMesh.visible && raycaster.intersectObject(bookmarkMesh, false).length > 0;
    },
    onClick(_clickCount, now, clientX, clientY) {
      if (host.isCompact()) return false;
      idleSinceLeave = 0;
      pointerDownActive = false;
      dragMovedInGesture = false;
      if (clientX !== undefined && clientY !== undefined) {
        hoverClientX = clientX;
        hoverClientY = clientY;
        hasHoverClient = true;
      }

      // 1. Check direct raycast against the 5 poppable orbiting ink-reservoir droplets first
      if (clientX !== undefined && clientY !== undefined && setNdcFromClient(clientX, clientY)) {
        host.scene.updateMatrixWorld(true);
        raycaster.setFromCamera(pointerNdc, host.camera);

        const orbHits = raycaster.intersectObjects(inkOrbMeshes, false);
        const orbHit = orbHits[0];
        if (orbHit) {
          const hitIdx = inkOrbMeshes.indexOf(orbHit.object as Mesh);
          const orb = inkOrbs[hitIdx];
          if (orb && orb.regrow > 0.35) {
            orb.regrow = 0;
            setActiveInk(orb.inkColor);
            sound.playInkOrbPop(hitIdx);
            inkSplashSpring.value = 1.0;
            inkSplashSpring.velocity = 2.8;
            penFlourishSpring.velocity = 10.5;
            host.hopSpring.velocity = 3.2;
            host.squashSpring.value = 0.89;
            host.squashSpring.velocity = 5.0;
            host.setExpression("surprised", 850);

            orb.mesh.getWorldPosition(tmpVecB);
            spawnParticles(tmpVecB, 11, orb.inkColor, false, 1.15);

            // Splash a bonus matching ink blot onto the nearest margin of the pad
            const fallback = pickFallbackPagePoint(markStepCounter++);
            placeSurfaceMark(fallback.pos, fallback.normal, "blot", orb.inkColor);
            return true;
          }
        }

        // 2. Check direct raycast against the articulated crimson bookmark
        const bmHits = raycaster.intersectObject(bookmarkMesh, false);
        if (bmHits.length > 0) {
          bookmarkPullSpring.velocity = 11.5;
          triggerPageTurn(true, "bookmark");
          return true;
        }
      }

      // 3. Raycast onto the pad surface (or fallback point for keyboard Space/Enter)
      let hitLocalPos: Vector3 | null = null;
      let hitLocalNormal: Vector3 | null = null;
      if (clientX !== undefined && clientY !== undefined && setNdcFromClient(clientX, clientY)) {
        host.scene.updateMatrixWorld(true);
        raycaster.setFromCamera(pointerNdc, host.camera);
        const padHits = raycaster.intersectObject(host.padMesh, false);
        const first = padHits[0];
        if (first) {
          hitLocalPos = host.spinPivot.worldToLocal(first.point.clone());
          hitLocalNormal = superellipsoidNormal(hitLocalPos.x, hitLocalPos.y - PAD_Y, hitLocalPos.z);
        }
      }

      if (hitLocalPos) {
        const zone = classifyPaperHit(hitLocalPos.x, hitLocalPos.y);
        if (zone === "glasses") {
          triggerGlassesPushUp();
          return true;
        }
        if (zone === "bookmark") {
          bookmarkPullSpring.velocity = 11.5;
          triggerPageTurn(true, "bookmark");
          return true;
        }
        if (zone === "corner") {
          dogEarCurlSpring.velocity = 9.5;
          triggerPageTurn(true, "corner");
          return true;
        }
      }

      // 4. Open page click -> Fountain Pen Dip-Tap + Organic Ink Blot / Checkmark / Star / Wax Seal!
      comboCount = now - lastComboAt < 1850 ? comboCount + 1 : 1;
      lastComboAt = now;
      inspirationGlow = Math.min(1, inspirationGlow + 0.22);

      // Hit 7 rapid clicks -> Eureka Masterpiece Finale (Origami Paper Airplane Flock!)
      if (comboCount >= PAPER_EUREKA_CLICKS) {
        triggerEurekaMasterpiece();
        return true;
      }

      if (!hitLocalPos || !hitLocalNormal) {
        const fb = pickFallbackPagePoint(markStepCounter);
        hitLocalPos = fb.pos;
        hitLocalNormal = fb.normal;
      }

      const kind = pickPaperMarkKind(markStepCounter);
      const inkHex = kind === "wax" ? 0xa82524 : activeInkHex;
      markStepCounter++;

      // Cycle archival ink every 2nd click so the page builds a rich bookish palette naturally
      if (markStepCounter % 2 === 0) {
        inkIndex = (inkIndex + 1) % PAPER_INK_PALETTE.length;
        setActiveInk(nextPaperInk(inkIndex));
      }

      placeSurfaceMark(hitLocalPos, hitLocalNormal, kind, inkHex);
      sound.playMark(kind, comboCount);

      // Anchor a brief live calligraphy writing stroke right at the clicked spot so the nib draws on the page
      penStrokeAnchorPos.copy(hitLocalPos);
      penStrokeAnchorNormal.copy(hitLocalNormal);
      hoverPadLocal.copy(hitLocalPos);
      hoverPadNormal.copy(hitLocalNormal);
      penStrokeKind = kind;
      penStrokeAge = 0;
      penLeaveGrace = 0.28;
      penTargetPos.copy(hitLocalPos).addScaledVector(hitLocalNormal, 0.018);
      nibTapSpring.value = 1.0;
      nibTapSpring.velocity = 4.6;
      penFlourishSpring.velocity = kind === "wax" ? 10.5 : 6.2;
      inkSplashSpring.value = 0.92;
      inkSplashSpring.velocity = 2.4;

      // Gentle tactile nod/bounce so the page stays steady right under the fountain pen while drawing
      host.hopSpring.velocity = kind === "wax" ? 3.2 : 2.1;
      host.squashSpring.value = kind === "wax" ? 0.86 : 0.91;
      host.squashSpring.velocity = kind === "wax" ? 5.8 : 4.4;
      host.spinVel.y = -hitLocalPos.x * 2.2;
      host.spinVel.x = (hitLocalPos.y - PAD_Y) * 1.6 - 0.35;

      if (kind === "wax") {
        host.setExpression("surprised", 750);
      } else if (comboCount % 2 === 1) {
        host.setExpression("happy", 1250);
      } else {
        host.setExpression("wink", 1150);
      }

      // Ballistic ink droplet splash (or warm gold sparkles on a star/wax seal)
      tmpVecB.copy(hitLocalPos).addScaledVector(hitLocalNormal, 0.04);
      host.spinPivot.localToWorld(tmpVecB);
      spawnParticles(tmpVecB, kind === "blot" ? 7 : 6, inkHex, false, kind === "wax" ? 1.1 : 0.9);
      if (kind === "star" || kind === "wax") {
        spawnParticles(tmpVecB, 4, 0xf6cf68, true, 0.85);
      }

      return true;
    },
    onPointerEnter() {
      pointerIsInside = true;
      idleSinceLeave = 0;
      if (host.isCompact()) return;
      penFlourishSpring.velocity += 4.2;
      inkSplashSpring.target = 0.24;
      sound.playHover(performance.now());
    },
    onPointerLeave() {
      pointerIsInside = false;
      hoverOnPad = false;
      hoverOnBookmark = false;
      hoverOnCorner = false;
      hoverOnGlasses = false;
      hoverOrbIndex = -1;
      penLeaveGrace = 0;
      inkSplashSpring.target = 0;
      nibCursor.visible = false;
    },
    onDrag(mx, my) {
      idleSinceLeave = 0;
      if (host.isCompact()) return;
      dragMovedInGesture = true;
      penStrokeAge = -1;
      penLeaveGrace = 0;
      const mag = Math.hypot(mx, my);
      if (mag > 6) {
        sound.playDragRustle(mag, performance.now());
      }
      spinFlickAccum += mag;

      // Fast flick flings ink droplets off the pen nib + a loose folded paper airplane!
      if (spinFlickAccum > 78 && spinShakeCooldown <= 0) {
        spinFlickAccum = 0;
        spinShakeCooldown = 0.34;

        pen.getWorldPosition(tmpVecB);
        spawnParticles(tmpVecB, 6, activeInkHex, false, 1.3);
        launchAirplanes(1, new Vector3(0, PAD_Y + 0.15, 0.26));
        sound.playAirplaneLaunch();

        // Very vigorous spin with marks on the page shakes a fresh page loose!
        if (mag > 26 && hasAnySurfaceMarks() && !peelActive) {
          triggerPageTurn(false, "shake");
        }
      }
    },
    onVisibilityChange(visible) {
      sound.setViewportVisible(visible);
    },
    onFrame(frame) {
      const { t, dt, isHovered, isDragging, reducedMotion, surroundings } = frame;
      const paperScale = Math.max(0, stepSpring(propsSpring, 195, 14, dt));
      const extScale = paperScale * Math.min(1, Math.max(0, surroundings));
      const show = paperScale > 0.015;
      const showExt = extScale > 0.015;

      const penFlourish = stepSpring(penFlourishSpring, 132, 8.2, dt);
      const nibTap = Math.max(0, stepSpring(nibTapSpring, 190, 13.5, dt));
      const inkSplash = Math.max(0, stepSpring(inkSplashSpring, 82, 6.4, dt));
      const dogEarCurl = Math.max(0, stepSpring(dogEarCurlSpring, 120, 8.5, dt));

      ruledOverlay.visible = show;
      dogEarGroup.visible = show;
      glasses.visible = show;
      pen.visible = showExt;
      bookmarkGroup.visible = showExt;
      inkDropsGroup.visible = showExt;
      marksGroup.visible = showExt;
      waxGroup.visible = showExt;
      airplanesGroup.visible = showExt;
      particlesGroup.visible = showExt;

      if (!show) {
        resetExteriorState();
        return;
      }

      if (!showExt) {
        resetExteriorState();
        if (isActive) {
          const pulse = Math.sin(t * 2.2) * 0.04;
          const targetCoreIntensity = SPEC.coreEmissiveIntensity + pulse;
          host.coreMaterial.emissiveIntensity +=
            (targetCoreIntensity - host.coreMaterial.emissiveIntensity) * (1 - Math.exp(-8 * dt));
          host.eerieLight.intensity += (0 - host.eerieLight.intensity) * (1 - Math.exp(-8 * dt));
        }
        dogEarGroup.scale.setScalar(paperScale);
        dogEarFlap.rotation.set(0, 0, 0);
        const hoverPerk = isHovered ? 0.014 : 0;
        glasses.scale.setScalar(paperScale);
        glasses.position.y = glassesBaseY + hoverPerk;
        glasses.rotation.z = host.spinVel.y * 0.006;
        return;
      }

      if (spinShakeCooldown > 0) spinShakeCooldown = Math.max(0, spinShakeCooldown - dt);
      if (eurekaRemaining > 0) eurekaRemaining = Math.max(0, eurekaRemaining - dt);
      inspirationGlow = Math.max(0, inspirationGlow - dt * 0.18);

      // Warm parchment candlelight glow on the core (intensifies with inspiration & Eureka)
      if (isActive) {
        const pulse = Math.sin(t * 2.2) * 0.04;
        const eurekaBoost = eurekaRemaining > 0 ? 0.42 : 0;
        const targetCoreIntensity = SPEC.coreEmissiveIntensity + inspirationGlow * 0.28 + eurekaBoost + pulse;
        host.coreMaterial.emissiveIntensity +=
          (targetCoreIntensity - host.coreMaterial.emissiveIntensity) * (1 - Math.exp(-8 * dt));
        host.eerieLight.color.setHex(0xffdf99);
        const targetLight = eurekaRemaining > 0 ? 2.1 : inspirationGlow * 0.95;
        host.eerieLight.intensity += (targetLight - host.eerieLight.intensity) * (1 - Math.exp(-8 * dt));
      }

      if (!isDragging) {
        dragMovedInGesture = false;
        pointerDownActive = false;
      }

      // ── Live Hover Raycast (drives cursor-guided fountain pen, nib dot, and prop anticipation) ──
      hoverOnPad = false;
      hoverOnBookmark = false;
      hoverOnCorner = false;
      hoverOnGlasses = false;
      hoverOrbIndex = -1;

      if (isActive && (isHovered || pointerDownActive) && !dragMovedInGesture && hasHoverClient && !reducedMotion) {
        if (setNdcFromClient(hoverClientX, hoverClientY)) {
          host.scene.updateMatrixWorld(true);
          raycaster.setFromCamera(pointerNdc, host.camera);

          const orbHits = raycaster.intersectObjects(inkOrbMeshes, false);
          if (orbHits[0]) {
            hoverOrbIndex = inkOrbMeshes.indexOf(orbHits[0].object as Mesh);
          }

          if (raycaster.intersectObject(bookmarkMesh, false).length > 0) {
            hoverOnBookmark = true;
          }

          const padHits = raycaster.intersectObject(host.padMesh, false);
          const padHit = padHits[0];
          if (padHit) {
            hoverPadLocal.copy(host.spinPivot.worldToLocal(tmpVecC.copy(padHit.point)));
            hoverPadNormal.copy(superellipsoidNormal(hoverPadLocal.x, hoverPadLocal.y - PAD_Y, hoverPadLocal.z));
            const zone = classifyPaperHit(hoverPadLocal.x, hoverPadLocal.y);
            hoverOnGlasses = zone === "glasses";
            hoverOnCorner = zone === "corner";
            hoverOnBookmark = hoverOnBookmark || zone === "bookmark";
            hoverOnPad = zone !== "bookmark";
          }
        }
      }

      // ── Idle Auto Page-Turn after pointer leaves ──
      if (isActive && !pointerIsInside && !isHovered && !isDragging && !peelActive && hasAnySurfaceMarks()) {
        idleSinceLeave += dt;
        if (idleSinceLeave >= PAPER_PAGE_TURN_DELAY_S) {
          triggerPageTurn(false, "auto");
        }
      } else if (pointerIsInside || isHovered || isDragging) {
        idleSinceLeave = 0;
      }

      // ── Dog-ear corner anticipation lift ──
      dogEarCurlSpring.target = hoverOnCorner ? 1 : 0;
      dogEarGroup.scale.setScalar(paperScale * (1 + dogEarCurl * 0.14));
      dogEarFlap.rotation.set(-dogEarCurl * 0.22, dogEarCurl * 0.18, 0);

      // ── Brass Glasses + Scholarly Push-up & Golden Lens Glint ──
      let glintLift = 0;
      if (glassesGlintAge >= 0) {
        glassesGlintAge += dt;
        const g = evaluateGlassesGlint(glassesGlintAge, PAPER_GLASSES_GLINT_DURATION_S);
        if (!g.active) {
          glassesGlintAge = -1;
          lensGlintMat.opacity = 0;
          lensGlintTex.offset.x = 0;
        } else {
          glintLift = g.liftY;
          lensGlintTex.offset.x = -g.sweepX * 1.65;
          lensGlintMat.opacity = g.opacity * 0.92;
        }
      } else {
        lensGlintMat.opacity = hoverOnGlasses ? 0.22 + Math.sin(t * 5) * 0.08 : 0;
        lensGlintTex.offset.x = 0;
      }
      const hoverPerk = isHovered ? 0.014 : 0;
      glasses.scale.setScalar(paperScale);
      glasses.position.y = glassesBaseY + hoverPerk + glintLift + Math.max(-0.02, penFlourish * 0.025);
      glasses.rotation.z = penFlourish * 0.036 + host.spinVel.y * 0.006;

      // ── Living Cursor-Guided Fountain Pen ──
      if (penStrokeAge >= 0) {
        penStrokeAge += dt;
        if (penStrokeAge >= PEN_STROKE_DURATION_S) {
          penStrokeAge = -1;
        }
      }
      if (hoverOnPad) {
        penLeaveGrace = 0.2;
      } else if (penLeaveGrace > 0) {
        penLeaveGrace = Math.max(0, penLeaveGrace - dt);
      }

      const activeWritingStroke = penStrokeAge >= 0 && !peelActive && !dragMovedInGesture && eurekaRemaining <= 0;
      const penPoisedOnPage =
        !peelActive &&
        !dragMovedInGesture &&
        eurekaRemaining <= 0 &&
        (hoverOnPad || (penLeaveGrace > 0 && (isHovered || pointerDownActive) && !hoverOnBookmark));

      let penFollowSpeed = 15;
      if (activeWritingStroke) {
        // Physically trace a miniature calligraphic motion right at the clicked spot on the page
        const u = Math.min(1, penStrokeAge / PEN_STROKE_DURATION_S);
        let dx = 0;
        let dy = 0;
        let lift = 0.012 + Math.pow(u, 2) * 0.045;
        if (penStrokeKind === "check") {
          if (u < 0.38) {
            const p = u / 0.38;
            dx = -0.06 + p * 0.045;
            dy = 0.01 - p * 0.055;
          } else {
            const p = (u - 0.38) / 0.62;
            dx = -0.015 + p * 0.1;
            dy = -0.045 + p * 0.115;
          }
          lift = 0.01 + (u > 0.8 ? ((u - 0.8) / 0.2) * 0.045 : 0);
        } else if (penStrokeKind === "star") {
          const ang = u * Math.PI * 2;
          const r = 0.048 * Math.sin(u * Math.PI);
          dx = Math.cos(ang) * r;
          dy = Math.sin(ang) * r;
          lift = 0.014 + Math.max(0, u - 0.72) * 0.14;
        } else if (penStrokeKind === "wax") {
          lift = 0.095;
        }
        penTargetPos.set(
          penStrokeAnchorPos.x + dx + penStrokeAnchorNormal.x * lift,
          penStrokeAnchorPos.y + dy + penStrokeAnchorNormal.y * lift,
          penStrokeAnchorPos.z + penStrokeAnchorNormal.z * lift,
        );
        penTargetRot.set(
          0.22 + (1 - u) * 0.12,
          -0.26 + penStrokeAnchorPos.x * 0.16,
          -0.44 + Math.sin(u * Math.PI) * 0.12,
        );
        penFollowSpeed = 28;

        nibCursor.visible = true;
        nibCursor.position.copy(penStrokeAnchorPos).addScaledVector(penStrokeAnchorNormal, 0.013);
        nibCursor.quaternion.setFromUnitVectors(UP_Z, penStrokeAnchorNormal);
        nibCursor.scale.setScalar(paperScale * (0.75 + u * 0.45));
        nibCursorMat.opacity = 0.55 * (1 - u);
      } else if (penPoisedOnPage) {
        // Aim nib gracefully onto the hovered 3D surface; clear the brass rims slightly when crossing the glasses
        const pressOffset = pointerDownActive && !hoverOnGlasses ? 0.036 : 0;
        const baseLift = hoverOnGlasses ? 0.108 : 0.058;
        const lift = Math.max(0.014, baseLift - pressOffset - nibTap * 0.038);
        penTargetPos.copy(hoverPadLocal).addScaledVector(hoverPadNormal, lift);
        penTargetRot.set(
          0.3 - (pointerDownActive ? 0.08 : 0) - nibTap * 0.12,
          -0.28 + hoverPadLocal.x * 0.18,
          -0.46 + penFlourish * 0.06,
        );
        penFollowSpeed = 22;

        // Show crisp wet-ink surface cursor dot only over writable page area (keep glasses & dog-ear uncluttered)
        if (!hoverOnGlasses && !hoverOnCorner) {
          nibCursor.visible = true;
          nibCursor.position.copy(hoverPadLocal).addScaledVector(hoverPadNormal, 0.013);
          nibCursor.quaternion.setFromUnitVectors(UP_Z, hoverPadNormal);
          const dotPulse = pointerDownActive ? 0.78 : 0.9 + Math.sin(t * 7.5) * 0.12;
          nibCursor.scale.setScalar(paperScale * dotPulse);
          nibCursorMat.opacity = pointerDownActive ? 0.85 : 0.58;
        } else {
          nibCursor.visible = false;
        }
      } else {
        nibCursor.visible = false;
        const eurekaSpin = eurekaRemaining > 0 ? (PAPER_EUREKA_DURATION_S - eurekaRemaining) * 6.8 : 0;
        penTargetPos.set(
          penRestPos.x + Math.sin(t * 1.45) * 0.02,
          penRestPos.y + Math.cos(t * 1.85) * 0.025 + Math.max(-0.04, penFlourish * 0.045) + (eurekaRemaining > 0 ? 0.12 : 0),
          penRestPos.z + (eurekaRemaining > 0 ? 0.12 : 0),
        );
        penTargetRot.set(
          penRestRot.x - penFlourish * 0.07,
          penRestRot.y + eurekaSpin,
          penRestRot.z + penFlourish * 0.14 + Math.sin(t * 1.9) * 0.038,
        );
      }

      const penLerp = 1 - Math.exp(-penFollowSpeed * dt);
      penCurrentPos.lerp(penTargetPos, penLerp);
      penCurrentRot.lerp(penTargetRot, penLerp);
      pen.scale.setScalar(extScale);
      pen.position.copy(penCurrentPos);
      pen.rotation.set(penCurrentRot.x, penCurrentRot.y, penCurrentRot.z);

      // ── Articulated Ribbon Bookmark ──
      updateArticulatedRibbon(t, dt, extScale);

      // ── Orbiting Poppable Ink Reservoir Drops ──
      updateInkOrbs(extScale, t, inkSplash, dt);

      // ── Update Surface Ink Blots / Checkmarks / Stars (capillary spread) ──
      for (const m of surfaceMarks) {
        if (!m.active) continue;
        m.age += dt;
        const spread = evaluateBlotSpread(m.age, m.kind === "blot" ? 0.24 : 0.16);
        m.mesh.scale.setScalar(paperScale * m.baseScale * spread.scale);
        // Subtle glossy wet-ink sheen fade
        tmpColor.copy(m.color).offsetHSL(0, 0, spread.wetSheen * 0.08);
        m.mat.color.copy(tmpColor);
      }

      // ── Update 3D Embossed Wax Seals (stamping thump settle) ──
      for (const w of waxSeals) {
        if (!w.active) continue;
        w.age += dt;
        const u = Math.min(1, w.age / 0.18);
        const overshoot = u < 1 ? 1 + Math.sin(u * Math.PI) * 0.18 : 1;
        const s = paperScale * w.baseScale * (0.25 + 0.75 * Math.min(1, u * 1.2)) * overshoot;
        w.group.scale.set(s, s, s * (u < 1 ? 1.35 - u * 0.35 : 1));
      }

      // ── Update 3D Page-Turn Peel Sheet ──
      updatePeelSheet(dt);

      // ── Update Folded 3D Paper Airplanes ──
      for (const a of airplanes) {
        if (!a.active) continue;
        a.age += dt;
        if (a.age < 0) continue;
        const prog = a.age / a.duration;
        if (prog >= 1) {
          a.active = false;
          a.mesh.visible = false;
          continue;
        }
        const pose = samplePaperAirplanePose(prog, a.lane);
        a.mesh.visible = pose.opacity > 0.02;
        a.mesh.position.set(a.origin.x + pose.x, a.origin.y + pose.y, a.origin.z + pose.z);
        a.mesh.scale.setScalar(extScale * pose.scale * 1.24);
        a.mat.opacity = pose.opacity;

        // Orient airplane nose (+Z) smoothly along its flight tangent with stable upright horizon + bank
        tmpVecA.set(pose.vx, pose.vy, pose.vz);
        if (tmpVecA.lengthSq() > 1e-6) {
          tmpVecA.normalize();
          // Matrix4.lookAt points -Z toward target; passing (vel, origin, UP_Y) aligns +Z with vel
          tmpMat4.lookAt(tmpVecA, tmpOrigin, UP_Y);
          tmpQuatA.setFromRotationMatrix(tmpMat4);
          tmpQuatB.setFromAxisAngle(UP_Z, pose.bankRad);
          a.mesh.quaternion.copy(tmpQuatA).multiply(tmpQuatB);
        } else {
          a.mesh.quaternion.setFromUnitVectors(UP_Z, UP_Y);
        }
      }

      // ── Update Ballistic Ink Drops & Golden Inspiration Sparks ──
      for (const p of particles) {
        if (!p.active) continue;
        p.age += dt;
        if (p.age >= p.life) {
          p.active = false;
          p.mesh.visible = false;
          continue;
        }
        p.vy -= p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        const u = p.age / p.life;
        const fade = Math.max(0, 1 - u * u);
        p.mesh.position.set(p.x, p.y, p.z);
        p.mesh.scale.setScalar(extScale * p.baseScale * (0.4 + 0.6 * fade));
        p.mat.opacity = fade;
      }
    },
    snapToRest(_now, _activeExpression, surroundingsArg) {
      const ext = surroundingsArg ?? (host.isCompact() ? 0 : 1);
      const show = propsSpring.value > 0.02;
      const showExt = show && ext > 0.02;
      ruledOverlay.visible = show;
      dogEarGroup.visible = show;
      glasses.visible = show;
      pen.visible = showExt;
      bookmarkGroup.visible = showExt;
      inkDropsGroup.visible = showExt;
      marksGroup.visible = showExt;
      waxGroup.visible = showExt;
      airplanesGroup.visible = false;
      particlesGroup.visible = false;
      if (!showExt) {
        resetExteriorState();
        if (show) {
          glasses.scale.setScalar(propsSpring.value);
          glasses.position.y = glassesBaseY;
          glasses.rotation.z = 0;
          dogEarGroup.scale.setScalar(propsSpring.value);
          dogEarFlap.rotation.set(0, 0, 0);
        }
        return;
      }
      peelActive = false;
      peelProgress = 0;
      peelMesh.visible = false;
      nibCursor.visible = false;
      pointerDownActive = false;
      dragMovedInGesture = false;
      penStrokeAge = -1;
      penLeaveGrace = 0;
      glassesGlintAge = -1;
      lensGlintMat.opacity = 0;
      eurekaRemaining = 0;
      for (const a of airplanes) {
        a.active = false;
        a.mesh.visible = false;
      }
      for (const p of particles) {
        p.active = false;
        p.mesh.visible = false;
      }
      penCurrentPos.copy(penRestPos);
      penCurrentRot.copy(penRestRot);
      pen.position.copy(penRestPos);
      pen.rotation.set(penRestRot.x, penRestRot.y, penRestRot.z);
      if (isActive) {
        updateInkOrbs(1, 0, 0, 0.016);
      }
    },
    dispose() {
      sound.dispose();
      hoverTargetEl.removeEventListener("pointermove", onHoverPointerMove);
      hoverTargetEl.removeEventListener("pointerdown", onHoverPointerDown);
      hoverTargetEl.removeEventListener("pointerup", onHoverPointerUp);
      hoverTargetEl.removeEventListener("pointercancel", onHoverPointerUp);
      ruledOverlay.removeFromParent();
      dogEarGroup.removeFromParent();
      peelMesh.removeFromParent();
      glasses.removeFromParent();
      pen.removeFromParent();
      nibCursor.removeFromParent();
      bookmarkGroup.removeFromParent();
      inkDropsGroup.removeFromParent();
      marksGroup.removeFromParent();
      waxGroup.removeFromParent();
      airplanesGroup.removeFromParent();
      particlesGroup.removeFromParent();
      for (const d of disposables) d.dispose();
    },
  };
}

export const paperTheme: MascotThemeDefinition = {
  spec: SPEC,
  createPlugin: createPaperPlugin,
};
