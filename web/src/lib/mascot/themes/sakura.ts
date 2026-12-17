import {
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  Raycaster,
  Shape,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from "three";
import { PAD_Y, stepSpring, superellipsoidNormal, superellipsoidZ } from "../math";
import type {
  EnvPanelSpec,
  Expression,
  MascotHost,
  MascotThemeDefinition,
  MascotThemePlugin,
  MascotThemeSpec,
  Spring1D,
} from "../types";
import {
  advanceComboState,
  clampSurfaceBloomPoint,
  computeCursorWindForce,
  evaluateBloomPopScale,
  evaluateBranchBudOpen,
  SAKURA_AMBIENT_PETAL_COUNT,
  SAKURA_BLOOM_PALETTE,
  SAKURA_FUBUKI_DURATION_S,
  SAKURA_IDLE_BREEZE_DELAY_S,
  SAKURA_MANKAI_CLICKS,
  SAKURA_MAX_SURFACE_BLOOMS,
  SAKURA_MAX_WIND_PETALS,
  SAKURA_PETAL_PALETTE,
  selectPresetBloomSpot,
} from "./sakura-model";
import { createSakuraMascotSound } from "./sakura-sound";

// Sakura (`blossom.css`): Japanese spring hanami magic — translucent rose-quartz crystal,
// deep sakura-berry rings, a living cherry bough with 5 articulated unfolding blossoms/buds,
// a physics-driven glass furin wind chime with fluttering tanzaku paper strip, click-to-bloom
// crystal blossoms, a 72-petal aerodynamic cursor-wind swarm, and a 5-click Mankai Sakura Fubuki blizzard.

const SAKURA_PANELS: EnvPanelSpec[] = [
  { pos: [-5.2, 6.4, 5.8], scale: [8.4, 2.8, 0.2], color: 0xfff8fa, intensity: 5.4 },
  { pos: [7.6, 2.0, 4.0], scale: [2.6, 8.0, 0.2], color: 0xffd1e0, intensity: 4.8 },
  { pos: [-8.5, -2.0, 3.2], scale: [3.6, 7.0, 0.2], color: 0xff9ec0, intensity: 3.9 },
  { pos: [4.2, 8.4, -1.5], scale: [6.8, 2.8, 0.2], color: 0xfff0d9, intensity: 4.5 },
  { pos: [0.2, -8.2, 4.5], scale: [9.0, 2.8, 0.2], color: 0xf7a8c8, intensity: 3.8 },
  { pos: [-1.5, 3.8, -8.6], scale: [8.8, 3.6, 0.2], color: 0xffffff, intensity: 4.7 },
  { pos: [7.2, -5.0, -3.2], scale: [4.4, 3.0, 0.2], color: 0xffc4d8, intensity: 3.3 },
];

const SPEC: MascotThemeSpec = {
  id: "blossom",
  glassColor: 0xffc6da,
  attenuationColor: 0xc93b6b,
  attenuationDistance: 0.86,
  ringColor: 0xe84d85,
  ringAttenuationColor: 0x8f1a46,
  coreColor: 0xf27da6,
  coreEmissive: 0xd44b7c,
  coreEmissiveIntensity: 0.56,
  envDomeColor: 0x260c16,
  envMapIntensity: 2.28,
  ringEnvMapIntensity: 2.38,
  ambientColor: 0xffedf2,
  ambientIntensity: 0.52,
  keyIntensity: 2.32,
  rimColor: 0xffc9db,
  rimIntensity: 2.95,
  bounceColor: 0xff9ec0,
  bounceIntensity: 2.8,
  sparkleColor: 0xfff0d4,
  sparkleIntensity: 2.4,
  iridescenceThickness: [150, 540],
  envPanels: SAKURA_PANELS,
  floatSpeed: 1.72,
  floatAmp: 0.07,
  useSereneHappy: true,
  customCoreGlow: true,
};

const MAX_CHIME_WAVES = 6;
const MAX_POLLEN_SPARKS = 26;
const WIND_CURSOR_RADIUS = 0.92;
const DISSOLVE_STEP_S = 0.22;

// 10 serene ambient petal home lanes around the outer silhouette (kept clear of the face at rest):
// [cx, cy, cz, rx, ry, speedX, speedY, phase, baseScale]
const AMBIENT_PETAL_HOMES: ReadonlyArray<
  readonly [number, number, number, number, number, number, number, number, number]
> = [
  [-1.34, 0.52, 0.28, 0.2, 0.24, 0.52, 0.68, 0.2, 1.02],
  [-1.26, -0.54, 0.32, 0.18, 0.22, 0.58, 0.62, 1.4, 0.94],
  [1.36, -0.46, 0.3, 0.2, 0.22, 0.5, 0.72, 2.5, 0.98],
  [1.42, 0.08, 0.24, 0.16, 0.22, 0.56, 0.64, 3.7, 0.9],
  [-0.78, 1.24, -0.18, 0.22, 0.14, 0.46, 0.6, 4.6, 0.88],
  [0.64, 1.22, -0.2, 0.2, 0.14, 0.54, 0.56, 5.4, 0.92],
  [-1.46, -0.02, -0.16, 0.16, 0.24, 0.48, 0.66, 0.9, 0.86],
  [-0.62, -1.16, 0.28, 0.22, 0.12, 0.56, 0.58, 2.1, 0.9],
  [0.62, -1.14, 0.26, 0.22, 0.13, 0.6, 0.62, 3.3, 0.88],
  [1.18, 0.98, -0.22, 0.18, 0.16, 0.44, 0.68, 5.1, 0.84],
];

interface BranchBlossomRig {
  group: Group;
  petalPivots: Group[];
  stamenGroup: Group;
  openSpring: Spring1D;
  baseScale: number;
  basePos: Vector3;
  baseRot: [number, number, number];
  phaseOffset: number;
}

interface SurfaceBloom {
  pos: Vector3;
  quat: Quaternion;
  age: number;
  baseScale: number;
  roll: number;
  colorHex: number;
  shimmerAmp: number;
  shimmerPhase: number;
  dissolving: boolean;
  dissolveAge: number;
  order: number;
}

interface WindPetal {
  active: boolean;
  ambientIndex: number; // 0..9 for persistent ambient petals, -1 for dynamic burst/blizzard petals
  pos: Vector3;
  vel: Vector3;
  rot: Vector3;
  angVel: Vector3;
  age: number;
  life: number;
  baseScale: number;
  colorIndex: number;
  seed: number;
  vortexStrength: number;
}

interface ChimeWave {
  active: boolean;
  sprite: Sprite;
  mat: SpriteMaterial;
  origin: Vector3;
  age: number;
  duration: number;
  maxScale: number;
  delay: number;
}

interface PollenSpark {
  active: boolean;
  mesh: Mesh;
  pos: Vector3;
  vel: Vector3;
  age: number;
  life: number;
  baseScale: number;
  seed: number;
}

function createSoftHaloTexture(innerRgba: string, midRgba: string, edgeRgba: string): CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, innerRgba);
    g.addColorStop(0.45, midRgba);
    g.addColorStop(0.76, edgeRgba);
    g.addColorStop(1, "rgba(255, 168, 206, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createChimeRingTexture(): CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const c = size / 2;
    const g = ctx.createRadialGradient(c, c, size * 0.24, c, c, size * 0.5);
    g.addColorStop(0, "rgba(255, 182, 212, 0)");
    g.addColorStop(0.55, "rgba(255, 152, 194, 0.26)");
    g.addColorStop(0.75, "rgba(255, 204, 146, 0.82)");
    g.addColorStop(0.87, "rgba(242, 114, 166, 0.42)");
    g.addColorStop(1, "rgba(242, 114, 166, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createTanzakuTexture(): CanvasTexture {
  const w = 64;
  const h = 160;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    // Warm cherry-blush Japanese washi paper gradient (crisp on both light and dark backgrounds)
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, "#ffeaf2");
    bg.addColorStop(0.68, "#ffd4e5");
    bg.addColorStop(1, "#ffbad6");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Rich sakura-rose & gold trim
    ctx.fillStyle = "#d93e7a";
    ctx.fillRect(0, 0, w, 12);
    ctx.fillStyle = "#f2be5c";
    ctx.fillRect(0, 12, w, 5);
    ctx.fillRect(0, h - 9, w, 5);

    // Painted sakura blossom watermark + poetic vertical ink-plum brushstrokes
    ctx.fillStyle = "rgba(217, 62, 122, 0.36)";
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI * 2) / 5 - Math.PI / 2;
      ctx.beginPath();
      ctx.ellipse(w * 0.5 + Math.cos(a) * 11, h * 0.69 + Math.sin(a) * 11, 7.2, 4.6, a, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "rgba(235, 168, 46, 0.78)";
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.69, 3.4, 0, Math.PI * 2);
    ctx.fill();

    // Minimal decorative vertical brush strokes (representing spring haiku calligraphy)
    ctx.strokeStyle = "rgba(104, 30, 62, 0.74)";
    ctx.lineWidth = 3.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(w * 0.52, 30);
    ctx.quadraticCurveTo(w * 0.44, 46, w * 0.54, 60);
    ctx.moveTo(w * 0.42, 42);
    ctx.lineTo(w * 0.62, 40);
    ctx.moveTo(w * 0.48, 72);
    ctx.quadraticCurveTo(w * 0.58, 86, w * 0.46, 98);
    ctx.stroke();
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Build a gently cupped, notched 3D sakura petal shape. */
function createSakuraPetalShape(): Shape {
  const s = new Shape();
  s.moveTo(0, 0);
  s.bezierCurveTo(-0.076, 0.072, -0.148, 0.205, -0.096, 0.312);
  s.quadraticCurveTo(-0.045, 0.358, 0, 0.274);
  s.quadraticCurveTo(0.045, 0.358, 0.096, 0.312);
  s.bezierCurveTo(0.148, 0.205, 0.076, 0.072, 0, 0);
  return s;
}

/** Build a single merged 5-petal sakura blossom outline for instanced surface blooms on the crystal. */
function createFivePetalBlossomShape(): Shape {
  const s = new Shape();
  const petals = 5;
  const rInner = 0.036;
  const rOuter = 0.132;
  const rNotch = 0.104;
  for (let i = 0; i < petals; i++) {
    const a0 = (i * Math.PI * 2) / petals - Math.PI / 2;
    const aLeft = a0 - 0.52;
    const aRight = a0 + 0.52;
    const aTipL = a0 - 0.18;
    const aTipR = a0 + 0.18;

    const sx = Math.cos(aLeft) * rInner;
    const sy = Math.sin(aLeft) * rInner;
    if (i === 0) s.moveTo(sx, sy);
    else s.lineTo(sx, sy);

    s.quadraticCurveTo(
      Math.cos(aLeft - 0.06) * (rOuter * 0.92),
      Math.sin(aLeft - 0.06) * (rOuter * 0.92),
      Math.cos(aTipL) * rOuter,
      Math.sin(aTipL) * rOuter,
    );
    s.lineTo(Math.cos(a0) * rNotch, Math.sin(a0) * rNotch);
    s.lineTo(Math.cos(aTipR) * rOuter, Math.sin(aTipR) * rOuter);
    s.quadraticCurveTo(
      Math.cos(aRight + 0.06) * (rOuter * 0.92),
      Math.sin(aRight + 0.06) * (rOuter * 0.92),
      Math.cos(aRight) * rInner,
      Math.sin(aRight) * rInner,
    );
  }
  s.closePath();
  return s;
}

