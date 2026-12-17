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
  Sphere,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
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
import { createLavenderMascotSound, type LavenderHitTarget } from "./lavender-sound";

// Lavender (`lavender.css`): sunlit Provence lilac serenity — translucent amethyst crystal,
// warm champagne-gold singing-bowl rings, a tied Provence lavender bouquet, a levitating brass
// aroma candle with curling incense wisps, a living butterfly, and interactive singing-bowl
// harmonic ripples that bloom miniature 3D lavender florets across the glass.

const MAX_SURFACE_BLOOMS = 96;
const MAX_RIPPLE_WAVES = 9;
const MAX_SPARKS = 26;
const MAX_INCENSE_PUFFS = 11;
const RESONANCE_COMBO_MAX = 5;
const RESONANCE_WINDOW_MS = 3800;
const BLOOM_DISSOLVE_DELAY_S = 5.5;
const BLOOM_DISSOLVE_DURATION_S = 1.5;
const BLOOM_DISSOLVE_CUTOFF = 0.9;

const LAVENDER_PANELS: EnvPanelSpec[] = [
  { pos: [-5.2, 6.4, 5.8], scale: [8.4, 2.8, 0.2], color: 0xfbf7ff, intensity: 5.2 },
  { pos: [7.6, 2.0, 4.0], scale: [2.6, 8.0, 0.2], color: 0xdcc4ff, intensity: 4.8 },
  { pos: [-8.5, -2.0, 3.2], scale: [3.6, 7.0, 0.2], color: 0x9b6ef2, intensity: 4.1 },
  { pos: [4.2, 8.4, -1.5], scale: [6.8, 2.8, 0.2], color: 0xffefd0, intensity: 4.6 },
  { pos: [0.2, -8.2, 4.5], scale: [9.0, 2.8, 0.2], color: 0xf2c88a, intensity: 3.5 },
  { pos: [-1.5, 3.8, -8.6], scale: [8.8, 3.6, 0.2], color: 0xf4ebff, intensity: 4.7 },
  { pos: [7.2, -5.0, -3.2], scale: [4.4, 3.0, 0.2], color: 0xc29ef7, intensity: 3.4 },
];

const SPEC: MascotThemeSpec = {
  id: "lavender",
  glassColor: 0xd8c0ff,
  attenuationColor: 0x5c33ad,
  attenuationDistance: 0.88,
  ringColor: 0xf5dfac,
  ringAttenuationColor: 0xa1762c,
  coreColor: 0xad82f2,
  coreEmissive: 0x7a49db,
  coreEmissiveIntensity: 0.62,
  envDomeColor: 0x1d1136,
  envMapIntensity: 2.28,
  ringEnvMapIntensity: 2.35,
  ambientColor: 0xf5eeff,
  ambientIntensity: 0.52,
  keyIntensity: 2.35,
  rimColor: 0xe2ccff,
  rimIntensity: 3.0,
  bounceColor: 0xf5d293,
  bounceIntensity: 2.75,
  sparkleColor: 0xfff3d9,
  sparkleIntensity: 2.45,
  iridescenceThickness: [190, 560],
  envPanels: LAVENDER_PANELS,
  floatSpeed: 1.55,
  floatAmp: 0.068,
  useSereneHappy: true,
  customCoreGlow: true,
};

// 10 gentle ambient lanes outside the silhouette (never crossing over the face):
// [cx, cy, cz, rx, ry, speedX, speedY, phase, baseScale, isGoldMote]
const AMBIENT_LANES: ReadonlyArray<
  readonly [number, number, number, number, number, number, number, number, number, boolean]
> = [
  [-1.34, 0.42, 0.28, 0.14, 0.2, 0.56, 0.72, 0.3, 1.0, false],
  [-1.24, -0.58, 0.3, 0.16, 0.16, 0.62, 0.64, 1.8, 0.94, true],
  [1.34, -0.44, 0.28, 0.15, 0.18, 0.52, 0.76, 3.1, 0.98, false],
  [-0.78, 1.24, -0.18, 0.16, 0.12, 0.48, 0.62, 4.4, 0.88, true],
  [0.72, 1.22, -0.2, 0.16, 0.12, 0.58, 0.58, 5.2, 0.92, false],
  [-1.46, -0.08, -0.18, 0.12, 0.22, 0.5, 0.68, 0.9, 0.86, true],
  [1.46, -0.02, -0.16, 0.14, 0.2, 0.54, 0.64, 2.4, 0.88, true],
  [-0.56, -1.16, 0.26, 0.18, 0.1, 0.58, 0.6, 3.9, 0.84, false],
  [0.64, -1.14, 0.24, 0.18, 0.11, 0.6, 0.62, 5.5, 0.86, true],
  [1.26, 0.86, -0.22, 0.14, 0.16, 0.46, 0.7, 1.2, 0.82, false],
];

const BLOOM_PALETTE: ReadonlyArray<number> = [
  0x7e4ed6, // rich lavender brand
  0x9d6ff0, // vibrant amethyst
  0xbc96fa, // soft lilac
  0xd9b8ff, // pale Provence violet
  0xe3a8e8, // warm orchid blush
];

interface SurfaceBloom {
  pos: Vector3;
  normal: Vector3;
  quat: Quaternion;
  age: number;
  dissolveProgress: number;
  order: number;
  baseScale: number;
  shimmerPhase: number;
  shimmerAmp: number;
}

interface RippleWaveState {
  active: boolean;
  age: number;
  duration: number;
  delay: number;
  maxScale: number;
  glowSprite: Sprite;
  glowMat: SpriteMaterial;
}

interface IncensePuff {
  mesh: Sprite;
  mat: SpriteMaterial;
  age: number;
  life: number;
  phase: number;
  swayAmp: number;
  spinOffset: number;
  baseScale: number;
}

interface ButterflyRig {
  root: Group;
  leftFore: Group;
  rightFore: Group;
  leftHind: Group;
  rightHind: Group;
  wingMats: MeshPhysicalMaterial[];
}

