import {
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  Euler,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Quaternion,
  Raycaster,
  Shape,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  TubeGeometry,
  Vector2,
  Vector3,
} from "three";
import {
  createSmoothSquircleGeometry,
  PAD_RX,
  PAD_RY,
  PAD_RZ,
  PAD_Y,
  stepSpring,
  superellipsoidNormal,
  superellipsoidZ,
} from "../math";
import type {
  EnvPanelSpec,
  MascotHost,
  MascotThemeDefinition,
  MascotThemePlugin,
  MascotThemeSpec,
  Spring1D,
} from "../types";
import {
  advanceHarvestCharge,
  clampSegmentInsideSuperellipsoid,
  evaluateBellyOlivePose,
  evaluateCruetPour,
  evaluateHarvestClimax,
  evaluateLeafSway,
  evaluateOilFillLevel,
  evaluateOrbMagnetForce,
  evaluateOverflowRivulet,
  evaluateRegrow,
  nextOilColor,
  OLIVE_BASE_FILL,
  OLIVE_FRUIT_REGROW_DELAY_S,
  OLIVE_FRUIT_REGROW_GROW_S,
  OLIVE_FRUIT_SPECS,
  OLIVE_HARVEST_DURATION_S,
  OLIVE_HARVEST_THRESHOLD,
  OLIVE_IDLE_SETTLE_DELAY_S,
  OLIVE_INTERNAL_BUBBLE_COUNT,
  OLIVE_MAX_BELLY_OLIVES,
  OLIVE_MAX_LEAF_CONFETTI,
  OLIVE_MAX_SPLASH_DROPS,
  OLIVE_ORB_REGROW_DELAY_S,
  OLIVE_ORB_REGROW_GROW_S,
  OLIVE_ORB_SLOTS,
  OLIVE_OVERFLOW_RIVULET_COUNT,
  OLIVE_OVERFLOW_TRACKS,
  OLIVE_POUR_DURATION_S,
} from "./olive-model";
import { createOliveMascotSound } from "./olive-sound";

// Olive (`olive.css`): Clear sage blown-glass vessel you feed directly into its open mouth!
// Only feeding actions fill it: pouring sunny golden oil from the Tuscan cruet, plucking and tossing
// Mediterranean olives from the bough (which float strictly inside the glass in the rising golden oil),
// or popping the wide-spaced golden oil drops along the edges of the hero container. At 100% full,
// golden oil naturally brims over the top edge and flows in viscous yellow-gold rivulets down the
// curved glass body, dripping smoothly off the bottom while the internal level drains.

const OLIVE_PANELS: EnvPanelSpec[] = [
  { pos: [-5.2, 6.4, 5.8], scale: [8.4, 2.8, 0.2], color: 0xfffce8, intensity: 5.4 },
  { pos: [7.6, 2.0, 4.0], scale: [2.6, 8.0, 0.2], color: 0xf5efcf, intensity: 4.8 },
  { pos: [-8.5, -2.0, 3.2], scale: [3.6, 7.0, 0.2], color: 0xc9d682, intensity: 4.0 },
  { pos: [4.2, 8.4, -1.5], scale: [6.8, 2.8, 0.2], color: 0xffec9c, intensity: 4.4 },
  { pos: [0.2, -8.2, 4.5], scale: [9.0, 2.8, 0.2], color: 0xe8c43a, intensity: 3.2 },
  { pos: [-1.5, 3.8, -8.6], scale: [8.8, 3.6, 0.2], color: 0xfff9e2, intensity: 4.5 },
  { pos: [7.2, -5.0, -3.2], scale: [4.4, 3.0, 0.2], color: 0xb6c970, intensity: 3.2 },
];

const SPEC: MascotThemeSpec = {
  id: "olive",
  // Clear warm-sage crystal so bright yellow-gold oil inside never gets muddied into green
  glassColor: 0xb8c586,
  attenuationColor: 0x565e26,
  attenuationDistance: 2.15,
  ringColor: 0xf3edcf,
  ringAttenuationColor: 0xb09643,
  // Cool darker sage empty interior above the waterline so bright yellow-gold oil pops starkly
  coreColor: 0x425229,
  coreEmissive: 0x202b0e,
  coreEmissiveIntensity: 0.24,
  envDomeColor: 0x161c0b,
  envMapIntensity: 2.2,
  ringEnvMapIntensity: 2.2,
  ambientColor: 0xf5f2dc,
  ambientIntensity: 0.5,
  keyIntensity: 2.4,
  rimColor: 0xf5efcf,
  rimIntensity: 2.95,
  bounceColor: 0xd9b842,
  bounceIntensity: 2.0,
  sparkleColor: 0xffec9c,
  sparkleIntensity: 2.4,
  iridescenceThickness: [160, 520],
  envPanels: OLIVE_PANELS,
  floatSpeed: 1.65,
  floatAmp: 0.064,
  useSereneHappy: true,
  customCoreGlow: true,
};

const OIL_RX = PAD_RX * 0.86;
const OIL_RY = PAD_RY * 0.86;
const OIL_RZ = PAD_RZ * 0.67; // 0.268: wraps coreMesh (0.248), leaves clean room inside padMesh (0.40) for floating olives!
const MAX_POUR_BEADS = 26;
const RIVULET_SEGS = 18;
const TOTAL_RIVULET_INSTANCES = OLIVE_OVERFLOW_RIVULET_COUNT * RIVULET_SEGS;
const MAX_RIPPLE_RINGS = 6;
const MAX_FLYING_OLIVES = 5;
const MAX_SPILLED_OLIVES = 6;
const MAX_ORB_STREAKS = 4;
const ORB_MAGNET_RADIUS = 1.05;

// Well-spaced central belly lanes (|x| <= 0.40) where front crystal depth >= 0.375 so olives stay 100% INSIDE the glass
const BELLY_OLIVE_LANES: ReadonlyArray<readonly [number, number, number]> = [
  [-0.36, 0.02, 0.4],
  [0.35, 0.14, 2.1],
  [-0.1, 0.32, 3.8],
  [0.14, 0.08, 5.1],
  [-0.38, 0.42, 1.3],
  [0.36, 0.38, 4.5],
];

interface FruitRig {
  pivot: Group;
  fruitGroup: Group;
  hitMesh: Mesh;
  bodyMat: MeshPhysicalMaterial;
  specIndex: number;
  baseRot: [number, number, number];
  baseScale: number;
  swingZ: Spring1D;
  swingX: Spring1D;
  hoverSpring: Spring1D;
  pluckedAt: number;
}

interface LeafRig {
  mesh: Mesh;
  baseRot: [number, number, number];
  baseScale: number;
  phase: number;
}

interface OrbState {
  group: Group;
  bodyMesh: Mesh;
  bodyMat: MeshPhysicalMaterial;
  slotIndex: number;
  poppedAt: number;
  hoverSpring: Spring1D;
  offsetPos: Vector3;
  offsetVel: Vector3;
  worldPos: Vector3;
}

interface InternalBubble {
  angle: number;
  yLocal: number;
  radiusNorm: number;
  riseSpeed: number;
  baseScale: number;
  phase: number;
}

interface SplashDrop {
  active: boolean;
  pos: Vector3;
  vel: Vector3;
  age: number;
  life: number;
  baseScale: number;
  colorHex: number;
}

interface LeafConfetti {
  active: boolean;
  pos: Vector3;
  vel: Vector3;
  rot: Vector3;
  rotVel: Vector3;
  age: number;
  life: number;
  baseScale: number;
  colorHex: number;
  seed: number;
}

interface FlyingOlive {
  active: boolean;
  group: Group;
  bodyMat: MeshPhysicalMaterial;
  pimentoMesh: Mesh;
  rimMesh: Mesh;
  start: Vector3;
  ctrl: Vector3;
  end: Vector3;
  age: number;
  duration: number;
  specIndex: number;
  oilBurstColor: number;
  hasPimento: boolean;
  spinSign: number;
}

interface BellyOlive {
  active: boolean;
  group: Group;
  bodyMat: MeshPhysicalMaterial;
  pimentoMesh: Mesh;
  rimMesh: Mesh;
  specIndex: number;
  laneX: number;
  depthBias: number;
  phase: number;
  age: number;
  dropOffsetY: number;
  rotYBase: number;
}

interface SpilledOlive {
  active: boolean;
  group: Group;
  bodyMat: MeshPhysicalMaterial;
  pimentoMesh: Mesh;
  rimMesh: Mesh;
  pos: Vector3;
  vel: Vector3;
  rot: Vector3;
  rotVel: Vector3;
  age: number;
  life: number;
  baseScale: number;
}

interface OrbStreak {
  active: boolean;
  mesh: Mesh;
  start: Vector3;
  ctrl: Vector3;
  end: Vector3;
  age: number;
  duration: number;
}

interface RippleRing {
  active: boolean;
  sprite: Sprite;
  mat: SpriteMaterial;
  origin: Vector3;
  age: number;
  duration: number;
  maxScale: number;
}

function createRadialGlowTexture(innerRgba: string, midRgba: string, edgeRgba: string): CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, innerRgba);
    g.addColorStop(0.45, midRgba);
    g.addColorStop(0.78, edgeRgba);
    g.addColorStop(1, "rgba(255, 212, 28, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

function createRingWaveTexture(): CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const cx = size / 2;
    const g = ctx.createRadialGradient(cx, cx, cx * 0.56, cx, cx, cx * 0.98);
    g.addColorStop(0, "rgba(255, 236, 120, 0)");
    g.addColorStop(0.42, "rgba(255, 224, 64, 0.88)");
    g.addColorStop(0.68, "rgba(245, 190, 20, 0.45)");
    g.addColorStop(1, "rgba(245, 190, 20, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

function createStarSparkleGeometry(outerR = 0.046, innerR = 0.016): ExtrudeGeometry {
  const s = new Shape();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (i * Math.PI) / 4;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) s.moveTo(x, y);
    else s.lineTo(x, y);
  }
  s.closePath();
  const geo = new ExtrudeGeometry(s, {
    depth: 0.008,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.003,
    bevelSegments: 2,
  });
  geo.center();
  return geo;
}