function createSakuraPlugin(host: MascotHost, initiallyActive: boolean): MascotThemePlugin {
  const disposables: Array<{ dispose(): void }> = [];
  const sound = createSakuraMascotSound(initiallyActive);

  const baseCoreColor = new Color(SPEC.coreColor);
  const baseCoreEmissive = new Color(SPEC.coreEmissive);
  const fubukiCoreColor = new Color(0xffb8cf);
  const fubukiCoreEmissive = new Color(0xff8e6b);
  const baseLightColor = new Color(0xff9ec4);
  const goldenLightColor = new Color(0xffd28a);

  // Materials
  const barkMat = new MeshStandardMaterial({
    color: new Color(0x52313b),
    emissive: new Color(0x210d14),
    emissiveIntensity: 0.18,
    roughness: 0.68,
    metalness: 0.05,
  });
  const branchPetalMat = new MeshPhysicalMaterial({
    color: new Color(0xffbdd5),
    emissive: new Color(0xc73d72),
    emissiveIntensity: 0.18,
    roughness: 0.16,
    metalness: 0.02,
    clearcoat: 0.95,
    clearcoatRoughness: 0.06,
    iridescence: 0.4,
    iridescenceIOR: 1.35,
    iridescenceThicknessRange: [160, 440],
    envMapIntensity: 1.38,
  });
  const budPetalMat = new MeshPhysicalMaterial({
    color: new Color(0xf58db8),
    emissive: new Color(0xb52b63),
    emissiveIntensity: 0.22,
    roughness: 0.18,
    metalness: 0.02,
    clearcoat: 0.92,
    clearcoatRoughness: 0.07,
    envMapIntensity: 1.35,
  });
  const centerMat = new MeshPhysicalMaterial({
    color: new Color(0xd93870),
    emissive: new Color(0x9c1c4b),
    emissiveIntensity: 0.36,
    roughness: 0.22,
    metalness: 0.04,
    clearcoat: 0.9,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.4,
  });
  const stamenMat = new MeshStandardMaterial({
    color: new Color(0xffd966),
    emissive: new Color(0xe09822),
    emissiveIntensity: 0.58,
    roughness: 0.2,
    metalness: 0.16,
  });
  const leafMat = new MeshPhysicalMaterial({
    color: new Color(0x61c978),
    emissive: new Color(0x226632),
    emissiveIntensity: 0.22,
    roughness: 0.2,
    metalness: 0.04,
    clearcoat: 0.9,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.38,
  });
  // `transparent: true, opacity: 1, depthWrite: true` keeps exterior wind petals out of Three.js's
  // opaque transmission pass so they never cast refracted ghost silhouettes inside the crystal body.
  const windPetalMat = new MeshPhysicalMaterial({
    color: new Color(0xffffff),
    emissive: new Color(0xd14c80),
    emissiveIntensity: 0.18,
    roughness: 0.18,
    metalness: 0.02,
    clearcoat: 0.88,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.35,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const surfaceBloomMat = new MeshPhysicalMaterial({
    color: new Color(0xffffff),
    emissive: new Color(0xd6487e),
    emissiveIntensity: 0.24,
    roughness: 0.16,
    metalness: 0.03,
    clearcoat: 0.96,
    clearcoatRoughness: 0.05,
    iridescence: 0.32,
    iridescenceIOR: 1.36,
    envMapIntensity: 1.4,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const surfaceCenterMat = new MeshStandardMaterial({
    color: new Color(0xffdf78),
    emissive: new Color(0xe89e26),
    emissiveIntensity: 0.65,
    roughness: 0.18,
    metalness: 0.18,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const blushMaterial = new MeshBasicMaterial({
    color: new Color(0xe85a8c),
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });
  const eyeSparkleMat = new MeshBasicMaterial({
    color: new Color(0xfff0c2),
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });

  // Furin (glass wind chime) materials
  const furinBrassMat = new MeshStandardMaterial({
    color: new Color(0xf5cf7a),
    emissive: new Color(0xc78926),
    emissiveIntensity: 0.34,
    roughness: 0.22,
    metalness: 0.84,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const furinGlassMat = new MeshPhysicalMaterial({
    color: new Color(0xffa6c9),
    emissive: new Color(0xd94882),
    emissiveIntensity: 0.28,
    roughness: 0.08,
    metalness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    iridescence: 0.72,
    iridescenceIOR: 1.38,
    envMapIntensity: 1.8,
    transparent: true,
    opacity: 0.86,
    side: DoubleSide,
    depthWrite: false,
  });
  const furinRimMat = new MeshStandardMaterial({
    color: new Color(0xe84888),
    emissive: new Color(0xc22b68),
    emissiveIntensity: 0.42,
    roughness: 0.2,
    metalness: 0.22,
    transparent: true,
    opacity: 0.96,
    depthWrite: true,
  });
  const cordMat = new MeshStandardMaterial({
    color: new Color(0xd93e7a),
    roughness: 0.5,
    metalness: 0.06,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const tanzakuTex = createTanzakuTexture();
  const tanzakuMat = new MeshStandardMaterial({
    map: tanzakuTex,
    roughness: 0.58,
    metalness: 0.04,
    side: DoubleSide,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const pollenMat = new MeshBasicMaterial({
    color: new Color(0xffd670),
    transparent: true,
    opacity: 0.94,
    depthWrite: false,
  });
  const invisibleHitMat = new MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });

  disposables.push(
    barkMat,
    branchPetalMat,
    budPetalMat,
    centerMat,
    stamenMat,
    leafMat,
    windPetalMat,
    surfaceBloomMat,
    surfaceCenterMat,
    blushMaterial,
    eyeSparkleMat,
    furinBrassMat,
    furinGlassMat,
    furinRimMat,
    cordMat,
    tanzakuTex,
    tanzakuMat,
    pollenMat,
    invisibleHitMat,
  );

  // Shared geometries
  const petalShape = createSakuraPetalShape();
  const branchPetalGeo = new ExtrudeGeometry(petalShape, {
    depth: 0.022,
    bevelEnabled: true,
    bevelThickness: 0.017,
    bevelSize: 0.013,
    bevelSegments: 4,
    curveSegments: 16,
  });
  branchPetalGeo.translate(0, 0.016, -0.011);

  const windPetalGeo = new ExtrudeGeometry(petalShape, {
    depth: 0.01,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.007,
    bevelSegments: 3,
    curveSegments: 12,
  });
  windPetalGeo.center();
  windPetalGeo.scale(0.62, 0.62, 0.66);
  // Subtle organic cup curve so petals catch studio highlights as they tumble
  const wpPos = windPetalGeo.attributes.position;
  if (wpPos) {
    for (let i = 0; i < wpPos.count; i++) {
      const px = wpPos.getX(i);
      const py = wpPos.getY(i);
      const pz = wpPos.getZ(i);
      wpPos.setZ(i, pz + (px * px * 1.45 - py * py * 0.55));
    }
    windPetalGeo.computeVertexNormals();
  }

  const fivePetalShape = createFivePetalBlossomShape();
  const surfaceBloomGeo = new ExtrudeGeometry(fivePetalShape, {
    depth: 0.016,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.009,
    bevelSegments: 3,
    curveSegments: 12,
  });
  surfaceBloomGeo.translate(0, 0, -0.004);

  const surfaceCenterGeo = new SphereGeometry(0.036, 12, 10);
  const centerGeo = new SphereGeometry(0.068, 16, 12);
  const stamenGeo = new SphereGeometry(0.021, 10, 8);

  const leafShape = new Shape();
  leafShape.moveTo(0, 0);
  leafShape.bezierCurveTo(-0.082, 0.088, -0.092, 0.23, 0, 0.34);
  leafShape.bezierCurveTo(0.092, 0.23, 0.082, 0.088, 0, 0);
  const leafGeo = new ExtrudeGeometry(leafShape, {
    depth: 0.015,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.009,
    bevelSegments: 3,
    curveSegments: 14,
  });
  leafGeo.translate(0, 0.036, -0.0075);

  const pollenGeo = new SphereGeometry(0.024, 8, 6);
  const blushGeo = new SphereGeometry(0.105, 18, 14);
  const eyeSparkleGeo = new SphereGeometry(0.024, 10, 8);

  disposables.push(
    branchPetalGeo,
    windPetalGeo,
    surfaceBloomGeo,
    surfaceCenterGeo,
    centerGeo,
    stamenGeo,
    leafGeo,
    pollenGeo,
    blushGeo,
    eyeSparkleGeo,
  );

  // ============================================================================
  // 1. SCULPTURAL SAKURA BOUGH (top-left crown with 5 articulated blossoms/buds)
  // ============================================================================
  const boughAnchor = new Group();
  const boughPivot = new Group();
  boughAnchor.add(boughPivot);

  const boughBaseX = -0.82;
  const boughBaseY = PAD_Y + 0.72;
  const boughBaseZ = superellipsoidZ(boughBaseX, 0.72) + 0.14;
  boughAnchor.position.set(boughBaseX, boughBaseY, boughBaseZ);
  boughAnchor.rotation.set(-0.1, -0.22, 0.14);
  boughAnchor.visible = initiallyActive;
  host.spinPivot.add(boughAnchor);

  // Main gnarled cherry-bark twig + graceful upper fork
  const mainTwigCurve = new CatmullRomCurve3([
    new Vector3(-0.34, -0.26, -0.09),
    new Vector3(-0.18, -0.1, -0.03),
    new Vector3(-0.02, 0.04, 0.02),
    new Vector3(0.18, 0.14, 0.02),
    new Vector3(0.36, 0.18, -0.04),
  ]);
  const mainTwigGeo = new TubeGeometry(mainTwigCurve, 28, 0.032, 10, false);
  const mainTwigMesh = new Mesh(mainTwigGeo, barkMat);
  boughPivot.add(mainTwigMesh);

  const sideForkCurve = new CatmullRomCurve3([
    new Vector3(-0.12, -0.04, -0.02),
    new Vector3(-0.22, 0.14, 0.02),
    new Vector3(-0.28, 0.28, -0.02),
  ]);
  const sideForkGeo = new TubeGeometry(sideForkCurve, 18, 0.022, 8, false);
  const sideForkMesh = new Mesh(sideForkGeo, barkMat);
  boughPivot.add(sideForkMesh);
  disposables.push(mainTwigGeo, sideForkGeo);

  // 3 fresh spring cherry leaves tucked behind the blossoms
  const leafSpecs: ReadonlyArray<{ pos: [number, number, number]; rot: [number, number, number]; scale: number }> = [
    { pos: [-0.08, -0.04, -0.04], rot: [0.22, -0.18, 2.55], scale: 0.96 },
    { pos: [0.06, 0.08, -0.04], rot: [0.18, 0.14, -0.68], scale: 0.78 },
    { pos: [-0.22, 0.14, -0.04], rot: [0.24, -0.24, 1.38], scale: 0.74 },
  ];
  for (const ls of leafSpecs) {
    const leaf = new Mesh(leafGeo, leafMat);
    leaf.position.set(ls.pos[0], ls.pos[1], ls.pos[2]);
    leaf.rotation.set(ls.rot[0], ls.rot[1], ls.rot[2]);
    leaf.scale.setScalar(ls.scale);
    boughPivot.add(leaf);
  }

  // 5 articulated Sakura blossoms along the branch (index 0 = permanent hero flower, 1..4 = unfolding buds)
  const budConfigs: ReadonlyArray<{
    pos: [number, number, number];
    rot: [number, number, number];
    scale: number;
    phase: number;
    isBudMat: boolean;
  }> = [
    { pos: [0.0, 0.03, 0.06], rot: [-0.08, -0.1, 0.18], scale: 0.84, phase: 0.0, isBudMat: false },
    { pos: [0.22, 0.14, 0.04], rot: [-0.14, 0.26, -0.28], scale: 0.56, phase: 1.1, isBudMat: true },
    { pos: [-0.25, 0.22, 0.02], rot: [-0.12, -0.34, 0.45], scale: 0.54, phase: 2.3, isBudMat: true },
    { pos: [-0.24, -0.16, -0.01], rot: [0.18, -0.4, 0.62], scale: 0.52, phase: 3.5, isBudMat: true },
    { pos: [0.36, 0.18, -0.01], rot: [-0.16, 0.42, -0.45], scale: 0.48, phase: 4.7, isBudMat: true },
  ];

  const branchBlossoms: BranchBlossomRig[] = [];
  for (let i = 0; i < budConfigs.length; i++) {
    const cfg = budConfigs[i]!;
    const flowerGroup = new Group();
    flowerGroup.position.set(cfg.pos[0], cfg.pos[1], cfg.pos[2]);
    flowerGroup.rotation.set(cfg.rot[0], cfg.rot[1], cfg.rot[2]);

    const petalPivots: Group[] = [];
    const pMat = cfg.isBudMat ? budPetalMat : branchPetalMat;
    for (let p = 0; p < 5; p++) {
      const holder = new Group();
      holder.rotation.z = (p * Math.PI * 2) / 5 + 0.16;
      const hinge = new Group();
      const pMesh = new Mesh(branchPetalGeo, pMat);
      hinge.add(pMesh);
      holder.add(hinge);
      flowerGroup.add(holder);
      petalPivots.push(hinge);
    }

    const center = new Mesh(centerGeo, centerMat);
    center.scale.set(1, 1, 0.52);
    center.position.z = 0.026;
    flowerGroup.add(center);

    const stamenGroup = new Group();
    for (let s = 0; s < 5; s++) {
      const a = (s * Math.PI * 2) / 5 + 0.48;
      const tip = new Mesh(stamenGeo, stamenMat);
      tip.position.set(Math.cos(a) * 0.078, Math.sin(a) * 0.078, 0.062);
      stamenGroup.add(tip);
    }
    flowerGroup.add(stamenGroup);
    boughPivot.add(flowerGroup);

    const initOpen = i === 0 ? 1 : 0.14;
    branchBlossoms.push({
      group: flowerGroup,
      petalPivots,
      stamenGroup,
      openSpring: { value: initOpen, velocity: 0, target: initOpen },
      baseScale: cfg.scale,
      basePos: new Vector3(cfg.pos[0], cfg.pos[1], cfg.pos[2]),
      baseRot: cfg.rot,
      phaseOffset: cfg.phase,
    });
  }

  // Raycast hit proxy for direct clicks on the sakura branch
  const branchHitGeo = new SphereGeometry(0.46, 12, 10);
  const branchHitMesh = new Mesh(branchHitGeo, invisibleHitMat);
  branchHitMesh.position.set(0.02, 0.04, 0.04);
  boughPivot.add(branchHitMesh);
  disposables.push(branchHitGeo);

  // ============================================================================
  // 2. LEVITATING JAPANESE GLASS FURIN (WIND CHIME — top-right corner)
  // ============================================================================
  const furinBasePos = new Vector3(1.22, 0.58, 0.26);
  const furinAnchor = new Group();
  furinAnchor.position.copy(furinBasePos);
  let isCompact = host.isCompact();
  let lastSurroundings = isCompact ? 0 : 1;
  const showInitialExterior = initiallyActive && !isCompact;
  furinAnchor.visible = showInitialExterior;
  host.mascotRoot.add(furinAnchor);

  // Top gilded ring
  const furinRingGeo = new TorusGeometry(0.042, 0.011, 10, 20);
  const furinRing = new Mesh(furinRingGeo, furinBrassMat);
  furinRing.rotation.y = 0.35;
  furinAnchor.add(furinRing);

  // Main swinging bell pivot
  const furinBellPivot = new Group();
  furinBellPivot.position.set(0, -0.03, 0);
  furinAnchor.add(furinBellPivot);

  const topCordGeo = new CylinderGeometry(0.007, 0.007, 0.1, 8);
  const topCord = new Mesh(topCordGeo, cordMat);
  topCord.position.y = -0.05;
  furinBellPivot.add(topCord);

  // Blown-glass bulbous Furin dome via LatheGeometry
  const domePts = [
    new Vector2(0.004, 0.0),
    new Vector2(0.068, -0.01),
    new Vector2(0.145, -0.045),
    new Vector2(0.195, -0.115),
    new Vector2(0.205, -0.195),
    new Vector2(0.184, -0.268),
    new Vector2(0.158, -0.302),
  ];
  const furinDomeGeo = new LatheGeometry(domePts, 28);
  const furinDome = new Mesh(furinDomeGeo, furinGlassMat);
  furinDome.position.y = -0.095;
  furinBellPivot.add(furinDome);

  // Painted sakura-pink rim band around the bell's open lip
  const furinRimGeo = new TorusGeometry(0.159, 0.012, 10, 28);
  const furinRim = new Mesh(furinRimGeo, furinRimMat);
  furinRim.rotation.x = Math.PI / 2;
  furinRim.position.y = -0.395;
  furinBellPivot.add(furinRim);

  // Tiny decorative 5-petal blossom emblem on the front of the glass bell
  const furinCrest = new Mesh(surfaceBloomGeo, branchPetalMat);
  furinCrest.position.set(-0.02, -0.255, 0.202);
  furinCrest.scale.setScalar(0.42);
  furinBellPivot.add(furinCrest);

  // Inner brass clapper pendulum
  const clapperPivot = new Group();
  clapperPivot.position.set(0, -0.13, 0);
  furinBellPivot.add(clapperPivot);

  const innerCordGeo = new CylinderGeometry(0.0055, 0.0055, 0.29, 8);
  const innerCord = new Mesh(innerCordGeo, cordMat);
  innerCord.position.y = -0.145;
  clapperPivot.add(innerCord);

  const clapperBeadGeo = new SphereGeometry(0.036, 14, 12);
  const clapperBead = new Mesh(clapperBeadGeo, furinBrassMat);
  clapperBead.position.y = -0.255;
  clapperPivot.add(clapperBead);

  // Fluttering Tanzaku washi paper strip suspended below the clapper
  const tanzakuPivot = new Group();
  tanzakuPivot.position.set(0, -0.31, 0);
  clapperPivot.add(tanzakuPivot);

  const tanzakuGeo = new PlaneGeometry(0.145, 0.36, 1, 6);
  // Subtle organic curve along the paper strip
  const tPos = tanzakuGeo.attributes.position;
  if (tPos) {
    for (let i = 0; i < tPos.count; i++) {
      const py = tPos.getY(i);
      const u = (0.18 - py) / 0.36;
      tPos.setZ(i, Math.sin(u * Math.PI) * 0.018);
    }
    tanzakuGeo.computeVertexNormals();
  }
  const tanzakuMesh = new Mesh(tanzakuGeo, tanzakuMat);
  tanzakuMesh.position.y = -0.19;
  tanzakuPivot.add(tanzakuMesh);

  // Raycast hit proxy for direct clicks on the Furin bell & Tanzaku strip
  const furinHitGeo = new SphereGeometry(0.36, 12, 10);
  const furinHitMesh = new Mesh(furinHitGeo, invisibleHitMat);
  furinHitMesh.position.set(0, -0.34, 0);
  furinBellPivot.add(furinHitMesh);

  disposables.push(
    furinRingGeo,
    topCordGeo,
    furinDomeGeo,
    furinRimGeo,
    innerCordGeo,
    clapperBeadGeo,
    tanzakuGeo,
    furinHitGeo,
  );

  // ============================================================================
  // 3. ROSY CHEEK BLUSHES & MANKAI EYE SPARKLES (on `host.faceGroup`)
  // ============================================================================
  const leftBlush = new Mesh(blushGeo, blushMaterial);
  const rightBlush = new Mesh(blushGeo, blushMaterial);
  leftBlush.position.set(-host.eyeSpacing - 0.24, -0.16, -0.012);
  rightBlush.position.set(host.eyeSpacing + 0.24, -0.16, -0.012);
  leftBlush.scale.set(1.25, 0.62, 0.16);
  rightBlush.scale.set(1.25, 0.62, 0.16);
  leftBlush.visible = initiallyActive;
  rightBlush.visible = initiallyActive;
  host.faceGroup.add(leftBlush, rightBlush);

  const leftEyeSparkle = new Mesh(eyeSparkleGeo, eyeSparkleMat);
  const rightEyeSparkle = new Mesh(eyeSparkleGeo, eyeSparkleMat);
  leftEyeSparkle.position.set(-host.eyeSpacing - 0.15, host.eyeY + 0.15, 0.03);
  rightEyeSparkle.position.set(host.eyeSpacing + 0.15, host.eyeY + 0.15, 0.03);
  leftEyeSparkle.visible = false;
  rightEyeSparkle.visible = false;
  host.faceGroup.add(leftEyeSparkle, rightEyeSparkle);

  // ============================================================================
  // 4. SURFACE-BLOOMED 3D SAKURA FLOWERS ON THE CRYSTAL (`InstancedMesh`)
  // ============================================================================
  const surfaceBloomMesh = new InstancedMesh(surfaceBloomGeo, surfaceBloomMat, SAKURA_MAX_SURFACE_BLOOMS);
  surfaceBloomMesh.count = 0;
  surfaceBloomMesh.visible = false;
  surfaceBloomMesh.frustumCulled = false;
  host.spinPivot.add(surfaceBloomMesh);

  const surfaceCenterMesh = new InstancedMesh(surfaceCenterGeo, surfaceCenterMat, SAKURA_MAX_SURFACE_BLOOMS);
  surfaceCenterMesh.count = 0;
  surfaceCenterMesh.visible = false;
  surfaceCenterMesh.frustumCulled = false;
  host.spinPivot.add(surfaceCenterMesh);

  const surfaceBlooms: SurfaceBloom[] = [];
  let surfaceBloomSerial = 0;
  let idleAfterLeaveS = 0;
  let dissolveCursor = 0;
  let dissolveNextAt = 0;

  // ============================================================================
  // 5. 72-PETAL AERODYNAMIC 3D WIND SWARM (`InstancedMesh` in `host.mascotRoot`)
  // ============================================================================
  const windPetalMesh = new InstancedMesh(windPetalGeo, windPetalMat, SAKURA_MAX_WIND_PETALS);
  windPetalMesh.count = SAKURA_MAX_WIND_PETALS;
  windPetalMesh.visible = showInitialExterior;
  windPetalMesh.frustumCulled = false;
  host.mascotRoot.add(windPetalMesh);

  const windPetals: WindPetal[] = [];
  const tmpColor = new Color();
  for (let i = 0; i < SAKURA_MAX_WIND_PETALS; i++) {
    const isAmbient = i < SAKURA_AMBIENT_PETAL_COUNT;
    const home = isAmbient ? AMBIENT_PETAL_HOMES[i]! : null;
    const colorIdx = i % SAKURA_PETAL_PALETTE.length;
    windPetalMesh.setColorAt(i, tmpColor.setHex(SAKURA_PETAL_PALETTE[colorIdx]!));
    windPetals.push({
      active: isAmbient,
      ambientIndex: isAmbient ? i : -1,
      pos: home ? new Vector3(home[0], home[1], home[2]) : new Vector3(0, 0, 0),
      vel: new Vector3(0, 0, 0),
      rot: new Vector3(i * 0.7, i * 1.1, i * 0.4),
      angVel: new Vector3(0.8, 0.6, 0.9),
      age: 0,
      life: 1,
      baseScale: home ? home[8] : 0.9,
      colorIndex: colorIdx,
      seed: i * 1.73 + 0.5,
      vortexStrength: 0,
    });
  }
  if (windPetalMesh.instanceColor) windPetalMesh.instanceColor.needsUpdate = true;
  let dynamicPetalCursor = SAKURA_AMBIENT_PETAL_COUNT;

  // ============================================================================
  // 6. HANAMI BACKLIGHT AURA, EXPANDING CHIME HALOS & ROSE-GOLD POLLEN SPARKS
  // ============================================================================
  const auraTex = createSoftHaloTexture(
    "rgba(255, 176, 208, 0.72)",
    "rgba(247, 134, 182, 0.36)",
    "rgba(255, 198, 148, 0.14)",
  );
  const auraMat = new SpriteMaterial({
    map: auraTex,
    transparent: true,
    opacity: showInitialExterior ? 0.24 : 0,
    depthWrite: false,
  });
  const auraSprite = new Sprite(auraMat);
  auraSprite.position.set(0, PAD_Y, -0.56);
  auraSprite.scale.setScalar(2.3);
  auraSprite.visible = showInitialExterior;
  host.scene.add(auraSprite);

  const chimeRingTex = createChimeRingTexture();
  const chimeWaves: ChimeWave[] = [];
  for (let i = 0; i < MAX_CHIME_WAVES; i++) {
    const mat = new SpriteMaterial({
      map: chimeRingTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const sprite = new Sprite(mat);
    sprite.visible = false;
    host.mascotRoot.add(sprite);
    chimeWaves.push({
      active: false,
      sprite,
      mat,
      origin: new Vector3(),
      age: 0,
      duration: 0.9,
      maxScale: 1.6,
      delay: 0,
    });
  }
  let chimeWaveCursor = 0;

  const pollenGroup = new Group();
  pollenGroup.visible = showInitialExterior;
  host.mascotRoot.add(pollenGroup);
  const pollenSparks: PollenSpark[] = [];
  for (let i = 0; i < MAX_POLLEN_SPARKS; i++) {
    const mesh = new Mesh(pollenGeo, pollenMat);
    mesh.visible = false;
    pollenGroup.add(mesh);
    pollenSparks.push({
      active: false,
      mesh,
      pos: new Vector3(),
      vel: new Vector3(),
      age: 0,
      life: 0.7,
      baseScale: 1,
      seed: i * 2.17,
    });
  }
  let pollenCursor = 0;

  disposables.push(auraTex, auraMat, chimeRingTex);
  for (const cw of chimeWaves) disposables.push(cw.mat);

  // ============================================================================
  // 7. INTERACTION, PHYSICS & CURSOR-WIND STATE
  // ============================================================================
  let active = initiallyActive;
  let reducedMotionActive = false;

  const propsSpring: Spring1D = { value: initiallyActive ? 1 : 0, velocity: 0, target: initiallyActive ? 1 : 0 };
  const branchShakeX: Spring1D = { value: 0, velocity: 0, target: 0 };
  const branchShakeZ: Spring1D = { value: 0, velocity: 0, target: 0 };
  const furinSwingX: Spring1D = { value: 0, velocity: 0, target: 0 };
  const furinSwingZ: Spring1D = { value: 0, velocity: 0, target: 0 };
  const clapperSwingZ: Spring1D = { value: 0, velocity: 0, target: 0 };
  const tanzakuSwingZ: Spring1D = { value: 0, velocity: 0, target: 0 };
  const tanzakuTwist: Spring1D = { value: 0, velocity: 0, target: 0 };
  const breezeGustSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const chimeGlowSpring: Spring1D = { value: 0, velocity: 0, target: 0 };

  let comboLevel = 0;
  let lastComboClickMs = 0;
  let bloomStage = 0; // 0..4 controls branch buds 1..4
  let fubukiRemainingS = 0;
  let fubukiSpawnAccum = 0;
  let swirlEnergy = 0;
  let spinShedAccum = 0;
  let presetBloomIdx = 0;

  // Real-time cursor wind tracking (world XY at z=0)
  let cursorWorldX = 0;
  let cursorWorldY = 0;
  let prevCursorWorldX = 0;
  let prevCursorWorldY = 0;
  let cursorVelX = 0;
  let cursorVelY = 0;
  let hasCursorPos = false;
  let cursorActiveTime = 0;
  let lastBranchBrushMs = 0;
  let lastFurinBrushMs = 0;

  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const tmpMat = new Matrix4();
  const tmpPos = new Vector3();
  const tmpScale = new Vector3();
  const tmpQuat = new Quaternion();
  const tmpEulerQuat = new Quaternion();
  const tmpAxisZ = new Vector3(0, 0, 1);
  const tmpUp = new Vector3(0, 0, 1);
  const tmpWorld = new Vector3();
  const tmpNormal = new Vector3();

  function clientToWorldXY(clientX: number, clientY: number): { x: number; y: number } | null {
    const rect = host.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
    // Project onto z = 0 plane via perspective camera geometry
    const halfH = Math.tan(((host.camera.fov / 2) * Math.PI) / 180) * host.camera.position.z;
    const halfW = halfH * host.camera.aspect;
    return {
      x: nx * halfW,
      y: ny * halfH + host.camera.position.y * 0.5,
    };
  }

  const onWindowPointerMove = (e: PointerEvent) => {
    if (!active || isCompact || reducedMotionActive) return;
    const rect = host.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    // Quick proximity guard so pointer moves far down the page do zero work
    const margin = 48;
    if (
      e.clientX < rect.left - margin ||
      e.clientX > rect.right + margin ||
      e.clientY < rect.top - margin ||
      e.clientY > rect.bottom + margin
    ) {
      hasCursorPos = false;
      return;
    }
    const world = clientToWorldXY(e.clientX, e.clientY);
    if (!world) return;
    const now = performance.now();
    if (hasCursorPos) {
      const dtMove = Math.max(0.008, Math.min(0.06, (now - cursorActiveTime) * 0.001));
      const vx = (world.x - prevCursorWorldX) / dtMove;
      const vy = (world.y - prevCursorWorldY) / dtMove;
      // Exponential smoothing for silky wind feel
      cursorVelX = cursorVelX * 0.45 + Math.max(-10, Math.min(10, vx)) * 0.55;
      cursorVelY = cursorVelY * 0.45 + Math.max(-10, Math.min(10, vy)) * 0.55;
    } else {
      cursorVelX = 0;
      cursorVelY = 0;
    }
    prevCursorWorldX = world.x;
    prevCursorWorldY = world.y;
    cursorWorldX = world.x;
    cursorWorldY = world.y;
    hasCursorPos = true;
    cursorActiveTime = now;

    // Gentle tactile brush reactions when sweeping near the Furin or Sakura branch!
    const speed = Math.hypot(cursorVelX, cursorVelY);
    if (speed > 1.2) {
      // Check Furin proximity
      const dfx = world.x - furinBasePos.x;
      const dfy = world.y - (furinBasePos.y - 0.34);
      if (Math.hypot(dfx, dfy) < 0.52) {
        furinSwingZ.velocity += Math.max(-3.6, Math.min(3.6, cursorVelX * 0.42));
        tanzakuSwingZ.velocity += Math.max(-5.2, Math.min(5.2, cursorVelX * 0.65));
        tanzakuTwist.velocity += Math.max(-4.5, Math.min(4.5, cursorVelX * 0.7));
        if (speed > 3.6 && now - lastFurinBrushMs > 460) {
          lastFurinBrushMs = now;
          chimeGlowSpring.velocity += 2.6;
          spawnChimeWave(furinBasePos.x, furinBasePos.y - 0.28, furinBasePos.z, 1.15, 0.72, 0);
        }
      }
      // Check Sakura branch proximity
      const dbx = world.x - boughBaseX;
      const dby = world.y - boughBaseY;
      if (Math.hypot(dbx, dby) < 0.55) {
        branchShakeZ.velocity += Math.max(-3.2, Math.min(3.2, cursorVelX * 0.36));
        branchShakeX.velocity += Math.max(-2.4, Math.min(2.4, -cursorVelY * 0.25));
        if (speed > 3.2 && now - lastBranchBrushMs > 340) {
          lastBranchBrushMs = now;
          spawnDynamicPetal(
            boughBaseX + (Math.random() - 0.5) * 0.35,
            boughBaseY + (Math.random() - 0.5) * 0.24,
            boughBaseZ + 0.08,
            cursorVelX * 0.26 + (Math.random() - 0.5) * 0.4,
            cursorVelY * 0.22 - 0.25,
            (Math.random() - 0.5) * 0.4,
            2.4 + Math.random() * 1.1,
            0.85 + Math.random() * 0.26,
            0.25,
          );
        }
      }
    }
  };
  window.addEventListener("pointermove", onWindowPointerMove, { passive: true });

  // ============================================================================
  // 8. SPAWNERS & HELPERS
  // ============================================================================
  function spawnDynamicPetal(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    scale: number,
    vortexStrength = 0.2,
    preferGold = false,
  ) {
    const span = SAKURA_MAX_WIND_PETALS - SAKURA_AMBIENT_PETAL_COUNT;
    const idx = SAKURA_AMBIENT_PETAL_COUNT + ((dynamicPetalCursor - SAKURA_AMBIENT_PETAL_COUNT) % span);
    dynamicPetalCursor++;
    const p = windPetals[idx]!;
    p.active = true;
    p.pos.set(x, y, z);
    p.vel.set(vx, vy, vz);
    p.rot.set(Math.random() * Math.PI * 2, Math.random() * Math.PI * 2, Math.random() * Math.PI * 2);
    p.angVel.set((Math.random() - 0.5) * 5.2, (Math.random() - 0.5) * 4.8, (Math.random() - 0.5) * 5.6);
    p.age = 0;
    p.life = life;
    p.baseScale = scale;
    p.vortexStrength = vortexStrength;
    const colorIdx = preferGold ? 3 : Math.floor(Math.random() * (preferGold ? 4 : 3));
    p.colorIndex = colorIdx;
    windPetalMesh.setColorAt(idx, tmpColor.setHex(SAKURA_PETAL_PALETTE[colorIdx]!));
    if (windPetalMesh.instanceColor) windPetalMesh.instanceColor.needsUpdate = true;
  }

  function spawnPollenSpark(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life = 0.72,
    scale = 1.0,
  ) {
    const s = pollenSparks[pollenCursor % MAX_POLLEN_SPARKS]!;
    pollenCursor++;
    s.active = true;
    s.pos.set(x, y, z);
    s.vel.set(vx, vy, vz);
    s.age = 0;
    s.life = life;
    s.baseScale = scale;
    s.mesh.visible = true;
    s.mesh.position.copy(s.pos);
    s.mesh.scale.setScalar(0.01);
  }

  function spawnChimeWave(x: number, y: number, z: number, maxScale: number, duration: number, delay: number) {
    const w = chimeWaves[chimeWaveCursor % MAX_CHIME_WAVES]!;
    chimeWaveCursor++;
    w.active = true;
    w.origin.set(x, y, z);
    w.age = 0;
    w.duration = duration;
    w.maxScale = maxScale;
    w.delay = delay;
    w.sprite.visible = false;
  }

  function addSurfaceBloom(localX: number, localY: number) {
    const clamped = clampSurfaceBloomPoint(localX, localY);
    const n = superellipsoidNormal(clamped.x, clamped.yLocal, clamped.z);
    const pos = new Vector3(
      clamped.x + n.x * 0.014,
      clamped.yLocal + PAD_Y + n.y * 0.014,
      clamped.z + n.z * 0.014,
    );
    const roll = Math.random() * Math.PI * 2;
    const orientQuat = new Quaternion().setFromUnitVectors(tmpUp, n);
    const rollQuat = new Quaternion().setFromAxisAngle(tmpAxisZ, roll);
    orientQuat.multiply(rollQuat);

    if (surfaceBlooms.length >= SAKURA_MAX_SURFACE_BLOOMS) {
      // Shed the oldest bloom into a pair of live drifting petals!
      const oldest = surfaceBlooms.shift()!;
      shedBloomToPetals(oldest, 1.0);
    }

    const colorHex = SAKURA_BLOOM_PALETTE[surfaceBloomSerial % SAKURA_BLOOM_PALETTE.length]!;
    surfaceBlooms.push({
      pos,
      quat: orientQuat,
      age: 0,
      baseScale: 0.72 + Math.random() * 0.28,
      roll,
      colorHex,
      shimmerAmp: 0,
      shimmerPhase: Math.random() * Math.PI * 2,
      dissolving: false,
      dissolveAge: 0,
      order: surfaceBloomSerial++,
    });

    // Refresh instance colors
    for (let i = 0; i < surfaceBlooms.length; i++) {
      surfaceBloomMesh.setColorAt(i, tmpColor.setHex(surfaceBlooms[i]!.colorHex));
    }
    if (surfaceBloomMesh.instanceColor) surfaceBloomMesh.instanceColor.needsUpdate = true;

    // Emit petal puff + pollen sparkles from the newly bloomed flower in mascotRoot space
    host.spinPivot.updateWorldMatrix(true, false);
    tmpWorld.copy(pos).applyMatrix4(host.spinPivot.matrixWorld);
    host.mascotRoot.worldToLocal(tmpWorld);

    for (let k = 0; k < 5; k++) {
      const a = (k * Math.PI * 2) / 5 + Math.random() * 0.5;
      const spd = 0.65 + Math.random() * 0.75;
      spawnDynamicPetal(
        tmpWorld.x + Math.cos(a) * 0.08,
        tmpWorld.y + Math.sin(a) * 0.08,
        tmpWorld.z + 0.08,
        Math.cos(a) * spd,
        Math.sin(a) * spd + 0.32,
        0.22 + Math.random() * 0.35,
        2.3 + Math.random() * 1.1,
        0.74 + Math.random() * 0.24,
        0.25,
        k === 0 && comboLevel >= 3,
      );
    }
    for (let k = 0; k < 4; k++) {
      const a = Math.random() * Math.PI * 2;
      spawnPollenSpark(
        tmpWorld.x,
        tmpWorld.y,
        tmpWorld.z + 0.1,
        Math.cos(a) * (0.45 + Math.random() * 0.5),
        Math.sin(a) * (0.45 + Math.random() * 0.5) + 0.35,
        0.15 + Math.random() * 0.25,
        0.65 + Math.random() * 0.3,
        0.85 + Math.random() * 0.45,
      );
    }
  }

  function shedBloomToPetals(bloom: SurfaceBloom, speedBoost: number) {
    host.spinPivot.updateWorldMatrix(true, false);
    tmpWorld.copy(bloom.pos).applyMatrix4(host.spinPivot.matrixWorld);
    host.mascotRoot.worldToLocal(tmpWorld);
    for (let k = 0; k < 2; k++) {
      const a = Math.random() * Math.PI * 2;
      spawnDynamicPetal(
        tmpWorld.x,
        tmpWorld.y,
        tmpWorld.z + 0.06,
        Math.cos(a) * (0.65 + Math.random() * 0.55) * speedBoost + (Math.random() - 0.35) * 0.4,
        (0.25 + Math.random() * 0.55) * speedBoost,
        (Math.random() - 0.4) * 0.45,
        2.4 + Math.random() * 1.0,
        0.8 + Math.random() * 0.26,
        0.48,
      );
    }
  }

  function showerBranchPetals(count: number, energy = 1.0) {
    boughPivot.updateWorldMatrix(true, false);
    for (let i = 0; i < count; i++) {
      const bud = branchBlossoms[i % branchBlossoms.length]!;
      tmpWorld.copy(bud.basePos).applyMatrix4(boughPivot.matrixWorld);
      host.mascotRoot.worldToLocal(tmpWorld);
      const a = -0.35 + (Math.random() - 0.5) * 1.8;
      spawnDynamicPetal(
        tmpWorld.x + (Math.random() - 0.5) * 0.16,
        tmpWorld.y + (Math.random() - 0.5) * 0.14,
        tmpWorld.z + 0.06,
        (Math.cos(a) * 0.95 + 0.35) * energy,
        (Math.sin(a) * 0.65 + 0.28) * energy,
        (Math.random() - 0.4) * 0.5,
        2.6 + Math.random() * 1.3,
        0.84 + Math.random() * 0.3,
        0.35,
        i % 5 === 0,
      );
    }
  }

  function ringFurinChime(strength: number, tripleWave: boolean) {
    const dir = Math.random() > 0.5 ? 1 : -1;
    furinSwingZ.velocity += dir * 6.8 * strength;
    furinSwingX.velocity += (Math.random() - 0.5) * 2.8 * strength;
    clapperSwingZ.velocity -= dir * 9.5 * strength;
    tanzakuSwingZ.velocity += dir * 9.2 * strength;
    tanzakuTwist.velocity += dir * 8.4 * strength;
    chimeGlowSpring.value = Math.max(chimeGlowSpring.value, 0.85 * strength);
    chimeGlowSpring.velocity = 3.2 * strength;

    const wx = furinBasePos.x;
    const wy = furinBasePos.y - 0.28;
    const wz = furinBasePos.z;
    spawnChimeWave(wx, wy, wz, 1.55 * strength, 0.86, 0);
    if (tripleWave) {
      spawnChimeWave(wx, wy, wz, 2.05 * strength, 1.02, 0.16);
      spawnChimeWave(0, PAD_Y, -0.34, 2.75, 1.28, 0.08);
    }

    // Chime gust sweeps all airborne petals leftward with a graceful updraft
    for (let i = 0; i < windPetals.length; i++) {
      const p = windPetals[i]!;
      if (!p.active) continue;
      p.vel.x -= (0.85 + Math.random() * 0.8) * strength;
      p.vel.y += (0.35 + Math.random() * 0.55) * strength;
      p.angVel.z += (Math.random() - 0.5) * 4.0;
    }

    // Golden chime pollen sparks from the glass rim
    for (let k = 0; k < 6; k++) {
      const a = Math.random() * Math.PI * 2;
      spawnPollenSpark(
        wx + Math.cos(a) * 0.14,
        wy - 0.08,
        wz + Math.sin(a) * 0.1,
        Math.cos(a) * 0.75 - 0.35,
        0.2 + Math.random() * 0.65,
        Math.sin(a) * 0.35,
        0.75 + Math.random() * 0.3,
        0.95 + Math.random() * 0.4,
      );
    }

    // Shimmer every planted crystal bloom
    for (const b of surfaceBlooms) {
      b.shimmerAmp = Math.max(b.shimmerAmp, 0.24 * strength);
    }
  }

  function triggerSakuraFubuki() {
    fubukiRemainingS = SAKURA_FUBUKI_DURATION_S;
    fubukiSpawnAccum = 0;
    bloomStage = SAKURA_MANKAI_CLICKS - 1;
    breezeGustSpring.value = 1.45;
    breezeGustSpring.velocity = 3.2;
    branchShakeZ.velocity = 7.4;
    branchShakeX.velocity = -3.8;
    swirlEnergy = Math.max(swirlEnergy, 1.35);

    ringFurinChime(1.25, true);
    showerBranchPetals(16, 1.25);

    // Launch a celebratory spiraling Sakura Fubuki blizzard ring
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2;
      const rad = 0.95 + (i % 3) * 0.28;
      spawnDynamicPetal(
        Math.cos(a) * rad,
        (Math.random() - 0.5) * 1.4,
        Math.sin(a) * 0.52,
        -Math.sin(a) * 1.65,
        0.45 + Math.random() * 0.75,
        Math.cos(a) * 0.65,
        2.8 + Math.random() * 1.4,
        0.88 + Math.random() * 0.34,
        1.15,
        i % 4 === 0,
      );
    }
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      spawnPollenSpark(
        Math.cos(a) * 0.85,
        Math.sin(a) * 0.75,
        0.35,
        Math.cos(a) * 0.9,
        Math.sin(a) * 0.9 + 0.3,
        0.25,
        0.95 + Math.random() * 0.35,
        1.15,
      );
    }

    host.hopSpring.velocity = 5.0;
    host.squashSpring.value = 0.84;
    host.squashSpring.velocity = 6.8;
    host.spinVel.y = 12.6;
    host.spinVel.z = -1.4;
    host.setExpression("happy", 2400);
  }

  function raycastTarget(
    clientX?: number,
    clientY?: number,
  ): { kind: "furin" | "branch" | "pad" | "none"; padLocal?: Vector3 } {
    if (clientX === undefined || clientY === undefined) return { kind: "none" };
    const rect = host.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { kind: "none" };
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, host.camera);

    // Priority 1: Furin wind chime
    if (raycaster.intersectObject(furinHitMesh, false).length > 0) {
      return { kind: "furin" };
    }
    // Priority 2: Sakura branch
    if (raycaster.intersectObject(branchHitMesh, false).length > 0) {
      return { kind: "branch" };
    }
    // Priority 3: Crystal pad
    const padHits = raycaster.intersectObject(host.padMesh, false);
    const first = padHits[0];
    if (first) {
      return { kind: "pad", padLocal: host.spinPivot.worldToLocal(first.point.clone()) };
    }
    return { kind: "none" };
  }

  function applyBlush(smileWeight: number, squintWeight: number, sakScale: number, bloomBoost: number) {
    const show = sakScale > 0.02;
    leftBlush.visible = show;
    rightBlush.visible = show;
    blushMaterial.opacity = Math.min(0.66, (0.28 + smileWeight * 0.18 + squintWeight * 0.18 + bloomBoost * 0.14) * sakScale);
    const s = sakScale * (1 + (smileWeight + squintWeight) * 0.12 + bloomBoost * 0.1);
    leftBlush.scale.set(1.25 * s, 0.62 * s, 0.16 * s);
    rightBlush.scale.set(1.25 * s, 0.62 * s, 0.16 * s);
  }

  function applyBranchBudRig(rig: BranchBlossomRig, openness: number, sakScale: number, t: number, fubukiBoost: number) {
    const openClamped = Math.max(0.08, Math.min(1.25, openness));
    // Closed bud folds petals inward (+0.96 rad); full bloom fans petals outward (-0.24 rad)
    const petalTiltX = 0.96 - openClamped * 1.2;
    const petalScale = 0.56 + openClamped * 0.46;
    for (let p = 0; p < rig.petalPivots.length; p++) {
      const hinge = rig.petalPivots[p]!;
      hinge.rotation.x = petalTiltX + Math.sin(t * 2.2 + rig.phaseOffset + p) * 0.022 * openClamped;
      hinge.scale.setScalar(petalScale);
    }
    const stamenScale = Math.max(0.01, (openClamped - 0.32) / 0.68);
    rig.stamenGroup.visible = stamenScale > 0.05;
    rig.stamenGroup.scale.setScalar(stamenScale * (1 + fubukiBoost * 0.18));
    const overallScale = rig.baseScale * (0.64 + openClamped * 0.36 + fubukiBoost * 0.08) * sakScale;
    rig.group.scale.setScalar(Math.max(0.001, overallScale));
  }

  function writeSurfaceBloomMatrix(index: number, b: SurfaceBloom, sakScale: number) {
    const pop = evaluateBloomPopScale(b.age);
    const dissolveScale = b.dissolving ? Math.max(0, 1 - b.dissolveAge / 0.45) : 1;
    const shimmer = 1 + Math.sin(b.shimmerPhase) * b.shimmerAmp;
    const s = b.baseScale * pop * dissolveScale * shimmer * sakScale;

    tmpScale.set(s, s, s);
    tmpMat.compose(b.pos, b.quat, tmpScale);
    surfaceBloomMesh.setMatrixAt(index, tmpMat);

    // Offset golden stamen dot slightly outward along the blossom's local +Z
    tmpNormal.set(0, 0, 0.022 * s).applyQuaternion(b.quat);
    tmpPos.copy(b.pos).add(tmpNormal);
    tmpScale.set(s, s, s * 0.68);
    tmpMat.compose(tmpPos, b.quat, tmpScale);
    surfaceCenterMesh.setMatrixAt(index, tmpMat);
  }

  function writeWindPetalMatrix(index: number, p: WindPetal, sakScale: number) {
    if (!p.active || sakScale <= 0.015) {
      tmpScale.set(0, 0, 0);
      tmpMat.compose(p.pos, tmpQuat.identity(), tmpScale);
      windPetalMesh.setMatrixAt(index, tmpMat);
      return;
    }
    let env = 1;
    if (p.ambientIndex < 0) {
      const u = Math.max(0, Math.min(1, p.age / Math.max(0.01, p.life)));
      const fadeIn = Math.min(1, u * 7.0);
      const fadeOut = Math.pow(Math.max(0, 1 - u), 0.72);
      env = fadeIn * fadeOut;
    }
    const s = p.baseScale * env * sakScale;
    tmpEulerQuat.setFromAxisAngle(tmpAxisZ, p.rot.z);
    tmpQuat.setFromAxisAngle(tmpUp.set(1, 0, 0), p.rot.x);
    tmpQuat.multiply(tmpEulerQuat);
    tmpEulerQuat.setFromAxisAngle(tmpUp.set(0, 1, 0), p.rot.y);
    tmpQuat.multiply(tmpEulerQuat);
    tmpUp.set(0, 0, 1);

    tmpScale.set(s, s, s);
    tmpMat.compose(p.pos, tmpQuat, tmpScale);
    windPetalMesh.setMatrixAt(index, tmpMat);
  }

  function resetAmbientPetalsToRest(sakScale: number) {
    for (let i = 0; i < windPetals.length; i++) {
      const p = windPetals[i]!;
      if (p.ambientIndex >= 0) {
        const home = AMBIENT_PETAL_HOMES[p.ambientIndex]!;
        p.active = true;
        p.pos.set(home[0], home[1], home[2]);
        p.vel.set(0, 0, 0);
        p.rot.set(0.35 + i * 0.4, 0.25 + i * 0.5, -0.4 + i * 0.3);
      } else {
        p.active = false;
      }
      writeWindPetalMatrix(i, p, sakScale);
    }
    windPetalMesh.instanceMatrix.needsUpdate = true;
  }

  if (initiallyActive) {
    resetAmbientPetalsToRest(1);
    for (let i = 0; i < branchBlossoms.length; i++) {
      applyBranchBudRig(branchBlossoms[i]!, i === 0 ? 1 : 0.14, 1, 0, 0);
    }
  }

  function resetSakuraExteriorState() {
    bloomStage = 0;
    comboLevel = 0;
    fubukiRemainingS = 0;
    fubukiSpawnAccum = 0;
    surfaceBlooms.length = 0;
    surfaceBloomMesh.count = 0;
    surfaceCenterMesh.count = 0;
    surfaceBloomMesh.visible = false;
    surfaceCenterMesh.visible = false;
    for (const cw of chimeWaves) {
      cw.active = false;
      cw.sprite.visible = false;
    }
    for (const s of pollenSparks) {
      s.active = false;
      s.mesh.visible = false;
    }
    for (const p of windPetals) {
      if (p.ambientIndex < 0) p.active = false;
    }
  }

  return {
    id: SPEC.id,
    setActive(nextActive, immediate) {
      active = nextActive;
      sound.setActive(nextActive);
      propsSpring.target = nextActive ? 1 : 0;
      if (!nextActive) {
        breezeGustSpring.target = 0;
        fubukiRemainingS = 0;
        hasCursorPos = false;
        cursorVelX = 0;
        cursorVelY = 0;
      }
      if (immediate) {
        propsSpring.value = propsSpring.target;
        propsSpring.velocity = 0;
        const show = propsSpring.value > 0.02;
        const showExt = show && !isCompact && lastSurroundings > 0.001;
        const extScale = propsSpring.value * lastSurroundings;
        boughAnchor.visible = show;
        furinAnchor.visible = showExt;
        windPetalMesh.visible = showExt;
        auraSprite.visible = showExt;
        pollenGroup.visible = showExt;
        if (!showExt) {
          resetSakuraExteriorState();
        }
        surfaceBloomMesh.visible = showExt && surfaceBlooms.length > 0;
        surfaceCenterMesh.visible = showExt && surfaceBlooms.length > 0;
        if (show) {
          for (let i = 0; i < branchBlossoms.length; i++) {
            applyBranchBudRig(branchBlossoms[i]!, i === 0 ? 1 : 0.14, propsSpring.value, 0, 0);
          }
        }
        if (showExt) {
          resetAmbientPetalsToRest(extScale);
        }
        applyBlush(0, 0, propsSpring.value, 0);
      }
    },
    onCompactChange(compact) {
      isCompact = compact;
      if (compact) {
        breezeGustSpring.target = 0;
        fubukiRemainingS = 0;
      }
    },
    onActivateSpin() {
      branchShakeZ.velocity = 8.4;
      if (!isCompact) {
        breezeGustSpring.value = 1.05;
        ringFurinChime(0.9, false);
        showerBranchPetals(10, 1.05);
      }
    },
    onNudge() {
      branchShakeZ.velocity += 5.5;
      if (!isCompact) {
        furinSwingZ.velocity += 3.8;
        showerBranchPetals(6, 0.9);
      }
    },
    hitTestInteractive(clientX, clientY) {
      if (isCompact || !active) return false;
      host.scene.updateMatrixWorld(true);
      const hit = raycastTarget(clientX, clientY);
      return hit.kind === "furin" || hit.kind === "branch";
    },
    onClick(_clickCount, now, clientX, clientY) {
      if (isCompact) return false;
      idleAfterLeaveS = 0;
      const combo = advanceComboState(comboLevel, now, lastComboClickMs);
      comboLevel = combo.level;
      lastComboClickMs = now;

      if (combo.triggeredFubuki) {
        comboLevel = 0;
        triggerSakuraFubuki();
        sound.playSakuraFubuki();
        // Also bloom one more radiant crystal flower at the clicked spot!
        const hit = raycastTarget(clientX, clientY);
        if (hit.kind === "pad" && hit.padLocal) {
          addSurfaceBloom(hit.padLocal.x, hit.padLocal.y - PAD_Y);
        } else {
          const spot = selectPresetBloomSpot(presetBloomIdx++);
          addSurfaceBloom(spot.x, spot.yLocal);
        }
        return true;
      }

      // Advance branch bud unfurling (1..4)
      bloomStage = Math.max(bloomStage, Math.min(SAKURA_MANKAI_CLICKS - 1, comboLevel));
      breezeGustSpring.value = Math.max(breezeGustSpring.value, 0.72 + comboLevel * 0.12);
      breezeGustSpring.velocity = 2.0;

      const hit = raycastTarget(clientX, clientY);

      if (hit.kind === "furin") {
        // Direct Furin wind-chime ring!
        ringFurinChime(1.18, false);
        sound.playFurinChime(1.18);
        branchShakeZ.velocity += 4.2;
        showerBranchPetals(6, 1.05);
        host.hopSpring.velocity = 3.1;
        host.squashSpring.value = 0.9;
        host.squashSpring.velocity = 4.6;
        host.spinVel.y = -2.6;
        host.spinVel.z = 1.2;
        host.setExpression(comboLevel % 2 === 1 ? "wink" : "happy", 1550);
        return true;
      }

      if (hit.kind === "branch") {
        // Direct Sakura Branch shake — showers a cascade of petals!
        branchShakeZ.velocity = 9.8;
        branchShakeX.velocity = -4.2;
        furinSwingZ.velocity += 3.2;
        showerBranchPetals(13, 1.15);
        sound.playBranchShake();
        host.hopSpring.velocity = 3.6;
        host.squashSpring.value = 0.88;
        host.squashSpring.velocity = 5.4;
        host.spinVel.y = 3.2;
        host.spinVel.z = -1.5;
        host.setExpression("happy", 1650);
        return true;
      }

      // Click on the crystal pad (or keyboard Space/Enter) -> Bloom a 3D Sakura flower right there!
      if (hit.kind === "pad" && hit.padLocal) {
        addSurfaceBloom(hit.padLocal.x, hit.padLocal.y - PAD_Y);
      } else {
        const spot = selectPresetBloomSpot(presetBloomIdx++);
        addSurfaceBloom(spot.x, spot.yLocal);
      }
      sound.playBloomClick(comboLevel);

      branchShakeZ.velocity += 6.2;
      furinSwingZ.velocity += (comboLevel % 2 === 1 ? 1 : -1) * 3.4;
      tanzakuSwingZ.velocity += (comboLevel % 2 === 1 ? 1 : -1) * 4.8;
      spawnChimeWave(0, PAD_Y, -0.36, 1.75 + comboLevel * 0.16, 0.85, 0);

      host.hopSpring.velocity = 3.8 + comboLevel * 0.2;
      host.squashSpring.value = 0.87;
      host.squashSpring.velocity = 5.8;
      if (comboLevel % 2 === 1) {
        host.setExpression("happy", 1600);
        host.spinVel.y = 3.0;
        host.spinVel.z = -1.2;
      } else {
        host.setExpression("wink", 1450);
        host.spinVel.y = -3.0;
        host.spinVel.z = 1.3;
      }
      return true;
    },
    onPointerEnter() {
      idleAfterLeaveS = 0;
      branchShakeZ.velocity += 3.8;
      furinSwingZ.velocity += 2.2;
      tanzakuSwingZ.velocity += 3.2;
      breezeGustSpring.target = 0.32;
    },
    onPointerLeave() {
      breezeGustSpring.target = 0;
      hasCursorPos = false;
    },
    onDrag(mx, my) {
      idleAfterLeaveS = 0;
      const dragMag = Math.hypot(mx, my);
      branchShakeZ.velocity += Math.max(-3.8, Math.min(3.8, mx * 0.18));
      if (isCompact) return;
      swirlEnergy = Math.min(1.6, swirlEnergy + dragMag * 0.012);
      furinSwingZ.velocity += Math.max(-4.5, Math.min(4.5, mx * 0.24));
      tanzakuSwingZ.velocity += Math.max(-6.5, Math.min(6.5, mx * 0.34));
      tanzakuTwist.velocity += Math.max(-5.0, Math.min(5.0, mx * 0.28));
      if (dragMag > 3.5) {
        sound.playDragSwirl(dragMag, performance.now());
      }

      // Fast spin sheds petals off the branch and planted crystal flowers into a Sakura Cyclone!
      spinShedAccum += dragMag;
      if (spinShedAccum > 38) {
        spinShedAccum = 0;
        if (surfaceBlooms.length > 0 && dragMag > 12) {
          const shed = surfaceBlooms.pop()!;
          shedBloomToPetals(shed, 1.35);
          sound.playPetalShed(performance.now());
          for (let i = 0; i < surfaceBlooms.length; i++) {
            surfaceBloomMesh.setColorAt(i, tmpColor.setHex(surfaceBlooms[i]!.colorHex));
          }
          if (surfaceBloomMesh.instanceColor) surfaceBloomMesh.instanceColor.needsUpdate = true;
        } else {
          showerBranchPetals(2, 1.15);
        }
      }
    },
    onVisibilityChange(visible) {
      sound.setViewportVisible(visible);
    },
    onFrame(frame) {
      const { t, dt, rawDt, isHovered, isDragging, smileWeight, squintWeight, reducedMotion, compact, surroundings } = frame;
      reducedMotionActive = reducedMotion;
      isCompact = compact;
      lastSurroundings = surroundings;

      const sakScale = Math.max(0, stepSpring(propsSpring, 190, 14, dt));
      const shakeZ = stepSpring(branchShakeZ, 125, 7.2, dt);
      const shakeX = stepSpring(branchShakeX, 115, 7.6, dt);
      const breezeGust = Math.max(0, stepSpring(breezeGustSpring, 70, 5.2, dt));
      const chimeGlow = Math.max(0, stepSpring(chimeGlowSpring, 95, 6.2, dt));

      const show = sakScale > 0.015;
      const showExt = show && surroundings > 0.001;
      const extScale = sakScale * surroundings;
      boughAnchor.visible = show;
      furinAnchor.visible = showExt;
      windPetalMesh.visible = showExt;
      auraSprite.visible = showExt;
      pollenGroup.visible = showExt;

      if (!show) {
        resetSakuraExteriorState();
        leftBlush.visible = false;
        rightBlush.visible = false;
        leftEyeSparkle.visible = false;
        rightEyeSparkle.visible = false;
        return;
      }

      if (!showExt) {
        resetSakuraExteriorState();
        leftEyeSparkle.visible = false;
        rightEyeSparkle.visible = false;
      }

      // Decay cursor wind velocity smoothly when mouse stops
      cursorVelX *= Math.exp(-9.5 * dt);
      cursorVelY *= Math.exp(-9.5 * dt);
      swirlEnergy *= Math.exp(-1.9 * dt);

      // Step Sakura Fubuki blizzard timer
      const fubukiActive = showExt && fubukiRemainingS > 0;
      let fubukiNorm = 0;
      if (fubukiActive) {
        fubukiRemainingS = Math.max(0, fubukiRemainingS - dt);
        fubukiNorm = Math.min(1, fubukiRemainingS / 0.85);
        fubukiSpawnAccum += dt;
        if (fubukiSpawnAccum >= 0.095) {
          fubukiSpawnAccum = 0;
          const a = Math.random() * Math.PI * 2;
          spawnDynamicPetal(
            Math.cos(a) * (1.25 + Math.random() * 0.35),
            0.95 + Math.random() * 0.45,
            (Math.random() - 0.5) * 0.7,
            -Math.sin(a) * 1.25 - 0.35,
            -0.35 - Math.random() * 0.45,
            Math.cos(a) * 0.45,
            2.5 + Math.random() * 1.1,
            0.84 + Math.random() * 0.3,
            1.05,
            Math.random() < 0.25,
          );
        }
      }

      // 1. Update Sakura Bough & 5 Articulated Blossoms/Buds
      boughAnchor.scale.setScalar(sakScale);
      boughPivot.rotation.set(
        shakeX * 0.055 + Math.sin(t * 1.4) * 0.025,
        Math.cos(t * 1.15) * 0.032,
        shakeZ * 0.068 + Math.sin(t * 1.75) * 0.038,
      );
      for (let i = 0; i < branchBlossoms.length; i++) {
        const rig = branchBlossoms[i]!;
        rig.openSpring.target = evaluateBranchBudOpen(i, showExt ? bloomStage : 0, fubukiActive);
        const openVal = stepSpring(rig.openSpring, 130, 10.5, dt);
        applyBranchBudRig(rig, openVal, 1, t, fubukiNorm);
      }

      // 3. Core Rose-Gold Breathing Glow & Hanami Backlight Aura
      const bloomRatio = showExt ? Math.min(1, bloomStage / (SAKURA_MANKAI_CLICKS - 1)) : 0;
      const warmGlow = Math.min(1, bloomRatio * 0.48 + fubukiNorm * 0.72 + (showExt ? chimeGlow * 0.3 : 0));
      if (active) {
        const breathe = 0.5 + 0.5 * Math.sin(t * (1.8 + fubukiNorm * 1.5));
        host.coreMaterial.color.copy(baseCoreColor).lerp(fubukiCoreColor, warmGlow * 0.65);
        host.coreMaterial.emissive.copy(baseCoreEmissive).lerp(fubukiCoreEmissive, warmGlow * 0.78);
        host.coreMaterial.emissiveIntensity =
          SPEC.coreEmissiveIntensity * (1 + 0.14 * breathe + warmGlow * 1.25);
        host.eerieLight.intensity = 0.55 + 0.22 * breathe + warmGlow * 1.95;
        host.eerieLight.color.copy(baseLightColor).lerp(goldenLightColor, warmGlow * 0.75);
      }

      // 8. Rosy Cheeks (body)
      applyBlush(smileWeight, squintWeight, sakScale, Math.max(bloomRatio * 0.5, fubukiNorm));

      if (!showExt) {
        return;
      }

      // 2. Update Levitating Glass Furin (coupled 2-stage pendulum: bell -> clapper -> tanzaku strip)
      const gentleBreeze = Math.sin(t * 1.35) * 0.075 + Math.sin(t * 2.4) * 0.035;
      furinSwingZ.target = gentleBreeze - breezeGust * 0.22 - swirlEnergy * 0.18;
      furinSwingX.target = Math.cos(t * 1.1) * 0.045;
      const fz = stepSpring(furinSwingZ, 52, 2.8, dt);
      const fx = stepSpring(furinSwingX, 56, 3.4, dt);

      clapperSwingZ.target = -fz * 0.65;
      const cz = stepSpring(clapperSwingZ, 88, 3.6, dt);

      tanzakuSwingZ.target = -fz * 0.55 - breezeGust * 0.32 + Math.sin(t * 2.8) * 0.09;
      tanzakuTwist.target = Math.sin(t * 1.65) * 0.24 + breezeGust * 0.45;
      const tz = stepSpring(tanzakuSwingZ, 38, 2.4, dt);
      const ty = stepSpring(tanzakuTwist, 26, 2.2, dt);

      furinAnchor.position.set(
        furinBasePos.x,
        furinBasePos.y + Math.sin(t * 1.9 + 0.8) * 0.045,
        furinBasePos.z,
      );
      furinAnchor.scale.setScalar(extScale);
      furinBellPivot.rotation.set(
        Math.max(-0.65, Math.min(0.65, fx)),
        Math.sin(t * 0.9) * 0.08,
        Math.max(-0.78, Math.min(0.78, fz)),
      );
      clapperPivot.rotation.z = Math.max(-0.55, Math.min(0.55, cz));
      tanzakuPivot.rotation.set(
        Math.cos(t * 2.3) * 0.08 + breezeGust * 0.12,
        ty,
        Math.max(-0.85, Math.min(0.85, tz)),
      );
      furinRimMat.emissiveIntensity = 0.36 + chimeGlow * 1.15 + fubukiNorm * 0.45;
      furinBrassMat.emissiveIntensity = 0.34 + chimeGlow * 0.95 + fubukiNorm * 0.38;

      auraSprite.position.set(0, PAD_Y + Math.sin(t * SPEC.floatSpeed) * SPEC.floatAmp * 0.4, -0.56);
      const auraAlpha = Math.min(0.84, (0.2 + bloomRatio * 0.28 + fubukiNorm * 0.42 + chimeGlow * 0.2) * extScale);
      auraSprite.visible = auraAlpha > 0.02;
      auraMat.opacity = auraAlpha;
      auraSprite.scale.setScalar((2.3 + bloomRatio * 0.45 + fubukiNorm * 0.65 + Math.sin(t * 2.1) * 0.08) * extScale);

      // 4. Expanding Chime & Bloom Halo Waves
      for (let i = 0; i < chimeWaves.length; i++) {
        const w = chimeWaves[i]!;
        if (!w.active) continue;
        if (w.delay > 0) {
          w.delay -= dt;
          continue;
        }
        w.age += dt;
        if (w.age >= w.duration) {
          w.active = false;
          w.sprite.visible = false;
          continue;
        }
        const u = w.age / w.duration;
        const ease = 1 - Math.pow(1 - u, 2.5);
        const s = (0.32 + ease * (w.maxScale - 0.32)) * extScale;
        const alpha = Math.pow(1 - u, 1.4) * Math.min(1, u * 8.0) * extScale;
        w.sprite.visible = alpha > 0.015;
        w.sprite.position.copy(w.origin);
        w.sprite.scale.setScalar(s);
        w.mat.opacity = alpha * 0.85;
      }

      // 5. Surface-Bloomed 3D Sakura Flowers + Gentle 5s Idle Breeze Cleanup
      if (!isHovered && !isDragging && !fubukiActive) {
        idleAfterLeaveS += rawDt;
        if (idleAfterLeaveS >= SAKURA_IDLE_BREEZE_DELAY_S) {
          // Gently refold branch buds back to calm resting state after idle
          if (bloomStage > 0) {
            bloomStage = Math.max(0, bloomStage - dt * 0.85);
          }
          // Lift surface blooms one by one into fluttering petals
          if (surfaceBlooms.length > 0 && idleAfterLeaveS >= dissolveNextAt) {
            const b = surfaceBlooms[dissolveCursor];
            if (b && !b.dissolving) {
              b.dissolving = true;
              b.dissolveAge = 0;
              shedBloomToPetals(b, 0.85);
              dissolveCursor++;
              dissolveNextAt = idleAfterLeaveS + DISSOLVE_STEP_S;
            }
          }
        }
      } else {
        idleAfterLeaveS = 0;
        dissolveCursor = 0;
        dissolveNextAt = SAKURA_IDLE_BREEZE_DELAY_S;
        for (const b of surfaceBlooms) {
          b.dissolving = false;
          b.dissolveAge = 0;
        }
      }

      let removedAnyBloom = false;
      for (let i = surfaceBlooms.length - 1; i >= 0; i--) {
        const b = surfaceBlooms[i]!;
        b.age += dt;
        if (b.shimmerAmp > 0.005) {
          b.shimmerPhase += dt * 11.5;
          b.shimmerAmp *= Math.exp(-3.4 * dt);
        }
        if (b.dissolving) {
          b.dissolveAge += dt;
          if (b.dissolveAge >= 0.45) {
            surfaceBlooms.splice(i, 1);
            dissolveCursor = Math.max(0, dissolveCursor - 1);
            removedAnyBloom = true;
          }
        }
      }
      if (removedAnyBloom) {
        for (let i = 0; i < surfaceBlooms.length; i++) {
          surfaceBloomMesh.setColorAt(i, tmpColor.setHex(surfaceBlooms[i]!.colorHex));
        }
        if (surfaceBloomMesh.instanceColor) surfaceBloomMesh.instanceColor.needsUpdate = true;
      }

      if (surfaceBlooms.length > 0) {
        for (let i = 0; i < surfaceBlooms.length; i++) {
          writeSurfaceBloomMatrix(i, surfaceBlooms[i]!, extScale);
        }
        surfaceBloomMesh.count = surfaceBlooms.length;
        surfaceCenterMesh.count = surfaceBlooms.length;
        surfaceBloomMesh.visible = true;
        surfaceCenterMesh.visible = true;
        surfaceBloomMesh.instanceMatrix.needsUpdate = true;
        surfaceCenterMesh.instanceMatrix.needsUpdate = true;
      } else {
        surfaceBloomMesh.visible = false;
        surfaceCenterMesh.visible = false;
      }

      // 6. Step 72-Petal Aerodynamic 3D Wind Swarm
      const vortexDrive = swirlEnergy + fubukiNorm * 1.45;
      for (let i = 0; i < windPetals.length; i++) {
        const p = windPetals[i]!;
        if (!p.active) {
          writeWindPetalMatrix(i, p, 0);
          continue;
        }

        // Cursor-wake aerodynamic wind force
        if (hasCursorPos) {
          const wf = computeCursorWindForce(
            p.pos.x,
            p.pos.y,
            cursorWorldX,
            cursorWorldY,
            cursorVelX,
            cursorVelY,
            WIND_CURSOR_RADIUS,
          );
          p.vel.x += wf.fx * dt * 4.2;
          p.vel.y += wf.fy * dt * 4.2;
          p.vel.z += wf.fz * dt * 2.5;
          p.angVel.z += wf.torque * dt * 3.8;
        }

        if (p.ambientIndex >= 0) {
          // Serene spring home lane with soft spring pull so petals react to wind & return gracefully
          const home = AMBIENT_PETAL_HOMES[p.ambientIndex]!;
          const [cx, cy, cz, rx, ry, sx, sy, phase] = home;
          const speedBoost = 1 + breezeGust * 0.9 + vortexDrive * 0.55;
          const hx = cx + Math.sin(t * sx * speedBoost + phase) * rx;
          const hy = cy + Math.cos(t * sy * speedBoost + phase * 1.25) * ry;
          const hz = cz + Math.sin(t * 0.72 + phase) * 0.09;

          p.vel.x += (hx - p.pos.x) * 2.6 * dt;
          p.vel.y += (hy - p.pos.y) * 2.6 * dt;
          p.vel.z += (hz - p.pos.z) * 2.8 * dt;

          // Subtle vortex orbit during fast spins or Sakura Fubuki
          if (vortexDrive > 0.08) {
            const dist = Math.hypot(p.pos.x, p.pos.y) + 0.15;
            p.vel.x += (-p.pos.y / dist) * vortexDrive * 1.8 * dt;
            p.vel.y += (p.pos.x / dist) * vortexDrive * 1.4 * dt;
          }

          const drag = Math.exp(-3.1 * dt);
          p.vel.multiplyScalar(drag);
          p.pos.addScaledVector(p.vel, dt);

          p.rot.x += (0.85 + p.vel.length() * 1.1) * dt;
          p.rot.y += (0.65 + p.vel.x * 0.8) * dt;
          p.rot.z += (p.angVel.z * 0.35 + Math.sin(t * 1.3 + p.seed) * 0.65) * dt;
          p.angVel.z *= Math.exp(-2.8 * dt);
        } else {
          // Dynamic burst / branch-shower / Fubuki blizzard petal
          p.age += dt;
          if (p.age >= p.life) {
            p.active = false;
            writeWindPetalMatrix(i, p, 0);
            continue;
          }
          // Gentle aerodynamic flutter + gravity + optional vortex swirl
          const flutterX = Math.sin(t * 3.4 + p.seed) * 0.42;
          const flutterZ = Math.cos(t * 2.6 + p.seed) * 0.28;
          p.vel.x += (flutterX - breezeGust * 0.45) * dt;
          p.vel.y += (-0.52 + Math.cos(t * 2.9 + p.seed) * 0.18) * dt;
          p.vel.z += flutterZ * dt;

          const vMult = p.vortexStrength + vortexDrive * 0.85;
          if (vMult > 0.12) {
            const r = Math.hypot(p.pos.x, p.pos.y) + 0.2;
            p.vel.x += (-p.pos.y / r) * vMult * 1.65 * dt;
            p.vel.y += (p.pos.x / r) * vMult * 1.15 * dt;
            // Keep blizzard orbiting gracefully around the mascot rather than flying off-screen
            if (r > 1.55) {
              p.vel.x -= (p.pos.x / r) * 1.4 * dt;
              p.vel.y -= (p.pos.y / r) * 1.2 * dt;
            }
          }

          const airDrag = Math.exp(-1.55 * dt);
          p.vel.multiplyScalar(airDrag);
          p.pos.addScaledVector(p.vel, dt);

          p.rot.x += p.angVel.x * dt;
          p.rot.y += p.angVel.y * dt;
          p.rot.z += p.angVel.z * dt;
          p.angVel.multiplyScalar(Math.exp(-1.1 * dt));
        }

        writeWindPetalMatrix(i, p, extScale);
      }
      windPetalMesh.instanceMatrix.needsUpdate = true;

      // 7. Rose-Gold Pollen Sparkles
      for (let i = 0; i < pollenSparks.length; i++) {
        const s = pollenSparks[i]!;
        if (!s.active) continue;
        s.age += dt;
        if (s.age >= s.life) {
          s.active = false;
          s.mesh.visible = false;
          continue;
        }
        const u = s.age / s.life;
        s.vel.multiplyScalar(Math.exp(-2.1 * dt));
        s.vel.y += 0.22 * dt;
        s.pos.addScaledVector(s.vel, dt);
        const twinkle = 0.72 + 0.34 * Math.sin(t * 17 + s.seed);
        s.mesh.position.copy(s.pos);
        s.mesh.scale.setScalar(s.baseScale * Math.sin(u * Math.PI) * twinkle * extScale);
      }

      // 8. Mankai Eye-Corner Sparkles
      const sparkleAlpha = Math.max(0, (fubukiNorm * 0.92 + chimeGlow * 0.45) * extScale);
      const showSparkles = sparkleAlpha > 0.04;
      leftEyeSparkle.visible = showSparkles;
      rightEyeSparkle.visible = showSparkles;
      if (showSparkles) {
        eyeSparkleMat.opacity = Math.min(0.95, sparkleAlpha);
        const pulse = 0.75 + 0.35 * Math.sin(t * 11.5);
        leftEyeSparkle.scale.setScalar(pulse * extScale);
        rightEyeSparkle.scale.setScalar((0.75 + 0.35 * Math.cos(t * 11.5)) * extScale);
      }
    },
    snapToRest(_now: number, _activeExpression: Expression, surroundingsArg?: number) {
      const surr = surroundingsArg ?? (isCompact ? 0 : 1);
      lastSurroundings = surr;
      const sakScale = propsSpring.target;
      propsSpring.value = sakScale;
      propsSpring.velocity = 0;
      const show = sakScale > 0.015;
      const showExt = show && surr > 0.001;
      const extScale = sakScale * surr;
      boughAnchor.visible = show;
      furinAnchor.visible = showExt;
      windPetalMesh.visible = showExt;
      auraSprite.visible = showExt;
      pollenGroup.visible = false;
      leftEyeSparkle.visible = false;
      rightEyeSparkle.visible = false;
      for (const cw of chimeWaves) cw.sprite.visible = false;

      if (!showExt) {
        resetSakuraExteriorState();
      }

      if (!show) {
        leftBlush.visible = false;
        rightBlush.visible = false;
        return;
      }

      boughAnchor.scale.setScalar(sakScale);
      boughPivot.rotation.set(0, 0, 0);
      for (let i = 0; i < branchBlossoms.length; i++) {
        applyBranchBudRig(branchBlossoms[i]!, i === 0 ? 1 : 0.14, 1, 0, 0);
      }

      if (showExt) {
        furinAnchor.position.copy(furinBasePos);
        furinAnchor.scale.setScalar(extScale);
        furinBellPivot.rotation.set(0, 0, 0);
        clapperPivot.rotation.set(0, 0, 0);
        tanzakuPivot.rotation.set(0, 0, 0);

        auraSprite.position.set(0, PAD_Y, -0.56);
        auraMat.opacity = 0.22 * extScale;
        auraSprite.scale.setScalar(2.3 * extScale);

        resetAmbientPetalsToRest(extScale);
      }
      applyBlush(0, 0, sakScale, 0);

      if (active) {
        host.coreMaterial.color.copy(baseCoreColor);
        host.coreMaterial.emissive.copy(baseCoreEmissive);
        host.coreMaterial.emissiveIntensity = SPEC.coreEmissiveIntensity;
        host.eerieLight.color.copy(baseLightColor);
        host.eerieLight.intensity = 0.65;
      }
    },
    dispose() {
      sound.dispose();
      window.removeEventListener("pointermove", onWindowPointerMove);
      for (const d of disposables) d.dispose();
    },
  };
}

export const sakuraTheme: MascotThemeDefinition = {
  spec: SPEC,
  createPlugin: createSakuraPlugin,
};