/** Procedural soft radial glow texture for candlelight halo, singing-bowl aura, incense wisps, and cheek blush. */
function createRadialTexture(
  stops: ReadonlyArray<readonly [number, string]>,
  size = 64,
): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (ctx) {
    const half = size / 2;
    const g = ctx.createRadialGradient(half, half, 0, half, half, half);
    for (const [offset, color] of stops) {
      g.addColorStop(offset, color);
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

/** Soft ring glow texture directly echoing Lavender's `--moment: glow` singing-bowl aura. */
function createSingingBowlGlowTexture(isGold: boolean): CanvasTexture {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (ctx) {
    const half = size / 2;
    const g = ctx.createRadialGradient(half, half, half * 0.36, half, half, half);
    if (isGold) {
      g.addColorStop(0.0, "rgba(255, 224, 150, 0)");
      g.addColorStop(0.45, "rgba(248, 210, 126, 0.34)");
      g.addColorStop(0.68, "rgba(196, 154, 255, 0.42)");
      g.addColorStop(0.86, "rgba(148, 102, 232, 0.16)");
      g.addColorStop(1.0, "rgba(126, 78, 214, 0)");
    } else {
      g.addColorStop(0.0, "rgba(180, 140, 255, 0)");
      g.addColorStop(0.42, "rgba(176, 134, 250, 0.36)");
      g.addColorStop(0.68, "rgba(130, 82, 222, 0.42)");
      g.addColorStop(0.86, "rgba(130, 82, 222, 0.14)");
      g.addColorStop(1.0, "rgba(110, 65, 200, 0)");
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createLavenderPlugin(host: MascotHost, initiallyActive: boolean): MascotThemePlugin {
  const disposables: Array<{ dispose(): void }> = [];
  const sound = createLavenderMascotSound(initiallyActive);

  // Shared materials (`transparent: true, opacity: 1, depthWrite: true` on exterior solid props
  // so nothing outside casts refracted ghost silhouettes inside the amethyst crystal body).
  const stemMat = new MeshPhysicalMaterial({
    color: new Color(0x6b9470),
    emissive: new Color(0x28472d),
    emissiveIntensity: 0.25,
    roughness: 0.36,
    metalness: 0.02,
    clearcoat: 0.45,
    clearcoatRoughness: 0.16,
    envMapIntensity: 1.2,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });

  const floretDeepMat = new MeshPhysicalMaterial({
    color: new Color(0x6f3ec7),
    emissive: new Color(0x3a1878),
    emissiveIntensity: 0.26,
    roughness: 0.2,
    metalness: 0.04,
    clearcoat: 0.85,
    clearcoatRoughness: 0.08,
    iridescence: 0.32,
    iridescenceThicknessRange: [180, 460],
    envMapIntensity: 1.45,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });

  const floretMidMat = new MeshPhysicalMaterial({
    color: new Color(0xa97ff5),
    emissive: new Color(0x5b33a8),
    emissiveIntensity: 0.24,
    roughness: 0.18,
    metalness: 0.04,
    clearcoat: 0.9,
    clearcoatRoughness: 0.07,
    iridescence: 0.4,
    iridescenceThicknessRange: [180, 480],
    envMapIntensity: 1.5,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });

  const floretPaleMat = new MeshPhysicalMaterial({
    color: new Color(0xe3cbff),
    emissive: new Color(0x9a6ce6),
    emissiveIntensity: 0.24,
    roughness: 0.16,
    metalness: 0.04,
    clearcoat: 0.95,
    clearcoatRoughness: 0.06,
    iridescence: 0.45,
    iridescenceThicknessRange: [160, 520],
    envMapIntensity: 1.55,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });

  const brassMat = new MeshPhysicalMaterial({
    color: new Color(0xe8c474),
    emissive: new Color(0x6e4f12),
    emissiveIntensity: 0.22,
    roughness: 0.2,
    metalness: 0.84,
    clearcoat: 0.85,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.9,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });

  const ribbonMat = new MeshPhysicalMaterial({
    color: new Color(0xf5dc9e),
    emissive: new Color(0x9c7224),
    emissiveIntensity: 0.22,
    roughness: 0.26,
    metalness: 0.32,
    clearcoat: 0.75,
    clearcoatRoughness: 0.12,
    envMapIntensity: 1.5,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });

  const waxMat = new MeshPhysicalMaterial({
    color: new Color(0xf2e8ff),
    emissive: new Color(0xb58ff0),
    emissiveIntensity: 0.28,
    roughness: 0.32,
    metalness: 0.0,
    clearcoat: 0.6,
    clearcoatRoughness: 0.14,
    envMapIntensity: 1.25,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });

  const wickMat = new MeshStandardMaterial({
    color: new Color(0x2a1e38),
    roughness: 0.85,
    metalness: 0.0,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });

  const flameOuterMat = new MeshBasicMaterial({
    color: new Color(0xff962b),
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });

  const flameCoreMat = new MeshBasicMaterial({
    color: new Color(0xfff8d6),
    transparent: true,
    opacity: 0.98,
    depthWrite: false,
  });

  const surfaceBloomMat = new MeshPhysicalMaterial({
    color: new Color(0xffffff),
    emissive: new Color(0x6236b8),
    emissiveIntensity: 0.26,
    roughness: 0.18,
    metalness: 0.04,
    clearcoat: 0.92,
    clearcoatRoughness: 0.06,
    iridescence: 0.35,
    iridescenceThicknessRange: [180, 500],
    envMapIntensity: 1.5,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });

  const goldSparkMat = new MeshBasicMaterial({
    color: new Color(0xffe7a8),
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });

  const lilacSparkMat = new MeshBasicMaterial({
    color: new Color(0xc79eff),
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });

  const petalAmbientMat = new MeshPhysicalMaterial({
    color: new Color(0xb388f5),
    emissive: new Color(0x6c3ec2),
    emissiveIntensity: 0.28,
    roughness: 0.2,
    metalness: 0.04,
    clearcoat: 0.85,
    envMapIntensity: 1.4,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });

  const goldMoteMat = new MeshStandardMaterial({
    color: new Color(0xffe094),
    emissive: new Color(0xe0a538),
    emissiveIntensity: 0.65,
    roughness: 0.18,
    metalness: 0.2,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });

  const butterflyBodyMat = new MeshPhysicalMaterial({
    color: new Color(0x3e2666),
    emissive: new Color(0x201040),
    emissiveIntensity: 0.22,
    roughness: 0.25,
    metalness: 0.15,
    clearcoat: 0.7,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });

  disposables.push(
    stemMat,
    floretDeepMat,
    floretMidMat,
    floretPaleMat,
    brassMat,
    ribbonMat,
    waxMat,
    wickMat,
    flameOuterMat,
    flameCoreMat,
    surfaceBloomMat,
    goldSparkMat,
    lilacSparkMat,
    petalAmbientMat,
    goldMoteMat,
    butterflyBodyMat,
  );

  // Procedural soft radial textures
  const candleGlowTex = createRadialTexture([
    [0.0, "rgba(255, 248, 220, 0.95)"],
    [0.24, "rgba(255, 206, 118, 0.56)"],
    [0.56, "rgba(196, 152, 255, 0.24)"],
    [1.0, "rgba(160, 110, 240, 0)"],
  ]);
  const incenseTex = createRadialTexture([
    [0.0, "rgba(232, 214, 255, 0.55)"],
    [0.38, "rgba(196, 166, 245, 0.32)"],
    [0.72, "rgba(168, 134, 232, 0.12)"],
    [1.0, "rgba(168, 134, 232, 0)"],
  ]);
  const blushTex = createRadialTexture([
    [0.0, "rgba(222, 134, 214, 0.58)"],
    [0.5, "rgba(206, 128, 224, 0.26)"],
    [1.0, "rgba(206, 128, 224, 0)"],
  ]);
  const auraTex = createRadialTexture([
    [0.0, "rgba(246, 220, 162, 0.42)"],
    [0.36, "rgba(184, 140, 250, 0.30)"],
    [0.72, "rgba(136, 90, 224, 0.12)"],
    [1.0, "rgba(120, 72, 212, 0)"],
  ], 128);
  const lilacWaveTex = createSingingBowlGlowTexture(false);
  const goldWaveTex = createSingingBowlGlowTexture(true);
  disposables.push(candleGlowTex, incenseTex, blushTex, auraTex, lilacWaveTex, goldWaveTex);

  // ---------------------------------------------------------------------------
  // 1. Provence Lavender Bouquet (upper-left rim of the crystal pad)
  // ---------------------------------------------------------------------------
  const bouquet = new Group();
  const budGeo = new SphereGeometry(0.036, 10, 8);
  budGeo.scale(0.84, 1.42, 0.84);
  disposables.push(budGeo);

  const budMats = [floretDeepMat, floretMidMat, floretPaleMat] as const;

  function addLavenderSprig(
    pts: ReadonlyArray<[number, number, number]>,
    radius: number,
    whorls: number,
    budScale: number,
  ): Vector3 {
    const curve = new CatmullRomCurve3(pts.map(([x, y, z]) => new Vector3(x, y, z)));
    const stemGeo = new TubeGeometry(curve, 18, radius, 8, false);
    disposables.push(stemGeo);
    bouquet.add(new Mesh(stemGeo, stemMat));

    const up = new Vector3(0, 1, 0);
    const tangent = new Vector3();
    const q = new Quaternion();

    for (let w = 0; w < whorls; w++) {
      const frac = 0.44 + (w / Math.max(1, whorls - 1)) * 0.54;
      const p = curve.getPoint(frac);
      curve.getTangent(frac, tangent).normalize();
      q.setFromUnitVectors(up, tangent);

      const taper = 1.08 - (w / Math.max(1, whorls)) * 0.42;
      const budsInWhorl = w === whorls - 1 ? 1 : 4;
      for (let b = 0; b < budsInWhorl; b++) {
        const mat = budMats[(w + b) % budMats.length]!;
        const bud = new Mesh(budGeo, mat);
        if (budsInWhorl === 1) {
          bud.position.copy(p).addScaledVector(tangent, 0.024);
          bud.quaternion.copy(q);
          bud.scale.setScalar(budScale * 0.78);
        } else {
          const angle = (b / budsInWhorl) * Math.PI * 2 + w * 0.78;
          const radial = new Vector3(Math.cos(angle), 0, Math.sin(angle)).applyQuaternion(q);
          bud.position.copy(p).addScaledVector(radial, 0.026 * taper);
          const tiltAxis = new Vector3().crossVectors(tangent, radial).normalize();
          const tiltQ = new Quaternion().setFromAxisAngle(tiltAxis, 0.56);
          bud.quaternion.copy(tiltQ).multiply(q);
          bud.scale.setScalar(budScale * taper);
        }
        bouquet.add(bud);
      }
    }
    return curve.getPoint(1);
  }

  // Three arching Provence lavender sprigs fanning gracefully upward-left
  const tipTall = addLavenderSprig(
    [
      [0.0, -0.05, 0.0],
      [-0.06, 0.14, 0.03],
      [-0.17, 0.34, 0.04],
      [-0.31, 0.52, 0.02],
    ],
    0.014,
    7,
    1.04,
  );
  addLavenderSprig(
    [
      [0.01, -0.04, -0.01],
      [0.02, 0.15, -0.02],
      [0.0, 0.34, -0.01],
      [-0.05, 0.5, 0.01],
    ],
    0.0125,
    6,
    0.94,
  );
  addLavenderSprig(
    [
      [-0.02, -0.04, 0.02],
      [-0.14, 0.08, 0.05],
      [-0.29, 0.2, 0.07],
      [-0.42, 0.3, 0.06],
    ],
    0.012,
    6,
    0.9,
  );

  // Two slender sage leaves framing the bouquet base
  const leafShape = new Shape();
  leafShape.moveTo(0, 0);
  leafShape.bezierCurveTo(-0.042, 0.06, -0.038, 0.17, 0, 0.25);
  leafShape.bezierCurveTo(0.038, 0.17, 0.042, 0.06, 0, 0);
  const leafGeo = new ExtrudeGeometry(leafShape, {
    depth: 0.012,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.004,
    bevelSegments: 2,
    curveSegments: 10,
  });
  leafGeo.translate(0, 0, -0.006);
  disposables.push(leafGeo);

  const leafLeft = new Mesh(leafGeo, stemMat);
  leafLeft.position.set(-0.04, 0.0, 0.03);
  leafLeft.rotation.set(0.22, -0.25, 1.18);
  leafLeft.scale.set(0.95, 0.92, 1);

  const leafRight = new Mesh(leafGeo, stemMat);
  leafRight.position.set(0.04, 0.02, 0.02);
  leafRight.rotation.set(0.18, 0.28, -0.52);
  leafRight.scale.set(0.86, 0.84, 1);
  bouquet.add(leafLeft, leafRight);

  // Champagne-gold satin tie & tiny bow at the stems' waist
  const tieBandGeo = new TorusGeometry(0.046, 0.015, 12, 24);
  const bowLoopGeo = new TorusGeometry(0.042, 0.013, 10, 20);
  const tieKnotGeo = new SphereGeometry(0.024, 10, 8);
  const tailShape = new Shape();
  tailShape.moveTo(-0.014, 0);
  tailShape.lineTo(0.014, 0);
  tailShape.lineTo(0.02, -0.11);
  tailShape.lineTo(0, -0.09);
  tailShape.lineTo(-0.02, -0.11);
  tailShape.closePath();
  const tailGeo = new ExtrudeGeometry(tailShape, {
    depth: 0.006,
    bevelEnabled: true,
    bevelThickness: 0.003,
    bevelSize: 0.002,
    bevelSegments: 2,
  });
  disposables.push(tieBandGeo, bowLoopGeo, tieKnotGeo, tailGeo);

  const bowGroup = new Group();
  bowGroup.position.set(-0.025, 0.045, 0.038);
  bowGroup.rotation.set(0.18, -0.18, 0.34);

  const tieBand = new Mesh(tieBandGeo, ribbonMat);
  tieBand.rotation.x = Math.PI / 2;
  const loopL = new Mesh(bowLoopGeo, ribbonMat);
  loopL.position.set(-0.046, 0.012, 0.025);
  loopL.scale.set(1.15, 0.72, 0.75);
  loopL.rotation.set(0.2, 0.25, 0.24);
  const loopR = new Mesh(bowLoopGeo, ribbonMat);
  loopR.position.set(0.046, 0.012, 0.025);
  loopR.scale.set(1.15, 0.72, 0.75);
  loopR.rotation.set(0.2, -0.25, -0.24);
  const knot = new Mesh(tieKnotGeo, ribbonMat);
  knot.position.set(0, 0.008, 0.038);
  const tailL = new Mesh(tailGeo, ribbonMat);
  tailL.position.set(-0.018, 0.0, 0.03);
  tailL.rotation.z = -0.28;
  const tailR = new Mesh(tailGeo, ribbonMat);
  tailR.position.set(0.018, 0.0, 0.03);
  tailR.rotation.z = 0.32;
  bowGroup.add(tieBand, loopL, loopR, knot, tailL, tailR);
  bouquet.add(bowGroup);

  const bouquetAnchorX = -0.66;
  const bouquetAnchorY = 0.64;
  const bouquetAnchorZ = superellipsoidZ(bouquetAnchorX, bouquetAnchorY - PAD_Y) - 0.03;
  bouquet.position.set(bouquetAnchorX, bouquetAnchorY, bouquetAnchorZ);
  const bouquetBaseRotX = 0.08;
  const bouquetBaseRotY = 0.14;
  const bouquetBaseRotZ = 0.18;
  bouquet.rotation.set(bouquetBaseRotX, bouquetBaseRotY, bouquetBaseRotZ);
  bouquet.visible = initiallyActive;

  // Perch anchor in bouquet-local space (right atop the tallest lavender sprig)
  const perchLocalOffset = tipTall.clone().add(new Vector3(-0.01, 0.055, 0.05));

  // ---------------------------------------------------------------------------
  // 2. Serene Cheek Blush (soft radial discs on faceGroup)
  // ---------------------------------------------------------------------------
  const blushGeo = new PlaneGeometry(0.24, 0.15);
  const blushMat = new MeshBasicMaterial({
    map: blushTex,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  disposables.push(blushGeo, blushMat);

  const blushGroup = new Group();
  const blushL = new Mesh(blushGeo, blushMat);
  blushL.position.set(-host.eyeSpacing - 0.14, host.eyeY - 0.18, 0.006);
  const blushR = new Mesh(blushGeo, blushMat);
  blushR.position.set(host.eyeSpacing + 0.14, host.eyeY - 0.18, 0.006);
  blushGroup.add(blushL, blushR);
  blushGroup.visible = initiallyActive;

  // ---------------------------------------------------------------------------
  // 3. Levitating Brass Aroma Candle + Living Flame + Curling Incense Wisps
  // ---------------------------------------------------------------------------
  const candleGroup = new Group();
  const candleCupGeo = new LatheGeometry(
    [
      new Vector2(0.001, 0.0),
      new Vector2(0.125, 0.0),
      new Vector2(0.158, 0.03),
      new Vector2(0.172, 0.12),
      new Vector2(0.182, 0.225),
      new Vector2(0.192, 0.245),
      new Vector2(0.174, 0.252),
      new Vector2(0.158, 0.22),
      new Vector2(0.146, 0.06),
      new Vector2(0.001, 0.06),
    ],
    28,
  );
  const waxGeo = new CylinderGeometry(0.158, 0.148, 0.05, 24);
  const wickGeo = new CylinderGeometry(0.009, 0.011, 0.055, 8);
  const rimBandGeo = new TorusGeometry(0.174, 0.0085, 10, 28);
  const flameOuterGeo = new LatheGeometry(
    [
      new Vector2(0.001, 0.0),
      new Vector2(0.036, 0.022),
      new Vector2(0.048, 0.066),
      new Vector2(0.036, 0.128),
      new Vector2(0.014, 0.185),
      new Vector2(0.001, 0.215),
    ],
    18,
  );
  const flameCoreGeo = new LatheGeometry(
    [
      new Vector2(0.001, 0.008),
      new Vector2(0.022, 0.028),
      new Vector2(0.026, 0.062),
      new Vector2(0.014, 0.105),
      new Vector2(0.001, 0.13),
    ],
    14,
  );
  disposables.push(candleCupGeo, waxGeo, wickGeo, rimBandGeo, flameOuterGeo, flameCoreGeo);

  const cupMesh = new Mesh(candleCupGeo, brassMat);
  const waxMesh = new Mesh(waxGeo, waxMat);
  waxMesh.position.y = 0.205;
  const wickMesh = new Mesh(wickGeo, wickMat);
  wickMesh.position.y = 0.248;
  const rimBand = new Mesh(rimBandGeo, ribbonMat);
  rimBand.rotation.x = Math.PI / 2;
  rimBand.position.y = 0.135;

  const flamePivot = new Group();
  flamePivot.position.set(0, 0.268, 0);
  const flameOuter = new Mesh(flameOuterGeo, flameOuterMat);
  const flameCore = new Mesh(flameCoreGeo, flameCoreMat);
  const candleHaloMat = new SpriteMaterial({
    map: candleGlowTex,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  disposables.push(candleHaloMat);
  const candleHalo = new Sprite(candleHaloMat);
  candleHalo.position.set(0, 0.095, 0);
  candleHalo.scale.setScalar(0.68);
  flamePivot.add(flameOuter, flameCore, candleHalo);

  // Subtle decorative lavender sprig emblem resting beside the candle rim
  const miniBud = new Mesh(budGeo, floretMidMat);
  miniBud.position.set(-0.155, 0.228, 0.065);
  miniBud.rotation.set(0.2, 0.3, 0.75);
  miniBud.scale.setScalar(0.75);
  const miniBud2 = new Mesh(budGeo, floretPaleMat);
  miniBud2.position.set(-0.125, 0.244, 0.092);
  miniBud2.rotation.set(0.15, 0.1, 0.35);
  miniBud2.scale.setScalar(0.65);

  candleGroup.add(cupMesh, waxMesh, wickMesh, rimBand, flamePivot, miniBud, miniBud2);
  const candleBasePos = new Vector3(1.16, 0.34, 0.24);
  candleGroup.position.copy(candleBasePos);
  let isCompact = host.isCompact();
  let lastSurroundings = isCompact ? 0 : 1;
  const showInitialExterior = initiallyActive && !isCompact;
  candleGroup.visible = showInitialExterior;

  // Curling silk aroma incense wisps rising from the candle
  const incenseGroup = new Group();
  const incensePuffs: IncensePuff[] = [];
  for (let i = 0; i < MAX_INCENSE_PUFFS; i++) {
    const mat = new SpriteMaterial({
      map: incenseTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    disposables.push(mat);
    const sp = new Sprite(mat);
    sp.visible = false;
    incenseGroup.add(sp);
    incensePuffs.push({
      mesh: sp,
      mat,
      age: (i / MAX_INCENSE_PUFFS) * 3.1,
      life: 3.1,
      phase: i * 1.17,
      swayAmp: 0.085 + (i % 3) * 0.032,
      spinOffset: 0,
      baseScale: 0.16 + (i % 4) * 0.035,
    });
  }
  incenseGroup.visible = showInitialExterior;

  // ---------------------------------------------------------------------------
  // 4. Singing-Bowl Ambient Resonance Glow & Expanding Harmonic Aura Pulses
  // ---------------------------------------------------------------------------
  const haloGroup = new Group();
  const auraSpriteMat = new SpriteMaterial({
    map: auraTex,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  disposables.push(auraSpriteMat);

  const auraSprite = new Sprite(auraSpriteMat);
  auraSprite.position.set(0, 0, 0);
  auraSprite.scale.setScalar(2.6);
  haloGroup.add(auraSprite);
  haloGroup.visible = showInitialExterior;

  const ripplesGroup = new Group();
  const rippleWaves: RippleWaveState[] = [];
  for (let i = 0; i < MAX_RIPPLE_WAVES; i++) {
    const isGold = i % 3 === 1;
    const glowMat = new SpriteMaterial({
      map: isGold ? goldWaveTex : lilacWaveTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    disposables.push(glowMat);

    const glowSprite = new Sprite(glowMat);
    glowSprite.visible = false;
    ripplesGroup.add(glowSprite);
    rippleWaves.push({
      active: false,
      age: 0,
      duration: 1.05,
      delay: 0,
      maxScale: 1.95,
      glowSprite,
      glowMat,
    });
  }
  ripplesGroup.visible = showInitialExterior;

  // ---------------------------------------------------------------------------
  // 5. Living 3D Provence Butterflies (Main Butterfly + Nirvana Golden Twin)
  // ---------------------------------------------------------------------------
  const foreWingShape = new Shape();
  foreWingShape.moveTo(0, 0);
  foreWingShape.bezierCurveTo(0.055, 0.088, 0.148, 0.112, 0.162, 0.048);
  foreWingShape.bezierCurveTo(0.172, -0.008, 0.105, -0.042, 0, -0.022);
  foreWingShape.closePath();

  const hindWingShape = new Shape();
  hindWingShape.moveTo(0, -0.015);
  hindWingShape.bezierCurveTo(0.088, -0.02, 0.122, -0.075, 0.078, -0.112);
  hindWingShape.bezierCurveTo(0.036, -0.132, 0.008, -0.084, 0, -0.042);
  hindWingShape.closePath();

  const foreWingGeo = new ExtrudeGeometry(foreWingShape, {
    depth: 0.005,
    bevelEnabled: true,
    bevelThickness: 0.0025,
    bevelSize: 0.0025,
    bevelSegments: 2,
    curveSegments: 14,
  });
  foreWingGeo.translate(0, 0, -0.0025);

  const hindWingGeo = new ExtrudeGeometry(hindWingShape, {
    depth: 0.0045,
    bevelEnabled: true,
    bevelThickness: 0.002,
    bevelSize: 0.002,
    bevelSegments: 2,
    curveSegments: 12,
  });
  hindWingGeo.translate(0, 0, -0.0022);

  const bflyBodyGeo = new SphereGeometry(0.022, 10, 8);
  bflyBodyGeo.scale(0.65, 2.35, 0.65);
  const bflyHeadGeo = new SphereGeometry(0.016, 10, 8);
  const antennaCurveL = new CatmullRomCurve3([
    new Vector3(-0.005, 0.052, 0),
    new Vector3(-0.022, 0.088, 0.018),
    new Vector3(-0.036, 0.108, 0.026),
  ]);
  const antennaCurveR = new CatmullRomCurve3([
    new Vector3(0.005, 0.052, 0),
    new Vector3(0.022, 0.088, 0.018),
    new Vector3(0.036, 0.108, 0.026),
  ]);
  const antennaGeoL = new TubeGeometry(antennaCurveL, 8, 0.0032, 6, false);
  const antennaGeoR = new TubeGeometry(antennaCurveR, 8, 0.0032, 6, false);
  const wingDotGeo = new SphereGeometry(0.016, 8, 6);
  wingDotGeo.scale(1.1, 0.85, 0.35);
  disposables.push(foreWingGeo, hindWingGeo, bflyBodyGeo, bflyHeadGeo, antennaGeoL, antennaGeoR, wingDotGeo);

  function buildButterfly(foreHex: number, hindHex: number, emissiveHex: number, dotHex: number): ButterflyRig {
    const root = new Group();
    const foreMat = new MeshPhysicalMaterial({
      color: new Color(foreHex),
      emissive: new Color(emissiveHex),
      emissiveIntensity: 0.34,
      roughness: 0.16,
      metalness: 0.12,
      clearcoat: 0.95,
      clearcoatRoughness: 0.06,
      iridescence: 0.8,
      iridescenceIOR: 1.42,
      iridescenceThicknessRange: [180, 560],
      envMapIntensity: 1.65,
      side: DoubleSide,
      transparent: true,
      opacity: 1,
      depthWrite: true,
    });
    const hindMat = new MeshPhysicalMaterial({
      color: new Color(hindHex),
      emissive: new Color(emissiveHex),
      emissiveIntensity: 0.28,
      roughness: 0.18,
      metalness: 0.1,
      clearcoat: 0.9,
      iridescence: 0.72,
      iridescenceThicknessRange: [180, 540],
      envMapIntensity: 1.55,
      side: DoubleSide,
      transparent: true,
      opacity: 1,
      depthWrite: true,
    });
    const dotMat = new MeshBasicMaterial({
      color: new Color(dotHex),
      transparent: true,
      opacity: 0.95,
      depthWrite: true,
    });
    disposables.push(foreMat, hindMat, dotMat);

    const body = new Mesh(bflyBodyGeo, butterflyBodyMat);
    const head = new Mesh(bflyHeadGeo, butterflyBodyMat);
    head.position.set(0, 0.052, 0.004);
    const antL = new Mesh(antennaGeoL, butterflyBodyMat);
    const antR = new Mesh(antennaGeoR, butterflyBodyMat);
    root.add(body, head, antL, antR);

    const rightFore = new Group();
    const rfMesh = new Mesh(foreWingGeo, foreMat);
    const rfDot = new Mesh(wingDotGeo, dotMat);
    rfDot.position.set(0.095, 0.036, 0.007);
    const rfDotBack = new Mesh(wingDotGeo, dotMat);
    rfDotBack.position.set(0.095, 0.036, -0.007);
    rightFore.add(rfMesh, rfDot, rfDotBack);

    const leftFore = new Group();
    const lfMesh = new Mesh(foreWingGeo, foreMat);
    lfMesh.scale.x = -1;
    const lfDot = new Mesh(wingDotGeo, dotMat);
    lfDot.position.set(-0.095, 0.036, 0.007);
    const lfDotBack = new Mesh(wingDotGeo, dotMat);
    lfDotBack.position.set(-0.095, 0.036, -0.007);
    leftFore.add(lfMesh, lfDot, lfDotBack);

    const rightHind = new Group();
    rightHind.add(new Mesh(hindWingGeo, hindMat));

    const leftHind = new Group();
    const lhMesh = new Mesh(hindWingGeo, hindMat);
    lhMesh.scale.x = -1;
    leftHind.add(lhMesh);

    root.add(leftFore, rightFore, leftHind, rightHind);
    return { root, leftFore, rightFore, leftHind, rightHind, wingMats: [foreMat, hindMat] };
  }

  const mainButterfly = buildButterfly(0xa972f5, 0xd9b8ff, 0x6232c4, 0xffe082);
  mainButterfly.root.visible = showInitialExterior;

  const twinButterfly = buildButterfly(0xffd275, 0xe8b8ff, 0xc9851e, 0xfff9e6);
  twinButterfly.root.visible = false;

  // ---------------------------------------------------------------------------
  // 6. Surface-Bloomed 3D Lavender Florets (InstancedMesh on the crystal pad)
  // ---------------------------------------------------------------------------
  const calyxGeo = new CylinderGeometry(0.022, 0.01, 0.036, 7);
  calyxGeo.rotateX(Math.PI / 2);
  calyxGeo.translate(0, 0, 0.014);

  // Sculpted 5-petal delicate flower blossom oriented along +Z (local outward normal)
  const bloomPetalShape = new Shape();
  const lobes = 5;
  for (let i = 0; i <= 50; i++) {
    const a = (i / 50) * Math.PI * 2;
    const petal = Math.pow(0.5 + 0.5 * Math.cos(a * lobes), 0.72);
    const r = 0.022 + 0.044 * petal;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) bloomPetalShape.moveTo(x, y);
    else bloomPetalShape.lineTo(x, y);
  }
  const bloomCrownGeo = new ExtrudeGeometry(bloomPetalShape, {
    depth: 0.018,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.008,
    bevelSegments: 3,
    curveSegments: 14,
  });
  bloomCrownGeo.translate(0, 0, 0.028);

  const bloomCenterGeo = new SphereGeometry(0.018, 10, 8);
  bloomCenterGeo.scale(1, 1, 0.72);
  bloomCenterGeo.translate(0, 0, 0.056);
  disposables.push(calyxGeo, bloomCrownGeo, bloomCenterGeo);

  const bloomCalyxMesh = new InstancedMesh(calyxGeo, stemMat, MAX_SURFACE_BLOOMS);
  bloomCalyxMesh.count = 0;
  bloomCalyxMesh.visible = false;
  bloomCalyxMesh.frustumCulled = false;
  bloomCalyxMesh.boundingSphere = new Sphere(new Vector3(0, 0, 0), 4.5);

  const bloomCrownMesh = new InstancedMesh(bloomCrownGeo, surfaceBloomMat, MAX_SURFACE_BLOOMS);
  bloomCrownMesh.count = 0;
  bloomCrownMesh.visible = false;
  bloomCrownMesh.frustumCulled = false;
  bloomCrownMesh.boundingSphere = new Sphere(new Vector3(0, 0, 0), 4.5);

  const bloomCenterMesh = new InstancedMesh(bloomCenterGeo, goldMoteMat, MAX_SURFACE_BLOOMS);
  bloomCenterMesh.count = 0;
  bloomCenterMesh.visible = false;
  bloomCenterMesh.frustumCulled = false;
  bloomCenterMesh.boundingSphere = new Sphere(new Vector3(0, 0, 0), 4.5);
  disposables.push(bloomCalyxMesh, bloomCrownMesh, bloomCenterMesh);

  // ---------------------------------------------------------------------------
  // 7. Ambient Floating Petals / Golden Aroma Motes & Burst Sparks
  // ---------------------------------------------------------------------------
  const ambientPetalGeo = new SphereGeometry(0.034, 10, 8);
  ambientPetalGeo.scale(0.7, 1.32, 0.42);
  const ambientMoteGeo = new SphereGeometry(0.024, 8, 8);
  const sparkGeo = new SphereGeometry(0.028, 8, 6);
  disposables.push(ambientPetalGeo, ambientMoteGeo, sparkGeo);

  const ambientGroup = new Group();
  const ambientMeshes: Mesh[] = [];
  for (let i = 0; i < AMBIENT_LANES.length; i++) {
    const lane = AMBIENT_LANES[i]!;
    const isGold = lane[9];
    const m = new Mesh(isGold ? ambientMoteGeo : ambientPetalGeo, isGold ? goldMoteMat : petalAmbientMat);
    ambientMeshes.push(m);
    ambientGroup.add(m);
  }
  ambientGroup.visible = showInitialExterior;

  const sparksGroup = new Group();
  const sparkMeshes: Mesh[] = [];
  const sparkStates: Array<{
    active: boolean;
    age: number;
    life: number;
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    baseScale: number;
    seed: number;
  }> = [];
  for (let i = 0; i < MAX_SPARKS; i++) {
    const m = new Mesh(sparkGeo, i % 2 === 0 ? goldSparkMat : lilacSparkMat);
    m.visible = false;
    sparkMeshes.push(m);
    sparksGroup.add(m);
    sparkStates.push({
      active: false,
      age: 0,
      life: 0.75,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      baseScale: 1,
      seed: i * 1.43,
    });
  }
  sparksGroup.visible = showInitialExterior;

  // Attach everything to the engine's scene graph
  host.spinPivot.add(bouquet, bloomCalyxMesh, bloomCrownMesh, bloomCenterMesh);
  host.faceGroup.add(blushGroup);
  host.scene.add(
    candleGroup,
    incenseGroup,
    haloGroup,
    ripplesGroup,
    mainButterfly.root,
    twinButterfly.root,
    ambientGroup,
    sparksGroup,
  );

  // ---------------------------------------------------------------------------
  // 8. Simulation State (pre-allocated scratch objects; zero per-frame GC)
  // ---------------------------------------------------------------------------
  let active = initiallyActive;
  const propsSpring: Spring1D = { value: initiallyActive ? 1 : 0, velocity: 0, target: initiallyActive ? 1 : 0 };
  const bouquetSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const resonanceSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const chimePulseSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const candleBobSpring: Spring1D = { value: 0, velocity: 0, target: 0 };

  let resonanceCombo = 0;
  let lastStrikeMs = 0;
  let nirvanaRemaining = 0;
  let flameWindX = 0;
  let flameWindZ = 0;
  let swirlEnergy = 0;
  let nextSparkIdx = 0;
  let nextRippleIdx = 0;

  // Butterfly flight state
  let bflyFlightBlend = 0; // 0 = perched on bouquet, 1 = orbiting in flight
  let bflyFlightTimer = 0;
  let bflyOrbitPhase = 0;
  let bflyWingPhase = 0;
  let twinTimer = 0;
  let twinOrbitPhase = 0;
  const bflyPos = new Vector3();
  const bflyTargetPos = new Vector3();
  const bflyPrevPos = new Vector3();
  const bflyMoveDir = new Vector3();
  const perchWorldPos = new Vector3();
  const bouquetWorldQuat = new Quaternion();

  // Surface blooms state
  const activeBlooms: SurfaceBloom[] = [];
  let bloomIdleAfterLeave = 0;
  let nextBloomOrder = 0;
  let dissolveWaveMaxOrder = 0;

  // Scratch math objects
  const raycaster = new Raycaster();
  const pointerNdc = new Vector2();
  const Z_AXIS = new Vector3(0, 0, 1);
  const tempMatrix = new Matrix4();
  const tempPos = new Vector3();
  const tempScale = new Vector3();
  const tempColor = new Color();
  const candleFlameWorld = new Vector3();

  // Core glow morph colors
  const baseCoreColor = new Color(SPEC.coreColor);
  const nirvanaCoreColor = new Color(0xf0d6ff);
  const baseCoreEmissive = new Color(SPEC.coreEmissive);
  const nirvanaCoreEmissive = new Color(0xd6a6ff);
  const baseLightColor = new Color(0xc79eff);
  const goldLightColor = new Color(0xffdfa3);

  function spawnSpark(x: number, y: number, z: number, vx: number, vy: number, vz: number, scale: number, life = 0.78) {
    const idx = nextSparkIdx % MAX_SPARKS;
    nextSparkIdx++;
    const s = sparkStates[idx]!;
    const m = sparkMeshes[idx]!;
    s.active = true;
    s.age = 0;
    s.life = life;
    s.x = x;
    s.y = y;
    s.z = z;
    s.vx = vx;
    s.vy = vy;
    s.vz = vz;
    s.baseScale = scale;
    m.visible = true;
    m.position.set(x, y, z);
    m.scale.setScalar(0.01);
  }

  function spawnBloomBurst(worldX: number, worldY: number, worldZ: number, count: number, speedMult = 1.0) {
    for (let i = 0; i < count; i++) {
      const angle = (i / Math.max(1, count)) * Math.PI * 2 + Math.random() * 0.5;
      const spd = (0.55 + Math.random() * 0.85) * speedMult;
      spawnSpark(
        worldX,
        worldY,
        worldZ,
        Math.cos(angle) * spd,
        Math.sin(angle) * spd * 0.85 + 0.45,
        (Math.random() - 0.3) * 0.6,
        0.72 + Math.random() * 0.55,
        0.65 + Math.random() * 0.35,
      );
    }
  }

  function launchRipple(isGold: boolean, maxScale: number, delay = 0, duration = 1.08) {
    const w = rippleWaves[nextRippleIdx % MAX_RIPPLE_WAVES]!;
    nextRippleIdx++;
    w.active = true;
    w.age = 0;
    w.delay = delay;
    w.duration = duration;
    w.maxScale = maxScale;
    w.glowMat.map = isGold ? goldWaveTex : lilacWaveTex;
    w.glowMat.needsUpdate = true;
    w.glowSprite.visible = false;
  }

  function writeBloomMatrix(index: number, b: SurfaceBloom, lvScale: number) {
    // Elastic unfurl pop curve
    const u = Math.min(1, b.age / 0.24);
    const pop = u < 1 ? 1 - Math.pow(1 - u, 3) + Math.sin(u * Math.PI) * 0.24 : 1;
    const d = b.dissolveProgress;
    const fade = Math.pow(Math.max(0, 1 - d), 1.35);
    const shimmer = 1 + b.shimmerAmp * Math.sin(b.shimmerPhase) * 0.22;
    const s = b.baseScale * pop * fade * shimmer * lvScale;
    const lift = d * 0.09;
    tempPos.set(
      b.pos.x + b.normal.x * lift,
      b.pos.y + b.normal.y * lift,
      b.pos.z + b.normal.z * lift,
    );
    tempScale.set(s, s, s * (0.75 + 0.25 * pop));
    tempMatrix.compose(tempPos, b.quat, tempScale);
    bloomCalyxMesh.setMatrixAt(index, tempMatrix);
    bloomCrownMesh.setMatrixAt(index, tempMatrix);
    bloomCenterMesh.setMatrixAt(index, tempMatrix);
  }

  /** Keep surface blooms gently outside the eye & mouth zone so the mascot's face always stays crystal clear. */
  function clampOutOfFaceZone(localPos: Vector3, localNormal: Vector3) {
    if (localPos.z <= 0.14) return;
    const dy = localPos.y - (PAD_Y - 0.04);
    const nx = localPos.x / 0.56;
    const ny = dy / 0.48;
    const d2 = nx * nx + ny * ny;
    if (d2 < 1.0) {
      const ang = d2 > 1e-5 ? Math.atan2(ny, nx) : -Math.PI * 0.25 + (Math.random() - 0.5) * 0.8;
      const clampedX = Math.max(-0.84, Math.min(0.84, Math.cos(ang) * 0.62));
      const clampedYRel = Math.max(-0.76, Math.min(0.76, Math.sin(ang) * 0.54 - 0.04));
      const clampedZ = superellipsoidZ(clampedX, clampedYRel);
      localPos.set(clampedX, PAD_Y + clampedYRel, clampedZ);
      localNormal.copy(superellipsoidNormal(clampedX, clampedYRel, clampedZ));
    }
  }

  function pickSurfaceBloomPoint(clientX?: number, clientY?: number): { pos: Vector3; normal: Vector3 } {
    if (clientX !== undefined && clientY !== undefined) {
      const cRect = host.canvas.getBoundingClientRect();
      if (cRect.width > 0 && cRect.height > 0) {
        pointerNdc.x = ((clientX - cRect.left) / cRect.width) * 2 - 1;
        pointerNdc.y = -((clientY - cRect.top) / cRect.height) * 2 + 1;
        host.scene.updateMatrixWorld(true);
        raycaster.setFromCamera(pointerNdc, host.camera);
        const hits = raycaster.intersectObject(host.padMesh, false);
        const hit = hits[0];
        if (hit) {
          const localPos = host.spinPivot.worldToLocal(hit.point.clone());
          const localNormal = hit.face
            ? hit.face.normal.clone().normalize()
            : superellipsoidNormal(localPos.x, localPos.y - PAD_Y, localPos.z);
          clampOutOfFaceZone(localPos, localNormal);
          return { pos: localPos, normal: localNormal };
        }
      }
    }
    // Fallback perimeter point (e.g. keyboard Space/Enter or click near the edge)
    const angle = Math.random() * Math.PI * 2;
    const rx = Math.cos(angle) * (0.64 + Math.random() * 0.16);
    const ry = Math.sin(angle) * (0.58 + Math.random() * 0.16);
    const rz = superellipsoidZ(rx, ry);
    return {
      pos: new Vector3(rx, PAD_Y + ry, rz),
      normal: superellipsoidNormal(rx, ry, rz),
    };
  }

  function plantSurfaceBloom(localPos: Vector3, localNormal: Vector3, isNirvana: boolean) {
    if (activeBlooms.length >= MAX_SURFACE_BLOOMS) {
      // Recycle the oldest bloom smoothly
      activeBlooms.shift();
      for (let i = 0; i < activeBlooms.length; i++) {
        const hex = BLOOM_PALETTE[activeBlooms[i]!.order % BLOOM_PALETTE.length]!;
        bloomCrownMesh.setColorAt(i, tempColor.setHex(hex));
      }
    }
    const seatPos = localPos.clone().addScaledVector(localNormal, 0.008);
    const alignQ = new Quaternion().setFromUnitVectors(Z_AXIS, localNormal);
    const rollQ = new Quaternion().setFromAxisAngle(Z_AXIS, Math.random() * Math.PI * 2);
    const quat = alignQ.multiply(rollQ);
    const order = nextBloomOrder++;
    const idx = activeBlooms.length;

    const bloom: SurfaceBloom = {
      pos: seatPos,
      normal: localNormal.clone(),
      quat,
      age: 0,
      dissolveProgress: 0,
      order,
      baseScale: (0.86 + Math.random() * 0.34) * (isNirvana ? 1.18 : 1.0),
      shimmerPhase: 0,
      shimmerAmp: 1.0,
    };
    activeBlooms.push(bloom);

    const hex = isNirvana ? 0xf5d68e : BLOOM_PALETTE[order % BLOOM_PALETTE.length]!;
    bloomCrownMesh.setColorAt(idx, tempColor.setHex(hex));
    if (bloomCrownMesh.instanceColor) bloomCrownMesh.instanceColor.needsUpdate = true;

    writeBloomMatrix(idx, bloom, Math.max(0.01, propsSpring.value));
    bloomCalyxMesh.count = activeBlooms.length;
    bloomCrownMesh.count = activeBlooms.length;
    bloomCenterMesh.count = activeBlooms.length;
    bloomCalyxMesh.visible = true;
    bloomCrownMesh.visible = true;
    bloomCenterMesh.visible = true;
    bloomCalyxMesh.instanceMatrix.needsUpdate = true;
    bloomCrownMesh.instanceMatrix.needsUpdate = true;
    bloomCenterMesh.instanceMatrix.needsUpdate = true;

    bloomIdleAfterLeave = 0;
    dissolveWaveMaxOrder = 0;
  }

  function detectHitTarget(clientX?: number, clientY?: number): LavenderHitTarget {
    if (clientX === undefined || clientY === undefined) return "body";
    const cRect = host.canvas.getBoundingClientRect();
    if (cRect.width <= 0 || cRect.height <= 0) return "body";
    pointerNdc.x = ((clientX - cRect.left) / cRect.width) * 2 - 1;
    pointerNdc.y = -((clientY - cRect.top) / cRect.height) * 2 + 1;
    host.scene.updateMatrixWorld(true);
    raycaster.setFromCamera(pointerNdc, host.camera);
    if (candleGroup.visible && raycaster.intersectObjects([cupMesh, waxMesh, flameOuter], false).length > 0) {
      return "candle";
    }
    if (mainButterfly.root.visible && raycaster.intersectObject(mainButterfly.root, true).length > 0) {
      return "butterfly";
    }
    if (bouquet.visible && raycaster.intersectObject(bouquet, true).length > 0) {
      return "bouquet";
    }
    return "body";
  }

  function strikeSingingBowl(now: number, clientX?: number, clientY?: number) {
    if (now - lastStrikeMs > RESONANCE_WINDOW_MS) {
      resonanceCombo = 1;
    } else {
      resonanceCombo = (resonanceCombo % RESONANCE_COMBO_MAX) + 1;
    }
    lastStrikeMs = now;

    const isNirvana = resonanceCombo >= RESONANCE_COMBO_MAX;
    const hitTarget = detectHitTarget(clientX, clientY);
    if (isNirvana) {
      sound.playNirvanaChord(hitTarget);
    } else {
      sound.playBowlStrike(resonanceCombo, hitTarget);
    }
    const tierFrac = resonanceCombo / RESONANCE_COMBO_MAX;
    resonanceSpring.target = Math.max(resonanceSpring.target, tierFrac);
    chimePulseSpring.value = Math.min(1.4, chimePulseSpring.value + (isNirvana ? 1.2 : 0.72));
    bouquetSpring.velocity += isNirvana ? 11.5 : 6.2;
    candleBobSpring.velocity += isNirvana ? 7.5 : 4.2;

    // Tactile singing-bowl chime motion on the crystal body
    host.hopSpring.velocity = isNirvana ? 4.4 : 2.9;
    host.squashSpring.value = isNirvana ? 0.87 : 0.91;
    host.squashSpring.velocity = isNirvana ? 5.6 : 4.2;
    host.spinVel.y += (resonanceCombo % 2 === 1 ? 1 : -1) * (isNirvana ? 6.8 : 3.6);
    host.spinVel.x += isNirvana ? -1.1 : -0.55;

    // Plant a miniature 3D lavender blossom right where the visitor clicked
    const hit = pickSurfaceBloomPoint(clientX, clientY);
    plantSurfaceBloom(hit.pos, hit.normal, isNirvana);
    if (isNirvana) {
      // Bonus golden-lilac companion blooms on Nirvana crescendo
      for (let k = 0; k < 2; k++) {
        const extra = pickSurfaceBloomPoint();
        plantSurfaceBloom(extra.pos, extra.normal, true);
      }
    }

    // Ripple every existing bloom in a harmonic shimmer wave
    for (let i = 0; i < activeBlooms.length; i++) {
      const b = activeBlooms[i]!;
      b.shimmerAmp = Math.min(1.5, b.shimmerAmp + (isNirvana ? 1.15 : 0.65));
      b.shimmerPhase = -i * 0.25;
      b.dissolveProgress = 0;
    }

    // Convert impact point to world space for aroma sparkle burst
    host.scene.updateMatrixWorld(true);
    tempPos.copy(hit.pos).applyMatrix4(host.spinPivot.matrixWorld);
    spawnBloomBurst(tempPos.x, tempPos.y, tempPos.z, isNirvana ? 12 : 6, isNirvana ? 1.25 : 0.85);

    // Launch expanding singing-bowl glow waves
    if (isNirvana) {
      nirvanaRemaining = 4.6;
      twinTimer = 4.6;
      twinOrbitPhase = bflyOrbitPhase + Math.PI;
      bflyFlightTimer = Math.max(bflyFlightTimer, 5.2);
      launchRipple(false, 2.05, 0, 1.25);
      launchRipple(true, 2.25, 0.14, 1.32);
      launchRipple(false, 2.4, 0.28, 1.38);
      host.setExpression("happy", 2200);
      host.resetClickCount();
    } else {
      bflyFlightTimer = Math.max(bflyFlightTimer, 3.2);
      launchRipple(resonanceCombo % 2 === 0, 1.68 + tierFrac * 0.34, 0, 1.05);
      host.setExpression(resonanceCombo % 2 === 1 ? "happy" : "wink", 1400);
    }
  }

  function updateButterflyRig(rig: ButterflyRig, flapAngle: number, scale: number) {
    rig.leftFore.rotation.y = -flapAngle;
    rig.rightFore.rotation.y = flapAngle;
    rig.leftHind.rotation.y = -flapAngle * 0.88;
    rig.rightHind.rotation.y = flapAngle * 0.88;
    rig.root.scale.setScalar(scale);
  }

  function updatePerchWorldPos() {
    bouquet.updateWorldMatrix(true, false);
    perchWorldPos.copy(perchLocalOffset).applyMatrix4(bouquet.matrixWorld);
    bouquet.getWorldQuaternion(bouquetWorldQuat);
  }

  // Place perched butterfly cleanly on initial build
  if (showInitialExterior) {
    updatePerchWorldPos();
    bflyPos.copy(perchWorldPos);
    mainButterfly.root.position.copy(perchWorldPos);
  }

  function resetLavenderExteriorState() {
    resonanceCombo = 0;
    nirvanaRemaining = 0;
    twinTimer = 0;
    bflyFlightTimer = 0;
    bflyFlightBlend = 0;
    resonanceSpring.target = 0;
    activeBlooms.length = 0;
    bloomCalyxMesh.count = 0;
    bloomCrownMesh.count = 0;
    bloomCenterMesh.count = 0;
    bloomCalyxMesh.visible = false;
    bloomCrownMesh.visible = false;
    bloomCenterMesh.visible = false;
    twinButterfly.root.visible = false;
    for (const w of rippleWaves) {
      w.active = false;
      w.glowSprite.visible = false;
    }
    for (const s of sparkStates) s.active = false;
    for (const m of sparkMeshes) m.visible = false;
  }

  return {
    id: SPEC.id,
    setActive(nextActive, immediate) {
      active = nextActive;
      sound.setActive(nextActive);
      propsSpring.target = nextActive ? 1 : 0;
      if (immediate) {
        propsSpring.value = propsSpring.target;
        propsSpring.velocity = 0;
        bouquetSpring.value = 0;
        bouquetSpring.velocity = 0;
        resonanceSpring.value = 0;
        resonanceSpring.velocity = 0;
        resonanceSpring.target = 0;
        chimePulseSpring.value = 0;
        chimePulseSpring.velocity = 0;
        candleBobSpring.value = 0;
        candleBobSpring.velocity = 0;
        const show = propsSpring.value > 0.02;
        const showExt = show && !isCompact && lastSurroundings > 0.001;
        bouquet.visible = show;
        blushGroup.visible = show;
        candleGroup.visible = showExt;
        incenseGroup.visible = showExt;
        haloGroup.visible = showExt;
        ripplesGroup.visible = showExt;
        mainButterfly.root.visible = showExt;
        ambientGroup.visible = showExt;
        sparksGroup.visible = showExt;
        if (!nextActive || !showExt) {
          resetLavenderExteriorState();
        }
      }
      if (!nextActive) {
        resonanceSpring.target = 0;
      }
    },
    onCompactChange(compact) {
      isCompact = compact;
    },
    onActivateSpin() {
      bouquetSpring.velocity = 9.5;
      if (!isCompact) {
        candleBobSpring.velocity = 6.2;
        chimePulseSpring.value = 0.85;
        bflyFlightTimer = 2.6;
        launchRipple(false, 1.85, 0, 1.15);
        launchRipple(true, 2.05, 0.16, 1.2);
        spawnBloomBurst(-0.6, 0.85, 0.3, 8, 0.9);
      }
    },
    onNudge() {
      bouquetSpring.velocity += 5.5;
      if (!isCompact) {
        chimePulseSpring.value = Math.min(1.1, chimePulseSpring.value + 0.55);
        launchRipple(true, 1.75, 0, 1.0);
      }
    },
    hitTestInteractive(clientX, clientY) {
      if (isCompact || !active || !candleGroup.visible) return false;
      const cRect = host.canvas.getBoundingClientRect();
      if (cRect.width <= 0 || cRect.height <= 0) return false;
      pointerNdc.x = ((clientX - cRect.left) / cRect.width) * 2 - 1;
      pointerNdc.y = -((clientY - cRect.top) / cRect.height) * 2 + 1;
      host.scene.updateMatrixWorld(true);
      raycaster.setFromCamera(pointerNdc, host.camera);
      if (raycaster.intersectObjects([cupMesh, waxMesh, flameOuter], false).length > 0) return true;
      if (mainButterfly.root.visible && raycaster.intersectObject(mainButterfly.root, true).length > 0) return true;
      return false;
    },
    onClick(_clickCount, now, clientX, clientY) {
      if (isCompact) return false;
      strikeSingingBowl(now, clientX, clientY);
      return true;
    },
    onPointerEnter() {
      bouquetSpring.velocity += 3.6;
      if (isCompact) return;
      candleBobSpring.velocity += 2.2;
      bloomIdleAfterLeave = 0;
      dissolveWaveMaxOrder = 0;
      for (const b of activeBlooms) {
        b.dissolveProgress = 0;
      }
      sound.playHover(performance.now());
    },
    onPointerLeave() {
      swirlEnergy *= 0.4;
    },
    onDrag(mx, my) {
      bouquetSpring.velocity += mx * 0.065;
      if (isCompact) return;
      candleBobSpring.velocity += my * 0.04;
      flameWindX = Math.max(-0.55, Math.min(0.55, flameWindX - mx * 0.022));
      flameWindZ = Math.max(-0.4, Math.min(0.4, flameWindZ + my * 0.015));
      const mag = Math.hypot(mx, my);
      swirlEnergy = Math.min(3.0, swirlEnergy + mag * 0.024);
      if (mag > 4) {
        sound.playRimRub(mag, resonanceSpring.value, performance.now());
      }

      if (mag > 9) {
        bflyFlightTimer = Math.max(bflyFlightTimer, 2.8);
        if (Math.random() < 0.38) {
          updatePerchWorldPos();
          spawnSpark(
            perchWorldPos.x + (Math.random() - 0.5) * 0.25,
            perchWorldPos.y + (Math.random() - 0.5) * 0.2,
            perchWorldPos.z + 0.08,
            mx * 0.04 + (Math.random() - 0.5) * 0.7,
            0.35 + Math.random() * 0.55,
            (Math.random() - 0.5) * 0.5,
            0.78 + Math.random() * 0.4,
            0.75,
          );
        }
      }
    },
    onVisibilityChange(visible) {
      sound.setViewportVisible(visible);
    },
    onFrame(frame) {
      const { now, t, dt, rawDt, lookX, lookY, isHovered, isDragging, smileWeight, squintWeight, compact, surroundings } = frame;
      isCompact = compact;
      lastSurroundings = surroundings;

      const lvScale = Math.max(0, stepSpring(propsSpring, 185, 14, dt));
      const bqBounce = stepSpring(bouquetSpring, 115, 7.8, dt);
      const chimePulse = Math.max(0, stepSpring(chimePulseSpring, 68, 5.2, dt));
      const candleBob = stepSpring(candleBobSpring, 95, 7.2, dt);

      const show = lvScale > 0.015;
      const showExt = show && surroundings > 0.001;
      const extScale = lvScale * surroundings;

      // Slowly relax resonance toward calm when visitor stops striking
      if (showExt && nirvanaRemaining > 0) {
        nirvanaRemaining = Math.max(0, nirvanaRemaining - dt);
        resonanceSpring.target = 1.0;
      } else if (now - lastStrikeMs > RESONANCE_WINDOW_MS || !showExt) {
        resonanceSpring.target = Math.max(0, resonanceSpring.target - dt * 0.16);
      }
      const resonance = showExt ? Math.max(0, Math.min(1, stepSpring(resonanceSpring, 52, 7.5, dt))) : 0;

      flameWindX *= Math.exp(-5.0 * dt);
      flameWindZ *= Math.exp(-5.0 * dt);
      swirlEnergy *= Math.exp(-2.8 * dt);

      bouquet.visible = show;
      blushGroup.visible = show;
      candleGroup.visible = showExt;
      incenseGroup.visible = showExt;
      haloGroup.visible = showExt;
      ripplesGroup.visible = showExt;
      mainButterfly.root.visible = showExt;
      ambientGroup.visible = showExt;
      sparksGroup.visible = showExt;

      if (!show) {
        resetLavenderExteriorState();
        return;
      }

      if (!showExt) {
        resetLavenderExteriorState();
      }

      // 1. Bouquet gentle Provence breeze + chime tremble
      bouquet.scale.set(
        lvScale * (1 + bqBounce * 0.025),
        lvScale * (1 - bqBounce * 0.02),
        lvScale,
      );
      bouquet.rotation.set(
        bouquetBaseRotX - bqBounce * 0.032 + Math.cos(t * 1.35) * 0.028,
        bouquetBaseRotY + Math.sin(t * 1.15) * 0.035,
        bouquetBaseRotZ + bqBounce * 0.068 + Math.sin(t * 1.65) * 0.042,
      );

      // 2. Serene pastel cheek blush (wakes on smile, happy squint, hover, or harmonic resonance)
      const blushStrength = Math.min(
        1,
        Math.max(smileWeight * 0.55, squintWeight * 0.85, resonance * 0.78, isHovered ? 0.34 : 0),
      );
      blushMat.opacity = blushStrength * 0.65 * lvScale;

      // 5. Core harmonic breathing glow (only while Lavender is the active theme)
      if (active) {
        const breathe = 0.5 + 0.5 * Math.sin(t * (1.85 + resonance * 1.4));
        const glowAmt = Math.min(1, resonance * 0.85 + (showExt ? chimePulse * 0.45 : 0));
        host.coreMaterial.color.copy(baseCoreColor).lerp(nirvanaCoreColor, glowAmt * 0.7);
        host.coreMaterial.emissive.copy(baseCoreEmissive).lerp(nirvanaCoreEmissive, glowAmt * 0.82);
        host.coreMaterial.emissiveIntensity =
          SPEC.coreEmissiveIntensity * (1 + 0.14 * breathe + resonance * 1.35 + (showExt ? chimePulse * 0.85 : 0));
        host.eerieLight.intensity = 0.75 + 0.28 * breathe + resonance * 2.1 + (showExt ? chimePulse * 1.4 : 0);
        host.eerieLight.color.copy(baseLightColor).lerp(goldLightColor, Math.min(1, resonance * 0.72 + (showExt ? chimePulse * 0.42 : 0)));
      }

      if (!showExt) {
        return;
      }

      // 3. Levitating Brass Aroma Candle + Living Flame + Curling Incense Wisps
      const floatY = Math.sin(t * 1.75 + 0.6) * 0.068 + candleBob * 0.032;
      const swayX = Math.cos(t * 1.1) * 0.028 - lookX * 0.055;
      candleGroup.position.set(
        candleBasePos.x + swayX,
        candleBasePos.y + floatY,
        candleBasePos.z + lookY * 0.035,
      );
      candleGroup.rotation.set(
        0.08 + Math.sin(t * 1.3) * 0.04 + lookY * 0.08,
        -0.28 + Math.cos(t * 0.95) * 0.08 - lookX * 0.14,
        -0.06 + Math.sin(t * 1.55) * 0.035 - candleBob * 0.03,
      );
      candleGroup.scale.setScalar(extScale * 0.92);

      // Multi-frequency organic candle flame flicker + cursor/drag wind bend
      const flickerA = Math.sin(t * 13.5) * 0.045 + Math.sin(t * 21.7 + 1.1) * 0.028;
      const flickerB = Math.cos(t * 16.2 + 0.4) * 0.038;
      const flameBoost = 1 + resonance * 0.28 + chimePulse * 0.22 + (isHovered ? 0.08 : 0);
      flamePivot.scale.set(
        (0.96 + flickerB * 0.9) * (1 + resonance * 0.1),
        (1.0 + flickerA * 1.2) * flameBoost,
        (0.96 - flickerB * 0.8) * (1 + resonance * 0.1),
      );
      flamePivot.rotation.set(
        flameWindZ + lookY * 0.14 + flickerB * 1.4,
        0,
        flameWindX - lookX * 0.22 + flickerA * 1.6,
      );
      candleHaloMat.opacity = Math.min(0.92, (0.58 + resonance * 0.24 + chimePulse * 0.16 + flickerA) * extScale);
      candleHalo.scale.setScalar((0.64 + resonance * 0.26 + chimePulse * 0.18 + flickerA * 0.5) * extScale);

      // Curling silk aroma incense wisps rising above the candle flame
      candleGroup.updateWorldMatrix(true, false);
      candleFlameWorld.set(0, 0.46, 0).applyMatrix4(candleGroup.matrixWorld);
      for (let i = 0; i < incensePuffs.length; i++) {
        const p = incensePuffs[i]!;
        p.age += dt * (1 + resonance * 0.35 + swirlEnergy * 0.32);
        if (p.age >= p.life) {
          p.age -= p.life;
          p.spinOffset = flameWindX * 0.4;
        }
        const u = p.age / p.life;
        const riseY = u * 0.96;
        const curlAngle = u * Math.PI * 2.4 + t * 1.4 + p.phase;
        const swirlRad = (p.swayAmp + swirlEnergy * 0.065) * Math.pow(u, 0.78);
        const driftX = (flameWindX * 0.45 - lookX * 0.12 + p.spinOffset) * u;
        p.mesh.position.set(
          candleFlameWorld.x + Math.sin(curlAngle) * swirlRad + driftX,
          candleFlameWorld.y + riseY,
          candleFlameWorld.z + Math.cos(curlAngle) * swirlRad * 0.65,
        );
        const env = Math.sin(u * Math.PI);
        const wispScale = (p.baseScale * (0.45 + u * 1.75)) * extScale;
        p.mesh.scale.setScalar(wispScale);
        p.mat.opacity = env * (0.36 + resonance * 0.22 + (isHovered ? 0.08 : 0)) * extScale;
        p.mesh.visible = p.mat.opacity > 0.015;
      }

      // 4. Singing-Bowl Ambient Resonance Glow & Expanding Harmonic Aura Pulses
      haloGroup.position.set(0, PAD_Y + Math.sin(t * SPEC.floatSpeed) * SPEC.floatAmp * 0.4, -0.56);
      const auraOpacity = Math.min(0.82, (0.16 + resonance * 0.54 + chimePulse * 0.32) * extScale);
      auraSprite.visible = auraOpacity > 0.02;
      auraSpriteMat.opacity = auraOpacity;
      auraSprite.scale.setScalar((2.35 + resonance * 0.72 + chimePulse * 0.38 + Math.sin(t * 2.2) * 0.08) * extScale);

      // Step expanding soft singing-bowl glow pulses
      for (let i = 0; i < rippleWaves.length; i++) {
        const w = rippleWaves[i]!;
        if (!w.active) continue;
        if (w.delay > 0) {
          w.delay -= dt;
          continue;
        }
        w.age += dt;
        if (w.age >= w.duration) {
          w.active = false;
          w.glowSprite.visible = false;
          continue;
        }
        const u = w.age / w.duration;
        const ease = 1 - Math.pow(1 - u, 2.6);
        const s = (0.76 + ease * (w.maxScale - 0.76)) * extScale;
        const alpha = Math.pow(1 - u, 1.45) * Math.min(1, u * 9.0) * extScale;
        w.glowSprite.visible = alpha > 0.015;
        w.glowSprite.position.set(0, PAD_Y, -0.44);
        w.glowSprite.scale.setScalar(s * 2.32);
        w.glowMat.opacity = alpha * 0.78;
      }

      // 6. Living Provence Butterflies (perched on bouquet → soaring figure-8 flight → twin Nirvana duet!)
      updatePerchWorldPos();
      if (bflyFlightTimer > 0) {
        bflyFlightTimer = Math.max(0, bflyFlightTimer - dt);
      }
      const wantsFlight = bflyFlightTimer > 0 || nirvanaRemaining > 0;
      const targetBlend = wantsFlight ? 1 : isHovered ? 0.16 : 0;
      bflyFlightBlend += (targetBlend - bflyFlightBlend) * (1 - Math.exp(-3.6 * dt));

      bflyOrbitPhase += dt * (1.35 + resonance * 0.75 + swirlEnergy * 0.65);
      // Figure-8 orbital path that sweeps cleanly around the mascot without blocking the eyes
      const ox = Math.sin(bflyOrbitPhase) * 1.38;
      const oy = 0.28 + Math.sin(bflyOrbitPhase * 2.0) * 0.52 + Math.cos(bflyOrbitPhase * 0.7) * 0.18;
      const oz = 0.22 + Math.cos(bflyOrbitPhase) * 0.42;
      // Gently steer outward when passing across the front face plane
      const frontPush = oz > 0.15 && Math.abs(ox) < 0.75 && oy < 0.55 ? (0.75 - Math.abs(ox)) * 0.65 : 0;
      bflyTargetPos.set(ox, oy + frontPush, oz);

      bflyPrevPos.copy(bflyPos);
      bflyPos.copy(perchWorldPos).lerp(bflyTargetPos, bflyFlightBlend);
      // Slight gentle hover lift while resting and hovered
      if (bflyFlightBlend < 0.25) {
        bflyPos.y += Math.sin(t * 2.4) * 0.014 * bflyFlightBlend * 4;
      }
      mainButterfly.root.position.copy(bflyPos);

      if (bflyFlightBlend > 0.22) {
        bflyMoveDir.subVectors(bflyPos, bflyPrevPos);
        const yaw = Math.atan2(bflyMoveDir.x, Math.max(0.0001, Math.abs(bflyMoveDir.z) + 0.01)) * 0.65;
        mainButterfly.root.rotation.set(
          0.32 + Math.sin(bflyOrbitPhase * 2) * 0.18,
          yaw + Math.sin(bflyOrbitPhase) * 0.35,
          -bflyMoveDir.x * 5.2,
        );
      } else {
        mainButterfly.root.quaternion.copy(bouquetWorldQuat);
        mainButterfly.root.rotateX(0.45);
        mainButterfly.root.rotateY(0.28);
        mainButterfly.root.rotateZ(-0.22);
      }

      const flapSpeed = bflyFlightBlend > 0.2 ? 14.5 + resonance * 4.0 : isHovered ? 6.5 : 2.1;
      bflyWingPhase += dt * flapSpeed;
      const flapAngle =
        bflyFlightBlend > 0.2
          ? 0.22 + Math.sin(bflyWingPhase) * 0.72
          : 0.34 + (0.5 + 0.5 * Math.sin(bflyWingPhase)) * (isHovered ? 0.58 : 0.42);
      updateButterflyRig(mainButterfly, flapAngle, 1.15 * extScale);

      // Nirvana Twin Butterfly (mirrored champagne-gold duet!)
      if (twinTimer > 0) {
        twinTimer = Math.max(0, twinTimer - dt);
        twinOrbitPhase -= dt * (1.55 + resonance * 0.5);
        const fadeIn = Math.min(1, (4.6 - twinTimer) / 0.45);
        const fadeOut = Math.min(1, twinTimer / 0.65);
        const twinScale = 1.04 * fadeIn * fadeOut * extScale;
        if (twinScale > 0.02) {
          const tx = Math.sin(twinOrbitPhase) * 1.44;
          const ty = 0.22 + Math.cos(twinOrbitPhase * 2.0) * 0.56;
          const tz = 0.18 + Math.cos(twinOrbitPhase) * 0.45;
          twinButterfly.root.visible = true;
          twinButterfly.root.position.set(tx, ty, tz);
          twinButterfly.root.rotation.set(
            0.28 + Math.cos(twinOrbitPhase * 2) * 0.18,
            Math.cos(twinOrbitPhase) * 0.55,
            Math.cos(twinOrbitPhase) * 0.28,
          );
          const twinFlap = 0.2 + Math.sin(bflyWingPhase * 1.08 + 1.2) * 0.74;
          updateButterflyRig(twinButterfly, twinFlap, twinScale);
        } else {
          twinButterfly.root.visible = false;
        }
      } else {
        twinButterfly.root.visible = false;
      }

      // 7. Surface-Bloomed 3D Lavender Florets (pop, harmonic shimmer, and calm idle dissolve)
      if (activeBlooms.length > 0) {
        if (!isHovered && !isDragging) {
          bloomIdleAfterLeave += rawDt;
        } else {
          bloomIdleAfterLeave = 0;
          dissolveWaveMaxOrder = 0;
        }
        const dissolving = bloomIdleAfterLeave >= BLOOM_DISSOLVE_DELAY_S;
        if (dissolving && dissolveWaveMaxOrder === 0) {
          for (const b of activeBlooms) {
            if (b.order > dissolveWaveMaxOrder) dissolveWaveMaxOrder = b.order;
          }
          dissolveWaveMaxOrder = Math.max(1, dissolveWaveMaxOrder);
        }

        let removed = false;
        for (let i = activeBlooms.length - 1; i >= 0; i--) {
          const b = activeBlooms[i]!;
          b.age += dt;
          if (b.shimmerAmp > 0.01) {
            b.shimmerPhase += dt * 11.5;
            b.shimmerAmp *= Math.exp(-3.4 * dt);
          }
          if (dissolving) {
            const elapsed = bloomIdleAfterLeave - BLOOM_DISSOLVE_DELAY_S;
            const stagger = (b.order / dissolveWaveMaxOrder) * 0.65;
            const localT = Math.max(0, elapsed - stagger);
            b.dissolveProgress = Math.min(1, localT / BLOOM_DISSOLVE_DURATION_S);
            if (b.dissolveProgress >= BLOOM_DISSOLVE_CUTOFF) {
              // Release a tiny rising golden aroma mote when a bloom dissolves
              if (Math.random() < 0.45) {
                host.spinPivot.updateWorldMatrix(true, false);
                tempPos.copy(b.pos).applyMatrix4(host.spinPivot.matrixWorld);
                spawnSpark(
                  tempPos.x,
                  tempPos.y,
                  tempPos.z,
                  (Math.random() - 0.5) * 0.25,
                  0.45 + Math.random() * 0.35,
                  (Math.random() - 0.5) * 0.2,
                  0.62,
                  0.85,
                );
              }
              activeBlooms.splice(i, 1);
              removed = true;
            }
          }
        }

        if (removed) {
          for (let i = 0; i < activeBlooms.length; i++) {
            const hex = BLOOM_PALETTE[activeBlooms[i]!.order % BLOOM_PALETTE.length]!;
            bloomCrownMesh.setColorAt(i, tempColor.setHex(hex));
          }
          if (bloomCrownMesh.instanceColor) bloomCrownMesh.instanceColor.needsUpdate = true;
        }

        for (let i = 0; i < activeBlooms.length; i++) {
          writeBloomMatrix(i, activeBlooms[i]!, extScale);
        }
        bloomCalyxMesh.count = activeBlooms.length;
        bloomCrownMesh.count = activeBlooms.length;
        bloomCenterMesh.count = activeBlooms.length;
        bloomCalyxMesh.visible = activeBlooms.length > 0;
        bloomCrownMesh.visible = activeBlooms.length > 0;
        bloomCenterMesh.visible = activeBlooms.length > 0;
        if (activeBlooms.length > 0) {
          bloomCalyxMesh.instanceMatrix.needsUpdate = true;
          bloomCrownMesh.instanceMatrix.needsUpdate = true;
          bloomCenterMesh.instanceMatrix.needsUpdate = true;
        } else {
          bloomIdleAfterLeave = 0;
          dissolveWaveMaxOrder = 0;
        }
      } else {
        bloomCalyxMesh.visible = false;
        bloomCrownMesh.visible = false;
        bloomCenterMesh.visible = false;
      }

      // 8. Ambient floating Provence petals & golden aroma motes
      for (let i = 0; i < AMBIENT_LANES.length; i++) {
        const lane = AMBIENT_LANES[i]!;
        const m = ambientMeshes[i]!;
        const [cx, cy, cz, rx, ry, sx, sy, phase, baseScale, isGold] = lane;
        const speedBoost = 1 + resonance * 0.35 + swirlEnergy * 0.25;
        const x = cx + Math.sin(t * sx * speedBoost + phase) * rx;
        const y = cy + Math.cos(t * sy * speedBoost + phase * 1.3) * ry;
        const z = cz + Math.sin(t * 0.7 + phase) * 0.08;
        m.position.set(x, y, z);
        if (isGold) {
          const twinkle = 0.72 + 0.32 * Math.sin(t * 3.4 + phase * 2.1);
          m.scale.setScalar(baseScale * twinkle * extScale);
        } else {
          m.rotation.set(t * 0.8 + phase, t * 0.65, Math.sin(t * 1.1 + phase) * 0.6);
          m.scale.setScalar(baseScale * extScale);
        }
      }

      // 9. Burst aroma sparks
      for (let i = 0; i < sparkStates.length; i++) {
        const s = sparkStates[i]!;
        const m = sparkMeshes[i]!;
        if (!s.active) continue;
        s.age += dt;
        if (s.age >= s.life) {
          s.active = false;
          m.visible = false;
          continue;
        }
        const u = s.age / s.life;
        s.vx *= Math.exp(-2.2 * dt);
        s.vy = s.vy * Math.exp(-1.4 * dt) + 0.18 * dt;
        s.x += (s.vx + Math.sin(t * 4.5 + s.seed) * 0.16) * dt;
        s.y += s.vy * dt;
        s.z += s.vz * dt;
        const twinkle = 0.75 + 0.25 * Math.sin(t * 16 + s.seed);
        m.position.set(s.x, s.y, s.z);
        m.scale.setScalar(s.baseScale * Math.sin(u * Math.PI) * twinkle * extScale);
      }
    },
    snapToRest(_now: number, _activeExpression: Expression, surroundingsArg?: number) {
      const surr = surroundingsArg ?? (isCompact ? 0 : 1);
      lastSurroundings = surr;
      const lvScale = propsSpring.target;
      propsSpring.value = lvScale;
      propsSpring.velocity = 0;
      const show = lvScale > 0.015;
      const showExt = show && surr > 0.001;
      const extScale = lvScale * surr;
      bouquet.visible = show;
      blushGroup.visible = show;
      candleGroup.visible = showExt;
      incenseGroup.visible = false;
      haloGroup.visible = showExt;
      ripplesGroup.visible = false;
      mainButterfly.root.visible = showExt;
      twinButterfly.root.visible = false;
      ambientGroup.visible = showExt;
      sparksGroup.visible = false;

      if (!showExt) {
        resetLavenderExteriorState();
      }

      if (!show) {
        return;
      }

      bouquet.scale.setScalar(lvScale);
      bouquet.rotation.set(bouquetBaseRotX, bouquetBaseRotY, bouquetBaseRotZ);
      blushMat.opacity = 0.22 * lvScale;

      if (showExt) {
        candleGroup.position.copy(candleBasePos);
        candleGroup.rotation.set(0.08, -0.28, -0.06);
        candleGroup.scale.setScalar(extScale * 0.92);
        flamePivot.scale.setScalar(1);
        flamePivot.rotation.set(0, 0, 0);
        candleHaloMat.opacity = 0.62 * extScale;
        candleHalo.scale.setScalar(0.66 * extScale);

        haloGroup.position.set(0, PAD_Y, -0.56);
        auraSprite.visible = true;
        auraSpriteMat.opacity = 0.22 * extScale;
        auraSprite.scale.setScalar(2.4 * extScale);

        updatePerchWorldPos();
        mainButterfly.root.position.copy(perchWorldPos);
        mainButterfly.root.quaternion.copy(bouquetWorldQuat);
        mainButterfly.root.rotateX(0.45);
        mainButterfly.root.rotateY(0.28);
        mainButterfly.root.rotateZ(-0.22);
        updateButterflyRig(mainButterfly, 0.56, 1.15 * extScale);

        for (let i = 0; i < AMBIENT_LANES.length; i++) {
          const lane = AMBIENT_LANES[i]!;
          const m = ambientMeshes[i]!;
          m.position.set(lane[0], lane[1], lane[2]);
          m.scale.setScalar(lane[8] * extScale);
        }
      }

      if (active) {
        host.coreMaterial.color.copy(baseCoreColor);
        host.coreMaterial.emissive.copy(baseCoreEmissive);
        host.coreMaterial.emissiveIntensity = SPEC.coreEmissiveIntensity;
        host.eerieLight.color.copy(baseLightColor);
        host.eerieLight.intensity = 0.95;
      }
    },
    dispose() {
      sound.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}

export const lavenderTheme: MascotThemeDefinition = {
  spec: SPEC,
  createPlugin: createLavenderPlugin,
};