function createOlivePlugin(host: MascotHost, initiallyActive: boolean): MascotThemePlugin {
  const disposables: Array<{ dispose(): void }> = [];
  const sound = createOliveMascotSound(initiallyActive);

  // ---------------------------------------------------------------------------
  // 1. Shared Materials
  //    - Internal golden oil, meniscus, bubbles & floating belly olives use
  //      `transparent: false` so Three.js refracts them inside the crystal pass.
  //    - High warm red+yellow emissive compensates for green glass absorption
  //      so the olive oil reads unmistakably bright sunny YELLOW-GOLD inside!
  // ---------------------------------------------------------------------------
  const internalOilMat = new MeshPhysicalMaterial({
    color: new Color(0xffd200),
    emissive: new Color(0xffae00),
    emissiveIntensity: 2.35,
    roughness: 0.1,
    metalness: 0.03,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.75,
  });
  const internalBubbleMat = new MeshStandardMaterial({
    color: new Color(0xfffbe0),
    emissive: new Color(0xffe85c),
    emissiveIntensity: 2.2,
    roughness: 0.08,
    metalness: 0.04,
  });
  // Opaque materials for floating swallowed olives strictly INSIDE the glass crystal
  const bellyPimentoMat = new MeshStandardMaterial({
    color: new Color(0xff341f),
    emissive: new Color(0xeb1e08),
    emissiveIntensity: 1.25,
    roughness: 0.18,
    metalness: 0.02,
  });
  const bellyRimMat = new MeshStandardMaterial({
    color: new Color(0x3f5218),
    roughness: 0.36,
    metalness: 0.0,
  });

  const pimentoMat = new MeshPhysicalMaterial({
    color: new Color(0xe83824),
    emissive: new Color(0x9e160a),
    emissiveIntensity: 0.44,
    roughness: 0.18,
    metalness: 0.02,
    clearcoat: 0.92,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.35,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const pimentoRimMat = new MeshStandardMaterial({
    color: new Color(0x4b5e20),
    roughness: 0.4,
    metalness: 0.0,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const leafTopMat = new MeshPhysicalMaterial({
    color: new Color(0x6e8a46),
    emissive: new Color(0x283814),
    emissiveIntensity: 0.24,
    roughness: 0.24,
    metalness: 0.04,
    clearcoat: 0.78,
    clearcoatRoughness: 0.1,
    envMapIntensity: 1.35,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const leafSilverMat = new MeshPhysicalMaterial({
    color: new Color(0x97af72),
    emissive: new Color(0x3a4924),
    emissiveIntensity: 0.22,
    roughness: 0.3,
    metalness: 0.06,
    clearcoat: 0.65,
    clearcoatRoughness: 0.14,
    envMapIntensity: 1.3,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const twigMat = new MeshStandardMaterial({
    color: new Color(0x6e593a),
    emissive: new Color(0x2b2010),
    emissiveIntensity: 0.16,
    roughness: 0.58,
    metalness: 0.02,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const cruetGlassMat = new MeshPhysicalMaterial({
    color: new Color(0x6c8244),
    emissive: new Color(0x253210),
    emissiveIntensity: 0.26,
    roughness: 0.08,
    metalness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    envMapIntensity: 1.9,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
  });
  const cruetHandleMat = new MeshPhysicalMaterial({
    color: new Color(0x7c9252),
    emissive: new Color(0x2d3c14),
    emissiveIntensity: 0.24,
    roughness: 0.1,
    metalness: 0.06,
    clearcoat: 1.0,
    envMapIntensity: 1.7,
    transparent: true,
    opacity: 0.72,
    depthWrite: true,
  });
  // Bright sunny yellow-gold olive oil inside the cruet, pour stream & overflow rivulets!
  const cruetOilMat = new MeshPhysicalMaterial({
    color: new Color(0xffcc14),
    emissive: new Color(0xd99200),
    emissiveIntensity: 0.68,
    roughness: 0.07,
    metalness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    envMapIntensity: 1.6,
    transparent: true,
    opacity: 0.96,
    depthWrite: true,
  });
  const brassMat = new MeshPhysicalMaterial({
    color: new Color(0xd8ae4c),
    emissive: new Color(0x75510e),
    emissiveIntensity: 0.3,
    roughness: 0.16,
    metalness: 0.88,
    clearcoat: 0.92,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.9,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const corkMat = new MeshStandardMaterial({
    color: new Color(0xa87642),
    emissive: new Color(0x40260e),
    emissiveIntensity: 0.16,
    roughness: 0.72,
    metalness: 0.0,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const pourOilMat = new MeshPhysicalMaterial({
    color: new Color(0xf5b608),
    emissive: new Color(0xc47c00),
    emissiveIntensity: 0.48,
    roughness: 0.06,
    metalness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    iridescence: 0.35,
    iridescenceIOR: 1.38,
    iridescenceThicknessRange: [180, 420],
    envMapIntensity: 1.7,
    transparent: true,
    opacity: 0.92,
    depthWrite: true,
  });
  // Rich translucent amber-gold oil so rivulets look like liquid cold-pressed olive oil, never pale cream
  const overflowOilMat = new MeshPhysicalMaterial({
    color: new Color(0xf2b006),
    emissive: new Color(0xba7400),
    emissiveIntensity: 0.42,
    roughness: 0.05,
    metalness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    iridescence: 0.38,
    iridescenceIOR: 1.38,
    iridescenceThicknessRange: [160, 440],
    envMapIntensity: 1.85,
    transparent: true,
    opacity: 0.86,
    depthWrite: true,
  });
  const splashMat = new MeshPhysicalMaterial({
    color: new Color(0xffffff),
    emissive: new Color(0xd69600),
    emissiveIntensity: 0.62,
    roughness: 0.08,
    metalness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    envMapIntensity: 1.55,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const confettiMat = new MeshPhysicalMaterial({
    color: new Color(0xffffff),
    emissive: new Color(0x4e5c24),
    emissiveIntensity: 0.28,
    roughness: 0.26,
    metalness: 0.04,
    clearcoat: 0.72,
    envMapIntensity: 1.25,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const gulpCavityMat = new MeshStandardMaterial({
    color: new Color(0x0b1208),
    roughness: 0.85,
    metalness: 0.0,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const gulpTongueMat = new MeshPhysicalMaterial({
    color: new Color(0xe36b58),
    emissive: new Color(0x822618),
    emissiveIntensity: 0.35,
    roughness: 0.28,
    clearcoat: 0.65,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const eyeSparkleMat = new MeshBasicMaterial({
    color: new Color(0xfff49a),
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });

  const auraTex = createRadialGlowTexture(
    "rgba(255, 224, 72, 0.92)",
    "rgba(245, 190, 24, 0.45)",
    "rgba(180, 195, 76, 0.14)",
  );
  const auraMat = new SpriteMaterial({
    map: auraTex,
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
  });
  const blushTex = createRadialGlowTexture(
    "rgba(255, 192, 68, 0.88)",
    "rgba(240, 158, 42, 0.42)",
    "rgba(240, 158, 42, 0)",
  );
  const blushMat = new SpriteMaterial({
    map: blushTex,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const ringWaveTex = createRingWaveTexture();

  disposables.push(
    internalOilMat,
    internalBubbleMat,
    bellyPimentoMat,
    bellyRimMat,
    pimentoMat,
    pimentoRimMat,
    leafTopMat,
    leafSilverMat,
    twigMat,
    cruetGlassMat,
    cruetHandleMat,
    cruetOilMat,
    brassMat,
    corkMat,
    pourOilMat,
    overflowOilMat,
    splashMat,
    confettiMat,
    gulpCavityMat,
    gulpTongueMat,
    eyeSparkleMat,
    auraTex,
    auraMat,
    blushTex,
    blushMat,
    ringWaveTex,
  );

  // ---------------------------------------------------------------------------
  // 2. Internal Sloshing Sunny-Yellow Oil Vessel, Glowing Meniscus, 24 Micro-Bubbles,
  //    & Up to 6 Swallowed Olives Strictly INSIDE the Crystal Belly (`spinPivot`)
  // ---------------------------------------------------------------------------
  const oilGeo = createSmoothSquircleGeometry(OIL_RX, OIL_RY, OIL_RZ, 26, 12);
  const oilPosAttr = oilGeo.attributes.position;
  const oilNormAttr = oilGeo.attributes.normal;
  const oilVertexCount = oilPosAttr ? oilPosAttr.count : 0;
  const oilRestPos = new Float32Array(oilVertexCount * 3);
  const oilRestNorm = new Float32Array(oilVertexCount * 3);
  if (oilPosAttr && oilNormAttr) {
    for (let i = 0; i < oilVertexCount; i++) {
      oilRestPos[i * 3] = oilPosAttr.getX(i);
      oilRestPos[i * 3 + 1] = oilPosAttr.getY(i);
      oilRestPos[i * 3 + 2] = oilPosAttr.getZ(i);
      oilRestNorm[i * 3] = oilNormAttr.getX(i);
      oilRestNorm[i * 3 + 1] = oilNormAttr.getY(i);
      oilRestNorm[i * 3 + 2] = oilNormAttr.getZ(i);
    }
  }
  const oilLiquidMesh = new Mesh(oilGeo, internalOilMat);
  oilLiquidMesh.position.y = PAD_Y;
  oilLiquidMesh.visible = initiallyActive;
  host.spinPivot.add(oilLiquidMesh);

  const bubbleGeo = new SphereGeometry(0.036, 12, 10);
  const internalBubblesMesh = new InstancedMesh(bubbleGeo, internalBubbleMat, OLIVE_INTERNAL_BUBBLE_COUNT);
  internalBubblesMesh.position.y = PAD_Y;
  internalBubblesMesh.visible = initiallyActive;
  internalBubblesMesh.frustumCulled = false;
  host.spinPivot.add(internalBubblesMesh);

  const internalBubbles: InternalBubble[] = [];
  for (let i = 0; i < OLIVE_INTERNAL_BUBBLE_COUNT; i++) {
    const u = (i + 0.5) / OLIVE_INTERNAL_BUBBLE_COUNT;
    internalBubbles.push({
      angle: i * 2.399963,
      yLocal: -OIL_RY * 0.75 + u * (OIL_RY * 1.15),
      radiusNorm: 0.28 + ((i * 37) % 100) * 0.0056,
      riseSpeed: 0.14 + ((i * 19) % 10) * 0.022,
      baseScale: 0.62 + ((i * 29) % 10) * 0.08,
      phase: i * 1.17,
    });
  }

  // Shared olive geometries
  const oliveBodyGeo = new SphereGeometry(0.15, 22, 18);
  const pimentoRimGeo = new CylinderGeometry(0.072, 0.066, 0.022, 18);
  const pimentoGeo = new CylinderGeometry(0.058, 0.052, 0.034, 18);
  const stemGeo = new CylinderGeometry(0.009, 0.012, 0.11, 8);
  const fruitHitGeo = new SphereGeometry(0.22, 12, 10);
  const invisibleHitMat = new MeshBasicMaterial({ visible: false });
  disposables.push(oilGeo, bubbleGeo, oliveBodyGeo, pimentoRimGeo, pimentoGeo, stemGeo, fruitHitGeo, invisibleHitMat);

  // Pool of up to 6 swallowed olives floating STRICTLY INSIDE the glass crystal (`transparent: false`,
  // flattened Z half-thickness 0.057 so front stays >= 0.03 units BEHIND the outer glass wall!)
  const bellyOlivesGroup = new Group();
  bellyOlivesGroup.position.y = PAD_Y;
  let isCompact = host.isCompact();
  let lastSurroundings = isCompact ? 0 : 1;
  const showInitialExterior = initiallyActive && !isCompact;
  bellyOlivesGroup.visible = false;
  host.spinPivot.add(bellyOlivesGroup);

  const bellyOlives: BellyOlive[] = [];
  for (let i = 0; i < OLIVE_MAX_BELLY_OLIVES; i++) {
    const lane = BELLY_OLIVE_LANES[i % BELLY_OLIVE_LANES.length]!;
    const g = new Group();
    g.visible = false;
    const mat = new MeshPhysicalMaterial({
      color: new Color(0x7fb828),
      emissive: new Color(0x3b630c),
      emissiveIntensity: 0.85,
      roughness: 0.14,
      metalness: 0.04,
      clearcoat: 1.0,
      envMapIntensity: 1.5,
    });
    disposables.push(mat);

    const body = new Mesh(oliveBodyGeo, mat);
    // Compact Z depth (0.38 * 0.15 = 0.057 half-thickness) keeps the olive 100% INSIDE the crystal glass!
    body.scale.set(0.72, 0.96, 0.38);
    const rim = new Mesh(pimentoRimGeo, bellyRimMat);
    rim.position.set(0, 0.125, 0.014);
    rim.rotation.x = 0.22;
    rim.scale.set(0.88, 0.88, 0.65);
    const pim = new Mesh(pimentoGeo, bellyPimentoMat);
    pim.position.set(0, 0.132, 0.016);
    pim.rotation.x = 0.22;
    pim.scale.set(0.88, 0.88, 0.65);
    g.add(body, rim, pim);
    bellyOlivesGroup.add(g);

    bellyOlives.push({
      active: false,
      group: g,
      bodyMat: mat,
      pimentoMesh: pim,
      rimMesh: rim,
      specIndex: 0,
      laneX: lane[0],
      depthBias: lane[1],
      phase: lane[2],
      age: 0,
      dropOffsetY: 0,
      rotYBase: (i % 2 === 0 ? 1 : -1) * 0.22,
    });
  }

  // ---------------------------------------------------------------------------
  // 3. Natural Overflow Rivulets Flowing Down the Curved Crystal (`spinPivot`)
  // ---------------------------------------------------------------------------
  const rivuletBeadGeo = new SphereGeometry(0.048, 14, 12);
  rivuletBeadGeo.scale(1, 1.32, 0.52);
  const overflowRivuletsMesh = new InstancedMesh(rivuletBeadGeo, overflowOilMat, TOTAL_RIVULET_INSTANCES);
  overflowRivuletsMesh.visible = false;
  overflowRivuletsMesh.frustumCulled = false;
  host.spinPivot.add(overflowRivuletsMesh);
  disposables.push(rivuletBeadGeo);

  // ---------------------------------------------------------------------------
  // 4. Open Gulp Mouth & Target Anchor (on `host.faceGroup`)
  // ---------------------------------------------------------------------------
  const mouthTargetAnchor = new Group();
  mouthTargetAnchor.position.set(0, -0.32, 0.02);
  host.faceGroup.add(mouthTargetAnchor);

  const gulpMouthGroup = new Group();
  gulpMouthGroup.position.set(0, -0.32, 0.008);
  gulpMouthGroup.visible = false;
  const gulpCavityGeo = new SphereGeometry(0.115, 20, 16);
  const gulpCavity = new Mesh(gulpCavityGeo, gulpCavityMat);
  gulpCavity.scale.set(1.08, 1.18, 0.35);
  const gulpTongueGeo = new SphereGeometry(0.068, 16, 12);
  const gulpTongue = new Mesh(gulpTongueGeo, gulpTongueMat);
  gulpTongue.position.set(0, -0.055, 0.022);
  gulpTongue.scale.set(1.05, 0.62, 0.45);
  const gulpLipGeo = new SphereGeometry(0.024, 10, 8);
  const gulpLipShine = new Mesh(gulpLipGeo, pourOilMat);
  gulpLipShine.position.set(0.065, -0.088, 0.036);
  gulpLipShine.scale.set(0.85, 1.25, 0.65);
  gulpMouthGroup.add(gulpCavity, gulpTongue, gulpLipShine);
  host.faceGroup.add(gulpMouthGroup);
  disposables.push(gulpCavityGeo, gulpTongueGeo, gulpLipGeo);

  // ---------------------------------------------------------------------------
  // 5. Sculptural Mediterranean Olive Bough (Upper-Right on `spinPivot`)
  // ---------------------------------------------------------------------------
  const boughAnchor = new Group();
  const boughBaseX = 0.72;
  const boughBaseY = PAD_Y + 0.68;
  const boughBaseZ = superellipsoidZ(boughBaseX, 0.68) + 0.12;
  boughAnchor.position.set(boughBaseX, boughBaseY, boughBaseZ);
  boughAnchor.visible = initiallyActive;
  host.spinPivot.add(boughAnchor);

  const boughPivot = new Group();
  boughAnchor.add(boughPivot);

  const mainTwigCurve = new CatmullRomCurve3([
    new Vector3(-0.26, -0.06, -0.05),
    new Vector3(-0.08, 0.05, -0.02),
    new Vector3(0.11, 0.14, 0.01),
    new Vector3(0.28, 0.18, 0.0),
    new Vector3(0.42, 0.13, -0.04),
  ]);
  const mainTwigGeo = new TubeGeometry(mainTwigCurve, 22, 0.024, 10, false);
  const subTwigCurve = new CatmullRomCurve3([
    new Vector3(0.04, 0.11, -0.01),
    new Vector3(0.14, 0.0, 0.02),
    new Vector3(0.24, -0.1, 0.01),
  ]);
  const subTwigGeo = new TubeGeometry(subTwigCurve, 14, 0.017, 8, false);
  const mainTwigMesh = new Mesh(mainTwigGeo, twigMat);
  const subTwigMesh = new Mesh(subTwigGeo, twigMat);
  boughPivot.add(mainTwigMesh, subTwigMesh);

  const leafShape = new Shape();
  leafShape.moveTo(0, 0);
  leafShape.bezierCurveTo(-0.068, 0.1, -0.064, 0.27, 0, 0.42);
  leafShape.bezierCurveTo(0.064, 0.27, 0.068, 0.1, 0, 0);
  const leafGeo = new ExtrudeGeometry(leafShape, {
    depth: 0.014,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.008,
    bevelSegments: 3,
    curveSegments: 14,
  });
  leafGeo.translate(0, 0.02, -0.007);
  disposables.push(mainTwigGeo, subTwigGeo, leafGeo);

  const leafLayout: Array<{
    pos: [number, number, number];
    rot: [number, number, number];
    scale: number;
    silver: boolean;
  }> = [
    { pos: [-0.14, 0.01, -0.03], rot: [0.2, -0.24, 0.34], scale: 0.86, silver: true },
    { pos: [-0.02, 0.09, -0.03], rot: [0.16, -0.14, -0.12], scale: 1.04, silver: false },
    { pos: [0.1, 0.15, -0.02], rot: [0.14, 0.14, -0.58], scale: 1.0, silver: true },
    { pos: [0.24, 0.18, -0.02], rot: [0.1, 0.22, -1.04], scale: 0.94, silver: false },
    { pos: [0.38, 0.14, -0.04], rot: [0.04, 0.28, -1.52], scale: 0.84, silver: true },
    { pos: [0.16, 0.0, -0.02], rot: [-0.08, 0.24, -1.78], scale: 0.86, silver: false },
    { pos: [0.23, -0.1, -0.01], rot: [-0.14, 0.18, -2.18], scale: 0.78, silver: true },
  ];

  const leafRigs: LeafRig[] = [];
  const boughHitTargets: Mesh[] = [mainTwigMesh, subTwigMesh];
  for (let i = 0; i < leafLayout.length; i++) {
    const spec = leafLayout[i]!;
    const leaf = new Mesh(leafGeo, spec.silver ? leafSilverMat : leafTopMat);
    leaf.position.set(spec.pos[0], spec.pos[1], spec.pos[2]);
    leaf.rotation.set(spec.rot[0], spec.rot[1], spec.rot[2]);
    leaf.scale.setScalar(spec.scale);
    boughPivot.add(leaf);
    boughHitTargets.push(leaf);
    leafRigs.push({
      mesh: leaf,
      baseRot: spec.rot,
      baseScale: spec.scale,
      phase: i * 0.92,
    });
  }

  const fruitAttachments: Array<{
    attachPos: [number, number, number];
    baseRot: [number, number, number];
    scale: number;
  }> = [
    { attachPos: [-0.04, 0.04, 0.04], baseRot: [0.52, 0.18, -0.22], scale: 1.04 },
    { attachPos: [0.22, 0.15, 0.04], baseRot: [0.22, -0.14, 0.18], scale: 0.92 },
    { attachPos: [0.16, -0.05, 0.05], baseRot: [0.34, 0.1, -0.08], scale: 0.94 },
  ];

  const fruits: FruitRig[] = [];
  for (let i = 0; i < OLIVE_FRUIT_SPECS.length; i++) {
    const fSpec = OLIVE_FRUIT_SPECS[i]!;
    const att = fruitAttachments[i]!;

    const bodyMat = new MeshPhysicalMaterial({
      color: new Color(fSpec.bodyColor),
      emissive: new Color(fSpec.bodyEmissive),
      emissiveIntensity: 0.28,
      roughness: 0.11,
      metalness: 0.04,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.75,
      transparent: true,
      opacity: 1,
      depthWrite: true,
    });
    disposables.push(bodyMat);

    const pivot = new Group();
    pivot.position.set(att.attachPos[0], att.attachPos[1], att.attachPos[2]);
    boughPivot.add(pivot);

    const stem = new Mesh(stemGeo, twigMat);
    stem.position.set(0, -0.045, 0);
    pivot.add(stem);

    const fruitGroup = new Group();
    fruitGroup.position.set(0, -0.155, 0.02);
    fruitGroup.rotation.set(att.baseRot[0], att.baseRot[1], att.baseRot[2]);
    fruitGroup.scale.setScalar(att.scale);
    pivot.add(fruitGroup);

    const oliveMesh = new Mesh(oliveBodyGeo, bodyMat);
    oliveMesh.scale.set(0.84, 1.14, 0.84);
    fruitGroup.add(oliveMesh);

    if (fSpec.hasPimento) {
      const rimMesh = new Mesh(pimentoRimGeo, pimentoRimMat);
      rimMesh.position.set(0, 0.148, 0.022);
      rimMesh.rotation.x = 0.24;
      const pimMesh = new Mesh(pimentoGeo, pimentoMat);
      pimMesh.position.set(0, 0.156, 0.026);
      pimMesh.rotation.x = 0.24;
      fruitGroup.add(rimMesh, pimMesh);
    }

    const hitMesh = new Mesh(fruitHitGeo, invisibleHitMat);
    fruitGroup.add(hitMesh);

    fruits.push({
      pivot,
      fruitGroup,
      hitMesh,
      bodyMat,
      specIndex: i,
      baseRot: att.baseRot,
      baseScale: att.scale,
      swingZ: { value: 0, velocity: 0, target: 0 },
      swingX: { value: 0, velocity: 0, target: 0 },
      hoverSpring: { value: 0, velocity: 0, target: 0 },
      pluckedAt: 0,
    });
  }

  // ---------------------------------------------------------------------------
  // 6. Levitating Tuscan Glass & Brass Olive-Oil Cruet (Upper-Left in `mascotRoot`)
  // ---------------------------------------------------------------------------
  const cruetBasePos = new Vector3(-1.54, 0.44, 0.36);
  const cruetAnchor = new Group();
  cruetAnchor.position.copy(cruetBasePos);
  cruetAnchor.visible = showInitialExterior;
  host.mascotRoot.add(cruetAnchor);

  const cruetTiltPivot = new Group();
  cruetAnchor.add(cruetTiltPivot);

  const cruetProfile: Vector2[] = [
    new Vector2(0.004, -0.22),
    new Vector2(0.115, -0.22),
    new Vector2(0.165, -0.15),
    new Vector2(0.178, -0.05),
    new Vector2(0.148, 0.06),
    new Vector2(0.072, 0.15),
    new Vector2(0.058, 0.23),
    new Vector2(0.068, 0.265),
  ];
  const cruetGlassGeo = new LatheGeometry(cruetProfile, 26);

  const cruetOilProfile: Vector2[] = [
    new Vector2(0.004, -0.2),
    new Vector2(0.105, -0.2),
    new Vector2(0.148, -0.14),
    new Vector2(0.158, -0.05),
    new Vector2(0.132, 0.055),
    new Vector2(0.004, 0.055),
  ];
  const cruetOilGeo = new LatheGeometry(cruetOilProfile, 24);

  const handleCurve = new CatmullRomCurve3([
    new Vector3(-0.064, 0.2, 0),
    new Vector3(-0.22, 0.14, 0),
    new Vector3(-0.24, -0.02, 0),
    new Vector3(-0.155, -0.12, 0),
  ]);
  const handleGeo = new TubeGeometry(handleCurve, 18, 0.019, 10, false);

  const corkGeo = new CylinderGeometry(0.052, 0.046, 0.072, 16);
  const collarGeo = new CylinderGeometry(0.072, 0.072, 0.038, 20);
  const footGeo = new CylinderGeometry(0.124, 0.132, 0.024, 22);

  const spoutCurve = new CatmullRomCurve3([
    new Vector3(0.012, 0.265, 0),
    new Vector3(0.065, 0.34, 0.01),
    new Vector3(0.165, 0.38, 0.02),
    new Vector3(0.255, 0.345, 0.028),
  ]);
  const spoutGeo = new TubeGeometry(spoutCurve, 20, 0.018, 10, false);
  const spoutTipLocal = new Vector3(0.265, 0.338, 0.028);

  const spoutBeadGeo = new SphereGeometry(0.032, 14, 12);
  const cruetHitGeo = new SphereGeometry(0.42, 12, 10);

  const cruetGlassMesh = new Mesh(cruetGlassGeo, cruetGlassMat);
  const cruetOilMesh = new Mesh(cruetOilGeo, cruetOilMat);
  const cruetHandleMesh = new Mesh(handleGeo, cruetHandleMat);
  const cruetCorkMesh = new Mesh(corkGeo, corkMat);
  cruetCorkMesh.position.set(0, 0.265, 0);
  const cruetCollarMesh = new Mesh(collarGeo, brassMat);
  cruetCollarMesh.position.set(0, 0.245, 0);
  const cruetFootMesh = new Mesh(footGeo, brassMat);
  cruetFootMesh.position.set(0, -0.215, 0);
  const cruetSpoutMesh = new Mesh(spoutGeo, brassMat);
  const spoutBeadMesh = new Mesh(spoutBeadGeo, pourOilMat);
  spoutBeadMesh.position.copy(spoutTipLocal);
  const cruetHitMesh = new Mesh(cruetHitGeo, invisibleHitMat);
  cruetHitMesh.position.set(0.02, 0.06, 0);

  cruetTiltPivot.add(
    cruetOilMesh,
    cruetGlassMesh,
    cruetHandleMesh,
    cruetCorkMesh,
    cruetCollarMesh,
    cruetFootMesh,
    cruetSpoutMesh,
    spoutBeadMesh,
    cruetHitMesh,
  );
  const cruetHitTargets: Mesh[] = [cruetHitMesh, cruetGlassMesh, cruetOilMesh, cruetSpoutMesh];
  disposables.push(cruetGlassGeo, cruetOilGeo, handleGeo, corkGeo, collarGeo, footGeo, spoutGeo, spoutBeadGeo, cruetHitGeo);

  // Silky arched golden oil stream pouring straight into the mascot's open mouth!
  const pourBeadGeo = new SphereGeometry(0.044, 12, 10);
  const pourStreamMesh = new InstancedMesh(pourBeadGeo, pourOilMat, MAX_POUR_BEADS);
  pourStreamMesh.visible = false;
  pourStreamMesh.frustumCulled = false;
  host.mascotRoot.add(pourStreamMesh);
  disposables.push(pourBeadGeo);

  // ---------------------------------------------------------------------------
  // 7. Five Wide-Spaced Magnetic Golden Oil Drops Along Interactive Div Edges
  // ---------------------------------------------------------------------------
  const orbPts: Vector2[] = [];
  const dropSegs = 22;
  for (let i = 0; i <= dropSegs; i++) {
    const u = i / dropSegs;
    const y = (u - 0.38) * 0.21;
    const r = Math.sin(u * Math.PI) * Math.pow(1 - u, 0.36) * 0.095;
    orbPts.push(new Vector2(Math.max(0.001, r), y));
  }
  const orbGeo = new LatheGeometry(orbPts, 20);
  const orbCoreGeo = new SphereGeometry(0.044, 12, 10);
  const orbCoreMat = new MeshBasicMaterial({
    color: new Color(0xfff7b2),
    transparent: true,
    opacity: 0.65,
    depthWrite: false,
  });
  disposables.push(orbGeo, orbCoreGeo, orbCoreMat);

  const orbsGroup = new Group();
  orbsGroup.visible = showInitialExterior;
  host.mascotRoot.add(orbsGroup);

  const orbs: OrbState[] = [];
  for (let i = 0; i < OLIVE_ORB_SLOTS.length; i++) {
    const orbMat = new MeshPhysicalMaterial({
      color: new Color(0xffc912),
      emissive: new Color(0xc78400),
      emissiveIntensity: 0.55,
      roughness: 0.07,
      metalness: 0.12,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      iridescence: 0.4,
      iridescenceIOR: 1.38,
      iridescenceThicknessRange: [180, 440],
      envMapIntensity: 1.65,
      transparent: true,
      opacity: 0.98,
      depthWrite: true,
    });
    disposables.push(orbMat);

    const g = new Group();
    const bodyMesh = new Mesh(orbGeo, orbMat);
    const innerGlint = new Mesh(orbCoreGeo, orbCoreMat);
    innerGlint.position.set(0.015, -0.015, 0.012);
    g.add(bodyMesh, innerGlint);
    orbsGroup.add(g);

    orbs.push({
      group: g,
      bodyMesh,
      bodyMat: orbMat,
      slotIndex: i,
      poppedAt: 0,
      hoverSpring: { value: 0, velocity: 0, target: 0 },
      offsetPos: new Vector3(),
      offsetVel: new Vector3(),
      worldPos: new Vector3(),
    });
  }

  // ---------------------------------------------------------------------------
  // 8. FX Pools: Golden Drip/Splash Drops, Olive Leaves, Flying Mouth-Toss Olives,
  //    Overflow Spilled Olives, Orb Streaks, Ripple Halos, Sunbeam Aura
  // ---------------------------------------------------------------------------
  const fxGroup = new Group();
  fxGroup.visible = showInitialExterior;
  host.mascotRoot.add(fxGroup);

  const splashGeo = new SphereGeometry(0.036, 10, 8);
  const splashMesh = new InstancedMesh(splashGeo, splashMat, OLIVE_MAX_SPLASH_DROPS);
  splashMesh.frustumCulled = false;
  fxGroup.add(splashMesh);

  const confettiLeafGeo = leafGeo.clone();
  confettiLeafGeo.scale(0.38, 0.38, 0.45);
  confettiLeafGeo.center();
  const confettiMesh = new InstancedMesh(confettiLeafGeo, confettiMat, OLIVE_MAX_LEAF_CONFETTI);
  confettiMesh.frustumCulled = false;
  fxGroup.add(confettiMesh);
  disposables.push(splashGeo, confettiLeafGeo);

  const splashDrops: SplashDrop[] = [];
  for (let i = 0; i < OLIVE_MAX_SPLASH_DROPS; i++) {
    splashDrops.push({
      active: false,
      pos: new Vector3(),
      vel: new Vector3(),
      age: 0,
      life: 1,
      baseScale: 1,
      colorHex: 0xffd41c,
    });
  }

  const leafConfetti: LeafConfetti[] = [];
  for (let i = 0; i < OLIVE_MAX_LEAF_CONFETTI; i++) {
    leafConfetti.push({
      active: false,
      pos: new Vector3(),
      vel: new Vector3(),
      rot: new Vector3(),
      rotVel: new Vector3(),
      age: 0,
      life: 1,
      baseScale: 1,
      colorHex: 0x6e8a46,
      seed: i * 1.37,
    });
  }

  // Flying plucked olives arcing straight into the mascot's open mouth!
  const flyingOlives: FlyingOlive[] = [];
  for (let i = 0; i < MAX_FLYING_OLIVES; i++) {
    const g = new Group();
    g.visible = false;
    const mat = new MeshPhysicalMaterial({
      color: new Color(0x82a63c),
      emissive: new Color(0x374d12),
      emissiveIntensity: 0.34,
      roughness: 0.12,
      metalness: 0.04,
      clearcoat: 1.0,
      transparent: true,
      opacity: 1,
      depthWrite: true,
    });
    disposables.push(mat);

    const body = new Mesh(oliveBodyGeo, mat);
    body.scale.set(0.84, 1.14, 0.84);
    const rim = new Mesh(pimentoRimGeo, pimentoRimMat);
    rim.position.set(0, 0.148, 0.022);
    rim.rotation.x = 0.24;
    const pim = new Mesh(pimentoGeo, pimentoMat);
    pim.position.set(0, 0.156, 0.026);
    pim.rotation.x = 0.24;
    g.add(body, rim, pim);
    fxGroup.add(g);

    flyingOlives.push({
      active: false,
      group: g,
      bodyMat: mat,
      pimentoMesh: pim,
      rimMesh: rim,
      start: new Vector3(),
      ctrl: new Vector3(),
      end: new Vector3(),
      age: 0,
      duration: 0.42,
      specIndex: 0,
      oilBurstColor: 0xffcc18,
      hasPimento: true,
      spinSign: 1,
    });
  }

  // Swallowed olives gently rolling/spilling over the top rim with the overflowing golden oil!
  const spilledOlives: SpilledOlive[] = [];
  for (let i = 0; i < MAX_SPILLED_OLIVES; i++) {
    const g = new Group();
    g.visible = false;
    const mat = new MeshPhysicalMaterial({
      color: new Color(0x82a63c),
      emissive: new Color(0x374d12),
      emissiveIntensity: 0.38,
      roughness: 0.1,
      metalness: 0.04,
      clearcoat: 1.0,
      transparent: true,
      opacity: 1,
      depthWrite: true,
    });
    disposables.push(mat);

    const body = new Mesh(oliveBodyGeo, mat);
    body.scale.set(0.8, 1.08, 0.8);
    const rim = new Mesh(pimentoRimGeo, pimentoRimMat);
    rim.position.set(0, 0.142, 0.022);
    rim.rotation.x = 0.24;
    const pim = new Mesh(pimentoGeo, pimentoMat);
    pim.position.set(0, 0.15, 0.026);
    pim.rotation.x = 0.24;
    g.add(body, rim, pim);
    fxGroup.add(g);

    spilledOlives.push({
      active: false,
      group: g,
      bodyMat: mat,
      pimentoMesh: pim,
      rimMesh: rim,
      pos: new Vector3(),
      vel: new Vector3(),
      rot: new Vector3(),
      rotVel: new Vector3(),
      age: 0,
      life: 1.5,
      baseScale: 0.9,
    });
  }

  // Liquid-gold orb absorption streaks aiming right into the open mouth
  const streakGeo = new SphereGeometry(0.052, 12, 10);
  streakGeo.scale(0.82, 1.65, 0.82);
  disposables.push(streakGeo);
  const orbStreaks: OrbStreak[] = [];
  for (let i = 0; i < MAX_ORB_STREAKS; i++) {
    const m = new Mesh(streakGeo, pourOilMat);
    m.visible = false;
    fxGroup.add(m);
    orbStreaks.push({
      active: false,
      mesh: m,
      start: new Vector3(),
      ctrl: new Vector3(),
      end: new Vector3(),
      age: 0,
      duration: 0.32,
    });
  }

  const rippleRings: RippleRing[] = [];
  for (let i = 0; i < MAX_RIPPLE_RINGS; i++) {
    const mat = new SpriteMaterial({
      map: ringWaveTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    disposables.push(mat);
    const sp = new Sprite(mat);
    sp.visible = false;
    fxGroup.add(sp);
    rippleRings.push({
      active: false,
      sprite: sp,
      mat,
      origin: new Vector3(),
      age: 0,
      duration: 0.58,
      maxScale: 1.15,
    });
  }

  // Backlight Tuscan Sunbeam Aura
  const auraSprite = new Sprite(auraMat);
  auraSprite.position.set(0, PAD_Y, -0.58);
  auraSprite.scale.setScalar(2.2);
  auraSprite.visible = showInitialExterior;
  host.mascotRoot.add(auraSprite);

  // Warm golden cheek blushes & eye-corner star sparkles (on `faceGroup`)
  const leftBlush = new Sprite(blushMat);
  leftBlush.position.set(-host.eyeSpacing - 0.16, host.eyeY - 0.18, 0.016);
  leftBlush.scale.set(0.34, 0.24, 1);
  leftBlush.visible = false;
  const rightBlush = new Sprite(blushMat);
  rightBlush.position.set(host.eyeSpacing + 0.16, host.eyeY - 0.18, 0.016);
  rightBlush.scale.set(0.34, 0.24, 1);
  rightBlush.visible = false;

  const starGeo = createStarSparkleGeometry();
  const leftEyeSparkle = new Mesh(starGeo, eyeSparkleMat);
  leftEyeSparkle.position.set(-host.eyeSpacing - 0.17, host.eyeY + 0.14, 0.032);
  leftEyeSparkle.visible = false;
  const rightEyeSparkle = new Mesh(starGeo, eyeSparkleMat);
  rightEyeSparkle.position.set(host.eyeSpacing + 0.17, host.eyeY + 0.14, 0.032);
  rightEyeSparkle.visible = false;
  host.faceGroup.add(leftBlush, rightBlush, leftEyeSparkle, rightEyeSparkle);
  disposables.push(starGeo);

  // ---------------------------------------------------------------------------
  // 9. State, Springs & Reusable Scratch Objects (zero GC per frame)
  // ---------------------------------------------------------------------------
  let active = initiallyActive;
  let reducedMotionActive = false;
  let pointerInside = false;
  let idleAfterLeaveSec = 0;

  let harvestCharge = 0;
  let harvestStartedAt = -1e9;
  let climaxSpillFired = false;
  const rivuletDripCooldowns = new Float32Array(OLIVE_OVERFLOW_RIVULET_COUNT);
  let pourStartedAt = -1e9;
  let pourHappyPending = false;
  let pourSplashCooldown = 0;
  let bellyOliveCursor = 0;

  // Strictly monotonic accumulated clocks (zero phase-jump bugs!)
  let oilClock = 0;
  let bubbleClock = 0;
  let leafClock = 0;
  let breatheClock = 0;
  let bellyFloatClock = 0;
  let bellySwirlPhase = 0;
  let whirlpoolEnergy = 0;

  const propsSpring: Spring1D = {
    value: initiallyActive ? 1 : 0,
    velocity: 0,
    target: initiallyActive ? 1 : 0,
  };
  const oilFillSpring: Spring1D = {
    value: OLIVE_BASE_FILL,
    velocity: 0,
    target: OLIVE_BASE_FILL,
  };
  const sloshXSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const sloshZSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const boughShakeZ: Spring1D = { value: 0, velocity: 0, target: 0 };
  const boughShakeX: Spring1D = { value: 0, velocity: 0, target: 0 };
  const cruetHoverSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const cruetHopSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const oilGlowSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const gulpMouthSpring: Spring1D = { value: 0, velocity: 0, target: 0 };

  let hoveredOrbIdx = -1;
  let hoveredFruitIdx = -1;
  let hoveredCruet = false;
  let hasCursorWorld = false;
  let cursorWorldX = 0;
  let cursorWorldY = 0;
  let cursorVelX = 0;
  let cursorVelY = 0;

  const baseCoreColor = new Color(SPEC.coreColor);
  const goldCoreColor = new Color(0xdca91a);
  const baseCoreEmissive = new Color(SPEC.coreEmissive);
  const goldCoreEmissive = new Color(0xc98b00);
  const baseLightColor = new Color(0xe0cc48);
  const sunLightColor = new Color(0xffe45e);
  const baseOilEmissive = new Color(0xffad00);
  const hotOilEmissive = new Color(0xffcc14);

  const raycaster = new Raycaster();
  const pointerNdc = new Vector2();
  const tmpVec = new Vector3();
  const tmpVec2 = new Vector3();
  const tmpVec3 = new Vector3();
  const tmpVec4 = new Vector3();
  const tmpMouthRoot = new Vector3();
  const tmpNormal = new Vector3();
  const tmpEuler = new Euler();
  const tmpQuat = new Quaternion();
  const invSpinQuat = new Quaternion();
  const targetLocalUp = new Vector3(0, 1, 0);
  const fluidUp = new Vector3(0, 1, 0);
  const fluidT1 = new Vector3(1, 0, 0);
  const fluidT2 = new Vector3(0, 0, 1);
  const tmpMat = new Matrix4();
  const tmpScale = new Vector3();
  const tmpColor = new Color();
  const upAxis = new Vector3(0, 1, 0);
  const frontAxis = new Vector3(0, 0, 1);

  const containerEl = host.canvas.parentElement;

  // ---------------------------------------------------------------------------
  // 10. Helper Functions
  // ---------------------------------------------------------------------------
  function getOrbSpreadScale(): number {
    const rect = containerEl?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return 1;
    // Container half-height is 1.565 world units; keep wide-edge drops right inside the interactive div bounds
    const halfWorldX = (rect.width / rect.height) * 1.565;
    return Math.max(0.56, Math.min(1.04, (halfWorldX - 0.36) / 3.55));
  }

  function clientToNdc(clientX: number, clientY: number, out: Vector2): boolean {
    const rect = host.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    out.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    return true;
  }

  function getMouthPosInRoot(out: Vector3): Vector3 {
    mouthTargetAnchor.getWorldPosition(out);
    host.mascotRoot.worldToLocal(out);
    return out;
  }

  function findOrbAtNdc(ndc: Vector2): number {
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = 0; i < orbs.length; i++) {
      const orb = orbs[i]!;
      if (orb.poppedAt > 0 || !orb.group.visible) continue;
      orb.group.getWorldPosition(orb.worldPos);
      tmpVec.copy(orb.worldPos).project(host.camera);
      const d = Math.hypot(tmpVec.x - ndc.x, tmpVec.y - ndc.y);
      if (d < 0.16 && d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  function findFruitAtNdc(ndc: Vector2): number {
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = 0; i < fruits.length; i++) {
      const f = fruits[i]!;
      if (f.pluckedAt > 0 || !f.fruitGroup.visible) continue;
      f.fruitGroup.getWorldPosition(tmpVec2);
      tmpVec.copy(tmpVec2).project(host.camera);
      const d = Math.hypot(tmpVec.x - ndc.x, tmpVec.y - ndc.y);
      if (d < 0.16 && d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  function isCruetAtNdc(ndc: Vector2): boolean {
    if (!cruetAnchor.visible) return false;
    cruetAnchor.getWorldPosition(tmpVec2);
    tmpVec.copy(tmpVec2).project(host.camera);
    if (Math.hypot(tmpVec.x - ndc.x, tmpVec.y - ndc.y) < 0.24) {
      return true;
    }
    raycaster.setFromCamera(ndc, host.camera);
    return raycaster.intersectObjects(cruetHitTargets, false).length > 0;
  }

  function spawnRipple(originInRoot: Vector3, maxScale = 1.05, duration = 0.56) {
    let slot = rippleRings.find((r) => !r.active);
    if (!slot) {
      slot = rippleRings.reduce((a, b) => (a.age > b.age ? a : b));
    }
    slot.active = true;
    slot.origin.copy(originInRoot);
    slot.age = 0;
    slot.duration = duration;
    slot.maxScale = maxScale;
    slot.sprite.position.copy(originInRoot);
    slot.sprite.visible = true;
  }

  function spawnFallingDrip(originInRoot: Vector3, vx = 0, vy = -0.35, baseScale = 1.05) {
    for (let i = 0; i < splashDrops.length; i++) {
      const s = splashDrops[i]!;
      if (s.active) continue;
      s.active = true;
      s.pos.copy(originInRoot);
      s.vel.set(vx, vy, (Math.random() - 0.5) * 0.12);
      s.age = 0;
      s.life = 0.72 + Math.random() * 0.28;
      s.baseScale = baseScale;
      s.colorHex = nextOilColor(i);
      splashMesh.setColorAt(i, tmpColor.setHex(s.colorHex));
      if (splashMesh.instanceColor) splashMesh.instanceColor.needsUpdate = true;
      return;
    }
  }

  function spawnSplashBurst(originInRoot: Vector3, count: number, speedScale = 1.0, seedOffset = 0, forcedColor?: number) {
    let spawned = 0;
    for (let i = 0; i < splashDrops.length && spawned < count; i++) {
      const s = splashDrops[i]!;
      if (s.active) continue;
      s.active = true;
      s.pos.copy(originInRoot);
      const theta = ((spawned + seedOffset * 0.37) / Math.max(1, count)) * Math.PI * 2 + (Math.random() - 0.5) * 0.65;
      const spd = (0.7 + Math.random() * 1.25) * speedScale;
      s.vel.set(
        Math.cos(theta) * spd,
        Math.sin(theta) * spd * 0.7 + (0.55 + Math.random() * 0.65) * speedScale,
        (Math.random() - 0.5) * 0.8 * speedScale,
      );
      s.age = 0;
      s.life = 0.52 + Math.random() * 0.48;
      s.baseScale = 0.65 + Math.random() * 0.68;
      s.colorHex = forcedColor ?? nextOilColor(spawned + seedOffset);
      splashMesh.setColorAt(i, tmpColor.setHex(s.colorHex));
      spawned++;
    }
    if (spawned > 0 && splashMesh.instanceColor) {
      splashMesh.instanceColor.needsUpdate = true;
    }
  }

  function spawnLeafConfettiBurst(originInRoot: Vector3, count: number, speedScale = 1.0) {
    const palette = [0x6e8a46, 0x97af72, 0xf3edcf, 0xffd41c];
    let spawned = 0;
    for (let i = 0; i < leafConfetti.length && spawned < count; i++) {
      const c = leafConfetti[i]!;
      if (c.active) continue;
      c.active = true;
      c.pos.copy(originInRoot);
      const a = Math.random() * Math.PI * 2;
      const spd = (0.75 + Math.random() * 0.95) * speedScale;
      c.vel.set(Math.cos(a) * spd, (0.9 + Math.random() * 0.85) * speedScale, (Math.random() - 0.5) * 0.8);
      c.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      c.rotVel.set((Math.random() - 0.5) * 5.0, (Math.random() - 0.5) * 5.0, (Math.random() - 0.5) * 6.0);
      c.age = 0;
      c.life = 1.2 + Math.random() * 0.85;
      c.baseScale = 0.7 + Math.random() * 0.5;
      c.colorHex = palette[(i + spawned) % palette.length] ?? 0x6e8a46;
      confettiMesh.setColorAt(i, tmpColor.setHex(c.colorHex));
      spawned++;
    }
    if (spawned > 0 && confettiMesh.instanceColor) {
      confettiMesh.instanceColor.needsUpdate = true;
    }
  }

  function addSwallowedBellyOlive(specIndex: number) {
    const spec = OLIVE_FRUIT_SPECS[specIndex % OLIVE_FRUIT_SPECS.length]!;
    let slot = bellyOlives.find((b) => !b.active);
    if (!slot) {
      slot = bellyOlives[bellyOliveCursor % bellyOlives.length]!;
    }
    bellyOliveCursor++;
    slot.active = true;
    slot.specIndex = specIndex % OLIVE_FRUIT_SPECS.length;
    slot.age = 0;
    slot.dropOffsetY = 0.28;
    slot.bodyMat.color.setHex(
      spec.cultivar === "kalamata" ? 0x6e1f4a : spec.cultivar === "castelvetrano" ? 0x99d926 : 0x6ca820,
    );
    slot.bodyMat.emissive.setHex(
      spec.cultivar === "kalamata" ? 0x4d0d32 : spec.cultivar === "castelvetrano" ? 0x4e750b : 0x32570a,
    );
    slot.bodyMat.emissiveIntensity = spec.cultivar === "kalamata" ? 1.0 : 0.92;
    slot.pimentoMesh.visible = spec.hasPimento;
    slot.rimMesh.visible = spec.hasPimento;
    slot.group.visible = true;
  }

  function spillBellyOlivesOverRim() {
    // Gently spill any swallowed olives over the brimming top edge with the overflowing golden oil!
    let idx = 0;
    for (const bo of bellyOlives) {
      if (!bo.active) continue;
      const sp = spilledOlives[idx % spilledOlives.length];
      if (sp) {
        const spec = OLIVE_FRUIT_SPECS[bo.specIndex]!;
        sp.active = true;
        const side = bo.laneX >= 0 ? 1 : -1;
        sp.pos.set(bo.laneX * 1.15, PAD_Y + 0.78, 0.32);
        sp.vel.set(side * (0.45 + Math.random() * 0.45), 0.72 + Math.random() * 0.35, 0.26 + Math.random() * 0.16);
        sp.rot.set(Math.random() * 2, Math.random() * 2, Math.random() * 2);
        sp.rotVel.set((Math.random() - 0.5) * 4.5, (Math.random() - 0.5) * 4.5, -side * (3.5 + Math.random() * 2.5));
        sp.age = 0;
        sp.life = 1.55;
        sp.baseScale = 0.88;
        sp.bodyMat.color.setHex(spec.bodyColor);
        sp.bodyMat.emissive.setHex(spec.bodyEmissive);
        sp.pimentoMesh.visible = spec.hasPimento;
        sp.rimMesh.visible = spec.hasPimento;
        sp.group.position.copy(sp.pos);
        sp.group.visible = true;
        idx++;
      }
      bo.active = false;
      bo.group.visible = false;
    }
  }

  function currentFillProgress(): number {
    return Math.max(0, Math.min(1, (oilFillSpring.value - OLIVE_BASE_FILL) / (1 - OLIVE_BASE_FILL)));
  }

  function triggerHarvestClimax(now: number) {
    harvestStartedAt = now;
    climaxSpillFired = false;
    rivuletDripCooldowns.fill(0);
    oilFillSpring.target = 1.0;
    oilGlowSpring.value = 1.1;
    sloshXSpring.velocity += 4.2;
    sloshZSpring.velocity += 2.2;
    boughShakeZ.velocity += 1.6;
    cruetHopSpring.velocity += 2.8;

    // Stay facing cleanly forward with an ecstatic happy smile while golden oil naturally overflows down the glass!
    host.hopSpring.velocity = 2.6;
    host.squashSpring.value = 0.9;
    host.squashSpring.velocity = 4.6;
    host.spinVel.set(-0.6, 0, 0);
    host.setExpression("happy", 3400);
    sound.playHarvestOverflow();
  }

  function addHarvestEnergy(now: number, delta: number): boolean {
    const climaxActive = now - harvestStartedAt < OLIVE_HARVEST_DURATION_S * 1000;
    if (climaxActive) {
      oilGlowSpring.value = Math.min(1.25, oilGlowSpring.value + 0.3);
      return true;
    }
    const res = advanceHarvestCharge(harvestCharge, delta, OLIVE_HARVEST_THRESHOLD);
    harvestCharge = res.nextCharge;
    oilFillSpring.target = res.triggeredHarvest
      ? 1.0
      : evaluateOilFillLevel(harvestCharge, OLIVE_HARVEST_THRESHOLD, OLIVE_BASE_FILL);
    if (res.triggeredHarvest) {
      triggerHarvestClimax(now);
      return true;
    }
    return false;
  }

  function triggerCruetPour(now: number, boostCharge: boolean) {
    pourStartedAt = now;
    pourHappyPending = true;
    pourSplashCooldown = 0;
    cruetHopSpring.velocity += 3.2;
    oilGlowSpring.value = Math.min(1.1, oilGlowSpring.value + 0.45);
    sloshXSpring.velocity += 4.8;
    sloshZSpring.velocity += 2.2;
    const prevHarvestAt = harvestStartedAt;
    if (boostCharge) {
      if (!addHarvestEnergy(now, 1.15)) {
        host.setExpression("surprised", Math.round(OLIVE_POUR_DURATION_S * 900));
      } else {
        pourHappyPending = false;
      }
    } else {
      pourHappyPending = false;
    }
    if (harvestStartedAt === prevHarvestAt) {
      sound.playCruetPour(currentFillProgress());
    }
  }

  function pluckFruit(idx: number, now: number) {
    const f = fruits[idx];
    const spec = OLIVE_FRUIT_SPECS[idx];
    if (!f || !spec || f.pluckedAt > 0) return;

    f.pluckedAt = now;
    f.hoverSpring.target = 0;
    f.fruitGroup.visible = false;
    boughShakeZ.velocity += 2.6;
    boughShakeX.velocity += 1.4;

    f.fruitGroup.getWorldPosition(tmpVec);
    host.mascotRoot.worldToLocal(tmpVec);
    getMouthPosInRoot(tmpMouthRoot);

    let proj = flyingOlives.find((p) => !p.active);
    if (!proj) proj = flyingOlives[0]!;
    proj.active = true;
    proj.start.copy(tmpVec);
    proj.end.copy(tmpMouthRoot);
    proj.ctrl.set(
      (tmpVec.x + tmpMouthRoot.x) * 0.5 + 0.24,
      Math.max(tmpVec.y, tmpMouthRoot.y) + 0.55,
      Math.max(tmpVec.z, tmpMouthRoot.z) + 0.42,
    );
    proj.age = 0;
    proj.duration = 0.42;
    proj.specIndex = idx;
    proj.oilBurstColor = spec.oilBurstColor;
    proj.hasPimento = spec.hasPimento;
    proj.spinSign = idx % 2 === 0 ? 1 : -1;
    proj.bodyMat.color.setHex(spec.bodyColor);
    proj.bodyMat.emissive.setHex(spec.bodyEmissive);
    proj.pimentoMesh.visible = spec.hasPimento;
    proj.rimMesh.visible = spec.hasPimento;
    proj.group.position.copy(tmpVec);
    proj.group.scale.setScalar(f.baseScale);
    proj.group.visible = true;

    spawnLeafConfettiBurst(tmpVec, 2, 0.6);
    sound.playOlivePluck(idx);
    host.hopSpring.velocity = 2.6;
    host.spinVel.y = -1.0;
    host.spinVel.x = -1.1;
    if (now - harvestStartedAt >= OLIVE_HARVEST_DURATION_S * 1000) {
      host.setExpression("surprised", 480);
    }
  }

  function popOrb(idx: number, now: number) {
    const orb = orbs[idx];
    if (!orb || orb.poppedAt > 0) return;

    orb.poppedAt = now;
    orb.hoverSpring.target = 0;
    orb.group.visible = false;

    const originInRoot = tmpVec.copy(orb.group.position);
    getMouthPosInRoot(tmpMouthRoot);
    spawnSplashBurst(originInRoot, 10, 0.9, idx);
    spawnRipple(originInRoot, 0.88, 0.45);

    let streak = orbStreaks.find((s) => !s.active);
    if (!streak) streak = orbStreaks[0]!;
    streak.active = true;
    streak.start.copy(originInRoot);
    streak.end.copy(tmpMouthRoot);
    streak.ctrl.set(
      (originInRoot.x + tmpMouthRoot.x) * 0.5,
      Math.max(originInRoot.y, tmpMouthRoot.y) + 0.45,
      0.56,
    );
    streak.age = 0;
    streak.duration = 0.36;
    streak.mesh.position.copy(originInRoot);
    streak.mesh.visible = true;

    sloshXSpring.velocity += (originInRoot.x >= 0 ? -1 : 1) * 6.5;
    sloshZSpring.velocity += 2.8;
    oilGlowSpring.value = Math.min(1.15, oilGlowSpring.value + 0.5);

    host.hopSpring.velocity = 3.0;
    host.squashSpring.value = 0.87;
    host.squashSpring.velocity = 5.6;
    host.spinVel.y = originInRoot.x >= 0 ? -1.4 : 1.4;

    if (!addHarvestEnergy(now, 0.5)) {
      host.setExpression("surprised", 420);
      sound.playOrbPop(currentFillProgress());
    }
  }

  // ---------------------------------------------------------------------------
  // 11. Passive Container Pointer Tracking (Viscous Orb Magnet + Gentle Breeze)
  // ---------------------------------------------------------------------------
  const onContainerPointerMove = (e: PointerEvent) => {
    if (!active || isCompact || reducedMotionActive) return;
    if (!clientToNdc(e.clientX, e.clientY, pointerNdc)) return;
    pointerInside = true;
    idleAfterLeaveSec = 0;

    raycaster.setFromCamera(pointerNdc, host.camera);
    const dirZ = raycaster.ray.direction.z;
    if (Math.abs(dirZ) > 1e-4) {
      const dist = (0.3 - raycaster.ray.origin.z) / dirZ;
      tmpVec.copy(raycaster.ray.origin).addScaledVector(raycaster.ray.direction, dist);
      if (hasCursorWorld) {
        const vx = Math.max(-5.5, Math.min(5.5, (tmpVec.x - cursorWorldX) * 16));
        const vy = Math.max(-5.5, Math.min(5.5, (tmpVec.y - cursorWorldY) * 16));
        cursorVelX = cursorVelX * 0.45 + vx * 0.55;
        cursorVelY = cursorVelY * 0.45 + vy * 0.55;

        if (tmpVec.x > 0.35 && tmpVec.x < 1.8 && tmpVec.y > 0.15) {
          boughShakeZ.target = Math.max(-0.32, Math.min(0.32, -cursorVelX * 0.055));
          for (const f of fruits) {
            if (f.pluckedAt === 0) {
              f.swingZ.velocity += Math.max(-1.1, Math.min(1.1, -vx * 0.1));
            }
          }
        } else {
          boughShakeZ.target = 0;
        }
        sloshXSpring.velocity += Math.max(-1.6, Math.min(1.6, vx * 0.08));
      } else {
        hasCursorWorld = true;
      }
      cursorWorldX = tmpVec.x;
      cursorWorldY = tmpVec.y;
    }

    hoveredOrbIdx = findOrbAtNdc(pointerNdc);
    hoveredFruitIdx = hoveredOrbIdx < 0 ? findFruitAtNdc(pointerNdc) : -1;
    hoveredCruet = hoveredOrbIdx < 0 && hoveredFruitIdx < 0 ? isCruetAtNdc(pointerNdc) : false;

    for (let i = 0; i < orbs.length; i++) {
      orbs[i]!.hoverSpring.target = i === hoveredOrbIdx ? 1 : 0;
    }
    for (let i = 0; i < fruits.length; i++) {
      fruits[i]!.hoverSpring.target = i === hoveredFruitIdx ? 1 : 0;
    }
    cruetHoverSpring.target = hoveredCruet ? 1 : 0;
  };
  containerEl?.addEventListener("pointermove", onContainerPointerMove, { passive: true });

  // ---------------------------------------------------------------------------
  // 12. Geometry & Per-Frame Updaters (Full 3D World-Gravity Liquid Physics!)
  // ---------------------------------------------------------------------------
  function stepFluidGravityBasis(sloshX: number, sloshZ: number, dt: number) {
    // Transform world-up (0, +1, 0) into spinPivot's local space so oil ALWAYS obeys real world gravity!
    invSpinQuat.copy(host.spinPivot.quaternion).invert();
    targetLocalUp.set(0, 1, 0).applyQuaternion(invSpinQuat).normalize();

    // Smooth viscous flow lag so flipping the mascot upside-down visibly pours oil down toward the new bottom
    const follow = dt > 0 ? 1 - Math.exp(-8.5 * dt) : 1;
    if (fluidUp.dot(targetLocalUp) < -0.92) {
      fluidUp.x += 0.08;
    }
    fluidUp.lerp(targetLocalUp, follow);
    if (fluidUp.lengthSq() < 1e-4) {
      fluidUp.copy(targetLocalUp);
    } else {
      fluidUp.normalize();
    }

    // Build orthonormal tangent basis (fluidT1, fluidT2) perpendicular to `fluidUp`
    if (Math.abs(fluidUp.z) < 0.9) {
      fluidT1.set(0, 0, 1).cross(fluidUp).normalize();
    } else {
      fluidT1.set(1, 0, 0).cross(fluidUp).normalize();
    }
    fluidT2.copy(fluidUp).cross(fluidT1).normalize();

    // Apply soft pendulum slosh tilt perpendicular to gravity normal
    const tilt1 = Math.max(-0.46, Math.min(0.46, sloshX * 0.32));
    const tilt2 = Math.max(-0.38, Math.min(0.38, sloshZ * 0.26));
    fluidUp.addScaledVector(fluidT1, tilt1).addScaledVector(fluidT2, tilt2).normalize();
    // Re-orthogonalize tangents to the sloshed normal
    if (Math.abs(fluidUp.z) < 0.9) {
      fluidT1.set(0, 0, 1).cross(fluidUp).normalize();
    } else {
      fluidT1.set(1, 0, 0).cross(fluidUp).normalize();
    }
    fluidT2.copy(fluidUp).cross(fluidT1).normalize();
  }

  function updateInternalOilMesh(fillLevel: number, wavePhase: number, waveAmp: number) {
    if (!oilPosAttr || !oilNormAttr) return;
    const ux = fluidUp.x;
    const uy = fluidUp.y;
    const uz = fluidUp.z;
    const t1x = fluidT1.x;
    const t1y = fluidT1.y;
    const t1z = fluidT1.z;
    const t2x = fluidT2.x;
    const t2y = fluidT2.y;
    const t2z = fluidT2.z;

    // Exact support extent along `fluidUp` + extreme vertex `p_max` (convex interior reference!)
    let maxH = -Infinity;
    let maxX = 0;
    let maxY = OIL_RY;
    let maxZ = 0;
    for (let i = 0; i < oilVertexCount; i++) {
      const i3 = i * 3;
      const bx = oilRestPos[i3]!;
      const by = oilRestPos[i3 + 1]!;
      const bz = oilRestPos[i3 + 2]!;
      const h = bx * ux + by * uy + bz * uz;
      if (h > maxH) {
        maxH = h;
        maxX = bx;
        maxY = by;
        maxZ = bz;
      }
    }
    const safeMaxH = Math.max(0.1, maxH);
    const clampedFill = Math.max(0.06, Math.min(1, fillLevel));
    const levelH = -safeMaxH * 0.94 + clampedFill * (safeMaxH * 1.88);

    for (let i = 0; i < oilVertexCount; i++) {
      const i3 = i * 3;
      const bx = oilRestPos[i3]!;
      const by = oilRestPos[i3 + 1]!;
      const bz = oilRestPos[i3 + 2]!;

      const h = bx * ux + by * uy + bz * uz;
      const c1 = bx * t1x + by * t1y + bz * t1z;
      const c2 = bx * t2x + by * t2y + bz * t2z;
      const ripple =
        Math.sin(c1 * 4.4 + wavePhase) * waveAmp + Math.cos(c2 * 5.2 - wavePhase * 0.82) * (waveAmp * 0.45);
      const capH = Math.max(-safeMaxH * 0.92, Math.min(safeMaxH * 0.95, levelH + ripple));

      if (h > capH) {
        const excess = h - capH;
        const qx = bx - excess * ux;
        const qy = by - excess * uy;
        const qz = bz - excess * uz;
        // Exact interior centroid on the plane `dot(c, u) = capH` (guaranteed inside convex superellipsoid!)
        const ratio = capH / safeMaxH;
        const cx = maxX * ratio;
        const cy = maxY * ratio;
        const cz = maxZ * ratio;
        const s = clampSegmentInsideSuperellipsoid(cx, cy, cz, qx, qy, qz, OIL_RX, OIL_RY, OIL_RZ);
        oilPosAttr.setXYZ(i, cx + (qx - cx) * s, cy + (qy - cy) * s, cz + (qz - cz) * s);
        oilNormAttr.setXYZ(i, ux, uy, uz);
      } else {
        oilPosAttr.setXYZ(i, bx, by, bz);
        oilNormAttr.setXYZ(i, oilRestNorm[i3]!, oilRestNorm[i3 + 1]!, oilRestNorm[i3 + 2]!);
      }
    }
    oilPosAttr.needsUpdate = true;
    oilNormAttr.needsUpdate = true;
  }

  function updateOverflowRivulets(scale: number, flowProgress: number, activeClimax: boolean, dt: number) {
    if (!activeClimax || flowProgress <= 0.01 || scale <= 0.015) {
      overflowRivuletsMesh.visible = false;
      return;
    }

    let anyVisible = false;
    for (let r = 0; r < OLIVE_OVERFLOW_RIVULET_COUNT; r++) {
      const track = OLIVE_OVERFLOW_TRACKS[r]!;
      const [startX, meanderAmp, meanderFreq, startDelay, speed, thickness, phase] = track;
      const rv = evaluateOverflowRivulet(flowProgress, startDelay, speed);

      if (rivuletDripCooldowns[r]! > 0) {
        rivuletDripCooldowns[r] = Math.max(0, rivuletDripCooldowns[r]! - dt);
      }

      if (!rv.visible) {
        for (let s = 0; s < RIVULET_SEGS; s++) {
          tmpScale.set(0, 0, 0);
          tmpMat.compose(tmpVec.set(0, 0, 0), tmpQuat.identity(), tmpScale);
          overflowRivuletsMesh.setMatrixAt(r * RIVULET_SEGS + s, tmpMat);
        }
        continue;
      }

      anyVisible = true;
      for (let s = 0; s < RIVULET_SEGS; s++) {
        const u = s / (RIVULET_SEGS - 1);
        const yLocal = rv.tailY + (rv.headY - rv.tailY) * u;
        const meander = Math.sin(yLocal * meanderFreq + phase) * meanderAmp;
        const x = Math.max(-0.82, Math.min(0.82, startX + meander));
        const z = superellipsoidZ(x, yLocal);
        tmpNormal.copy(superellipsoidNormal(x, yLocal, z));
        tmpQuat.setFromUnitVectors(frontAxis, tmpNormal);

        const headBulge = u > 0.84 ? 1 + ((u - 0.84) / 0.16) * 0.62 : 0.66 + u * 0.32;
        const tailTaper = u < 0.2 ? 0.15 + (u / 0.2) * 0.85 : 1;
        const sc = scale * thickness * rv.thicknessScale * headBulge * tailTaper;

        tmpVec.set(x, PAD_Y + yLocal, z + 0.014);
        tmpScale.set(sc * 0.82, sc * (u > 0.88 ? 1.18 : 1.42), sc * 0.72);
        tmpMat.compose(tmpVec, tmpQuat, tmpScale);
        overflowRivuletsMesh.setMatrixAt(r * RIVULET_SEGS + s, tmpMat);
      }

      if (rv.atBottomRim && rivuletDripCooldowns[r]! <= 0) {
        rivuletDripCooldowns[r] = 0.24 + Math.random() * 0.14;
        const bx = Math.max(-0.78, Math.min(0.78, startX + Math.sin(-0.82 * meanderFreq + phase) * meanderAmp));
        const bz = superellipsoidZ(bx, -0.82) + 0.03;
        tmpVec.set(bx, PAD_Y - 0.84, bz);
        host.spinPivot.localToWorld(tmpVec);
        host.mascotRoot.worldToLocal(tmpVec);
        spawnFallingDrip(tmpVec, (Math.random() - 0.5) * 0.12, -0.45, 0.92 + Math.random() * 0.3);
        sound.playOverflowDrip(performance.now());
      }
    }

    overflowRivuletsMesh.visible = anyVisible;
    if (anyVisible) {
      overflowRivuletsMesh.instanceMatrix.needsUpdate = true;
    }
  }

  function updateBellyOlives(scale: number, fillLevel: number, sloshX: number, swirl: number, dt: number) {
    bellyFloatClock += dt * (1.0 + swirl * 0.8);
    bellySwirlPhase += dt * swirl * 1.6;

    let anyActive = false;
    for (let i = 0; i < bellyOlives.length; i++) {
      const bo = bellyOlives[i]!;
      if (!bo.active) {
        bo.group.visible = false;
        continue;
      }
      anyActive = true;
      bo.age += dt;
      bo.dropOffsetY *= Math.exp(-7.5 * dt);

      const pose = evaluateBellyOlivePose(
        bo.laneX,
        bo.depthBias,
        bo.phase,
        bellyFloatClock,
        fillLevel,
        sloshX,
        bellySwirlPhase,
        OIL_RX,
        OIL_RY,
        OIL_RZ,
        fluidUp.x,
        fluidUp.y,
        fluidUp.z,
      );
      bo.group.position.set(pose.x, pose.yLocal + bo.dropOffsetY * fluidUp.y, pose.z);
      const pimentoTiltX = bo.pimentoMesh.visible ? 0.34 : 0.18;
      bo.group.rotation.set(
        pimentoTiltX + Math.sin(bellyFloatClock * 0.85 + bo.phase) * 0.1,
        bo.rotYBase + Math.cos(bellyFloatClock * 0.65 + bo.phase) * 0.18,
        pose.tiltZ,
      );
      const popIn = Math.min(1, bo.age / 0.16);
      bo.group.scale.setScalar(scale * popIn * 0.94);
      bo.group.visible = scale > 0.015;
    }
    bellyOlivesGroup.visible = scale > 0.015 && anyActive;
  }

  function updateInternalBubbles(scale: number, fillLevel: number, swirl: number, dt: number) {
    const halfExtent = Math.hypot(fluidUp.x * OIL_RX, fluidUp.y * OIL_RY, fluidUp.z * OIL_RZ) * 0.92;
    const minH = -halfExtent * 0.86;
    const levelH = -halfExtent * 0.92 + Math.max(0.06, Math.min(1, fillLevel)) * (halfExtent * 1.84);
    const maxH = Math.max(minH + 0.08, levelH - 0.06);

    bubbleClock += dt * (1 + swirl * 2.0);
    for (let i = 0; i < internalBubbles.length; i++) {
      const b = internalBubbles[i]!;
      b.angle += dt * (0.45 + swirl * 3.0);
      b.yLocal += dt * b.riseSpeed * (1 + swirl * 1.4);
      if (b.yLocal > maxH || b.yLocal < minH - 0.15) {
        b.yLocal = minH + Math.random() * 0.14;
      }

      const hNorm = Math.min(0.95, Math.abs(b.yLocal) / Math.max(0.1, halfExtent));
      const radialAvail = Math.pow(Math.max(0.08, 1 - Math.pow(hNorm, 3)), 1 / 3);
      const r1 = OIL_RX * 0.66 * b.radiusNorm * radialAvail;
      const r2 = OIL_RZ * 0.68 * b.radiusNorm * radialAvail;
      const c1 = Math.cos(b.angle) * r1;
      const c2 = Math.sin(b.angle) * r2;

      // Place bubble cleanly in the gravity-aligned basis (fluidT1, fluidUp, fluidT2)
      const x = fluidUp.x * b.yLocal + fluidT1.x * c1 + fluidT2.x * c2;
      const y = fluidUp.y * b.yLocal + fluidT1.y * c1 + fluidT2.y * c2;
      const z = fluidUp.z * b.yLocal + fluidT1.z * c1 + fluidT2.z * c2;

      const span = Math.max(0.1, maxH - minH);
      const progress = Math.max(0, Math.min(1, (b.yLocal - minH) / span));
      const env = Math.sin(progress * Math.PI);
      const pulse = 0.85 + 0.15 * Math.sin(bubbleClock * 2.4 + b.phase);
      const s = scale * b.baseScale * env * pulse;

      tmpVec.set(x, y, z);
      tmpScale.set(s, s, s);
      tmpQuat.identity();
      tmpMat.compose(tmpVec, tmpQuat, tmpScale);
      internalBubblesMesh.setMatrixAt(i, tmpMat);
    }
    internalBubblesMesh.instanceMatrix.needsUpdate = true;
  }

  function updateCruetAndPour(scale: number, t: number, now: number, dt: number): number {
    const hoverVal = Math.max(0, stepSpring(cruetHoverSpring, 185, 14, dt));
    const hopVal = stepSpring(cruetHopSpring, 175, 11, dt);

    const pourAge = (now - pourStartedAt) * 0.001;
    const pour = evaluateCruetPour(pourAge, OLIVE_POUR_DURATION_S);
    if (pourHappyPending && pourAge >= OLIVE_POUR_DURATION_S * 0.86) {
      pourHappyPending = false;
      host.squashSpring.value = 0.89;
      host.squashSpring.velocity = 5.4;
      host.setExpression("happy", 1300);
    }
    const activeTilt = pour.cruetTilt;

    const bobY = Math.sin(t * 1.55 + 0.6) * 0.032;
    const tiltShiftX = activeTilt * 0.46;
    const tiltShiftY = activeTilt * 0.04 + hoverVal * 0.045 + hopVal * 0.075;
    cruetAnchor.position.set(
      cruetBasePos.x + tiltShiftX,
      cruetBasePos.y + bobY + tiltShiftY,
      cruetBasePos.z + hoverVal * 0.05 + activeTilt * 0.24,
    );
    cruetAnchor.scale.setScalar(scale * (1.06 + hoverVal * 0.08 + activeTilt * 0.04));

    const idleTiltZ = -0.1 + Math.sin(t * 1.35) * 0.035 - hoverVal * 0.14;
    cruetTiltPivot.rotation.set(
      0.06 + activeTilt * 0.08,
      0.24 + Math.sin(t * 1.05) * 0.05 - activeTilt * 0.16,
      idleTiltZ - activeTilt * 0.96,
    );

    brassMat.emissiveIntensity = 0.3 + hoverVal * 0.42 + pour.spoutGlow * 0.55;
    const dropScale = (0.76 + 0.24 * Math.sin(t * 3.8) + hoverVal * 0.26 + pour.spoutGlow * 0.35) * scale;
    spoutBeadMesh.scale.set(dropScale * 0.88, dropScale * 1.18, dropScale * 0.88);

    // Silky arched yellow-gold olive oil stream curving STRAIGHT INTO THE MASCOT'S OPEN MOUTH!
    const showStream = pour.active && scale > 0.05;
    pourStreamMesh.visible = showStream;
    if (showStream) {
      cruetAnchor.updateWorldMatrix(true, false);
      cruetTiltPivot.updateWorldMatrix(true, false);
      tmpVec.copy(spoutTipLocal).applyMatrix4(cruetTiltPivot.matrixWorld);
      host.mascotRoot.worldToLocal(tmpVec);

      getMouthPosInRoot(tmpMouthRoot);
      tmpVec2.copy(tmpMouthRoot);
      tmpVec3.set(
        (tmpVec.x + tmpVec2.x) * 0.5 + 0.14,
        Math.max(tmpVec.y, tmpVec2.y) + 0.16,
        Math.max(tmpVec.z, tmpVec2.z) + 0.16,
      );

      for (let i = 0; i < MAX_POUR_BEADS; i++) {
        const u = i / (MAX_POUR_BEADS - 1);
        const visible = u >= pour.tailT && u <= pour.headT;
        if (!visible) {
          tmpScale.set(0, 0, 0);
          tmpMat.compose(tmpVec, tmpQuat.identity(), tmpScale);
          pourStreamMesh.setMatrixAt(i, tmpMat);
          continue;
        }
        const inv = 1 - u;
        const px = inv * inv * tmpVec.x + 2 * inv * u * tmpVec3.x + u * u * tmpVec2.x;
        const py = inv * inv * tmpVec.y + 2 * inv * u * tmpVec3.y + u * u * tmpVec2.y;
        const pz = inv * inv * tmpVec.z + 2 * inv * u * tmpVec3.z + u * u * tmpVec2.z;

        const tx = 2 * inv * (tmpVec3.x - tmpVec.x) + 2 * u * (tmpVec2.x - tmpVec3.x);
        const ty = 2 * inv * (tmpVec3.y - tmpVec.y) + 2 * u * (tmpVec2.y - tmpVec3.y);
        const tz = 2 * inv * (tmpVec3.z - tmpVec.z) + 2 * u * (tmpVec2.z - tmpVec3.z);
        tmpVec4.set(tx, ty, tz);
        if (tmpVec4.lengthSq() > 1e-6) tmpVec4.normalize();
        else tmpVec4.set(0, -1, 0);
        tmpQuat.setFromUnitVectors(upAxis, tmpVec4);

        const flowPulse = 0.85 + 0.18 * Math.sin(u * 14 - t * 20);
        const taper = 0.66 + 0.42 * Math.sin(u * Math.PI);
        const r = scale * taper * flowPulse;
        tmpScale.set(r * 0.72, r * 1.48, r * 0.72);
        tmpVec4.set(px, py, pz);
        tmpMat.compose(tmpVec4, tmpQuat, tmpScale);
        pourStreamMesh.setMatrixAt(i, tmpMat);
      }
      pourStreamMesh.instanceMatrix.needsUpdate = true;

      if (pour.splashWeight > 0.22) {
        pourSplashCooldown -= dt;
        if (pourSplashCooldown <= 0) {
          pourSplashCooldown = 0.14;
          spawnSplashBurst(tmpVec2, 3, 0.56, Math.floor(t * 20));
          sloshXSpring.velocity += (Math.random() - 0.5) * 3.0 + 1.1;
        }
      }
    }

    return pour.mouthOpen;
  }

  function updateBoughAndOlives(scale: number, now: number, sloshX: number, harvestIntensity: number, dt: number) {
    const shakeZ = stepSpring(boughShakeZ, 38, 8.2, dt);
    const shakeX = stepSpring(boughShakeX, 36, 8.4, dt);

    leafClock += dt * (0.92 + harvestIntensity * 0.35);

    boughAnchor.scale.setScalar(scale * 0.94);
    boughPivot.rotation.set(
      -0.08 + shakeX * 0.04 + Math.sin(leafClock * 0.72) * 0.015,
      0.2 + Math.cos(leafClock * 0.62) * 0.018,
      -0.12 + shakeZ * 0.045 - sloshX * 0.014 + Math.sin(leafClock * 0.85) * 0.018,
    );

    for (let i = 0; i < leafRigs.length; i++) {
      const lr = leafRigs[i]!;
      const sway = evaluateLeafSway(leafClock, lr.phase, harvestIntensity);
      lr.mesh.rotation.set(
        lr.baseRot[0] + sway.rx,
        lr.baseRot[1] + sway.ry,
        lr.baseRot[2] + sway.rz + shakeZ * 0.018,
      );
    }

    for (let i = 0; i < fruits.length; i++) {
      const f = fruits[i]!;
      let lifeScale = 1;
      if (f.pluckedAt > 0) {
        const regrow = evaluateRegrow((now - f.pluckedAt) * 0.001, OLIVE_FRUIT_REGROW_DELAY_S, OLIVE_FRUIT_REGROW_GROW_S);
        if (regrow.ready) {
          f.pluckedAt = 0;
          lifeScale = 1;
        } else {
          lifeScale = regrow.scale;
        }
      }

      if (lifeScale <= 0.01) {
        f.fruitGroup.visible = false;
        continue;
      }
      f.fruitGroup.visible = scale > 0.015;

      const hoverVal = Math.max(0, stepSpring(f.hoverSpring, 180, 14, dt));
      f.swingZ.target = -shakeZ * 0.28 + Math.sin(leafClock * 1.05 + i * 1.4) * 0.038;
      f.swingX.target = -shakeX * 0.2 + Math.cos(leafClock * 0.88 + i * 1.1) * 0.026;
      const sz = stepSpring(f.swingZ, 44, 4.6, dt);
      const sx = stepSpring(f.swingX, 46, 4.8, dt);

      f.pivot.rotation.set(Math.max(-0.5, Math.min(0.5, sx)), 0, Math.max(-0.62, Math.min(0.62, sz)));
      const s = f.baseScale * lifeScale * (1 + hoverVal * 0.16 + harvestIntensity * 0.05);
      f.fruitGroup.scale.setScalar(s);
      f.bodyMat.emissiveIntensity = 0.28 + hoverVal * 0.45 + harvestIntensity * 0.22;
    }
  }

  function updateMagneticOrbs(scale: number, t: number, now: number, swirl: number, dt: number) {
    oilClock += dt * (1 + swirl * 1.3);
    const spreadX = getOrbSpreadScale();

    for (let i = 0; i < orbs.length; i++) {
      const orb = orbs[i]!;
      const slot = OLIVE_ORB_SLOTS[i]!;
      const [bx, by, bz, bobAmp, speed, offset, baseScale] = slot;

      let lifeScale = 1;
      if (orb.poppedAt > 0) {
        const regrow = evaluateRegrow((now - orb.poppedAt) * 0.001, OLIVE_ORB_REGROW_DELAY_S, OLIVE_ORB_REGROW_GROW_S);
        if (regrow.ready) {
          orb.poppedAt = 0;
          lifeScale = 1;
        } else {
          lifeScale = regrow.scale;
        }
      }

      if (lifeScale <= 0.01) {
        orb.group.visible = false;
        continue;
      }
      orb.group.visible = scale > 0.015;

      const hoverVal = Math.max(0, stepSpring(orb.hoverSpring, 195, 13.5, dt));
      const wave = Math.sin(oilClock * speed + offset);
      const driftX = Math.cos(oilClock * speed * 0.65 + offset) * 0.075;
      const homeX = bx * spreadX + driftX;
      const homeY = by + wave * bobAmp;
      const homeZ = bz + Math.sin(oilClock * 0.72 + offset) * 0.04;

      let proximityGlow = 0;
      if (hasCursorWorld && pointerInside) {
        const mag = evaluateOrbMagnetForce(
          homeX + orb.offsetPos.x,
          homeY + orb.offsetPos.y,
          cursorWorldX,
          cursorWorldY,
          cursorVelX,
          cursorVelY,
          ORB_MAGNET_RADIUS,
        );
        orb.offsetVel.x += mag.fx * dt * 2.8;
        orb.offsetVel.y += mag.fy * dt * 2.8;
        proximityGlow = mag.proximity;
      }

      orb.offsetVel.x += -orb.offsetPos.x * 16.0 * dt;
      orb.offsetVel.y += -orb.offsetPos.y * 16.0 * dt;
      orb.offsetVel.z += -orb.offsetPos.z * 16.0 * dt;
      orb.offsetVel.multiplyScalar(Math.exp(-4.8 * dt));
      orb.offsetPos.addScaledVector(orb.offsetVel, dt);
      if (orb.offsetPos.lengthSq() > 0.25) {
        orb.offsetPos.setLength(0.5);
      }

      orb.group.position.set(homeX + orb.offsetPos.x, homeY + orb.offsetPos.y, homeZ + orb.offsetPos.z);

      const velMag = Math.min(2.6, orb.offsetVel.length());
      const stretch = 1 + velMag * 0.16 + hoverVal * 0.08;
      const invSqrt = 1 / Math.sqrt(stretch);
      const pulse = 0.92 + 0.08 * Math.cos(oilClock * speed + offset);
      const s = scale * baseScale * lifeScale * pulse * (1 + hoverVal * 0.22 + swirl * 0.06);
      orb.group.scale.set(s * invSqrt, s * stretch, s * invSqrt);

      const tiltZ =
        velMag > 0.18
          ? Math.atan2(-orb.offsetVel.x, orb.offsetVel.y) * Math.min(0.65, velMag * 0.32)
          : Math.sin(oilClock * 0.85 + offset) * 0.16;
      orb.group.rotation.set(0, Math.sin(t * 0.9 + offset) * 0.15, tiltZ);
      orb.bodyMat.emissiveIntensity = 0.55 + hoverVal * 0.55 + proximityGlow * 0.35 + swirl * 0.2;
    }
  }

  function updateFxParticles(scale: number, t: number, now: number, dt: number): boolean {
    let anyMouthIncoming = false;

    // 1. Golden splash & bottom-rim falling oil drops
    let anySplash = false;
    for (let i = 0; i < splashDrops.length; i++) {
      const s = splashDrops[i]!;
      if (!s.active) {
        tmpScale.set(0, 0, 0);
        tmpMat.compose(tmpVec.set(0, 0, 0), tmpQuat.identity(), tmpScale);
        splashMesh.setMatrixAt(i, tmpMat);
        continue;
      }
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        tmpScale.set(0, 0, 0);
        tmpMat.compose(tmpVec.set(0, 0, 0), tmpQuat.identity(), tmpScale);
        splashMesh.setMatrixAt(i, tmpMat);
        continue;
      }
      const u = s.age / s.life;
      s.vel.y -= 3.4 * dt;
      s.vel.multiplyScalar(Math.exp(-1.1 * dt));
      s.pos.addScaledVector(s.vel, dt);

      const env = u < 0.15 ? u / 0.15 : u > 0.72 ? Math.max(0, 1 - (u - 0.72) / 0.28) : 1;
      const sc = scale * s.baseScale * env;
      tmpVec.copy(s.vel);
      if (tmpVec.lengthSq() > 1e-5) {
        tmpVec.normalize();
        tmpQuat.setFromUnitVectors(upAxis, tmpVec);
      } else {
        tmpQuat.identity();
      }
      tmpScale.set(sc * 0.78, sc * 1.42, sc * 0.78);
      tmpMat.compose(s.pos, tmpQuat, tmpScale);
      splashMesh.setMatrixAt(i, tmpMat);
      anySplash = true;
    }
    splashMesh.visible = scale > 0.015 && anySplash;
    if (anySplash) splashMesh.instanceMatrix.needsUpdate = true;

    // 2. Tumbling Mediterranean olive leaves
    let anyLeaf = false;
    for (let i = 0; i < leafConfetti.length; i++) {
      const c = leafConfetti[i]!;
      if (!c.active) {
        tmpScale.set(0, 0, 0);
        tmpMat.compose(tmpVec.set(0, 0, 0), tmpQuat.identity(), tmpScale);
        confettiMesh.setMatrixAt(i, tmpMat);
        continue;
      }
      c.age += dt;
      if (c.age >= c.life) {
        c.active = false;
        tmpScale.set(0, 0, 0);
        tmpMat.compose(tmpVec.set(0, 0, 0), tmpQuat.identity(), tmpScale);
        confettiMesh.setMatrixAt(i, tmpMat);
        continue;
      }
      const u = c.age / c.life;
      c.vel.x += Math.sin(t * 2.6 + c.seed) * 0.65 * dt;
      c.vel.y -= 1.0 * dt;
      c.vel.multiplyScalar(Math.exp(-1.5 * dt));
      c.pos.addScaledVector(c.vel, dt);
      c.rot.addScaledVector(c.rotVel, dt);

      const env = Math.sin(Math.min(1, u) * Math.PI);
      const sc = scale * c.baseScale * env;
      tmpEuler.set(c.rot.x, c.rot.y, c.rot.z);
      tmpQuat.setFromEuler(tmpEuler);
      tmpScale.set(sc, sc, sc);
      tmpMat.compose(c.pos, tmpQuat, tmpScale);
      confettiMesh.setMatrixAt(i, tmpMat);
      anyLeaf = true;
    }
    confettiMesh.visible = scale > 0.015 && anyLeaf;
    if (anyLeaf) confettiMesh.instanceMatrix.needsUpdate = true;

    // 3. Flying plucked olives -> straight into open mouth -> drop strictly INSIDE belly oil!
    getMouthPosInRoot(tmpMouthRoot);
    for (let i = 0; i < flyingOlives.length; i++) {
      const p = flyingOlives[i]!;
      if (!p.active) continue;
      anyMouthIncoming = true;
      p.age += dt;
      p.end.copy(tmpMouthRoot);
      const u = Math.min(1, p.age / p.duration);
      const inv = 1 - u;
      p.group.position.set(
        inv * inv * p.start.x + 2 * inv * u * p.ctrl.x + u * u * p.end.x,
        inv * inv * p.start.y + 2 * inv * u * p.ctrl.y + u * u * p.end.y,
        inv * inv * p.start.z + 2 * inv * u * p.ctrl.z + u * u * p.end.z,
      );
      p.group.rotation.z += dt * 9.0 * p.spinSign;
      p.group.rotation.x += dt * 5.6;
      const swallowShrink = u > 0.78 ? 1 - ((u - 0.78) / 0.22) * 0.55 : 1;
      p.group.scale.setScalar(Math.max(0.35, swallowShrink) * scale);

      if (u >= 1) {
        p.active = false;
        p.group.visible = false;
        // Swallowing an olive drops it into the belly oil WITHOUT raising the oil level!
        addSwallowedBellyOlive(p.specIndex);
        sound.playOliveSwallow(p.specIndex, currentFillProgress());
        spawnSplashBurst(p.end, 7, 0.72, i * 5, p.oilBurstColor);
        spawnRipple(p.end, 0.82, 0.42);
        sloshXSpring.velocity += p.spinSign * 7.2;
        sloshZSpring.velocity += 3.4;
        oilGlowSpring.value = Math.min(1.2, oilGlowSpring.value + 0.42);
        host.squashSpring.value = 0.85;
        host.squashSpring.velocity = 6.4;
        host.hopSpring.velocity = 3.2;
        if (now - harvestStartedAt >= OLIVE_HARVEST_DURATION_S * 1000) {
          host.setExpression("happy", 1250);
        }
      }
    }

    // 4. Overflow spilled olives rolling smoothly off the brimming top rim under gravity
    for (let i = 0; i < spilledOlives.length; i++) {
      const sp = spilledOlives[i]!;
      if (!sp.active) continue;
      sp.age += dt;
      if (sp.age >= sp.life) {
        sp.active = false;
        sp.group.visible = false;
        continue;
      }
      sp.vel.y -= 3.2 * dt;
      sp.vel.multiplyScalar(Math.exp(-0.5 * dt));
      sp.pos.addScaledVector(sp.vel, dt);
      sp.rot.addScaledVector(sp.rotVel, dt);
      sp.group.position.copy(sp.pos);
      sp.group.rotation.set(sp.rot.x, sp.rot.y, sp.rot.z);
      const u = sp.age / sp.life;
      const fadeOut = u > 0.68 ? Math.max(0, 1 - (u - 0.68) / 0.32) : 1;
      sp.group.scale.setScalar(sp.baseScale * fadeOut * scale);
    }

    // 5. Liquid-gold orb absorption streaks aiming into open mouth
    for (let i = 0; i < orbStreaks.length; i++) {
      const st = orbStreaks[i]!;
      if (!st.active) continue;
      anyMouthIncoming = true;
      st.age += dt;
      st.end.copy(tmpMouthRoot);
      const u = Math.min(1, st.age / st.duration);
      const inv = 1 - u;
      st.mesh.position.set(
        inv * inv * st.start.x + 2 * inv * u * st.ctrl.x + u * u * st.end.x,
        inv * inv * st.start.y + 2 * inv * u * st.ctrl.y + u * u * st.end.y,
        inv * inv * st.start.z + 2 * inv * u * st.ctrl.z + u * u * st.end.z,
      );
      const sc = Math.sin(u * Math.PI) * 1.15 * scale;
      st.mesh.scale.setScalar(Math.max(0.05, sc));
      if (u >= 1) {
        st.active = false;
        st.mesh.visible = false;
        spawnSplashBurst(st.end, 6, 0.68, i + 9);
        spawnRipple(st.end, 0.82, 0.42);
        sound.playOrbSwallow(currentFillProgress());
        if (now - harvestStartedAt >= OLIVE_HARVEST_DURATION_S * 1000) {
          host.setExpression("happy", 1200);
        }
      }
    }

    // 6. Expanding golden ripple halos
    for (let i = 0; i < rippleRings.length; i++) {
      const r = rippleRings[i]!;
      if (!r.active) continue;
      r.age += dt;
      if (r.age >= r.duration) {
        r.active = false;
        r.sprite.visible = false;
        continue;
      }
      const u = r.age / r.duration;
      const ease = 1 - Math.pow(1 - u, 2.4);
      const s = (0.28 + ease * (r.maxScale - 0.28)) * scale;
      const alpha = Math.pow(1 - u, 1.45) * Math.min(1, u * 7.5) * scale;
      r.sprite.visible = alpha > 0.015;
      r.sprite.position.copy(r.origin);
      r.sprite.scale.setScalar(s);
      r.mat.opacity = alpha * 0.88;
    }

    return anyMouthIncoming;
  }

  function resetOliveExteriorState() {
    harvestCharge = 0;
    harvestStartedAt = -1e9;
    climaxSpillFired = false;
    pourStartedAt = -1e9;
    pourHappyPending = false;
    pourSplashCooldown = 0;
    oilFillSpring.target = OLIVE_BASE_FILL;
    for (const bo of bellyOlives) {
      bo.active = false;
      bo.group.visible = false;
    }
    for (const f of fruits) {
      f.pluckedAt = 0;
      f.hoverSpring.target = 0;
      f.fruitGroup.visible = true;
    }
    for (const o of orbs) {
      o.poppedAt = 0;
      o.hoverSpring.target = 0;
      o.offsetPos.set(0, 0, 0);
      o.offsetVel.set(0, 0, 0);
      o.group.visible = true;
    }
    for (const p of flyingOlives) {
      p.active = false;
      p.group.visible = false;
    }
    for (const sp of spilledOlives) {
      sp.active = false;
      sp.group.visible = false;
    }
    for (const st of orbStreaks) {
      st.active = false;
      st.mesh.visible = false;
    }
    for (const r of rippleRings) {
      r.active = false;
      r.sprite.visible = false;
    }
    for (const p of splashDrops) p.active = false;
    for (const c of leafConfetti) c.active = false;
    splashMesh.visible = false;
    confettiMesh.visible = false;
  }

  function applyReducedMotionRest(surr = lastSurroundings) {
    lastSurroundings = surr;
    const oliveScale = propsSpring.target;
    propsSpring.value = oliveScale;
    propsSpring.velocity = 0;
    const show = oliveScale > 0.015;
    const showExt = show && !isCompact && surr > 0.001;
    const extScale = oliveScale * surr;

    if (!showExt) {
      resetOliveExteriorState();
    }

    oilLiquidMesh.visible = show;
    internalBubblesMesh.visible = show;
    bellyOlivesGroup.visible = false;
    overflowRivuletsMesh.visible = false;
    gulpMouthGroup.visible = false;
    boughAnchor.visible = show;
    cruetAnchor.visible = showExt;
    orbsGroup.visible = showExt;
    auraSprite.visible = showExt;
    fxGroup.visible = false;
    pourStreamMesh.visible = false;
    leftBlush.visible = false;
    rightBlush.visible = false;
    leftEyeSparkle.visible = false;
    rightEyeSparkle.visible = false;

    if (!show) return;

    oilFillSpring.value = OLIVE_BASE_FILL;
    oilFillSpring.target = OLIVE_BASE_FILL;
    oilFillSpring.velocity = 0;
    fluidUp.set(0, 1, 0);
    fluidT1.set(1, 0, 0);
    fluidT2.set(0, 0, 1);
    updateInternalOilMesh(OLIVE_BASE_FILL, 0, 0);
    updateInternalBubbles(oliveScale, OLIVE_BASE_FILL, 0, 0);

    boughAnchor.scale.setScalar(oliveScale * 0.94);
    boughPivot.rotation.set(-0.08, 0.2, -0.12);
    for (const f of fruits) {
      f.pluckedAt = 0;
      f.pivot.rotation.set(0, 0, 0);
      f.fruitGroup.visible = true;
      f.fruitGroup.scale.setScalar(f.baseScale);
      f.bodyMat.emissiveIntensity = 0.28;
    }
    for (const bo of bellyOlives) {
      bo.active = false;
      bo.group.visible = false;
    }

    if (showExt) {
      cruetAnchor.position.copy(cruetBasePos);
      cruetAnchor.scale.setScalar(extScale * 1.06);
      cruetTiltPivot.rotation.set(0.06, 0.24, -0.1);
      brassMat.emissiveIntensity = 0.3;
      spoutBeadMesh.scale.setScalar(0.85 * extScale);

      const spreadX = getOrbSpreadScale();
      for (let i = 0; i < orbs.length; i++) {
        const orb = orbs[i]!;
        const [bx, by, bz, , , , baseScale] = OLIVE_ORB_SLOTS[i]!;
        orb.poppedAt = 0;
        orb.offsetPos.set(0, 0, 0);
        orb.offsetVel.set(0, 0, 0);
        orb.group.visible = true;
        orb.group.position.set(bx * spreadX, by, bz);
        orb.group.rotation.set(0, 0, 0);
        orb.group.scale.setScalar(extScale * baseScale);
        orb.bodyMat.emissiveIntensity = 0.55;
      }

      auraSprite.position.set(0, PAD_Y, -0.58);
      auraMat.opacity = 0.2 * extScale;
      auraSprite.scale.setScalar(2.2 * extScale);
    }

    if (active) {
      host.coreMaterial.color.copy(baseCoreColor);
      host.coreMaterial.emissive.copy(baseCoreEmissive);
      host.coreMaterial.emissiveIntensity = SPEC.coreEmissiveIntensity;
      host.eerieLight.color.copy(baseLightColor);
      host.eerieLight.intensity = 0.55;
    }
  }

  if (initiallyActive) {
    applyReducedMotionRest(lastSurroundings);
    fxGroup.visible = showInitialExterior;
  }

  const IDLE_CLIMAX = {
    active: false,
    phase: "idle" as const,
    fillOverride: OLIVE_BASE_FILL,
    intensity: 0,
    sunGlow: 0,
    swirlBoost: 0,
    flowProgress: 0,
  };

  return {
    id: SPEC.id,
    setActive(nextActive, immediate) {
      active = nextActive;
      sound.setActive(nextActive);
      propsSpring.target = nextActive ? 1 : 0;
      if (!nextActive) {
        pointerInside = false;
        hoveredOrbIdx = -1;
        hoveredFruitIdx = -1;
        hoveredCruet = false;
        cruetHoverSpring.target = 0;
        boughShakeZ.target = 0;
        gulpMouthSpring.target = 0;
        for (const o of orbs) o.hoverSpring.target = 0;
        for (const f of fruits) f.hoverSpring.target = 0;
      }
      if (immediate) {
        applyReducedMotionRest(lastSurroundings);
      }
    },
    onCompactChange(compact) {
      isCompact = compact;
      if (compact) {
        hoveredOrbIdx = -1;
        hoveredFruitIdx = -1;
        hoveredCruet = false;
        cruetHoverSpring.target = 0;
        gulpMouthSpring.target = 0;
        for (const o of orbs) o.hoverSpring.target = 0;
        for (const f of fruits) f.hoverSpring.target = 0;
      }
    },
    onActivateSpin() {
      // Gentle welcoming slosh & branch sway only — never auto-pour oil until the user clicks the cruet!
      sloshXSpring.velocity += 5.4;
      sloshZSpring.velocity += 2.6;
      boughShakeZ.velocity += 1.8;
      if (!isCompact) oilGlowSpring.value = 0.55;
    },
    onNudge() {
      sloshXSpring.velocity += 4.8;
      boughShakeZ.velocity += 2.0;
      if (!isCompact) {
        cruetHopSpring.velocity += 2.6;
        oilGlowSpring.value = Math.min(1.0, oilGlowSpring.value + 0.4);
      }
    },
    hitTestInteractive(clientX, clientY) {
      if (isCompact || !active || !clientToNdc(clientX, clientY, pointerNdc)) return false;
      host.scene.updateMatrixWorld(true);
      if (findOrbAtNdc(pointerNdc) >= 0) return true;
      if (findFruitAtNdc(pointerNdc) >= 0) return true;
      if (isCruetAtNdc(pointerNdc)) return true;
      raycaster.setFromCamera(pointerNdc, host.camera);
      return boughAnchor.visible && raycaster.intersectObjects(boughHitTargets, false).length > 0;
    },
    onClick(clickCount, now, clientX, clientY) {
      if (isCompact) return false;
      idleAfterLeaveSec = 0;
      const hasPointer =
        typeof clientX === "number" && typeof clientY === "number" && clientToNdc(clientX, clientY, pointerNdc);

      if (hasPointer) {
        // Feed Source 1: Floating magnetic golden oil drop -> zips into open mouth & fills mascot!
        const hitOrb = findOrbAtNdc(pointerNdc);
        if (hitOrb >= 0) {
          popOrb(hitOrb, now);
          return true;
        }

        // Feed Source 2: Hanging olive on the Mediterranean bough -> tossed into open mouth & floats inside!
        const hitFruit = findFruitAtNdc(pointerNdc);
        if (hitFruit >= 0) {
          pluckFruit(hitFruit, now);
          return true;
        }

        // Feed Source 3: Tuscan glass & brass olive-oil cruet -> pours golden oil straight into open mouth!
        if (isCruetAtNdc(pointerNdc)) {
          triggerCruetPour(now, true);
          host.hopSpring.velocity = 2.4;
          host.squashSpring.value = 0.9;
          host.squashSpring.velocity = 5.2;
          host.spinVel.y = 0.7;
          host.spinVel.x = -1.0;
          host.spinVel.z = -0.3;
          return true;
        }

        raycaster.setFromCamera(pointerNdc, host.camera);

        // Clicking the olive branch leaves/twig -> plucks next ripe olive into open mouth!
        if (raycaster.intersectObjects(boughHitTargets, false).length > 0) {
          const ripeIdx = fruits.findIndex((f) => f.pluckedAt === 0);
          if (ripeIdx >= 0) {
            pluckFruit(ripeIdx, now);
            return true;
          }
          boughShakeZ.velocity += 2.4;
          boughAnchor.getWorldPosition(tmpVec);
          host.mascotRoot.worldToLocal(tmpVec);
          spawnLeafConfettiBurst(tmpVec, 3, 0.75);
          sound.playBranchRustle();
          return true;
        }

        // Clicking the mascot body itself NEVER fills oil — just gives a joyful bouncy slosh & swirls olives inside!
        const sloshDir = pointerNdc.x >= 0 ? -1 : 1;
        sloshXSpring.velocity += sloshDir * 8.4;
        sloshZSpring.velocity += 3.6;
        whirlpoolEnergy = Math.min(2.2, whirlpoolEnergy + 0.85);
        boughShakeZ.velocity += sloshDir * 1.8;
        host.hopSpring.velocity = 4.2;
        host.squashSpring.value = 0.83;
        host.squashSpring.velocity = 6.8;
        sound.playBodySlosh(clickCount, currentFillProgress());

        if (clickCount % 2 === 1) {
          host.setExpression("happy", 1350);
          host.spinVel.y = 9.4;
          host.spinVel.x = -1.2;
        } else {
          host.setExpression("wink", 1280);
          host.spinVel.y = -9.0;
          host.spinVel.z = 1.3;
        }
        return true;
      }

      // Keyboard Space / Enter accessibility: alternate cruet pour & olive toss into open mouth
      if (clickCount % 2 === 1) {
        triggerCruetPour(now, true);
        return true;
      }
      const ripeIdx = fruits.findIndex((f) => f.pluckedAt === 0);
      if (ripeIdx >= 0) {
        pluckFruit(ripeIdx, now);
        return true;
      }
      triggerCruetPour(now, true);
      return true;
    },
    onPointerEnter() {
      pointerInside = true;
      idleAfterLeaveSec = 0;
      sloshXSpring.velocity += 2.4;
      oilGlowSpring.target = 0.2;
    },
    onPointerLeave() {
      pointerInside = false;
      hasCursorWorld = false;
      hoveredOrbIdx = -1;
      hoveredFruitIdx = -1;
      hoveredCruet = false;
      boughShakeZ.target = 0;
      oilGlowSpring.target = 0;
      cruetHoverSpring.target = 0;
      for (const o of orbs) o.hoverSpring.target = 0;
      for (const f of fruits) f.hoverSpring.target = 0;
    },
    onDrag(mx, my) {
      idleAfterLeaveSec = 0;
      const speed = Math.hypot(mx, my);
      sloshXSpring.velocity += Math.max(-7.5, Math.min(7.5, -mx * 0.26));
      sloshZSpring.velocity += Math.max(-5.5, Math.min(5.5, my * 0.18));
      whirlpoolEnergy = Math.min(2.6, whirlpoolEnergy + speed * 0.025);
      boughShakeZ.velocity += Math.max(-2.0, Math.min(2.0, -mx * 0.055));
      if (speed > 2.5) {
        sound.playDragSlosh(speed, currentFillProgress(), performance.now());
      }
    },
    onVisibilityChange(visible) {
      sound.setViewportVisible(visible);
    },
    onFrame(frame) {
      const { now, t, dt, rawDt, isHovered, isDragging, smileWeight, squintWeight, reducedMotion, compact, surroundings } = frame;
      reducedMotionActive = reducedMotion;
      isCompact = compact;
      lastSurroundings = surroundings;

      const oliveScale = Math.max(0, stepSpring(propsSpring, 190, 14, dt));
      const show = oliveScale > 0.015;
      const showExt = show && surroundings > 0.001;
      const extScale = oliveScale * surroundings;
      oilLiquidMesh.visible = show;
      internalBubblesMesh.visible = show;
      boughAnchor.visible = show;
      cruetAnchor.visible = showExt;
      orbsGroup.visible = showExt;
      auraSprite.visible = showExt;
      fxGroup.visible = showExt;

      if (!show) {
        resetOliveExteriorState();
        bellyOlivesGroup.visible = false;
        overflowRivuletsMesh.visible = false;
        gulpMouthGroup.visible = false;
        pourStreamMesh.visible = false;
        leftBlush.visible = false;
        rightBlush.visible = false;
        leftEyeSparkle.visible = false;
        rightEyeSparkle.visible = false;
        return;
      }

      if (!showExt) {
        resetOliveExteriorState();
        bellyOlivesGroup.visible = false;
        overflowRivuletsMesh.visible = false;
        gulpMouthGroup.visible = false;
        pourStreamMesh.visible = false;
        auraSprite.visible = false;
        leftEyeSparkle.visible = false;
        rightEyeSparkle.visible = false;
      }

      cursorVelX *= Math.exp(-8.5 * dt);
      cursorVelY *= Math.exp(-8.5 * dt);
      whirlpoolEnergy *= Math.exp(-1.85 * dt);

      // Evaluate Natural Golden Oil Overflow & Dripping Cascade Climax
      const harvestAge = showExt ? (now - harvestStartedAt) * 0.001 : 1e9;
      const climax = showExt
        ? evaluateHarvestClimax(harvestAge, OLIVE_HARVEST_DURATION_S, OLIVE_BASE_FILL)
        : IDLE_CLIMAX;
      if (showExt) {
        if (climax.active) {
          oilFillSpring.target = climax.fillOverride;
          if (climax.phase === "overflow" && !climaxSpillFired) {
            climaxSpillFired = true;
            spillBellyOlivesOverRim();
            tmpVec.set(0, PAD_Y + 0.78, 0.25);
            spawnRipple(tmpVec, 1.4, 0.72);
          }
        } else if (!pointerInside && !isHovered && !isDragging) {
          idleAfterLeaveSec += rawDt;
          if (idleAfterLeaveSec >= OLIVE_IDLE_SETTLE_DELAY_S) {
            if (harvestCharge > 0) {
              harvestCharge = Math.max(0, harvestCharge - dt * 0.85);
              oilFillSpring.target = evaluateOilFillLevel(harvestCharge, OLIVE_HARVEST_THRESHOLD, OLIVE_BASE_FILL);
            }
            if (idleAfterLeaveSec >= OLIVE_IDLE_SETTLE_DELAY_S + 2.5) {
              for (const bo of bellyOlives) {
                bo.active = false;
                bo.group.visible = false;
              }
            }
          }
        } else {
          idleAfterLeaveSec = 0;
        }
      }

      const oilFill = Math.max(0.08, Math.min(1, stepSpring(oilFillSpring, 44, 7.6, dt)));
      const sloshX = stepSpring(sloshXSpring, 66, 4.5, dt);
      const sloshZ = stepSpring(sloshZSpring, 66, 4.5, dt);
      const oilGlow = Math.max(0, stepSpring(oilGlowSpring, 65, 5.2, dt));

      const fillProgress = Math.max(0, Math.min(1, (oilFill - OLIVE_BASE_FILL) / (1 - OLIVE_BASE_FILL)));
      const swirlTotal = whirlpoolEnergy + climax.swirlBoost;

      // 1. Step 3D world-gravity basis, then update internal yellow oil, inside olives, bubbles & overflow rivulets
      stepFluidGravityBasis(sloshX + Math.sin(t * 1.55) * 0.07, sloshZ + Math.cos(t * 1.35) * 0.055, dt);
      const waveAmp = 0.018 + Math.min(0.056, (Math.abs(sloshX) + Math.abs(sloshZ)) * 0.02 + swirlTotal * 0.016);
      updateInternalOilMesh(oilFill, t * 3.6, waveAmp);
      updateInternalBubbles(oliveScale, oilFill, swirlTotal, dt);
      if (showExt) {
        updateBellyOlives(extScale, oilFill, sloshX, swirlTotal, dt);
        updateOverflowRivulets(extScale, climax.flowProgress, climax.active, dt);
      }

      // 2. Sunny golden glow & Tuscan sunbeam aura
      breatheClock += dt * (1.5 + climax.intensity * 0.9);
      const warmMix = Math.min(1, fillProgress * 0.55 + climax.sunGlow * 0.65 + oilGlow * 0.22);
      internalOilMat.emissive.lerpColors(baseOilEmissive, hotOilEmissive, warmMix);
      internalOilMat.emissiveIntensity = 2.35 + warmMix * 0.7 + Math.sin(breatheClock * 1.3) * 0.08;

      if (active) {
        const breathe = 0.5 + 0.5 * Math.sin(breatheClock);
        host.coreMaterial.color.copy(baseCoreColor).lerp(goldCoreColor, climax.sunGlow * 0.45 + fillProgress * 0.18);
        host.coreMaterial.emissive.copy(baseCoreEmissive).lerp(goldCoreEmissive, climax.sunGlow * 0.65 + fillProgress * 0.25);
        host.coreMaterial.emissiveIntensity =
          SPEC.coreEmissiveIntensity * (1 + 0.1 * breathe + climax.sunGlow * 1.35 + fillProgress * 0.3);
        host.eerieLight.color.copy(baseLightColor).lerp(sunLightColor, warmMix * 0.85);
        host.eerieLight.intensity = 0.48 + 0.16 * breathe + fillProgress * 1.1 + climax.sunGlow * 1.55 + (isHovered ? 0.18 : 0);
      }

      // 3. Update Tuscan glass cruet (mouth pour), olive bough (slow smooth leaves), edge-spread drops & FX
      updateBoughAndOlives(oliveScale, now, sloshX, climax.intensity, dt);

      if (showExt) {
        auraSprite.position.set(0, PAD_Y + Math.sin(t * SPEC.floatSpeed) * SPEC.floatAmp * 0.38, -0.58);
        const auraAlpha = Math.min(0.82, (0.18 + fillProgress * 0.24 + climax.sunGlow * 0.45 + oilGlow * 0.12) * extScale);
        auraSprite.visible = auraAlpha > 0.02;
        auraMat.opacity = auraAlpha;
        auraSprite.scale.setScalar((2.15 + fillProgress * 0.38 + climax.sunGlow * 0.68 + Math.sin(breatheClock) * 0.06) * extScale);

        const pourMouthOpen = updateCruetAndPour(extScale, t, now, dt);
        updateMagneticOrbs(extScale, t, now, swirlTotal, dt);
        const anyIncomingToMouth = updateFxParticles(extScale, t, now, dt);

        // 4. Cute open gulp mouth whenever drinking golden oil or catching a tossed olive!
        gulpMouthSpring.target = Math.max(pourMouthOpen, anyIncomingToMouth ? 1 : 0);
        const gulpOpen = Math.max(0, stepSpring(gulpMouthSpring, 230, 17, dt));
        gulpMouthGroup.visible = gulpOpen > 0.04 && extScale > 0.05;
        if (gulpMouthGroup.visible) {
          const pulse = 1 + (pourMouthOpen > 0.4 ? Math.sin(t * 14) * 0.08 : 0);
          gulpMouthGroup.scale.set(gulpOpen * pulse, gulpOpen * (0.9 + 0.18 * pulse), gulpOpen);
          gulpLipShine.visible = pourMouthOpen > 0.25;
        }
      }

      // 5. Warm golden cheek blushes & joyful sun-sparkle eye accents
      const blushAlpha = Math.max(
        0,
        Math.min(0.8, (smileWeight * 0.36 + squintWeight * 0.32 + fillProgress * 0.26 + climax.sunGlow * 0.45) * oliveScale),
      );
      const showBlush = blushAlpha > 0.03;
      leftBlush.visible = showBlush;
      rightBlush.visible = showBlush;
      if (showBlush) {
        blushMat.opacity = blushAlpha;
      }

      if (showExt) {
        const starAlpha = Math.max(0, (climax.sunGlow * 0.92 + Math.max(0, fillProgress - 0.62) * 0.55) * extScale);
        const showStars = starAlpha > 0.04;
        leftEyeSparkle.visible = showStars;
        rightEyeSparkle.visible = showStars;
        if (showStars) {
          eyeSparkleMat.opacity = Math.min(0.95, starAlpha);
          leftEyeSparkle.scale.setScalar((0.76 + 0.32 * Math.sin(t * 10.5)) * extScale);
          rightEyeSparkle.scale.setScalar((0.76 + 0.32 * Math.cos(t * 10.5)) * extScale);
          leftEyeSparkle.rotation.z = t * 1.4;
          rightEyeSparkle.rotation.z = -t * 1.4;
        }
      }
    },
    snapToRest(_now, _activeExpression, surroundingsArg) {
      applyReducedMotionRest(surroundingsArg ?? (isCompact ? 0 : 1));
    },
    dispose() {
      sound.dispose();
      containerEl?.removeEventListener("pointermove", onContainerPointerMove);
      internalBubblesMesh.dispose();
      overflowRivuletsMesh.dispose();
      pourStreamMesh.dispose();
      splashMesh.dispose();
      confettiMesh.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}

export const oliveTheme: MascotThemeDefinition = {
  spec: SPEC,
  createPlugin: createOlivePlugin,
};
