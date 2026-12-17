import {
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Plane,
  Quaternion,
  Raycaster,
  Shape,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from "three";
import { PAD_Y, stepSpring, superellipsoidZ } from "../math";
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
  ANN_BOW_STYLES,
  ANN_GLAM_PALETTE,
  applyMakeupInteraction,
  buildFloralWingPetals,
  classifyMakeupZone,
  createAnnMakeupState,
  createAnnPetState,
  evaluateFloralWingContour,
  evaluateStepReveal,
  feedPetMotion,
  MAKEUP_ORDER,
  nextBowStyle,
  resetMakeupState,
  stepAnnMakeupState,
  stepPetState,
  type MakeupStep,
} from "./ann-model";
import { createAnnMascotSound } from "./ann-sound";

const ANN_PANELS: EnvPanelSpec[] = [
  { pos: [-5.2, 6.4, 5.8], scale: [8.4, 2.8, 0.2], color: 0xfff5fd, intensity: 5.4 },
  { pos: [7.6, 2.0, 4.0], scale: [2.6, 8.0, 0.2], color: 0xffb8f2, intensity: 4.8 },
  { pos: [-8.5, -2.0, 3.2], scale: [3.6, 7.0, 0.2], color: 0xff7be8, intensity: 4.0 },
  { pos: [4.2, 8.4, -1.5], scale: [6.8, 2.8, 0.2], color: 0xffe4fa, intensity: 4.6 },
  { pos: [0.2, -8.2, 4.5], scale: [9.0, 2.8, 0.2], color: 0xf78feb, intensity: 3.8 },
  { pos: [-1.5, 3.8, -8.6], scale: [8.8, 3.6, 0.2], color: 0xffffff, intensity: 4.8 },
  { pos: [7.2, -5.0, -3.2], scale: [4.4, 3.0, 0.2], color: 0xe6c8ff, intensity: 3.2 },
];

const SPEC: MascotThemeSpec = {
  id: "ann",
  glassColor: 0xf7cbf1,
  attenuationColor: 0xefa1e5,
  attenuationDistance: 1.25,
  ringColor: 0xf27ce2,
  ringAttenuationColor: 0xa81f93,
  coreColor: 0xf7cbf1,
  coreEmissive: 0xeb9ae0,
  coreEmissiveIntensity: 0.78,
  envDomeColor: 0x33102e,
  envMapIntensity: 2.3,
  ringEnvMapIntensity: 2.2,
  ambientColor: 0xfff0fd,
  ambientIntensity: 0.62,
  keyIntensity: 2.4,
  rimColor: 0xffd1f8,
  rimIntensity: 3.0,
  bounceColor: 0xf7b0ee,
  bounceIntensity: 3.1,
  sparkleColor: 0xffffff,
  sparkleIntensity: 2.5,
  iridescenceThickness: [180, 560],
  envPanels: ANN_PANELS,
  floatSpeed: 2.35,
  floatAmp: 0.075,
  useSereneHappy: true,
  customCoreGlow: true,
};

const SPARKLE_POSITIONS: ReadonlyArray<readonly [number, number, number, number]> = [
  [-1.18, 0.72, 0.32, 0.95],
  [1.22, -0.32, 0.28, 0.78],
  [-1.12, -0.68, 0.24, 0.68],
  [1.06, 0.92, -0.1, 0.72],
];

const MAX_DIAMOND_SPARKLES = 48;
const MAX_POWDER_PUFFS = 28;
const MAX_TRAIL_MOTES = 28;
const MAX_SHOCK_RINGS = 5;
const UP_Z = new Vector3(0, 0, 1);
const UP_Y = new Vector3(0, 1, 0);

interface DiamondSparkle {
  active: boolean;
  mesh: Mesh;
  mat: MeshStandardMaterial;
  pos: Vector3;
  vel: Vector3;
  twinkleFreq: number;
  twinklePhase: number;
  spinSpeed: number;
  age: number;
  life: number;
  baseScale: number;
  swirl: number;
}

interface PowderPuff {
  active: boolean;
  mesh: Mesh;
  mat: MeshStandardMaterial;
  pos: Vector3;
  vel: Vector3;
  age: number;
  life: number;
  baseScale: number;
}

interface TrailMote {
  active: boolean;
  mesh: Mesh;
  mat: MeshBasicMaterial;
  pos: Vector3;
  vel: Vector3;
  age: number;
  life: number;
  baseScale: number;
}

interface ShockRing {
  active: boolean;
  mesh: Mesh;
  mat: MeshBasicMaterial;
  age: number;
  life: number;
  maxScale: number;
}

interface OrbitSparkleState {
  mesh: Mesh;
  mat: MeshStandardMaterial;
  popSpring: Spring1D;
  spinAngle: number;
  spinBoost: number;
  flash: number;
  hoverCooldownS: number;
}

function createStarGeometry(rOut: number, rIn: number, depth: number): ExtrudeGeometry {
  const s = new Shape();
  s.moveTo(0, rOut);
  s.quadraticCurveTo(rIn * 0.65, rIn * 0.65, rOut, 0);
  s.quadraticCurveTo(rIn * 0.65, -rIn * 0.65, 0, -rOut);
  s.quadraticCurveTo(-rIn * 0.65, -rIn * 0.65, -rOut, 0);
  s.quadraticCurveTo(-rIn * 0.65, rIn * 0.65, 0, rOut);
  const geo = new ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: depth * 0.72,
    bevelSize: rOut * 0.075,
    bevelSegments: 3,
    curveSegments: 12,
  });
  geo.center();
  return geo;
}

function createHeartGeometry(scale = 1, depth = 0.024): ExtrudeGeometry {
  const s = new Shape();
  s.moveTo(0, -0.14 * scale);
  s.bezierCurveTo(-0.18 * scale, -0.02 * scale, -0.2 * scale, 0.14 * scale, -0.09 * scale, 0.16 * scale);
  s.bezierCurveTo(-0.03 * scale, 0.17 * scale, 0, 0.12 * scale, 0, 0.09 * scale);
  s.bezierCurveTo(0, 0.12 * scale, 0.03 * scale, 0.17 * scale, 0.09 * scale, 0.16 * scale);
  s.bezierCurveTo(0.2 * scale, 0.14 * scale, 0.18 * scale, -0.02 * scale, 0, -0.14 * scale);
  const geo = new ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: depth * 0.7,
    bevelSize: 0.014 * scale,
    bevelSegments: 4,
    curveSegments: 16,
  });
  geo.center();
  return geo;
}

/**
 * Sculpted cupped, softly ruffled 3D white flower petal (hydrangea / gardenia petal) used to
 * build Bella Hadid's lush floral-cloud Victoria's Secret Angel Wings via InstancedMesh.
 */
function createCuppedPetalGeometry(): ExtrudeGeometry {
  const s = new Shape();
  // Broad ruffled heart-scalloped flower petal anchored cleanly at its center
  s.moveTo(0, -0.105);
  s.bezierCurveTo(0.085, -0.098, 0.145, -0.02, 0.132, 0.055);
  s.bezierCurveTo(0.12, 0.115, 0.055, 0.138, 0.015, 0.116);
  s.quadraticCurveTo(0, 0.106, -0.015, 0.116);
  s.bezierCurveTo(-0.055, 0.138, -0.12, 0.115, -0.132, 0.055);
  s.bezierCurveTo(-0.145, -0.02, -0.085, -0.098, 0, -0.105);

  const geo = new ExtrudeGeometry(s, {
    depth: 0.012,
    bevelEnabled: true,
    bevelThickness: 0.014,
    bevelSize: 0.012,
    bevelSegments: 3,
    curveSegments: 10,
  });
  geo.translate(0, 0, -0.006);

  // Cup the petal organically into a delicate 3D floral bowl with gentle edge ruffle!
  const pos = geo.attributes.position;
  if (pos) {
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const r2 = px * px + py * py;
      const cup = -r2 * 1.45;
      const ruffle = Math.sin(px * 26) * Math.max(0, py + 0.04) * 0.085;
      pos.setZ(i, pos.getZ(i) + cup + ruffle);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
  }
  return geo;
}

/**
 * Pillowy solid inner core tucked inside each white floral wing so zero background leaks
 * through tiny spaces between petals, giving a dense couture cloud look from every angle.
 */
function createFloralWingBackingGeometry(side: -1 | 1): ExtrudeGeometry {
  const s = new Shape();
  const steps = 18;
  const pts: Array<[number, number]> = [];
  // Outer curve from bottom to top
  for (let i = 0; i <= steps; i++) {
    const u = 0.05 + (i / steps) * 0.9;
    const p = evaluateFloralWingContour(u, 0.86);
    pts.push([side * p.x, p.y]);
  }
  // Inner curve from top back down to bottom
  for (let i = steps; i >= 0; i--) {
    const u = 0.05 + (i / steps) * 0.9;
    const p = evaluateFloralWingContour(u, 0.14);
    pts.push([side * p.x, p.y]);
  }

  if (side === -1) pts.reverse();
  s.moveTo(pts[0]![0], pts[0]![1]);
  for (let i = 1; i < pts.length; i++) {
    s.lineTo(pts[i]![0], pts[i]![1]);
  }
  s.closePath();

  const geo = new ExtrudeGeometry(s, {
    depth: 0.14,
    bevelEnabled: true,
    bevelThickness: 0.12,
    bevelSize: 0.08,
    bevelSegments: 4,
    curveSegments: 12,
  });
  geo.translate(0, 0, -0.07);
  return geo;
}

/**
 * Unmistakable, sharp glossy jet-black winged cat-eye eyeliner ("strelochki") blade!
 * Hugs the upper eye curve cleanly and flicks outward & upward to a sleek stiletto wing tip.
 */
function createCatEyeWingGeometry(side: -1 | 1): ExtrudeGeometry {
  const sx = (v: number) => v * side;
  const s = new Shape();
  const pts: Array<[number, number]> = [
    // Inner-upper lid hug -> thickens smoothly at outer corner -> razor stiletto wing tip!
    [-0.085, 0.095],
    [0.015, 0.118],
    [0.095, 0.082],
    [0.185, 0.12],
    [0.295, 0.215], // sharp stiletto cat-eye wing peak!
    [0.205, 0.082],
    [0.115, 0.018],
    [0.035, 0.072],
    [-0.078, 0.068],
  ];

  const ordered = side === 1 ? pts : [...pts].reverse();
  s.moveTo(sx(ordered[0]![0]), ordered[0]![1]);
  for (let i = 1; i < ordered.length; i++) {
    s.lineTo(sx(ordered[i]![0]), ordered[i]![1]);
  }
  s.closePath();

  const geo = new ExtrudeGeometry(s, {
    depth: 0.022,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.006,
    bevelSegments: 3,
    curveSegments: 12,
  });
  geo.translate(0, 0, -0.011);
  return geo;
}

/** Soft crescent shimmer eyeshadow lid arching cleanly above Ann's eye & eyeliner. */
function createEyeshadowLidGeometry(): ExtrudeGeometry {
  const s = new Shape();
  s.moveTo(-0.155, -0.01);
  s.bezierCurveTo(-0.12, 0.165, 0.12, 0.175, 0.195, 0.02);
  s.bezierCurveTo(0.12, 0.082, -0.095, 0.075, -0.155, -0.01);
  const geo = new ExtrudeGeometry(s, {
    depth: 0.016,
    bevelEnabled: true,
    bevelThickness: 0.011,
    bevelSize: 0.008,
    bevelSegments: 3,
    curveSegments: 16,
  });
  geo.translate(0, 0, -0.008);
  return geo;
}

/** Cute sculpted 3D Cupid's-bow glossy lips for Ann's Lip Gloss makeup stage. */
function createGlossLipsGeometry(): ExtrudeGeometry {
  const s = new Shape();
  s.moveTo(-0.16, 0.006);
  s.bezierCurveTo(-0.105, 0.072, -0.036, 0.072, 0.0, 0.03);
  s.bezierCurveTo(0.036, 0.072, 0.105, 0.072, 0.16, 0.006);
  s.bezierCurveTo(0.118, -0.082, -0.118, -0.082, -0.16, 0.006);
  const geo = new ExtrudeGeometry(s, {
    depth: 0.026,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.013,
    bevelSegments: 5,
    curveSegments: 18,
  });
  geo.center();
  return geo;
}

/**
 * Luxury diagonally-sliced teardrop lipstick bullet (real slanted couture lipstick silhouette!).
 */
function createDiagonalLipstickBulletGeometry(): CylinderGeometry {
  const geo = new CylinderGeometry(0.064, 0.068, 0.24, 24, 10, false);
  const pos = geo.attributes.position;
  if (pos) {
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      // Slice top face diagonally at ~42 degrees + gentle teardrop taper
      if (py > 0.01) {
        const u = Math.min(1, (py - 0.01) / 0.11);
        const taper = 1 - u * 0.16;
        const nx = px * taper;
        const nz = pz * taper;
        const maxTop = 0.095 - nz * 0.92;
        pos.setXYZ(i, nx, Math.min(py, maxTop), nz);
      }
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
  }
  return geo;
}

/** Wide scalloped crescent fan-brush bristle head for the Highlighter Fan Brush. */
function createFanBrushBristlesGeometry(): ExtrudeGeometry {
  const s = new Shape();
  s.moveTo(-0.07, 0);
  s.bezierCurveTo(-0.18, 0.09, -0.27, 0.21, -0.25, 0.26);
  s.bezierCurveTo(-0.14, 0.34, 0.14, 0.34, 0.25, 0.26);
  s.bezierCurveTo(0.27, 0.21, 0.18, 0.09, 0.07, 0);
  s.closePath();
  const geo = new ExtrudeGeometry(s, {
    depth: 0.026,
    bevelEnabled: true,
    bevelThickness: 0.016,
    bevelSize: 0.012,
    bevelSegments: 4,
    curveSegments: 18,
  });
  geo.translate(0, 0, -0.013);
  return geo;
}

function createAnnPlugin(host: MascotHost, initiallyActive: boolean): MascotThemePlugin {
  const disposables: Array<{ dispose(): void }> = [];
  const sound = createAnnMascotSound(initiallyActive);

  // 1. Materials
  const initialBow = ANN_BOW_STYLES[0]!;
  const targetBowColor = new Color(initialBow.bow);
  const targetBowEmissive = new Color(initialBow.bowEmissive);
  const targetTailColor = new Color(initialBow.tail);
  const targetTailEmissive = new Color(initialBow.tailEmissive);

  const bowMat = new MeshPhysicalMaterial({
    color: new Color(initialBow.bow),
    emissive: new Color(initialBow.bowEmissive),
    emissiveIntensity: 0.24,
    roughness: 0.16,
    metalness: 0.08,
    clearcoat: 0.95,
    clearcoatRoughness: 0.06,
    iridescence: 0.45,
    iridescenceIOR: 1.38,
    iridescenceThicknessRange: [180, 480],
    envMapIntensity: 1.35,
  });
  const tailMat = new MeshPhysicalMaterial({
    color: new Color(initialBow.tail),
    emissive: new Color(initialBow.tailEmissive),
    emissiveIntensity: 0.2,
    roughness: 0.18,
    metalness: 0.06,
    clearcoat: 0.9,
    clearcoatRoughness: 0.07,
    envMapIntensity: 1.25,
  });
  const leftBlushMat = new MeshBasicMaterial({
    color: new Color(0xff42b8),
    transparent: true,
    opacity: 0.24,
  });
  const rightBlushMat = new MeshBasicMaterial({
    color: new Color(0xff42b8),
    transparent: true,
    opacity: 0.24,
  });
  const champagneGoldMat = new MeshPhysicalMaterial({
    color: new Color(0xfad28a),
    emissive: new Color(0x8c5616),
    emissiveIntensity: 0.22,
    roughness: 0.16,
    metalness: 0.86,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 2.3,
  });
  const silverCrystalMat = new MeshPhysicalMaterial({
    color: new Color(0xf0f4ff),
    emissive: new Color(0xb8c4e0),
    emissiveIntensity: 0.3,
    roughness: 0.12,
    metalness: 0.85,
    clearcoat: 1.0,
    envMapIntensity: 2.4,
  });
  const pearlWhiteMat = new MeshPhysicalMaterial({
    color: new Color(0xfff5fd),
    emissive: new Color(0xffc7f2),
    emissiveIntensity: 0.34,
    roughness: 0.12,
    metalness: 0.08,
    clearcoat: 1.0,
    iridescence: 0.8,
    iridescenceThicknessRange: [220, 540],
    envMapIntensity: 1.8,
    transparent: true,
    opacity: 1,
  });
  const eyeshadowMat = new MeshPhysicalMaterial({
    color: new Color(0xe824ad),
    emissive: new Color(0xaa0b7c),
    emissiveIntensity: 0.48,
    roughness: 0.15,
    metalness: 0.24,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    iridescence: 0.9,
    iridescenceThicknessRange: [190, 520],
    envMapIntensity: 2.0,
    transparent: true,
    opacity: 0.94,
    depthWrite: true,
  });
  const glossLipsMat = new MeshPhysicalMaterial({
    color: new Color(0xff147a),
    emissive: new Color(0xb50656),
    emissiveIntensity: 0.45,
    roughness: 0.05,
    metalness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.015,
    iridescence: 0.35,
    envMapIntensity: 2.3,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const highlighterMat = new MeshBasicMaterial({
    color: new Color(0xfff4d6),
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const eyeGlintMat = new MeshBasicMaterial({
    color: new Color(0xffffff),
    transparent: true,
    opacity: 0.96,
    depthWrite: false,
  });

  // Luxury Cosmetic Tool Materials
  const toolLacquerPinkMat = new MeshPhysicalMaterial({
    color: new Color(0xf542b3),
    emissive: new Color(0x820c56),
    emissiveIntensity: 0.22,
    roughness: 0.14,
    metalness: 0.1,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    envMapIntensity: 1.8,
  });
  const toolObsidianMat = new MeshPhysicalMaterial({
    color: new Color(0x16141a),
    emissive: new Color(0x07060a),
    emissiveIntensity: 0.12,
    roughness: 0.16,
    metalness: 0.15,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.9,
  });
  const brushSilkCreamMat = new MeshStandardMaterial({
    color: new Color(0xfff5f8),
    emissive: new Color(0xe8c8d8),
    emissiveIntensity: 0.18,
    roughness: 0.62,
    metalness: 0.0,
  });
  const brushPinkTipMat = new MeshStandardMaterial({
    color: new Color(0xff6bc9),
    emissive: new Color(0xd62fa0),
    emissiveIntensity: 0.28,
    roughness: 0.58,
    metalness: 0.0,
  });
  const brushGoldTipMat = new MeshStandardMaterial({
    color: new Color(0xffdf9e),
    emissive: new Color(0xd49c3d),
    emissiveIntensity: 0.26,
    roughness: 0.45,
    metalness: 0.25,
  });

  // Bella Hadid White Floral-Petal Victoria's Secret Wing Materials
  // Per-instance colors modulate crisp bridal snow-white (#ffffff) down to soft pearl-shadow recesses (#cebcc7)
  // so every ruffled white flower petal reads crisply on BOTH light cream & dark charcoal backgrounds!
  const floralPetalMat = new MeshStandardMaterial({
    color: new Color(0xffffff),
    emissive: new Color(0xede0ea),
    emissiveIntensity: 0.09,
    roughness: 0.46,
    metalness: 0.02,
    envMapIntensity: 0.78,
  });
  const wingBackingMat = new MeshStandardMaterial({
    color: new Color(0xdfd1dc),
    emissive: new Color(0xcab7c7),
    emissiveIntensity: 0.1,
    roughness: 0.56,
    metalness: 0.02,
  });

  disposables.push(
    bowMat,
    tailMat,
    leftBlushMat,
    rightBlushMat,
    champagneGoldMat,
    silverCrystalMat,
    pearlWhiteMat,
    eyeshadowMat,
    glossLipsMat,
    highlighterMat,
    eyeGlintMat,
    toolLacquerPinkMat,
    toolObsidianMat,
    brushSilkCreamMat,
    brushPinkTipMat,
    brushGoldTipMat,
    floralPetalMat,
    wingBackingMat,
  );

  // 2. Articulated Satin Ribbon Bow
  const loopShape = new Shape();
  loopShape.moveTo(0, 0);
  loopShape.bezierCurveTo(0.08, 0.19, 0.34, 0.24, 0.36, 0.04);
  loopShape.bezierCurveTo(0.38, -0.15, 0.12, -0.17, 0, -0.02);
  const loopGeo = new ExtrudeGeometry(loopShape, {
    depth: 0.06,
    bevelEnabled: true,
    bevelThickness: 0.045,
    bevelSize: 0.032,
    bevelSegments: 6,
    curveSegments: 20,
  });
  loopGeo.translate(0, 0, -0.03);

  const tailShape = new Shape();
  tailShape.moveTo(-0.04, 0.0);
  tailShape.lineTo(0.055, 0.0);
  tailShape.quadraticCurveTo(0.11, -0.17, 0.15, -0.32);
  tailShape.lineTo(0.075, -0.26);
  tailShape.lineTo(0.025, -0.34);
  tailShape.quadraticCurveTo(-0.01, -0.18, -0.04, 0.0);
  const tailGeo = new ExtrudeGeometry(tailShape, {
    depth: 0.024,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.012,
    bevelSegments: 4,
    curveSegments: 14,
  });
  tailGeo.translate(0, 0, -0.012);

  const knotGeo = new SphereGeometry(0.092, 18, 16);
  const bowPinGeo = new SphereGeometry(0.032, 12, 10);
  disposables.push(loopGeo, tailGeo, knotGeo, bowPinGeo);

  const bow = new Group();
  const rightLoopPivot = new Group();
  const rightLoop = new Mesh(loopGeo, bowMat);
  rightLoop.rotation.y = -0.2;
  rightLoopPivot.add(rightLoop);

  const leftLoopPivot = new Group();
  const leftLoop = new Mesh(loopGeo, bowMat);
  leftLoop.scale.x = -1;
  leftLoop.rotation.y = 0.2;
  leftLoopPivot.add(leftLoop);

  const rightTailPivot = new Group();
  rightTailPivot.position.set(0.02, -0.04, -0.015);
  rightTailPivot.add(new Mesh(tailGeo, tailMat));

  const leftTailPivot = new Group();
  leftTailPivot.position.set(-0.02, -0.04, -0.015);
  const leftTail = new Mesh(tailGeo, tailMat);
  leftTail.scale.x = -1;
  leftTailPivot.add(leftTail);

  const knot = new Mesh(knotGeo, bowMat);
  knot.scale.set(1.05, 0.96, 0.92);
  knot.position.z = 0.02;

  const bowPin = new Mesh(bowPinGeo, pearlWhiteMat);
  bowPin.position.set(0, 0, 0.095);

  bow.add(leftTailPivot, rightTailPivot, leftLoopPivot, rightLoopPivot, knot, bowPin);
  const bowBaseX = 0.72;
  const bowBaseY = PAD_Y + 0.73;
  const bowBaseZ = superellipsoidZ(0.72, 0.73) + 0.09;
  const bowBaseRotZ = -0.48;
  const bowBaseRotY = 0.28;
  const bowBaseRotX = -0.14;
  bow.position.set(bowBaseX, bowBaseY, bowBaseZ);
  bow.rotation.set(bowBaseRotX, bowBaseRotY, bowBaseRotZ);
  bow.visible = initiallyActive;
  host.spinPivot.add(bow);

  // 3. BELLA HADID WHITE FLORAL-PETAL VICTORIA'S SECRET ANGEL WINGS (~440 sculpted cupped 3D petals!)
  const wingsRoot = new Group();
  wingsRoot.position.set(0, PAD_Y + 0.14, -0.34);
  wingsRoot.visible = false;
  host.spinPivot.add(wingsRoot);

  const rightWingPivot = new Group();
  rightWingPivot.position.set(0.56, 0, 0);
  const leftWingPivot = new Group();
  leftWingPivot.position.set(-0.56, 0, 0);
  wingsRoot.add(leftWingPivot, rightWingPivot);

  const petalGeo = createCuppedPetalGeometry();
  const rightBackingGeo = createFloralWingBackingGeometry(1);
  const leftBackingGeo = createFloralWingBackingGeometry(-1);
  disposables.push(petalGeo, rightBackingGeo, leftBackingGeo);

  const rightBackingMesh = new Mesh(rightBackingGeo, wingBackingMat);
  rightWingPivot.add(rightBackingMesh);
  const leftBackingMesh = new Mesh(leftBackingGeo, wingBackingMat);
  leftWingPivot.add(leftBackingMesh);

  function buildPetalWingInstanced(side: -1 | 1): InstancedMesh {
    const specs = buildFloralWingPetals(side);
    const mesh = new InstancedMesh(petalGeo, floralPetalMat, specs.length);
    const dummyMat = new Matrix4();
    const dummyPos = new Vector3();
    const dummyNorm = new Vector3();
    const dummyQuat = new Quaternion();
    const tiltQuat = new Quaternion();
    const spinQuat = new Quaternion();
    const dummyScale = new Vector3();
    const petalCol = new Color();
    const shadowCol = new Color(0xcebcc8);
    const midCol = new Color(0xf7eff4);
    const brightCol = new Color(0xffffff);

    for (let i = 0; i < specs.length; i++) {
      const p = specs[i]!;
      dummyPos.set(p.x, p.y, p.z);
      dummyNorm.set(p.nx, p.ny, p.nz).normalize();
      dummyQuat.setFromUnitVectors(UP_Z, dummyNorm);
      spinQuat.setFromAxisAngle(UP_Z, p.spin);
      tiltQuat.setFromAxisAngle(UP_Y, p.tiltOut * side);
      dummyQuat.multiply(spinQuat).multiply(tiltQuat);
      dummyScale.set(p.scale * 1.18, p.scale * 1.12, p.scale);
      dummyMat.compose(dummyPos, dummyQuat, dummyScale);
      mesh.setMatrixAt(i, dummyMat);

      if (p.brightness < 0.55) {
        petalCol.copy(shadowCol).lerp(midCol, Math.max(0, (p.brightness - 0.15) / 0.4));
      } else {
        petalCol.copy(midCol).lerp(brightCol, Math.min(1, (p.brightness - 0.55) / 0.45));
      }
      mesh.setColorAt(i, petalCol);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    return mesh;
  }

  const rightPetalCloud = buildPetalWingInstanced(1);
  const leftPetalCloud = buildPetalWingInstanced(-1);
  rightWingPivot.add(rightPetalCloud);
  leftWingPivot.add(leftPetalCloud);

  // Sparkling silver-crystal & pearl couture back clasp (echoes Bella Hadid's silver crystal straps!)
  const claspRingGeo = new TorusGeometry(0.16, 0.028, 12, 28);
  const claspStarGeo = createStarGeometry(0.14, 0.042, 0.028);
  disposables.push(claspRingGeo, claspStarGeo);
  const wingClasp = new Group();
  wingClasp.position.set(0, -0.02, -0.1);
  wingClasp.add(new Mesh(claspRingGeo, silverCrystalMat), new Mesh(claspStarGeo, pearlWhiteMat));
  wingsRoot.add(wingClasp);

  // 4. HIGH-CRAFT LUXURY 3D COSMETIC TOOLS (large, crisp silhouettes, instantly recognizable!)
  const toolsRoot = new Group();
  toolsRoot.visible = false;
  host.mascotRoot.add(toolsRoot);

  // Tool 1: Luxury Kabuki Blush Brush (tapered glossy rose handle + ringed gold ferrule + plush two-tone domed bristles!)
  const blushBrushTool = new Group();
  const kabukiHandleGeo = new LatheGeometry(
    [
      new Vector2(0.0, -0.44),
      new Vector2(0.038, -0.43),
      new Vector2(0.056, -0.34),
      new Vector2(0.044, -0.18),
      new Vector2(0.052, -0.04),
      new Vector2(0.056, 0.0),
    ],
    22,
  );
  const kabukiFerruleGeo = new CylinderGeometry(0.072, 0.056, 0.14, 22);
  const ferruleRingGeo = new TorusGeometry(0.065, 0.009, 10, 24);
  const kabukiBristleBaseGeo = new LatheGeometry(
    [
      new Vector2(0.068, 0.0),
      new Vector2(0.115, 0.06),
      new Vector2(0.142, 0.14),
      new Vector2(0.132, 0.21),
      new Vector2(0.088, 0.255),
      new Vector2(0.0, 0.27),
    ],
    24,
  );
  const kabukiPinkCrownGeo = new SphereGeometry(0.118, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.56);
  disposables.push(kabukiHandleGeo, kabukiFerruleGeo, ferruleRingGeo, kabukiBristleBaseGeo, kabukiPinkCrownGeo);

  const kbHandle = new Mesh(kabukiHandleGeo, toolLacquerPinkMat);
  const kbFerrule = new Mesh(kabukiFerruleGeo, champagneGoldMat);
  kbFerrule.position.y = 0.07;
  const kbRing1 = new Mesh(ferruleRingGeo, champagneGoldMat);
  kbRing1.rotation.x = Math.PI * 0.5;
  kbRing1.position.y = 0.035;
  const kbRing2 = new Mesh(ferruleRingGeo, champagneGoldMat);
  kbRing2.rotation.x = Math.PI * 0.5;
  kbRing2.position.y = 0.11;
  const kbBristles = new Mesh(kabukiBristleBaseGeo, brushSilkCreamMat);
  kbBristles.position.y = 0.135;
  const kbPinkCrown = new Mesh(kabukiPinkCrownGeo, brushPinkTipMat);
  kbPinkCrown.position.y = 0.3;
  kbPinkCrown.scale.set(1.16, 0.96, 1.16);
  blushBrushTool.add(kbHandle, kbFerrule, kbRing1, kbRing2, kbBristles, kbPinkCrown);
  blushBrushTool.visible = false;
  toolsRoot.add(blushBrushTool);

  // Tool 2: Precision Liquid Cat-Eye Eyeliner Pen (glossy obsidian barrel + gold rings + tapered nib!)
  const eyelinerPenTool = new Group();
  const penBarrelGeo = new LatheGeometry(
    [
      new Vector2(0.0, -0.48),
      new Vector2(0.036, -0.46),
      new Vector2(0.048, -0.32),
      new Vector2(0.052, -0.02),
      new Vector2(0.044, 0.08),
    ],
    20,
  );
  const penCollarGeo = new CylinderGeometry(0.026, 0.044, 0.1, 20);
  const penTipGeo = new LatheGeometry(
    [
      new Vector2(0.024, 0.0),
      new Vector2(0.018, 0.06),
      new Vector2(0.008, 0.13),
      new Vector2(0.001, 0.175),
    ],
    18,
  );
  const penGoldBandGeo = new CylinderGeometry(0.054, 0.054, 0.035, 22);
  disposables.push(penBarrelGeo, penCollarGeo, penTipGeo, penGoldBandGeo);

  const epBarrel = new Mesh(penBarrelGeo, toolObsidianMat);
  const epBand1 = new Mesh(penGoldBandGeo, champagneGoldMat);
  epBand1.position.y = -0.14;
  const epBand2 = new Mesh(penGoldBandGeo, champagneGoldMat);
  epBand2.scale.set(0.95, 0.65, 0.95);
  epBand2.position.y = -0.04;
  const epCollar = new Mesh(penCollarGeo, champagneGoldMat);
  epCollar.position.y = 0.125;
  const epTip = new Mesh(penTipGeo, toolObsidianMat);
  epTip.position.y = 0.17;
  eyelinerPenTool.add(epBarrel, epBand1, epBand2, epCollar, epTip);
  eyelinerPenTool.visible = false;
  toolsRoot.add(eyelinerPenTool);

  // Tool 3: Luxury Bristled 3D Mascara Spoolie Wand (faceted pink-gold cap + slim wand + 14-ring sculpted spoolie!)
  const mascaraTool = new Group();
  const mascCapGeo = new CylinderGeometry(0.056, 0.056, 0.28, 12);
  const mascCollarGeo = new CylinderGeometry(0.046, 0.058, 0.05, 16);
  const mascStemGeo = new CylinderGeometry(0.011, 0.011, 0.34, 12);
  const spoolieCoreGeo = new CylinderGeometry(0.014, 0.018, 0.2, 12);
  const spoolieBristleRingGeo = new TorusGeometry(0.038, 0.009, 8, 14);
  disposables.push(mascCapGeo, mascCollarGeo, mascStemGeo, spoolieCoreGeo, spoolieBristleRingGeo);

  const mwCap = new Mesh(mascCapGeo, toolLacquerPinkMat);
  mwCap.position.y = -0.34;
  const mwCollar = new Mesh(mascCollarGeo, champagneGoldMat);
  mwCollar.position.y = -0.18;
  const mwStem = new Mesh(mascStemGeo, champagneGoldMat);
  mwStem.position.y = 0.01;
  const mwCore = new Mesh(spoolieCoreGeo, toolObsidianMat);
  mwCore.position.y = 0.25;
  mascaraTool.add(mwCap, mwCollar, mwStem, mwCore);
  for (let i = 0; i < 10; i++) {
    const u = i / 9;
    const taper = 0.68 + Math.sin(u * Math.PI) * 0.42;
    const br = new Mesh(spoolieBristleRingGeo, toolObsidianMat);
    br.rotation.x = Math.PI * 0.5;
    br.position.y = 0.16 + u * 0.18;
    br.scale.set(taper, taper, 0.85);
    mascaraTool.add(br);
  }
  mascaraTool.visible = false;
  toolsRoot.add(mascaraTool);

  // Tool 4: Couture Faceted Diagonal-Cut Lipstick (rounded-square pink & gold case + gold sleeve + slanted cherry bullet!)
  const lipstickTool = new Group();
  const caseShape = new Shape();
  const cw = 0.09;
  const cr = 0.024;
  caseShape.moveTo(-cw + cr, -cw);
  caseShape.lineTo(cw - cr, -cw);
  caseShape.quadraticCurveTo(cw, -cw, cw, -cw + cr);
  caseShape.lineTo(cw, cw - cr);
  caseShape.quadraticCurveTo(cw, cw, cw - cr, cw);
  caseShape.lineTo(-cw + cr, cw);
  caseShape.quadraticCurveTo(-cw, cw, -cw, cw - cr);
  caseShape.lineTo(-cw, -cw + cr);
  caseShape.quadraticCurveTo(-cw, -cw, -cw + cr, -cw);
  const lipCaseGeo = new ExtrudeGeometry(caseShape, {
    depth: 0.26,
    bevelEnabled: true,
    bevelThickness: 0.014,
    bevelSize: 0.01,
    bevelSegments: 3,
  });
  lipCaseGeo.rotateX(Math.PI * 0.5);
  const lipGoldSleeveGeo = new CylinderGeometry(0.078, 0.08, 0.18, 24);
  const lipSleeveRingGeo = new TorusGeometry(0.081, 0.011, 10, 24);
  const lipBulletGeo = createDiagonalLipstickBulletGeometry();
  disposables.push(lipCaseGeo, lipGoldSleeveGeo, lipSleeveRingGeo, lipBulletGeo);

  const lsCase = new Mesh(lipCaseGeo, toolLacquerPinkMat);
  lsCase.position.y = -0.06;
  const lsRing = new Mesh(lipSleeveRingGeo, champagneGoldMat);
  lsRing.rotation.x = Math.PI * 0.5;
  lsRing.position.y = -0.055;
  const lsSleeve = new Mesh(lipGoldSleeveGeo, champagneGoldMat);
  lsSleeve.position.y = 0.035;
  const lsBullet = new Mesh(lipBulletGeo, glossLipsMat);
  lsBullet.position.y = 0.21;
  lipstickTool.add(lsCase, lsRing, lsSleeve, lsBullet);
  lipstickTool.visible = false;
  toolsRoot.add(lipstickTool);

  // Tool 5: Wide Crescent Highlighter Fan Brush (champagne-gold tapered handle + pinched ferrule + wide scalloped fan!)
  const fanBrushTool = new Group();
  const fanHandleGeo = new LatheGeometry(
    [
      new Vector2(0.0, -0.44),
      new Vector2(0.028, -0.42),
      new Vector2(0.036, -0.15),
      new Vector2(0.04, 0.0),
    ],
    18,
  );
  const fanFerruleGeo = new CylinderGeometry(0.068, 0.04, 0.12, 18);
  const fanBristlesGeo = createFanBrushBristlesGeometry();
  disposables.push(fanHandleGeo, fanFerruleGeo, fanBristlesGeo);

  const fbHandle = new Mesh(fanHandleGeo, champagneGoldMat);
  const fbFerrule = new Mesh(fanFerruleGeo, champagneGoldMat);
  fbFerrule.scale.set(1.25, 1.0, 0.45);
  fbFerrule.position.y = 0.055;
  const fbBristles = new Mesh(fanBristlesGeo, brushSilkCreamMat);
  fbBristles.position.y = 0.1;
  const fbTipGlow = new Mesh(fanBristlesGeo, brushGoldTipMat);
  fbTipGlow.position.set(0, 0.13, 0.002);
  fbTipGlow.scale.set(0.96, 0.95, 1.06);
  fanBrushTool.add(fbHandle, fbFerrule, fbBristles, fbTipGlow);
  fanBrushTool.visible = false;
  toolsRoot.add(fanBrushTool);

  const toolByStep: Record<MakeupStep, Group> = {
    blush: blushBrushTool,
    eyeliner: eyelinerPenTool,
    lashes: mascaraTool,
    lips: lipstickTool,
    highlighter: fanBrushTool,
  };

  // 5. Five 3D Makeup Layers on Ann's Face (NO heart-eyes; razor-sharp winged cat-eye eyeliner!)
  const upperLashCurve = new CatmullRomCurve3([
    new Vector3(0.0, 0.0, 0),
    new Vector3(0.065, 0.045, 0.006),
    new Vector3(0.115, 0.11, 0.008),
  ]);
  const lowerLashCurve = new CatmullRomCurve3([
    new Vector3(0.015, -0.055, 0),
    new Vector3(0.075, -0.03, 0.006),
    new Vector3(0.12, 0.015, 0.008),
  ]);
  const upperLashGeo = new TubeGeometry(upperLashCurve, 14, 0.017, 8, false);
  const lowerLashGeo = new TubeGeometry(lowerLashCurve, 14, 0.014, 8, false);

  const glamLashTopCurve = new CatmullRomCurve3([
    new Vector3(-0.04, 0.04, 0.004),
    new Vector3(0.03, 0.12, 0.012),
    new Vector3(0.095, 0.215, 0.018),
  ]);
  const glamLashMidCurve = new CatmullRomCurve3([
    new Vector3(0.01, 0.01, 0.004),
    new Vector3(0.105, 0.085, 0.014),
    new Vector3(0.185, 0.175, 0.02),
  ]);
  const glamLashOuterCurve = new CatmullRomCurve3([
    new Vector3(0.03, -0.035, 0.004),
    new Vector3(0.125, 0.01, 0.012),
    new Vector3(0.205, 0.08, 0.018),
  ]);
  const glamLashTopGeo = new TubeGeometry(glamLashTopCurve, 14, 0.016, 8, false);
  const glamLashMidGeo = new TubeGeometry(glamLashMidCurve, 14, 0.017, 8, false);
  const glamLashOuterGeo = new TubeGeometry(glamLashOuterCurve, 14, 0.014, 8, false);

  const leftCatWingGeo = createCatEyeWingGeometry(-1);
  const rightCatWingGeo = createCatEyeWingGeometry(1);
  const eyeshadowLidGeo = createEyeshadowLidGeometry();
  const glossLipsGeo = createGlossLipsGeometry();
  const cornerGlintGeo = createStarGeometry(0.044, 0.013, 0.008);
  const cheekGleamGeo = new SphereGeometry(0.038, 12, 10);
  const beautyMarkGeo = createHeartGeometry(0.26, 0.012);
  const blushGeo = new SphereGeometry(0.11, 18, 14);
  disposables.push(
    upperLashGeo,
    lowerLashGeo,
    glamLashTopGeo,
    glamLashMidGeo,
    glamLashOuterGeo,
    leftCatWingGeo,
    rightCatWingGeo,
    eyeshadowLidGeo,
    glossLipsGeo,
    cornerGlintGeo,
    cheekGleamGeo,
    beautyMarkGeo,
    blushGeo,
  );

  function buildStarterLashes(side: -1 | 1): Group {
    const g = new Group();
    g.add(new Mesh(upperLashGeo, host.inkMaterial), new Mesh(lowerLashGeo, host.inkMaterial));
    g.scale.x = side;
    return g;
  }
  const leftLashes = buildStarterLashes(-1);
  const rightLashes = buildStarterLashes(1);
  leftLashes.position.set(-0.082, 0.135, 0.015);
  rightLashes.position.set(0.082, 0.135, 0.015);
  leftLashes.visible = initiallyActive;
  rightLashes.visible = initiallyActive;
  host.leftEyeGroup.add(leftLashes);
  host.rightEyeGroup.add(rightLashes);

  // Stage 2: Dedicated Razor-Sharp Winged Cat-Eye Eyeliner ("strelochki")!
  const leftWingLiner = new Mesh(leftCatWingGeo, host.inkMaterial);
  leftWingLiner.position.set(-host.eyeSpacing, host.eyeY + 0.045, 0.016);
  leftWingLiner.visible = false;

  const rightWingLiner = new Mesh(rightCatWingGeo, host.inkMaterial);
  rightWingLiner.position.set(host.eyeSpacing, host.eyeY + 0.045, 0.016);
  rightWingLiner.visible = false;

  // Stage 3: Shimmer Eyeshadow + Glam Volume Lashes + Inner-Corner Starlight
  function buildEyeGlam(side: -1 | 1): { shadowLid: Mesh; glamLashGroup: Group; cornerGlint: Mesh } {
    const shadowLid = new Mesh(eyeshadowLidGeo, eyeshadowMat);
    shadowLid.position.set(side * host.eyeSpacing, host.eyeY + 0.155, -0.004);
    shadowLid.scale.x = side;
    shadowLid.visible = false;

    const glamLashGroup = new Group();
    glamLashGroup.position.set(side * (host.eyeSpacing + 0.075), host.eyeY + 0.145, 0.02);
    const l1 = new Mesh(glamLashTopGeo, host.inkMaterial);
    const l2 = new Mesh(glamLashMidGeo, host.inkMaterial);
    const l3 = new Mesh(glamLashOuterGeo, host.inkMaterial);
    l1.scale.x = side;
    l2.scale.x = side;
    l3.scale.x = side;
    glamLashGroup.add(l1, l2, l3);
    glamLashGroup.visible = false;

    const cornerGlint = new Mesh(cornerGlintGeo, eyeGlintMat);
    cornerGlint.position.set(side * (host.eyeSpacing - 0.125), host.eyeY - 0.085, 0.024);
    cornerGlint.visible = false;

    return { shadowLid, glamLashGroup, cornerGlint };
  }
  const leftEyeGlam = buildEyeGlam(-1);
  const rightEyeGlam = buildEyeGlam(1);
  host.faceGroup.add(
    leftWingLiner,
    rightWingLiner,
    leftEyeGlam.shadowLid,
    rightEyeGlam.shadowLid,
    leftEyeGlam.glamLashGroup,
    rightEyeGlam.glamLashGroup,
    leftEyeGlam.cornerGlint,
    rightEyeGlam.cornerGlint,
  );

  // Stage 1: Rosy Velvet Blush + Cheekbone Gleams
  const leftBlush = new Mesh(blushGeo, leftBlushMat);
  const rightBlush = new Mesh(blushGeo, rightBlushMat);
  leftBlush.position.set(-host.eyeSpacing - 0.24, -0.16, -0.012);
  rightBlush.position.set(host.eyeSpacing + 0.24, -0.16, -0.012);
  leftBlush.scale.set(1.25, 0.65, 0.18);
  rightBlush.scale.set(1.25, 0.65, 0.18);
  leftBlush.visible = initiallyActive;
  rightBlush.visible = initiallyActive;

  const leftCheekGleam = new Mesh(cheekGleamGeo, highlighterMat);
  leftCheekGleam.position.set(-host.eyeSpacing - 0.29, -0.115, 0.012);
  leftCheekGleam.visible = false;

  const rightCheekGleam = new Mesh(cheekGleamGeo, highlighterMat);
  rightCheekGleam.position.set(host.eyeSpacing + 0.29, -0.115, 0.012);
  rightCheekGleam.visible = false;

  // Stage 4: Cute Glossy Sculpted 3D Bow-Lips + wet-gloss dot
  const glossLipsGroup = new Group();
  glossLipsGroup.position.set(0, -0.325, 0.024);
  const lipsMesh = new Mesh(glossLipsGeo, glossLipsMat);
  const lipGlossDot = new Mesh(cheekGleamGeo, eyeGlintMat);
  lipGlossDot.scale.set(0.68, 0.38, 0.25);
  lipGlossDot.position.set(0.042, -0.022, 0.028);
  glossLipsGroup.add(lipsMesh, lipGlossDot);
  glossLipsGroup.visible = false;

  // Stage 5: Diamond Highlighter Glow + Chic Heart Beauty Mark
  const leftHighGroup = new Group();
  const leftBrowGleam = new Mesh(cornerGlintGeo, highlighterMat);
  leftBrowGleam.position.set(-host.eyeSpacing - 0.15, host.eyeY + 0.275, 0.02);
  leftHighGroup.add(leftBrowGleam);
  leftHighGroup.visible = false;

  const rightHighGroup = new Group();
  const noseGleam = new Mesh(cheekGleamGeo, highlighterMat);
  noseGleam.position.set(0, -0.06, 0.022);
  noseGleam.scale.set(0.85, 0.55, 0.22);
  const rightBrowGleam = new Mesh(cornerGlintGeo, highlighterMat);
  rightBrowGleam.position.set(host.eyeSpacing + 0.15, host.eyeY + 0.275, 0.02);
  const beautyMark = new Mesh(beautyMarkGeo, glossLipsMat);
  beautyMark.position.set(host.eyeSpacing + 0.22, -0.27, 0.018);
  beautyMark.rotation.z = -0.18;
  rightHighGroup.add(noseGleam, rightBrowGleam, beautyMark);
  rightHighGroup.visible = false;

  host.faceGroup.add(
    leftBlush,
    rightBlush,
    leftCheekGleam,
    rightCheekGleam,
    glossLipsGroup,
    leftHighGroup,
    rightHighGroup,
  );

  // 6. Sparkle & Powder Pools (PURE 3D DIAMOND SPARKLES — zero feathers!)
  const starGeo = createStarGeometry(0.13, 0.032, 0.02);
  const diamondSparkleGeo = createStarGeometry(0.095, 0.024, 0.016);
  const powderGeo = new SphereGeometry(0.048, 12, 10);
  const moteGeo = createStarGeometry(0.052, 0.015, 0.008);
  const shockRingGeo = new TorusGeometry(0.12, 0.01, 10, 32);
  disposables.push(starGeo, diamondSparkleGeo, powderGeo, moteGeo, shockRingGeo);

  const sparklesGroup = new Group();
  const orbitSparkles: OrbitSparkleState[] = [];
  for (let i = 0; i < SPARKLE_POSITIONS.length; i++) {
    const mat = new MeshStandardMaterial({
      color: new Color(0xf79be8),
      emissive: new Color(0xe02ec4),
      emissiveIntensity: 0.85,
      roughness: 0.14,
      metalness: 0.12,
      transparent: true,
      opacity: 1,
      depthWrite: true,
    });
    disposables.push(mat);
    const mesh = new Mesh(starGeo, mat);
    sparklesGroup.add(mesh);
    orbitSparkles.push({
      mesh,
      mat,
      popSpring: { value: 0, velocity: 0, target: 0 },
      spinAngle: 0,
      spinBoost: 0,
      flash: 0,
      hoverCooldownS: 0,
    });
  }
  const initExt = initiallyActive && !host.isCompact();
  sparklesGroup.visible = initExt;
  host.mascotRoot.add(sparklesGroup);

  const diamondGroup = new Group();
  diamondGroup.visible = initExt;
  host.mascotRoot.add(diamondGroup);

  const diamondSparkles: DiamondSparkle[] = [];
  for (let i = 0; i < MAX_DIAMOND_SPARKLES; i++) {
    const hex = ANN_GLAM_PALETTE[i % ANN_GLAM_PALETTE.length]!;
    const mat = new MeshStandardMaterial({
      color: new Color(hex),
      emissive: new Color(hex),
      emissiveIntensity: 0.95,
      roughness: 0.1,
      metalness: 0.18,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    disposables.push(mat);
    const mesh = new Mesh(diamondSparkleGeo, mat);
    mesh.visible = false;
    diamondGroup.add(mesh);
    diamondSparkles.push({
      active: false,
      mesh,
      mat,
      pos: new Vector3(),
      vel: new Vector3(),
      twinkleFreq: 8 + Math.random() * 10,
      twinklePhase: Math.random() * Math.PI * 2,
      spinSpeed: (Math.random() > 0.5 ? 1 : -1) * (2.5 + Math.random() * 4.5),
      age: 0,
      life: 1.4,
      baseScale: 1,
      swirl: 0,
    });
  }

  const powderGroup = new Group();
  powderGroup.visible = initExt;
  host.mascotRoot.add(powderGroup);

  const powderPuffs: PowderPuff[] = [];
  for (let i = 0; i < MAX_POWDER_PUFFS; i++) {
    const mat = new MeshStandardMaterial({
      color: new Color(0xff8ce0),
      emissive: new Color(0xff52c8),
      emissiveIntensity: 0.45,
      roughness: 0.45,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    disposables.push(mat);
    const mesh = new Mesh(powderGeo, mat);
    mesh.visible = false;
    powderGroup.add(mesh);
    powderPuffs.push({
      active: false,
      mesh,
      mat,
      pos: new Vector3(),
      vel: new Vector3(),
      age: 0,
      life: 0.7,
      baseScale: 1,
    });
  }

  const trailGroup = new Group();
  trailGroup.visible = initExt;
  host.mascotRoot.add(trailGroup);

  const trailPool: TrailMote[] = [];
  for (let i = 0; i < MAX_TRAIL_MOTES; i++) {
    const mat = new MeshBasicMaterial({
      color: new Color(0xff5ce0),
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    disposables.push(mat);
    const mesh = new Mesh(moteGeo, mat);
    mesh.visible = false;
    trailGroup.add(mesh);
    trailPool.push({
      active: false,
      mesh,
      mat,
      pos: new Vector3(),
      vel: new Vector3(),
      age: 0,
      life: 0.55,
      baseScale: 1,
    });
  }

  const ringGroup = new Group();
  ringGroup.visible = initExt;
  host.mascotRoot.add(ringGroup);

  const shockRings: ShockRing[] = [];
  for (let i = 0; i < MAX_SHOCK_RINGS; i++) {
    const mat = new MeshBasicMaterial({
      color: new Color(0xff80e6),
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    disposables.push(mat);
    const mesh = new Mesh(shockRingGeo, mat);
    mesh.visible = false;
    ringGroup.add(mesh);
    shockRings.push({
      active: false,
      mesh,
      mat,
      age: 0,
      life: 0.55,
      maxScale: 2.8,
    });
  }

  // 7. State & Springs
  let active = initiallyActive;
  let reducedMotionActive = false;
  let bowStyleIdx = 0;
  let sparkleCursor = 0;
  let powderCursor = 0;
  let trailCursor = 0;
  let ringCursor = 0;
  let isHoveringBow = false;
  let hoveredWingSide: -1 | 0 | 1 = 0;
  let trailEmitCooldownS = 0;
  let toolParticleCooldownS = 0;
  let angelSparkleCooldownS = 0;
  let dragSparkleCooldownS = 0;
  let wingFlapElapsedS = -1;
  let wingFlapSide: -1 | 0 | 1 = 0;
  let wingFlapBlinkOpened = false;
  let hasLastPointer = false;
  let lastPointerX = 0;
  let lastPointerY = 0;

  const makeup = createAnnMakeupState();
  const petState = createAnnPetState();

  const propsSpring: Spring1D = { value: initiallyActive ? 1 : 0, velocity: 0, target: initiallyActive ? 1 : 0 };
  const bowBounceSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const bowHoverSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const tailSwingSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const sparkleBurstSpring: Spring1D = { value: 0, velocity: 0, target: 0 };

  // Independent Left & Right Makeup Springs so every stroke visibly paints left -> right in real time!
  const blushLeftSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const blushRightSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const linerLeftSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const linerRightSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const lashesLeftSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const lashesRightSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const lipsSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const highLeftSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const highRightSpring: Spring1D = { value: 0, velocity: 0, target: 0 };

  // White Floral-Petal Victoria's Secret Angel Wings springs
  const wingUnfurlSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const leftWingFlapSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const rightWingFlapSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const wingHoverLeftSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const wingHoverRightSpring: Spring1D = { value: 0, velocity: 0, target: 0 };

  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const frontPlane = new Plane(new Vector3(0, 0, 1), -0.35);
  const tmpWorld = new Vector3();
  const tmpLocal = new Vector3();
  const tmpVec = new Vector3();
  const tmpColor = new Color();
  const coreBaseColor = new Color(SPEC.coreEmissive);
  const coreAngelColor = new Color(0xffb8f0);
  const auraColor = new Color(0xff94eb);

  function clientToNdc(clientX: number, clientY: number): boolean {
    const rect = host.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    return true;
  }

  function worldToMascotLocal(worldPos: Vector3, out: Vector3): Vector3 {
    out.copy(worldPos);
    return host.mascotRoot.worldToLocal(out);
  }

  function spawnShockRing(mascotLocalPos: Vector3, hex: number, maxScale = 2.6, life = 0.52) {
    if (reducedMotionActive) return;
    const r = shockRings[ringCursor % MAX_SHOCK_RINGS]!;
    ringCursor++;
    r.active = true;
    r.age = 0;
    r.life = life;
    r.maxScale = maxScale;
    r.mat.color.setHex(hex);
    r.mat.opacity = 0.78;
    r.mesh.position.copy(mascotLocalPos);
    r.mesh.scale.setScalar(0.18);
    r.mesh.visible = true;
  }

  function spawnTrailMote(mascotLocalPos: Vector3, vx: number, vy: number, hex?: number) {
    if (reducedMotionActive) return;
    const m = trailPool[trailCursor % MAX_TRAIL_MOTES]!;
    trailCursor++;
    m.active = true;
    m.age = 0;
    m.life = 0.45 + Math.random() * 0.25;
    m.pos.copy(mascotLocalPos);
    m.vel.set(vx, vy, 0.15 + Math.random() * 0.22);
    m.baseScale = 0.68 + Math.random() * 0.5;
    m.mat.color.setHex(hex ?? ANN_GLAM_PALETTE[trailCursor % ANN_GLAM_PALETTE.length]!);
    m.mat.opacity = 0.9;
    m.mesh.position.copy(m.pos);
    m.mesh.scale.setScalar(m.baseScale);
    m.mesh.visible = true;
  }

  function spawnPowderPuff(mascotLocalPos: Vector3, vx: number, vy: number, hex: number) {
    if (reducedMotionActive) return;
    const p = powderPuffs[powderCursor % MAX_POWDER_PUFFS]!;
    powderCursor++;
    p.active = true;
    p.age = 0;
    p.life = 0.58 + Math.random() * 0.3;
    p.pos.copy(mascotLocalPos);
    p.vel.set(vx, vy, 0.25 + Math.random() * 0.35);
    p.baseScale = 0.65 + Math.random() * 0.55;
    p.mat.color.setHex(hex);
    p.mat.emissive.setHex(hex);
    p.mat.opacity = 0.85;
    p.mesh.position.copy(p.pos);
    p.mesh.scale.setScalar(p.baseScale);
    p.mesh.visible = true;
  }

  function spawnDiamondSparkle(
    mascotLocalPos: Vector3,
    vx: number,
    vy: number,
    vz: number,
    opts: { hex?: number; scale?: number; life?: number; swirl?: number } = {},
  ) {
    if (reducedMotionActive) return;
    const sp = diamondSparkles[sparkleCursor % MAX_DIAMOND_SPARKLES]!;
    sparkleCursor++;
    const hex = opts.hex ?? ANN_GLAM_PALETTE[sparkleCursor % ANN_GLAM_PALETTE.length]!;
    sp.active = true;
    sp.age = 0;
    sp.life = opts.life ?? 1.15 + Math.random() * 0.65;
    sp.pos.copy(mascotLocalPos);
    sp.vel.set(vx, vy, vz);
    sp.swirl = opts.swirl ?? 0;
    sp.baseScale = (opts.scale ?? 0.72) * (0.68 + Math.random() * 0.64);
    sp.twinkleFreq = 7 + Math.random() * 9;
    sp.twinklePhase = Math.random() * Math.PI * 2;
    sp.spinSpeed = (Math.random() > 0.5 ? 1 : -1) * (2.2 + Math.random() * 4.0);
    sp.mat.color.setHex(hex);
    sp.mat.emissive.setHex(hex);
    sp.mat.emissiveIntensity = hex === 0xffffff ? 1.1 : 0.9;
    sp.mat.opacity = 1;
    sp.mesh.position.copy(sp.pos);
    sp.mesh.scale.setScalar(sp.baseScale);
    sp.mesh.visible = true;
  }

  function spawnAngelSparkleShower(count: number, side: -1 | 0 | 1 = 0, boost = 1) {
    for (let i = 0; i < count; i++) {
      const s = side !== 0 ? side : i % 2 === 0 ? 1 : -1;
      const spreadY = -0.65 + Math.random() * 2.0;
      const spreadX = s * (0.55 + Math.random() * 1.15);
      tmpVec.set(spreadX, spreadY, -0.1 + Math.random() * 0.65);
      spawnDiamondSparkle(
        tmpVec,
        s * (0.28 + Math.random() * 0.65) * boost,
        (0.32 + Math.random() * 0.72) * boost,
        0.12 + Math.random() * 0.4,
        {
          scale: 0.78 + Math.random() * 0.55,
          life: 1.2 + Math.random() * 0.8,
          swirl: s * 0.8,
        },
      );
    }
  }

  function triggerMakeupStepStart(step: MakeupStep) {
    sound.playMakeupStep(step);
    // Keep Ann facing cleanly toward the viewer during makeup application so every luxury 3D tool
    // and every stroke is crystal-clear (gentle delighted bounce & tiny tilt, NO wild spin-away!)
    sparkleBurstSpring.value = Math.max(sparkleBurstSpring.value, 0.72);
    bowBounceSpring.velocity = 9.0;
    tailSwingSpring.velocity = 5.5;
    host.hopSpring.velocity = 2.4;
    host.squashSpring.value = 0.93;
    host.squashSpring.velocity = 4.5;
    toolParticleCooldownS = 0;

    if (step === "blush") {
      host.setExpression("smile", 1800);
      host.spinVel.y = 1.1;
    } else if (step === "eyeliner") {
      host.setExpression("neutral", 1400);
      host.spinVel.y = -0.9;
    } else if (step === "lashes") {
      host.setExpression("smile", 1800);
      host.spinVel.y = 0.9;
    } else if (step === "lips") {
      host.setExpression("wink", 1800);
      host.spinVel.y = -1.0;
    } else {
      host.setExpression("smile", 1600);
      host.spinVel.y = 0.8;
    }
  }

  function triggerAngelWingsFinale(fromDirectClick = false) {
    sound.playAngelWingsFinale(fromDirectClick);
    host.setExpression("happy", 2600);
    host.hopSpring.velocity = 6.6;
    host.squashSpring.value = 0.82;
    host.squashSpring.velocity = 8.4;
    // Stay facing the viewer cleanly while the giant white floral-petal wings unfurl and beat!
    host.spinVel.set(-0.6, 0, 0);
    bowBounceSpring.velocity = 16.5;
    tailSwingSpring.velocity = 12.0;
    sparkleBurstSpring.value = 1.65;
    sparkleBurstSpring.velocity = 4.5;

    wingUnfurlSpring.target = 1;
    wingUnfurlSpring.velocity = 12.0;
    wingFlapElapsedS = 0;
    wingFlapSide = 0;
    leftWingFlapSpring.velocity = 14.0;
    rightWingFlapSpring.velocity = 14.0;
    angelSparkleCooldownS = 0;

    // Luminous diamond-white & pastel-pink halo shockwaves
    tmpVec.set(0, 0.1, 0.2);
    spawnShockRing(tmpVec, 0xffffff, 3.8, 0.76);
    tmpVec.set(0, 0.1, 0.32);
    spawnShockRing(tmpVec, 0xff94eb, 4.4, 0.82);

    // Dazzling 3D Diamond Sparkle explosion framing the giant white floral-petal wings!
    spawnAngelSparkleShower(24, 0, 1.25);
    for (const os of orbitSparkles) {
      os.spinBoost = 16;
      os.flash = 1.6;
      os.popSpring.velocity = 13;
    }
  }

  function triggerAngelWingFlap(side: -1 | 0 | 1 = 0) {
    sound.playWingFlap(side);
    // Buoyant angelic hover-lift & expressive 2-beat wing flap — ZERO spin-away!
    host.hopSpring.velocity = 6.4;
    host.squashSpring.value = 0.87;
    host.squashSpring.velocity = 6.8;
    host.spinVel.set(-0.75, 0, side * -0.55);
    bowBounceSpring.velocity = 11.5;
    tailSwingSpring.velocity = (side || 1) * 7.0;
    sparkleBurstSpring.value = 1.2;

    wingFlapElapsedS = 0;
    wingFlapSide = side;
    wingFlapBlinkOpened = false;

    if (side === -1) {
      leftWingFlapSpring.velocity = 16.0;
      rightWingFlapSpring.velocity = 7.0;
    } else if (side === 1) {
      rightWingFlapSpring.velocity = 16.0;
      leftWingFlapSpring.velocity = 7.0;
    } else {
      leftWingFlapSpring.velocity = 15.5;
      rightWingFlapSpring.velocity = 15.5;
    }
    // Close BOTH eyes into a joyful `^ ^` happy arc on flap, then open both back smoothly!
    host.setExpression("happy", 700);

    spawnAngelSparkleShower(side === 0 ? 14 : 9, side, 1.05);
    tmpVec.set(side * 0.65, 0.12, 0.18);
    spawnShockRing(tmpVec, 0xffffff, 2.8, 0.55);
  }

  function clearEphemeral() {
    resetMakeupState(makeup);
    for (const sp of diamondSparkles) {
      sp.active = false;
      sp.mesh.visible = false;
    }
    for (const p of powderPuffs) {
      p.active = false;
      p.mesh.visible = false;
    }
    for (const m of trailPool) {
      m.active = false;
      m.mesh.visible = false;
    }
    for (const r of shockRings) {
      r.active = false;
      r.mesh.visible = false;
    }
    for (const step of MAKEUP_ORDER) {
      toolByStep[step].visible = false;
    }
    toolsRoot.visible = false;
    for (const s of [
      blushLeftSpring,
      blushRightSpring,
      linerLeftSpring,
      linerRightSpring,
      lashesLeftSpring,
      lashesRightSpring,
      lipsSpring,
      highLeftSpring,
      highRightSpring,
      wingUnfurlSpring,
    ]) {
      s.target = 0;
      s.value = 0;
      s.velocity = 0;
    }
    for (const os of orbitSparkles) {
      os.popSpring.target = 0;
      os.popSpring.value = 0;
      os.popSpring.velocity = 0;
      os.spinBoost = 0;
      os.flash = 0;
      os.hoverCooldownS = 0;
    }
    wingsRoot.visible = false;
    wingFlapElapsedS = -1;
    wingFlapSide = 0;
    petState.energy = 0;
    isHoveringBow = false;
    hoveredWingSide = 0;
  }

  // Passive hover tracking: bow hover, white floral wing hover rustle, sparkle chime, petting & fairy-dust trail
  const hoverEl = host.canvas.parentElement ?? host.canvas;
  const onContainerPointerMove = (e: PointerEvent) => {
    if (!active || host.isCompact()) return;
    makeup.idleResetS = 0;

    const dx = hasLastPointer ? e.clientX - lastPointerX : 0;
    const dy = hasLastPointer ? e.clientY - lastPointerY : 0;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    hasLastPointer = true;

    if (!clientToNdc(e.clientX, e.clientY)) return;
    raycaster.setFromCamera(ndc, host.camera);

    const nextHoverBow = raycaster.intersectObject(bow, true).length > 0;
    if (nextHoverBow && !isHoveringBow) {
      bowBounceSpring.velocity += 5.4;
      tailSwingSpring.velocity += 4.2;
      sound.playHover(performance.now(), "bow");
    }
    isHoveringBow = nextHoverBow;

    let nextWingHover: -1 | 0 | 1 = 0;
    if (wingsRoot.visible) {
      if (raycaster.intersectObject(leftWingPivot, true).length > 0) nextWingHover = -1;
      else if (raycaster.intersectObject(rightWingPivot, true).length > 0) nextWingHover = 1;
    }
    if (nextWingHover !== 0 && nextWingHover !== hoveredWingSide) {
      if (nextWingHover === -1) leftWingFlapSpring.velocity += 6.5;
      else rightWingFlapSpring.velocity += 6.5;
      spawnAngelSparkleShower(4, nextWingHover, 0.72);
      sound.playHover(performance.now(), "wing");
    }
    hoveredWingSide = nextWingHover;

    for (let i = 0; i < orbitSparkles.length; i++) {
      const os = orbitSparkles[i]!;
      if (os.hoverCooldownS > 0) continue;
      if (raycaster.intersectObject(os.mesh, false).length > 0) {
        os.hoverCooldownS = 0.42;
        os.spinBoost = 13.5;
        os.flash = 1.25;
        os.popSpring.velocity = 11.5;
        sparkleBurstSpring.velocity += 1.4;
        sound.playHover(performance.now(), "sparkle", i);
        for (let k = 0; k < 3; k++) {
          spawnTrailMote(
            os.mesh.position,
            (Math.random() - 0.5) * 1.4,
            0.5 + Math.random() * 0.9,
            ANN_GLAM_PALETTE[(i + k) % ANN_GLAM_PALETTE.length]!,
          );
        }
      }
    }

    if (e.buttons === 0) {
      if (raycaster.intersectObject(host.padMesh, false).length > 0) {
        const isPetting = feedPetMotion(petState, dx, dy);
        if (isPetting) {
          if (makeup.finaleRemainingS <= 0 && makeup.activeTool === null) {
            host.setExpression("smile", 700);
          }
          bowBounceSpring.velocity += 0.65;
        }
      }

      const speedPx = Math.hypot(dx, dy);
      if (speedPx > 3.5 && trailEmitCooldownS <= 0) {
        if (raycaster.ray.intersectPlane(frontPlane, tmpWorld)) {
          worldToMascotLocal(tmpWorld, tmpVec);
          if (Math.abs(tmpVec.x) < 1.85 && Math.abs(tmpVec.y) < 1.85) {
            spawnTrailMote(
              tmpVec,
              dx * 0.015 + (Math.random() - 0.5) * 0.35,
              -dy * 0.015 + 0.35 + Math.random() * 0.35,
            );
            trailEmitCooldownS = 0.045;
          }
        }
      }
    }
  };
  hoverEl.addEventListener("pointermove", onContainerPointerMove, { passive: true });

  /**
   * Slow, crisp, unmistakable vanity-mirror choreography (`1.55s` per tool!)
   * Every tool enters clearly in 3/4 profile, performs a readable left-then-right cosmetic stroke
   * emitting powder/sparkles right from its tip, and lifts smoothly away.
   */
  function updateAnimatedMakeupTool(t: number, dt: number) {
    const activeTool = makeup.activeTool;
    if (!active || !activeTool || reducedMotionActive) {
      toolsRoot.visible = false;
      return;
    }

    const u = Math.max(0, Math.min(1, makeup.toolElapsedS / Math.max(0.01, makeup.toolDurationS)));
    // Smooth entry (0..0.16), clear readable work (0.16..0.84), smooth exit (0.84..1.0)
    const env = u < 0.16 ? u / 0.16 : u > 0.84 ? (1 - u) / 0.16 : 1;
    const smoothEnv = env * env * (3 - 2 * env);
    toolsRoot.visible = smoothEnv > 0.02;

    for (const step of MAKEUP_ORDER) {
      toolByStep[step].visible = step === activeTool && toolsRoot.visible;
    }

    const g = toolByStep[activeTool];
    // Large enough to read every single sculpted detail clearly at 184×184!
    g.scale.setScalar(Math.max(0.01, smoothEnv * 1.42));
    toolParticleCooldownS = Math.max(0, toolParticleCooldownS - dt);

    if (activeTool === "blush") {
      // Kabuki Blush Brush: circles plushly on LEFT cheek (0.16..0.48), glides to RIGHT cheek (0.50..0.84)
      const onRight = u >= 0.5;
      const localU = onRight ? Math.min(1, (u - 0.5) / 0.34) : Math.max(0, Math.min(1, (u - 0.16) / 0.32));
      const side = onRight ? 1 : -1;
      const swirlA = localU * Math.PI * 3.0;
      const cx = side * 0.52 + Math.cos(swirlA) * 0.11;
      const cy = -0.38 + Math.sin(swirlA) * 0.08;
      g.position.set(cx + side * 0.18, cy - 0.22, 0.86);
      g.rotation.set(0.32, -side * 0.25, side * 0.45 + Math.cos(swirlA) * 0.1);

      if (u > 0.18 && u < 0.82 && toolParticleCooldownS <= 0) {
        toolParticleCooldownS = 0.075;
        tmpVec.set(cx, cy + 0.12, 0.56);
        spawnPowderPuff(tmpVec, side * (0.2 + Math.random() * 0.45), 0.25 + Math.random() * 0.45, 0xff70d0);
      }
    } else if (activeTool === "eyeliner") {
      // Precision Liquid Cat-Eye Eyeliner Pen: deliberately draws the sharp black wing outward on left eye, then right!
      const onRight = u >= 0.5;
      const localU = onRight ? Math.min(1, (u - 0.5) / 0.32) : Math.max(0, Math.min(1, (u - 0.16) / 0.32));
      const side = onRight ? 1 : -1;
      // Tip sweeps from inner lid outward & sharply upward along the stiletto wing!
      const tipX = side * (0.16 + localU * 0.36);
      const tipY = -0.02 + Math.pow(localU, 1.5) * 0.18;
      g.position.set(tipX + side * 0.26, tipY - 0.32, 0.86);
      g.rotation.set(0.28, -side * 0.2, side * 0.56);

      if (u > 0.18 && u < 0.82 && toolParticleCooldownS <= 0) {
        toolParticleCooldownS = 0.095;
        tmpVec.set(tipX, tipY + 0.04, 0.58);
        spawnDiamondSparkle(tmpVec, side * 0.35, 0.35, 0.25, { hex: 0xffffff, scale: 0.52, life: 0.55 });
      }
    } else if (activeTool === "lashes") {
      // Bristled 3D Mascara Wand: combs upward twice on left eye, then right eye!
      const onRight = u >= 0.5;
      const localU = onRight ? Math.min(1, (u - 0.5) / 0.32) : Math.max(0, Math.min(1, (u - 0.16) / 0.32));
      const side = onRight ? 1 : -1;
      const stroke = Math.sin(localU * Math.PI * 2) * 0.5 + 0.5;
      const tipX = side * (0.28 + localU * 0.12);
      const tipY = -0.14 + stroke * 0.24;
      g.position.set(tipX + side * 0.22, tipY - 0.22, 0.88);
      g.rotation.set(0.3, -side * 0.18, side * (0.48 - stroke * 0.22));

      if (u > 0.18 && u < 0.82 && toolParticleCooldownS <= 0) {
        toolParticleCooldownS = 0.09;
        tmpVec.set(tipX, tipY + 0.18, 0.58);
        spawnDiamondSparkle(tmpVec, side * 0.4, 0.55, 0.25, { hex: 0xff94eb, scale: 0.58, life: 0.62 });
      }
    } else if (activeTool === "lips") {
      // Couture Diagonal-Cut Lipstick: smoothly glides across the bow-lips left-to-right!
      const localU = Math.max(0, Math.min(1, (u - 0.18) / 0.58));
      const glideX = -0.16 + localU * 0.32;
      const press = Math.sin(localU * Math.PI);
      g.position.set(glideX + 0.26, -0.62 + press * 0.05, 0.94 - press * 0.12);
      g.rotation.set(0.45, -0.25, 0.52);

      if (u > 0.22 && u < 0.76 && toolParticleCooldownS <= 0) {
        toolParticleCooldownS = 0.095;
        tmpVec.set(glideX, -0.4, 0.58);
        spawnDiamondSparkle(tmpVec, (Math.random() - 0.5) * 0.55, 0.45, 0.35, {
          hex: 0xff3b9a,
          scale: 0.58,
          life: 0.65,
        });
      }
    } else {
      // Wide Scalloped Highlighter Fan Brush: graceful luminous crescent sweep across cheekbones & brow!
      const localU = Math.max(0, Math.min(1, (u - 0.16) / 0.66));
      const sweepX = -0.62 + localU * 1.24;
      const arcY = -0.26 + Math.sin(localU * Math.PI) * 0.32;
      g.position.set(sweepX, arcY - 0.26, 0.88);
      g.rotation.set(0.24, 0, -sweepX * 0.45 + Math.sin(t * 10) * 0.05);

      if (u > 0.18 && u < 0.8 && toolParticleCooldownS <= 0) {
        toolParticleCooldownS = 0.07;
        tmpVec.set(sweepX, arcY + 0.14, 0.58);
        spawnDiamondSparkle(tmpVec, (Math.random() - 0.5) * 0.5, 0.45 + Math.random() * 0.35, 0.3, {
          hex: Math.random() > 0.4 ? 0xffffff : 0xffe8b0,
          scale: 0.66,
          life: 0.75,
        });
      }
    }
  }

  function applyFaceScales(smileWeight: number, activeExpression: Expression, t: number, extFactor = 1) {
    const annW = Math.max(0, propsSpring.value);
    const glamW = annW * Math.min(1, Math.max(0, extFactor));
    const petW = petState.energy;
    const bL = Math.max(0, blushLeftSpring.value);
    const bR = Math.max(0, blushRightSpring.value);
    const eL = Math.max(0, linerLeftSpring.value);
    const eR = Math.max(0, linerRightSpring.value);
    const lL = Math.max(0, lashesLeftSpring.value);
    const lR = Math.max(0, lashesRightSpring.value);
    const lipsW = Math.max(0, lipsSpring.value);
    const hL = Math.max(0, highLeftSpring.value);
    const hR = Math.max(0, highRightSpring.value);
    const angelBoost = makeup.angelUnlocked ? 1 : 0;

    // 1. Starter eyelashes + Stage 3 Lush Glam Volume Lashes + Shimmer Eyeshadow
    const lashFlutter = Math.sin(t * 19) * (petW * 0.14 + angelBoost * 0.08 + (makeup.finaleRemainingS > 0 ? 0.14 : 0));
    leftLashes.visible = annW > 0.02;
    rightLashes.visible = annW > 0.02;
    leftLashes.scale.set(-annW, annW, annW);
    rightLashes.scale.set(annW, annW, annW);
    leftLashes.rotation.z = -lashFlutter;
    rightLashes.rotation.z = lashFlutter;

    // 2. Stage 2: Dedicated Razor-Sharp Winged Cat-Eye Eyeliner ("strelochki")!
    leftWingLiner.visible = glamW * eL > 0.02;
    rightWingLiner.visible = glamW * eR > 0.02;
    if (leftWingLiner.visible) {
      const s = glamW * eL;
      leftWingLiner.scale.set(s, s, s);
    }
    if (rightWingLiner.visible) {
      const s = glamW * eR;
      rightWingLiner.scale.set(s, s, s);
    }

    // 3. Stage 3: Iridescent Pink Eyeshadow + Lush Curled Lashes + Inner-Corner Starlight
    leftEyeGlam.shadowLid.visible = glamW * lL > 0.02;
    rightEyeGlam.shadowLid.visible = glamW * lR > 0.02;
    if (leftEyeGlam.shadowLid.visible) {
      const s = glamW * lL;
      leftEyeGlam.shadowLid.scale.set(-s, s, s);
    }
    if (rightEyeGlam.shadowLid.visible) {
      const s = glamW * lR;
      rightEyeGlam.shadowLid.scale.set(s, s, s);
    }
    eyeshadowMat.emissiveIntensity = 0.45 + Math.sin(t * 4.5) * 0.1 + angelBoost * 0.14;

    leftEyeGlam.glamLashGroup.visible = glamW * lL > 0.02;
    rightEyeGlam.glamLashGroup.visible = glamW * lR > 0.02;
    if (leftEyeGlam.glamLashGroup.visible) {
      const s = glamW * lL;
      leftEyeGlam.glamLashGroup.scale.setScalar(s);
      leftEyeGlam.glamLashGroup.rotation.z = -lashFlutter * 1.25;
    }
    if (rightEyeGlam.glamLashGroup.visible) {
      const s = glamW * lR;
      rightEyeGlam.glamLashGroup.scale.setScalar(s);
      rightEyeGlam.glamLashGroup.rotation.z = lashFlutter * 1.25;
    }

    leftEyeGlam.cornerGlint.visible = glamW * lL > 0.02;
    rightEyeGlam.cornerGlint.visible = glamW * lR > 0.02;
    if (leftEyeGlam.cornerGlint.visible) {
      leftEyeGlam.cornerGlint.scale.setScalar(glamW * lL * (0.8 + 0.25 * Math.sin(t * 7.5)));
      leftEyeGlam.cornerGlint.rotation.z = t * 1.8;
    }
    if (rightEyeGlam.cornerGlint.visible) {
      rightEyeGlam.cornerGlint.scale.setScalar(glamW * lR * (0.8 + 0.25 * Math.sin(t * 7.5)));
      rightEyeGlam.cornerGlint.rotation.z = -t * 1.8;
    }

    // 4. Stage 1: Independent Left & Right Rosy Velvet Blush + Cheekbone Gleams
    leftBlush.visible = annW > 0.02;
    rightBlush.visible = annW > 0.02;
    leftBlushMat.opacity = Math.min(0.84, (0.24 + bL * 0.42 + smileWeight * 0.14 + petW * 0.18) * annW);
    rightBlushMat.opacity = Math.min(0.84, (0.24 + bR * 0.42 + smileWeight * 0.14 + petW * 0.18) * annW);
    const lScale = annW * (0.94 + bL * 0.28 + smileWeight * 0.12 + petW * 0.16);
    const rScale = annW * (0.94 + bR * 0.28 + smileWeight * 0.12 + petW * 0.16);
    leftBlush.scale.set(1.25 * lScale, 0.65 * lScale, 0.18 * lScale);
    rightBlush.scale.set(1.25 * rScale, 0.65 * rScale, 0.18 * rScale);

    leftCheekGleam.visible = glamW * bL > 0.04;
    rightCheekGleam.visible = glamW * bR > 0.04;
    if (leftCheekGleam.visible) {
      const gs = glamW * bL * (0.92 + 0.12 * Math.sin(t * 5));
      leftCheekGleam.scale.set(1.3 * gs, 0.65 * gs, 0.22 * gs);
    }
    if (rightCheekGleam.visible) {
      const gs = glamW * bR * (0.92 + 0.12 * Math.sin(t * 5));
      rightCheekGleam.scale.set(1.3 * gs, 0.65 * gs, 0.22 * gs);
    }

    // 5. Stage 4: Cute Sculpted 3D Glossy Bow-Lips
    const mouthAllowsLips = activeExpression !== "surprised" && activeExpression !== "dizzy";
    const lipScale = glamW * lipsW * (mouthAllowsLips ? 1 : 0);
    glossLipsGroup.visible = lipScale > 0.02;
    if (glossLipsGroup.visible) {
      const smileStretch = 1 + smileWeight * 0.12;
      const kissPulse = 1 + Math.sin(t * 6) * 0.03 * angelBoost;
      glossLipsGroup.scale.set(lipScale * smileStretch * kissPulse, lipScale * kissPulse, lipScale);
      glossLipsGroup.position.y = -0.325 + smileWeight * 0.018;
    }

    // 6. Stage 5: Diamond Highlighter Glow & Chic Heart Beauty Mark
    leftHighGroup.visible = glamW * hL > 0.02;
    rightHighGroup.visible = glamW * hR > 0.02;
    if (leftHighGroup.visible) {
      leftHighGroup.scale.setScalar(glamW * hL);
      leftBrowGleam.scale.setScalar(0.85 * (0.8 + 0.3 * Math.sin(t * 8.5)));
      leftBrowGleam.rotation.z = t * 2.0;
    }
    if (rightHighGroup.visible) {
      rightHighGroup.scale.setScalar(glamW * hR);
      rightBrowGleam.scale.setScalar(0.85 * (0.8 + 0.3 * Math.sin(t * 8.5)));
      rightBrowGleam.rotation.z = -t * 2.0;
    }
  }

  return {
    id: SPEC.id,
    setActive(nextActive, immediate) {
      active = nextActive;
      sound.setActive(nextActive);
      propsSpring.target = nextActive ? 1 : 0;
      if (!nextActive) {
        sparkleBurstSpring.target = 0;
        clearEphemeral();
      }
      if (immediate) {
        propsSpring.value = propsSpring.target;
        propsSpring.velocity = 0;
        const show = propsSpring.value > 0.02;
        const showExt = show && !host.isCompact();
        bow.visible = show;
        sparklesGroup.visible = showExt;
        diamondGroup.visible = showExt;
        powderGroup.visible = showExt;
        trailGroup.visible = showExt;
        ringGroup.visible = showExt;
        bow.scale.setScalar(propsSpring.value * 0.9);
        sparklesGroup.scale.setScalar(showExt ? propsSpring.value : 0.001);
        if (!showExt) {
          clearEphemeral();
        }
      }
    },
    onCompactChange(compact) {
      if (compact) {
        isHoveringBow = false;
        hoveredWingSide = 0;
        hasLastPointer = false;
        sparkleBurstSpring.target = 0;
      } else {
        sparklesGroup.scale.setScalar(1);
      }
    },
    onActivateSpin() {
      bowBounceSpring.velocity = 13.5;
      tailSwingSpring.velocity = 9.0;
      if (host.isCompact()) return;
      sparkleBurstSpring.value = 1.0;
      tmpVec.set(0, 0, 0.38);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        spawnDiamondSparkle(tmpVec, Math.cos(a) * 1.15, Math.sin(a) * 1.15 + 0.4, 0.42, {
          scale: 0.72,
          life: 0.95,
        });
      }
      spawnShockRing(tmpVec, 0xff7ce8, 2.4, 0.52);
    },
    onNudge() {
      bowBounceSpring.velocity += 7.5;
      tailSwingSpring.velocity += 5.5;
      if (host.isCompact()) return;
      sparkleBurstSpring.value = Math.max(sparkleBurstSpring.value, 0.65);
    },
    hitTestInteractive(clientX, clientY) {
      if (!active || host.isCompact() || !clientToNdc(clientX, clientY)) return false;
      host.scene.updateMatrixWorld(true);
      raycaster.setFromCamera(ndc, host.camera);
      if (bow.visible && raycaster.intersectObject(bow, true).length > 0) return true;
      if (
        wingsRoot.visible &&
        (raycaster.intersectObject(leftWingPivot, true).length > 0 ||
          raycaster.intersectObject(rightWingPivot, true).length > 0)
      ) {
        return true;
      }
      for (let i = 0; i < orbitSparkles.length; i++) {
        const os = orbitSparkles[i]!;
        if (os.mesh.visible && raycaster.intersectObject(os.mesh, false).length > 0) return true;
      }
      return false;
    },
    onClick(_clickCount, _now, clientX, clientY) {
      if (host.isCompact()) return false;
      makeup.idleResetS = 0;
      const hasCoords = typeof clientX === "number" && typeof clientY === "number" && clientToNdc(clientX, clientY);
      if (hasCoords) {
        raycaster.setFromCamera(ndc, host.camera);
      }

      // Zone 1: Clicking the Satin Ribbon Bow → Couture Color Cycle + Diamond Sparkles!
      if (hasCoords && raycaster.intersectObject(bow, true).length > 0) {
        bowStyleIdx = (bowStyleIdx + 1) % ANN_BOW_STYLES.length;
        sound.playBowTap(bowStyleIdx);
        const nextStyle = nextBowStyle(bowStyleIdx);
        targetBowColor.setHex(nextStyle.bow);
        targetBowEmissive.setHex(nextStyle.bowEmissive);
        targetTailColor.setHex(nextStyle.tail);
        targetTailEmissive.setHex(nextStyle.tailEmissive);

        bowBounceSpring.velocity = 17.5;
        tailSwingSpring.velocity = 13.5;
        host.hopSpring.velocity = 4.6;
        host.squashSpring.value = 0.86;
        host.squashSpring.velocity = 6.8;
        host.spinVel.y = -8.2;
        host.spinVel.z = -1.8;
        host.setExpression("wink", 1550);
        sparkleBurstSpring.value = 1.15;

        bow.getWorldPosition(tmpWorld);
        worldToMascotLocal(tmpWorld, tmpVec);
        spawnShockRing(tmpVec, nextStyle.bow, 2.2, 0.48);
        for (let i = 0; i < 9; i++) {
          const a = (i / 9) * Math.PI * 2;
          spawnDiamondSparkle(tmpVec, Math.cos(a) * 1.1, Math.sin(a) * 1.1 + 0.45, 0.4, {
            hex: i % 2 === 0 ? nextStyle.bow : 0xffffff,
            scale: 0.72,
            life: 0.9,
          });
        }
        return true;
      }

      // Zone 2: Clicking directly on the Left or Right White-Petal Wing → Theatrical Wing Flap + Sparkles!
      if (hasCoords && wingsRoot.visible) {
        if (raycaster.intersectObject(leftWingPivot, true).length > 0) {
          triggerAngelWingFlap(-1);
          return true;
        }
        if (raycaster.intersectObject(rightWingPivot, true).length > 0) {
          triggerAngelWingFlap(1);
          return true;
        }
      }

      // Zone 3: Clicking an Orbiting Sparkle → Diamond Starburst!
      if (hasCoords) {
        for (let i = 0; i < orbitSparkles.length; i++) {
          const os = orbitSparkles[i]!;
          if (raycaster.intersectObject(os.mesh, false).length > 0) {
            sound.playSparkleTap(i);
            os.spinBoost = 22;
            os.flash = 1.8;
            os.popSpring.velocity = 16;
            sparkleBurstSpring.value = 1.25;
            host.hopSpring.velocity = 4.2;
            host.setExpression("happy", 1500);
            host.spinVel.y = os.mesh.position.x >= 0 ? 7.0 : -7.0;
            spawnShockRing(os.mesh.position, 0xffffff, 2.1, 0.48);
            for (let k = 0; k < 7; k++) {
              const a = (k / 7) * Math.PI * 2;
              spawnDiamondSparkle(os.mesh.position, Math.cos(a) * 1.15, Math.sin(a) * 1.15 + 0.35, 0.4, {
                scale: 0.75,
                life: 0.9,
              });
            }
            return true;
          }
        }
      }

      // Zone 4: Interactive 5-Step 3D Makeup → White-Petal Victoria's Secret Angel Wings!
      let zone: ReturnType<typeof classifyMakeupZone> = "body";
      if (hasCoords) {
        const hits = raycaster.intersectObject(host.padMesh, false);
        if (hits[0]) {
          const hitLocal = host.spinPivot.worldToLocal(tmpLocal.copy(hits[0].point));
          zone = classifyMakeupZone(hitLocal.x, hitLocal.y, hitLocal.z);
        }
      }

      const result = applyMakeupInteraction(makeup, zone);
      if (result.appliedStep) {
        triggerMakeupStepStart(result.appliedStep);
      } else if (result.completedMakeup) {
        // User tapped again while final highlighter sweep was finishing -> bloom wings immediately!
        triggerAngelWingsFinale(true);
      } else {
        // Already in Angel Mode -> flap giant white-petal wings & rain diamond sparkles!
        triggerAngelWingFlap(0);
      }
      return true;
    },
    onDrag(mx, my) {
      if (host.isCompact()) return;
      makeup.idleResetS = 0;
      const speed = Math.hypot(mx, my);
      if (speed > 4.5) {
        sound.playDragSparkle(speed, makeup.angelUnlocked, performance.now());
      }
      tailSwingSpring.velocity += mx * 0.32;
      bowBounceSpring.velocity += Math.min(4.5, speed * 0.16);
      sparkleBurstSpring.target = Math.max(sparkleBurstSpring.target, 0.5);

      if (makeup.angelUnlocked) {
        leftWingFlapSpring.velocity += mx * 0.14;
        rightWingFlapSpring.velocity -= mx * 0.14;
      }

      if (speed > 4.5 && dragSparkleCooldownS <= 0) {
        dragSparkleCooldownS = 0.065;
        const a = Math.random() * Math.PI * 2;
        tmpVec.set(Math.cos(a) * (makeup.angelUnlocked ? 1.25 : 0.9), Math.sin(a) * 0.85, 0.35);
        spawnDiamondSparkle(
          tmpVec,
          (mx / Math.max(1, speed)) * 1.15,
          (-my / Math.max(1, speed)) * 1.15 + 0.35,
          0.38,
          {
            scale: makeup.angelUnlocked ? 0.82 : 0.62,
            life: 0.9,
            swirl: mx >= 0 ? 2.4 : -2.4,
          },
        );
      }
    },
    onPointerEnter() {
      makeup.idleResetS = 0;
      hasLastPointer = false;
      bowBounceSpring.velocity += 5.2;
      tailSwingSpring.velocity += 4.0;
      if (host.isCompact()) return;
      sparkleBurstSpring.target = 0.35;
      sound.playHover(performance.now(), "enter");
    },
    onPointerLeave() {
      isHoveringBow = false;
      hoveredWingSide = 0;
      hasLastPointer = false;
      sparkleBurstSpring.target = 0;
    },
    onVisibilityChange(visible) {
      sound.setViewportVisible(visible);
    },
    onFrame(frame, out) {
      const { t, dt, isHovered, isDragging, smileWeight, activeExpression, reducedMotion, surroundings } = frame;
      reducedMotionActive = reducedMotion;

      const annScale = Math.max(0, stepSpring(propsSpring, 195, 14, dt));
      const bowBounce = stepSpring(bowBounceSpring, 135, 8.2, dt);
      bowHoverSpring.target = isHoveringBow ? 1 : 0;
      const bowHover = Math.max(0, stepSpring(bowHoverSpring, 190, 14, dt));
      const tailSwing = stepSpring(tailSwingSpring, 85, 5.4, dt);
      const sparkleBurst = Math.max(0, stepSpring(sparkleBurstSpring, 85, 6.8, dt));

      trailEmitCooldownS = Math.max(0, trailEmitCooldownS - dt);
      dragSparkleCooldownS = Math.max(0, dragSparkleCooldownS - dt);

      const show = annScale > 0.015;
      const extScale = annScale * Math.min(1, Math.max(0, surroundings));
      const showExt = extScale > 0.015;

      bow.visible = show;
      sparklesGroup.visible = showExt;
      diamondGroup.visible = showExt;
      powderGroup.visible = showExt;
      trailGroup.visible = showExt;
      ringGroup.visible = showExt;

      if (!show) {
        clearEphemeral();
        applyFaceScales(smileWeight, activeExpression, t, 0);
        return;
      }

      if (!showExt) {
        clearEphemeral();
        if (active) {
          const heartbeat = Math.sin(t * 3.0) * 0.5 + 0.5;
          host.coreMaterial.emissive.lerp(coreBaseColor, 1 - Math.exp(-8 * dt));
          host.coreMaterial.emissiveIntensity = SPEC.coreEmissiveIntensity + heartbeat * 0.08;
          host.eerieLight.color.copy(auraColor);
          host.eerieLight.intensity = 0.45 + heartbeat * 0.28;
        }
        const bowColorLerp = 1 - Math.exp(-10 * dt);
        bowMat.color.lerp(targetBowColor, bowColorLerp);
        bowMat.emissive.lerp(targetBowEmissive, bowColorLerp);
        bowMat.emissiveIntensity = 0.24;
        tailMat.color.lerp(targetTailColor, bowColorLerp);
        tailMat.emissive.lerp(targetTailEmissive, bowColorLerp);
        bow.scale.set(
          annScale * 0.9 * (1 + bowBounce * 0.032),
          annScale * 0.9 * (1 - bowBounce * 0.022),
          annScale * 0.9,
        );
        bow.rotation.set(
          bowBaseRotX - bowBounce * 0.04,
          bowBaseRotY,
          bowBaseRotZ + bowBounce * 0.055 + Math.sin(t * 2.4) * 0.035,
        );
        const loopFlap = bowBounce * 0.065 + Math.sin(t * 3.1) * 0.025;
        leftLoopPivot.rotation.z = -loopFlap;
        rightLoopPivot.rotation.z = loopFlap;
        const tailClamped = Math.max(-0.65, Math.min(0.65, tailSwing * 0.085));
        const tailFlutter = Math.sin(t * 3.6) * 0.045;
        leftTailPivot.rotation.z = tailClamped - tailFlutter;
        rightTailPivot.rotation.z = tailClamped + tailFlutter;
        leftTailPivot.rotation.x = Math.abs(tailClamped) * 0.3;
        rightTailPivot.rotation.x = Math.abs(tailClamped) * 0.3;
        bowPin.scale.setScalar(0.85);
        applyFaceScales(smileWeight, activeExpression, t, 0);
        return;
      }

      // Step makeup state, cosmetic tool choreography & Angel Wings bloom trigger!
      const isInteracting = isHovered || isDragging || petState.energy > 0.15;
      const { idleFade, triggeredAngelReveal } = stepAnnMakeupState(makeup, dt, isInteracting);
      if (triggeredAngelReveal) {
        triggerAngelWingsFinale();
      }
      const keepMask = 1 - idleFade;

      // Progressive left/right makeup targets synced smoothly to each cosmetic tool's real-time stroke!
      const blushRev = evaluateStepReveal(makeup, "blush", keepMask);
      const linerRev = evaluateStepReveal(makeup, "eyeliner", keepMask);
      const lashRev = evaluateStepReveal(makeup, "lashes", keepMask);
      const lipRev = evaluateStepReveal(makeup, "lips", keepMask);
      const highRev = evaluateStepReveal(makeup, "highlighter", keepMask);

      blushLeftSpring.target = blushRev.left;
      blushRightSpring.target = blushRev.right;
      linerLeftSpring.target = linerRev.left;
      linerRightSpring.target = linerRev.right;
      lashesLeftSpring.target = lashRev.left;
      lashesRightSpring.target = lashRev.right;
      lipsSpring.target = lipRev.left;
      highLeftSpring.target = highRev.left;
      highRightSpring.target = highRev.right;
      wingUnfurlSpring.target = makeup.angelUnlocked ? keepMask : 0;

      stepSpring(blushLeftSpring, 150, 13.5, dt);
      stepSpring(blushRightSpring, 150, 13.5, dt);
      stepSpring(linerLeftSpring, 165, 14, dt);
      stepSpring(linerRightSpring, 165, 14, dt);
      stepSpring(lashesLeftSpring, 165, 13.5, dt);
      stepSpring(lashesRightSpring, 165, 13.5, dt);
      stepSpring(lipsSpring, 165, 13.5, dt);
      stepSpring(highLeftSpring, 155, 13.5, dt);
      stepSpring(highRightSpring, 155, 13.5, dt);

      const petStep = stepPetState(petState, dt, isHovered && !isDragging);
      if (active && petStep.emitSparkle) {
        sound.playHover(performance.now(), "pet");
        const side = Math.random() > 0.5 ? 1 : -1;
        tmpVec.set(side * (0.48 + Math.random() * 0.2), -0.05 + Math.random() * 0.24, 0.48);
        spawnDiamondSparkle(tmpVec, side * (0.2 + Math.random() * 0.25), 0.75 + Math.random() * 0.35, 0.25, {
          hex: Math.random() > 0.4 ? 0xffffff : 0xff6ee0,
          scale: 0.62,
          life: 0.95,
        });
      }

      // Continuous twinkling 3D Diamond Sparkles around the giant white-petal Victoria's Secret wings!
      const finaleActive = makeup.finaleRemainingS > 0;
      if (active && makeup.angelUnlocked) {
        angelSparkleCooldownS -= dt;
        const interval = finaleActive ? 0.11 : 0.36;
        if (angelSparkleCooldownS <= 0) {
          angelSparkleCooldownS = interval;
          spawnAngelSparkleShower(finaleActive ? 3 : 1, 0, finaleActive ? 1.0 : 0.65);
        }
      }

      if (active && finaleActive) {
        out.shambleTilt += Math.sin(t * 8.5) * 0.06;
      } else if (active && petState.energy > 0.35) {
        out.shambleTilt += Math.sin(t * 5.5) * 0.04 * petState.energy;
      }

      // Warm angelic crystal glow
      if (active) {
        const progress = makeup.appliedCount / MAKEUP_ORDER.length;
        const angelGlow = makeup.angelUnlocked ? 0.45 : 0;
        const finaleGlow = finaleActive ? 0.38 : 0;
        const heartbeat = Math.sin(t * (3.0 + progress * 3.0 + (finaleActive ? 4.0 : 0))) * 0.5 + 0.5;
        const lift = progress * 0.3 + angelGlow + finaleGlow + petState.energy * 0.18;
        tmpColor.copy(coreBaseColor).lerp(coreAngelColor, Math.min(1, progress * 0.5 + angelGlow));
        host.coreMaterial.emissive.lerp(tmpColor, 1 - Math.exp(-8 * dt));
        host.coreMaterial.emissiveIntensity = SPEC.coreEmissiveIntensity + lift + heartbeat * (0.08 + lift * 0.12);
        host.eerieLight.color.copy(auraColor);
        host.eerieLight.intensity = 0.45 + lift * 1.55 + heartbeat * 0.28;
      }

      // Satin bow color morphing & articulated physics
      const bowColorLerp = 1 - Math.exp(-10 * dt);
      bowMat.color.lerp(targetBowColor, bowColorLerp);
      bowMat.emissive.lerp(targetBowEmissive, bowColorLerp);
      bowMat.emissiveIntensity = 0.24 + bowHover * 0.26 + (finaleActive ? 0.22 : 0);
      tailMat.color.lerp(targetTailColor, bowColorLerp);
      tailMat.emissive.lerp(targetTailEmissive, bowColorLerp);

      const hoverBoost = 1 + bowHover * 0.11;
      bow.scale.set(
        annScale * 0.9 * hoverBoost * (1 + bowBounce * 0.032),
        annScale * 0.9 * hoverBoost * (1 - bowBounce * 0.022),
        annScale * 0.9 * hoverBoost,
      );
      bow.rotation.set(
        bowBaseRotX - bowBounce * 0.04 + bowHover * 0.08,
        bowBaseRotY - bowHover * 0.1,
        bowBaseRotZ + bowBounce * 0.055 + Math.sin(t * 2.4) * 0.035 + bowHover * 0.07,
      );

      const loopFlap = bowBounce * 0.065 + bowHover * 0.09 + Math.sin(t * 3.1) * 0.025;
      leftLoopPivot.rotation.z = -loopFlap;
      rightLoopPivot.rotation.z = loopFlap;
      const tailClamped = Math.max(-0.65, Math.min(0.65, tailSwing * 0.085));
      const tailFlutter = Math.sin(t * 3.6) * 0.045;
      leftTailPivot.rotation.z = tailClamped - tailFlutter - bowHover * 0.08;
      rightTailPivot.rotation.z = tailClamped + tailFlutter + bowHover * 0.08;
      leftTailPivot.rotation.x = Math.abs(tailClamped) * 0.3;
      rightTailPivot.rotation.x = Math.abs(tailClamped) * 0.3;
      bowPin.scale.setScalar(0.85 + bowHover * 0.35 + (finaleActive ? 0.25 : 0));

      // Bella Hadid White Floral-Petal Victoria's Secret Angel Wings bloom, breathe & flap!
      const wingUnfurl = Math.max(0, stepSpring(wingUnfurlSpring, 125, 9.5, dt));
      const leftFlap = stepSpring(leftWingFlapSpring, 125, 6.5, dt);
      const rightFlap = stepSpring(rightWingFlapSpring, 125, 6.5, dt);
      wingHoverLeftSpring.target = hoveredWingSide === -1 ? 1 : 0;
      wingHoverRightSpring.target = hoveredWingSide === 1 ? 1 : 0;
      const wingHoverL = stepSpring(wingHoverLeftSpring, 160, 12, dt);
      const wingHoverR = stepSpring(wingHoverRightSpring, 160, 12, dt);

      // Expressive 2-beat angelic wing-flap wave triggered on every click in Angel Mode
      let flapWave = 0;
      if (wingFlapElapsedS >= 0) {
        wingFlapElapsedS += dt;
        const flapDuration = 0.92;
        if (!wingFlapBlinkOpened && !finaleActive && wingFlapElapsedS >= 0.48) {
          wingFlapBlinkOpened = true;
          if (host.getExpression() === "happy") {
            host.setExpression("smile", 900);
          }
        }
        if (wingFlapElapsedS >= flapDuration) {
          wingFlapElapsedS = -1;
        } else {
          const u = wingFlapElapsedS / flapDuration;
          const decay = Math.pow(1 - u, 1.35);
          // Smooth 2-beat forward-sweep & back-sweep stroke
          flapWave = Math.sin(u * Math.PI * 4) * decay * 0.62;
        }
      }

      wingsRoot.visible = wingUnfurl > 0.015;
      if (wingsRoot.visible) {
        const wScale = extScale * Math.min(1.1, wingUnfurl);
        wingsRoot.scale.setScalar(wScale);

        const breath = Math.sin(t * 2.3) * 0.07;
        const finaleBeat = finaleActive ? Math.sin(t * 8.5) * 0.28 : 0;
        const foldOffset = (1 - Math.min(1, wingUnfurl)) * 0.95;

        const leftWaveMul = wingFlapSide === 1 ? 0.45 : 1.0;
        const rightWaveMul = wingFlapSide === -1 ? 0.45 : 1.0;

        const rAngle = Math.max(
          -0.68,
          Math.min(0.82, breath + finaleBeat + flapWave * rightWaveMul + rightFlap * 0.065 + wingHoverR * 0.14),
        );
        const lAngle = Math.max(
          -0.68,
          Math.min(0.82, breath + finaleBeat + flapWave * leftWaveMul + leftFlap * 0.065 + wingHoverL * 0.14),
        );

        rightWingPivot.rotation.y = 0.06 + foldOffset - rAngle;
        rightWingPivot.rotation.z = rAngle * 0.28 + wingHoverR * 0.06;

        leftWingPivot.rotation.y = -0.06 - foldOffset + lAngle;
        leftWingPivot.rotation.z = -(lAngle * 0.28 + wingHoverL * 0.06);
      }

      // Luxury 3D Cosmetic Tool choreography
      updateAnimatedMakeupTool(t, dt);

      // 4 Interactive Orbiting Sparkles
      const progress = makeup.appliedCount / MAKEUP_ORDER.length;
      const orbitSpeed = 0.65 + progress * 0.75 + (finaleActive ? 2.2 : 0);
      for (let i = 0; i < orbitSparkles.length; i++) {
        const os = orbitSparkles[i]!;
        const bp = SPARKLE_POSITIONS[i]!;
        os.hoverCooldownS = Math.max(0, os.hoverCooldownS - dt);
        const popVal = stepSpring(os.popSpring, 175, 9.5, dt);
        os.spinBoost *= Math.exp(-3.8 * dt);
        os.flash *= Math.exp(-5.5 * dt);

        const phase = i * 1.65;
        const wingSpread = 1 + Math.min(1, wingUnfurl) * 0.3;
        const burst = wingSpread * (1 + sparkleBurst * 0.24 + Math.max(0, popVal) * 0.1);
        const bobX = Math.cos(t * orbitSpeed + phase) * 0.075;
        const bobY = Math.sin(t * (orbitSpeed + 0.25) + phase) * 0.095;

        os.mesh.position.set(bp[0] * burst + bobX, bp[1] * burst + bobY, bp[2] + (makeup.angelUnlocked ? 0.22 : 0));
        const twinkle = 0.72 + 0.28 * Math.sin(t * (2.2 + i * 0.35) + phase);
        const starScale = extScale * bp[3] * (twinkle + sparkleBurst * 0.34 + Math.max(0, popVal) * 0.45);
        os.mesh.scale.setScalar(Math.max(0.01, starScale));
        os.spinAngle += (os.spinBoost + (finaleActive ? 4.0 : 0)) * dt;
        if (os.spinBoost < 0.25 && !finaleActive) {
          const halfPi = Math.PI * 0.5;
          const nearest = Math.round(os.spinAngle / halfPi) * halfPi;
          os.spinAngle += (nearest - os.spinAngle) * (1 - Math.exp(-6.5 * dt));
        }
        const idleRock = Math.sin(t * 1.25 + phase) * 0.18 * (i % 2 === 0 ? 1 : -1);
        os.mesh.rotation.z = os.spinAngle + idleRock;
        os.mesh.rotation.y = Math.sin(t * 0.95 + phase) * 0.28 + os.spinBoost * 0.08;
        os.mat.emissiveIntensity = 0.85 + os.flash * 1.4 + (finaleActive ? 0.65 : 0);
      }

      // Step Twinkling 3D Diamond Sparkles Pool
      for (const sp of diamondSparkles) {
        if (!sp.active) continue;
        sp.age += dt;
        if (sp.age >= sp.life) {
          sp.active = false;
          sp.mesh.visible = false;
          continue;
        }
        const u = sp.age / sp.life;
        sp.vel.multiplyScalar(Math.exp(-1.6 * dt));
        if (sp.swirl !== 0) {
          sp.vel.x += -sp.pos.z * sp.swirl * dt * 0.35;
          sp.vel.z += sp.pos.x * sp.swirl * dt * 0.35;
        }
        sp.pos.addScaledVector(sp.vel, dt);
        sp.mesh.position.copy(sp.pos);
        sp.mesh.rotation.z += sp.spinSpeed * dt;
        sp.mesh.rotation.y += sp.spinSpeed * 0.7 * dt;
        const env = u < 0.16 ? u / 0.16 : 1 - Math.pow((u - 0.16) / 0.84, 1.8);
        const twinkle = 0.62 + 0.48 * (Math.sin(sp.age * sp.twinkleFreq + sp.twinklePhase) * 0.5 + 0.5);
        sp.mesh.scale.setScalar(Math.max(0.01, sp.baseScale * env * twinkle));
        sp.mat.opacity = Math.max(0, env);
      }

      // Step Soft Makeup Powder Puffs
      for (const p of powderPuffs) {
        if (!p.active) continue;
        p.age += dt;
        if (p.age >= p.life) {
          p.active = false;
          p.mesh.visible = false;
          continue;
        }
        const u = p.age / p.life;
        p.vel.multiplyScalar(Math.exp(-2.8 * dt));
        p.pos.addScaledVector(p.vel, dt);
        p.mesh.position.copy(p.pos);
        p.mesh.scale.setScalar(p.baseScale * (0.65 + u * 0.9));
        p.mat.opacity = Math.max(0, (1 - u) * 0.75);
      }

      // Step Fairy-Dust Cursor Trail
      for (const m of trailPool) {
        if (!m.active) continue;
        m.age += dt;
        if (m.age >= m.life) {
          m.active = false;
          m.mesh.visible = false;
          continue;
        }
        const u = m.age / m.life;
        m.pos.addScaledVector(m.vel, dt);
        m.vel.multiplyScalar(Math.exp(-2.8 * dt));
        m.mesh.position.copy(m.pos);
        m.mesh.rotation.z += 4.5 * dt;
        const twinkle = 0.75 + 0.25 * Math.sin(m.age * 26);
        m.mesh.scale.setScalar(Math.max(0.01, m.baseScale * (1 - u) * twinkle));
        m.mat.opacity = Math.max(0, (1 - u) * 0.9);
      }

      // Step Luminous Halo Rings
      for (const r of shockRings) {
        if (!r.active) continue;
        r.age += dt;
        if (r.age >= r.life) {
          r.active = false;
          r.mesh.visible = false;
          continue;
        }
        const u = r.age / r.life;
        const ease = 1 - Math.pow(1 - u, 3);
        r.mesh.scale.setScalar(0.18 + ease * r.maxScale);
        r.mat.opacity = Math.max(0, (1 - u) * 0.78);
      }

      applyFaceScales(smileWeight, activeExpression, t, surroundings);
    },
    snapToRest(now, activeExpression: Expression, surroundingsArg) {
      const ext = surroundingsArg ?? (host.isCompact() ? 0 : 1);
      const show = propsSpring.value > 0.02;
      const showExt = show && ext > 0.02;
      bow.visible = show;
      sparklesGroup.visible = showExt;
      diamondGroup.visible = false;
      powderGroup.visible = false;
      trailGroup.visible = false;
      ringGroup.visible = false;
      wingsRoot.visible = false;
      toolsRoot.visible = false;
      if (!showExt) {
        clearEphemeral();
      } else {
        sparklesGroup.scale.setScalar(propsSpring.value);
        for (let i = 0; i < orbitSparkles.length; i++) {
          const os = orbitSparkles[i]!;
          const bp = SPARKLE_POSITIONS[i]!;
          os.mesh.position.set(bp[0], bp[1], bp[2]);
          os.mesh.scale.setScalar(Math.max(0.01, propsSpring.value * bp[3]));
        }
      }
      bow.scale.setScalar(show ? propsSpring.value * 0.9 : 0.001);
      applyFaceScales(0, activeExpression, now * 0.001, ext);
    },
    dispose() {
      sound.dispose();
      hoverEl.removeEventListener("pointermove", onContainerPointerMove);
      for (const d of disposables) d.dispose();
    },
  };
}

export const annTheme: MascotThemeDefinition = {
  spec: SPEC,
  createPlugin: createAnnPlugin,
};
