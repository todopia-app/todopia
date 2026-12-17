import {
  CatmullRomCurve3,
  Color,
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
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from "three";
import {
  createSmoothSquircleGeometry,
  PAD_RX,
  PAD_RY,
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
import { createMintMascotSound } from "./mint-sound";

// Mint (`mint.css`): chilled pale glacier-spearmint glass, deep cool pine-mint depth,
// frosted crystalline rings, fresh dew-kissed mint sprig & fizzy poppable iridescent bubbles.
const MINT_PANELS: EnvPanelSpec[] = [
  { pos: [-5.2, 6.4, 5.8], scale: [8.4, 2.8, 0.2], color: 0xffffff, intensity: 5.5 },
  { pos: [7.6, 2.0, 4.0], scale: [2.6, 8.0, 0.2], color: 0xd9fff5, intensity: 4.9 },
  { pos: [-8.5, -2.0, 3.2], scale: [3.6, 7.0, 0.2], color: 0x6af0cf, intensity: 4.1 },
  { pos: [4.2, 8.4, -1.5], scale: [6.8, 2.8, 0.2], color: 0xd6f6ff, intensity: 4.7 },
  { pos: [0.2, -8.2, 4.5], scale: [9.0, 2.8, 0.2], color: 0x4de0b8, intensity: 3.4 },
  { pos: [-1.5, 3.8, -8.6], scale: [8.8, 3.6, 0.2], color: 0xf2fffb, intensity: 4.8 },
  { pos: [7.2, -5.0, -3.2], scale: [4.4, 3.0, 0.2], color: 0xb2f5e6, intensity: 3.3 },
];

const SPEC: MascotThemeSpec = {
  id: "mint",
  glassColor: 0xbaf5e4,
  attenuationColor: 0x167a64,
  attenuationDistance: 1.02,
  ringColor: 0xd8fff5,
  ringAttenuationColor: 0x2c9e84,
  coreColor: 0x3ec4a6,
  coreEmissive: 0x1c7a66,
  coreEmissiveIntensity: 0.52,
  envDomeColor: 0x0b241e,
  envMapIntensity: 2.35,
  ringEnvMapIntensity: 2.4,
  ambientColor: 0xe8fff8,
  ambientIntensity: 0.5,
  keyIntensity: 2.45,
  rimColor: 0x9cf7e0,
  rimIntensity: 3.1,
  bounceColor: 0x52e5c2,
  bounceIntensity: 2.7,
  sparkleColor: 0xd9fbff,
  sparkleIntensity: 2.6,
  iridescenceThickness: [190, 560],
  envPanels: MINT_PANELS,
  floatSpeed: 2.05,
  floatAmp: 0.07,
  customCoreGlow: true,
};

const MAX_BUBBLES = 28;
const AMBIENT_BUBBLE_TARGET = 6;
const MAX_POP_RINGS = 18;
const MAX_DEW_DROPS = 96;
const MAX_LEAVES = 24;
const INTERNAL_PEARL_COUNT = 26;

// Resting bubble positions used both for initial gentle population and reduced-motion snapToRest
// (kept cleanly in the clickable halo around the crystal pad, clear of the face).
const RESTING_BUBBLES: ReadonlyArray<readonly [number, number, number, number]> = [
  [-1.24, 0.42, 0.42, 0.165],
  [1.26, 0.26, 0.38, 0.155],
  [-1.16, -0.58, 0.46, 0.14],
  [1.18, -0.52, 0.44, 0.175],
  [0.24, 1.24, 0.34, 0.13],
  [-0.58, -1.16, 0.4, 0.125],
];

interface BubbleState {
  active: boolean;
  group: Group;
  shell: Mesh;
  shellMat: MeshPhysicalMaterial;
  pos: Vector3;
  vel: Vector3;
  radius: number;
  age: number;
  life: number;
  wobbleAmp: number;
  wobblePhase: number;
  wobbleFreq: number;
  hoverAmount: number;
  chainPopAt: number; // performance.now() timestamp when queued by a neighbor pop, or 0
  seed: number;
}

interface PopRingState {
  active: boolean;
  mesh: Mesh;
  mat: MeshBasicMaterial;
  age: number;
  life: number;
  baseRadius: number;
}

interface DewDropState {
  active: boolean;
  pos: Vector3;
  vel: Vector3;
  age: number;
  life: number;
  baseScale: number;
}

interface MintLeafParticle {
  active: boolean;
  mesh: Mesh;
  pos: Vector3;
  vel: Vector3;
  rot: Vector3;
  rotVel: Vector3;
  age: number;
  life: number;
  baseScale: number;
  seed: number;
}

interface InternalPearl {
  angle: number;
  y: number;
  speed: number;
  radiusNorm: number;
  baseScale: number;
  phase: number;
}

/** Build a smooth, crisp botanical spearmint leaf oriented along +Y from stem base `(0, 0, 0)`. */
function createMintLeafGeometry(length = 0.46, width = 0.175, depth = 0.018): ExtrudeGeometry {
  const s = new Shape();
  s.moveTo(0, 0);
  // Smooth organic spearmint leaf with subtle botanical scallops rising to a pointed tip
  s.bezierCurveTo(-width * 0.6, length * 0.12, -width * 0.96, length * 0.28, -width * 0.88, length * 0.44);
  s.bezierCurveTo(-width * 0.94, length * 0.56, -width * 0.72, length * 0.74, -width * 0.36, length * 0.88);
  s.quadraticCurveTo(-width * 0.18, length * 0.95, 0, length);
  // Symmetric right edge returning cleanly to stem
  s.quadraticCurveTo(width * 0.18, length * 0.95, width * 0.36, length * 0.88);
  s.bezierCurveTo(width * 0.72, length * 0.74, width * 0.94, length * 0.56, width * 0.88, length * 0.44);
  s.bezierCurveTo(width * 0.96, length * 0.28, width * 0.6, length * 0.12, 0, 0);

  const geo = new ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: depth * 0.72,
    bevelSize: depth * 0.58,
    bevelSegments: 4,
    curveSegments: 16,
  });
  geo.translate(0, 0, -depth * 0.5);
  return geo;
}

/** Build a glossy teardrop dew drop (echoing Mint's dew-drop cursor in `mint.css`). */
function createDewdropGeometry(scale = 1): LatheGeometry {
  const pts = [
    new Vector2(0.001, 0.0),
    new Vector2(0.034 * scale, 0.008 * scale),
    new Vector2(0.048 * scale, 0.032 * scale),
    new Vector2(0.042 * scale, 0.062 * scale),
    new Vector2(0.022 * scale, 0.095 * scale),
    new Vector2(0.007 * scale, 0.122 * scale),
    new Vector2(0.001, 0.134 * scale),
  ];
  return new LatheGeometry(pts, 18);
}

function createMintPlugin(host: MascotHost, initiallyActive: boolean): MascotThemePlugin {
  const disposables: Array<{ dispose(): void }> = [];
  const sound = createMintMascotSound(initiallyActive);

  // Shared materials (`transparent: true, opacity: 1, depthWrite: true` keeps exterior props out of
  // Three.js's opaque transmission pass so they never cast dark ghost silhouettes inside the crystal body.)
  // Rich botanical spearmint greens with restrained clearcoat/env intensity so leaves never wash out on light pages.
  const leafMats = [
    new MeshPhysicalMaterial({
      color: new Color(0x169e68),
      emissive: new Color(0x063b26),
      emissiveIntensity: 0.12,
      roughness: 0.34,
      metalness: 0.02,
      clearcoat: 0.55,
      clearcoatRoughness: 0.16,
      envMapIntensity: 0.72,
      transparent: true,
      opacity: 1,
      depthWrite: true,
    }),
    new MeshPhysicalMaterial({
      color: new Color(0x28ba7d),
      emissive: new Color(0x094d32),
      emissiveIntensity: 0.12,
      roughness: 0.32,
      metalness: 0.02,
      clearcoat: 0.58,
      clearcoatRoughness: 0.14,
      envMapIntensity: 0.75,
      transparent: true,
      opacity: 1,
      depthWrite: true,
    }),
    new MeshPhysicalMaterial({
      color: new Color(0x0f7a52),
      emissive: new Color(0x04291b),
      emissiveIntensity: 0.14,
      roughness: 0.36,
      metalness: 0.03,
      clearcoat: 0.5,
      clearcoatRoughness: 0.18,
      envMapIntensity: 0.68,
      transparent: true,
      opacity: 1,
      depthWrite: true,
    }),
  ];

  const stemMat = new MeshPhysicalMaterial({
    color: new Color(0x0c6140),
    emissive: new Color(0x032417),
    emissiveIntensity: 0.12,
    roughness: 0.4,
    metalness: 0.02,
    clearcoat: 0.4,
    envMapIntensity: 0.6,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });

  const dewdropMat = new MeshPhysicalMaterial({
    color: new Color(0x9cf7e4),
    emissive: new Color(0x269e82),
    emissiveIntensity: 0.25,
    roughness: 0.04,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    iridescence: 1.0,
    iridescenceIOR: 1.4,
    iridescenceThicknessRange: [180, 520],
    envMapIntensity: 1.85,
    transparent: true,
    opacity: 0.9,
    depthWrite: true,
  });

  // Crisp glacier-aqua ice cube tinted deep enough to stand off both warm light and dark backgrounds
  const iceCubeMat = new MeshPhysicalMaterial({
    color: new Color(0x7beee0),
    emissive: new Color(0x166e60),
    emissiveIntensity: 0.22,
    roughness: 0.09,
    metalness: 0.1,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    iridescence: 1.0,
    iridescenceIOR: 1.38,
    iridescenceThicknessRange: [210, 560],
    envMapIntensity: 1.9,
    transparent: true,
    opacity: 0.86,
    depthWrite: true,
  });

  const iceCoreMat = new MeshBasicMaterial({
    color: new Color(0xe8fffb),
    transparent: true,
    opacity: 0.64,
    depthWrite: false,
  });

  const glintMat = new MeshBasicMaterial({
    color: new Color(0xffffff),
    transparent: true,
    opacity: 0.94,
    depthWrite: false,
  });

  // Subtle iridescent pink-lavender soap-film caustic opposite the white highlight
  const causticDotMat = new MeshBasicMaterial({
    color: new Color(0xf5b8ff),
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
  });

  // Opaque bright pearl material so internal micro-bubbles render INSIDE Three.js's glass transmission pass!
  const internalPearlMat = new MeshStandardMaterial({
    color: new Color(0xffffff),
    emissive: new Color(0xa8ffec),
    emissiveIntensity: 0.88,
    roughness: 0.08,
    metalness: 0.1,
  });

  const sprayDewMat = new MeshPhysicalMaterial({
    color: new Color(0x69f0d2),
    emissive: new Color(0x1e9e82),
    emissiveIntensity: 0.36,
    roughness: 0.05,
    metalness: 0.08,
    clearcoat: 1.0,
    envMapIntensity: 1.8,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });

  disposables.push(
    ...leafMats,
    stemMat,
    dewdropMat,
    iceCubeMat,
    iceCoreMat,
    glintMat,
    causticDotMat,
    internalPearlMat,
    sprayDewMat,
  );

  // ---------------------------------------------------------------------------
  // 1. Fresh 3D Mint Sprig Crown + Perched Dew Drops (top-right on `spinPivot`)
  // ---------------------------------------------------------------------------
  const sprigLeafGeo = createMintLeafGeometry(0.46, 0.175, 0.018);
  const veinCurve = new CatmullRomCurve3([
    new Vector3(0, 0.02, 0.018),
    new Vector3(0, 0.19, 0.024),
    new Vector3(0, 0.36, 0.019),
  ]);
  const leafVeinGeo = new TubeGeometry(veinCurve, 10, 0.008, 8, false);
  const stemCurve = new CatmullRomCurve3([
    new Vector3(0, -0.07, 0),
    new Vector3(0.03, 0.05, 0.015),
    new Vector3(0.08, 0.17, 0.025),
    new Vector3(0.11, 0.27, 0.02),
  ]);
  const stemGeo = new TubeGeometry(stemCurve, 18, 0.024, 10, false);
  const dewGeo = createDewdropGeometry(1.0);
  const dewGlintGeo = new SphereGeometry(0.011, 8, 6);
  disposables.push(sprigLeafGeo, leafVeinGeo, stemGeo, dewGeo, dewGlintGeo);

  const mintSprig = new Group();
  const sprigHitTargets: Mesh[] = [];

  const stemMesh = new Mesh(stemGeo, stemMat);
  mintSprig.add(stemMesh);
  sprigHitTargets.push(stemMesh);

  const sprigLeafConfigs: ReadonlyArray<{
    pos: [number, number, number];
    rot: [number, number, number];
    scale: number;
    matIdx: number;
    dewPos: [number, number, number];
  }> = [
    { pos: [0.09, 0.23, 0.02], rot: [-0.22, 0.14, -0.18], scale: 1.12, matIdx: 0, dewPos: [0.01, 0.26, 0.06] },
    { pos: [0.02, 0.12, 0.03], rot: [-0.12, -0.22, 0.68], scale: 0.9, matIdx: 1, dewPos: [-0.01, 0.2, 0.055] },
    { pos: [0.1, 0.12, -0.01], rot: [-0.24, 0.3, -1.04], scale: 0.86, matIdx: 2, dewPos: [0.01, 0.21, 0.05] },
  ];

  const sprigLeafHolders: Group[] = [];
  const sprigDewDrops: Mesh[] = [];

  for (const cfg of sprigLeafConfigs) {
    const holder = new Group();
    holder.position.set(cfg.pos[0], cfg.pos[1], cfg.pos[2]);
    holder.rotation.set(cfg.rot[0], cfg.rot[1], cfg.rot[2]);
    holder.scale.setScalar(cfg.scale);

    const leafMesh = new Mesh(sprigLeafGeo, leafMats[cfg.matIdx]!);
    const veinMesh = new Mesh(leafVeinGeo, stemMat);
    holder.add(leafMesh, veinMesh);
    sprigHitTargets.push(leafMesh);

    const drop = new Mesh(dewGeo, dewdropMat);
    drop.position.set(cfg.dewPos[0], cfg.dewPos[1], 0.028);
    drop.rotation.set(Math.PI * 0.44, 0, -0.25);
    drop.scale.setScalar(0.86);
    const glint = new Mesh(dewGlintGeo, glintMat);
    glint.position.set(-0.015, 0.048, 0.034);
    drop.add(glint);
    holder.add(drop);

    mintSprig.add(holder);
    sprigLeafHolders.push(holder);
    sprigDewDrops.push(drop);
  }

  const sprigBaseX = 0.72;
  const sprigBaseY = PAD_Y + 0.68;
  const sprigBaseZ = superellipsoidZ(sprigBaseX, 0.68) + 0.11;
  const sprigBaseRotX = -0.14;
  const sprigBaseRotY = 0.24;
  const sprigBaseRotZ = -0.34;
  mintSprig.position.set(sprigBaseX, sprigBaseY, sprigBaseZ);
  mintSprig.rotation.set(sprigBaseRotX, sprigBaseRotY, sprigBaseRotZ);
  mintSprig.visible = initiallyActive;
  host.spinPivot.add(mintSprig);

  // ---------------------------------------------------------------------------
  // 2. Frosted Translucent Ice Cube (top-left on `spinPivot`, balancing the sprig)
  // ---------------------------------------------------------------------------
  const iceCubeGeo = createSmoothSquircleGeometry(0.21, 0.21, 0.21, 16, 16);
  const iceCoreGeo = new SphereGeometry(0.068, 12, 10);
  const iceMicroGeo = new SphereGeometry(0.026, 8, 8);
  disposables.push(iceCubeGeo, iceCoreGeo, iceMicroGeo);

  const iceCubeGroup = new Group();
  const iceMesh = new Mesh(iceCubeGeo, iceCubeMat);
  const iceCore = new Mesh(iceCoreGeo, iceCoreMat);
  iceCore.scale.set(1.2, 0.85, 0.9);
  iceCore.position.set(-0.02, 0.02, 0.02);
  const iceGlint1 = new Mesh(iceMicroGeo, glintMat);
  iceGlint1.position.set(-0.08, 0.085, 0.13);
  const iceGlint2 = new Mesh(iceMicroGeo, glintMat);
  iceGlint2.scale.setScalar(0.6);
  iceGlint2.position.set(0.06, -0.05, 0.12);
  iceCubeGroup.add(iceMesh, iceCore, iceGlint1, iceGlint2);

  const iceBaseX = -0.82;
  const iceBaseY = PAD_Y + 0.69;
  const iceBaseZ = superellipsoidZ(iceBaseX, 0.69) + 0.14;
  const iceBaseRotX = 0.34;
  const iceBaseRotY = -0.44;
  const iceBaseRotZ = 0.38;
  iceCubeGroup.position.set(iceBaseX, iceBaseY, iceBaseZ);
  iceCubeGroup.rotation.set(iceBaseRotX, iceBaseRotY, iceBaseRotZ);
  iceCubeGroup.visible = initiallyActive;
  host.spinPivot.add(iceCubeGroup);

  // Two tiny clinging dew beads on the lower crystal rim
  const rimDewGroup = new Group();
  const rimDew1 = new Mesh(dewGeo, dewdropMat);
  const rd1x = 0.89;
  const rd1y = -0.26;
  rimDew1.position.set(rd1x, PAD_Y + rd1y, superellipsoidZ(rd1x, rd1y) + 0.045);
  rimDew1.rotation.set(0.2, 0.4, -0.25);
  rimDew1.scale.setScalar(0.75);
  const rimDew2 = new Mesh(dewGeo, dewdropMat);
  const rd2x = -0.88;
  const rd2y = -0.38;
  rimDew2.position.set(rd2x, PAD_Y + rd2y, superellipsoidZ(rd2x, rd2y) + 0.042);
  rimDew2.rotation.set(0.24, -0.38, 0.22);
  rimDew2.scale.setScalar(0.62);
  rimDewGroup.add(rimDew1, rimDew2);
  rimDewGroup.visible = initiallyActive;
  host.spinPivot.add(rimDewGroup);

  // ---------------------------------------------------------------------------
  // 3. Internal Carbonated Micro-Bubbles Rising INSIDE the Crystal Body
  // ---------------------------------------------------------------------------
  const internalPearlGeo = new SphereGeometry(0.028, 10, 8);
  disposables.push(internalPearlGeo);

  const internalPearlMesh = new InstancedMesh(internalPearlGeo, internalPearlMat, INTERNAL_PEARL_COUNT);
  internalPearlMesh.instanceMatrix.setUsage(35048); // DynamicDrawUsage
  internalPearlMesh.visible = initiallyActive;
  host.spinPivot.add(internalPearlMesh);

  const internalPearls: InternalPearl[] = [];
  for (let i = 0; i < INTERNAL_PEARL_COUNT; i++) {
    internalPearls.push({
      angle: ((i * 2.39996) % (Math.PI * 2)) - Math.PI,
      y: -0.72 + (i / INTERNAL_PEARL_COUNT) * 1.44,
      speed: 0.22 + (i % 5) * 0.055,
      radiusNorm: 0.72 + (i % 4) * 0.06,
      baseScale: 0.55 + (i % 5) * 0.16,
      phase: i * 1.37,
    });
  }

  // ---------------------------------------------------------------------------
  // 4. Interactive Poppable Iridescent 3D Soap-Mint Bubbles (world-space)
  // ---------------------------------------------------------------------------
  const bubbleSphereGeo = new SphereGeometry(1, 22, 16);
  const bubbleGlintGeo = new SphereGeometry(0.145, 10, 8);
  const bubbleCausticGeo = new SphereGeometry(0.105, 8, 6);
  disposables.push(bubbleSphereGeo, bubbleGlintGeo, bubbleCausticGeo);

  const bubblesGroup = new Group();
  bubblesGroup.visible = initiallyActive && !host.isCompact();
  host.scene.add(bubblesGroup);

  const bubbleTints = [0x4be3c4, 0x62edde, 0x3ad4b2, 0x7aeef5];
  const bubbles: BubbleState[] = [];
  for (let i = 0; i < MAX_BUBBLES; i++) {
    const shellMat = new MeshPhysicalMaterial({
      color: new Color(bubbleTints[i % bubbleTints.length]!),
      emissive: new Color(0x147d67),
      emissiveIntensity: 0.2,
      roughness: 0.02,
      metalness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      iridescence: 1.0,
      iridescenceIOR: 1.48,
      iridescenceThicknessRange: [220, 660],
      envMapIntensity: 2.1,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });
    disposables.push(shellMat);

    const g = new Group();
    g.visible = false;
    const shell = new Mesh(bubbleSphereGeo, shellMat);
    const glint = new Mesh(bubbleGlintGeo, glintMat);
    glint.position.set(-0.42, 0.44, 0.72);
    glint.scale.set(1.25, 0.65, 0.35);
    glint.rotation.z = 0.68;
    const caustic = new Mesh(bubbleCausticGeo, causticDotMat);
    caustic.position.set(0.38, -0.4, 0.66);
    caustic.scale.set(1.1, 0.65, 0.35);
    caustic.rotation.z = 0.68;
    g.add(shell, glint, caustic);
    bubblesGroup.add(g);

    bubbles.push({
      active: false,
      group: g,
      shell,
      shellMat,
      pos: new Vector3(),
      vel: new Vector3(),
      radius: 0.15,
      age: 0,
      life: 10,
      wobbleAmp: 0,
      wobblePhase: Math.random() * Math.PI * 2,
      wobbleFreq: 11 + (i % 5) * 1.4,
      hoverAmount: 0,
      chainPopAt: 0,
      seed: i * 1.91 + 0.4,
    });
  }

  // ---------------------------------------------------------------------------
  // 5. Pop Shockwave Rings, Dew Spray Droplets & Spinning Mint Leaves
  // ---------------------------------------------------------------------------
  const popRingGeo = new TorusGeometry(1, 0.065, 10, 28);
  disposables.push(popRingGeo);

  const ringsGroup = new Group();
  ringsGroup.visible = initiallyActive && !host.isCompact();
  host.scene.add(ringsGroup);

  const popRings: PopRingState[] = [];
  for (let i = 0; i < MAX_POP_RINGS; i++) {
    const mat = new MeshBasicMaterial({
      color: new Color(i % 2 === 0 ? 0x8efae0 : 0xffffff),
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    disposables.push(mat);
    const mesh = new Mesh(popRingGeo, mat);
    mesh.visible = false;
    ringsGroup.add(mesh);
    popRings.push({ active: false, mesh, mat, age: 0, life: 0.28, baseRadius: 0.16 });
  }

  const sprayDewGeo = new SphereGeometry(0.032, 8, 6);
  disposables.push(sprayDewGeo);

  const dewSprayMesh = new InstancedMesh(sprayDewGeo, sprayDewMat, MAX_DEW_DROPS);
  dewSprayMesh.instanceMatrix.setUsage(35048);
  dewSprayMesh.count = 0;
  dewSprayMesh.visible = false;
  host.scene.add(dewSprayMesh);

  const dewDrops: DewDropState[] = [];
  for (let i = 0; i < MAX_DEW_DROPS; i++) {
    dewDrops.push({
      active: false,
      pos: new Vector3(),
      vel: new Vector3(),
      age: 0,
      life: 0.5,
      baseScale: 1,
    });
  }

  const miniLeafGeo = createMintLeafGeometry(0.24, 0.13, 0.01);
  miniLeafGeo.center();
  disposables.push(miniLeafGeo);

  const leavesGroup = new Group();
  leavesGroup.visible = initiallyActive && !host.isCompact();
  host.scene.add(leavesGroup);

  const leafParticles: MintLeafParticle[] = [];
  for (let i = 0; i < MAX_LEAVES; i++) {
    const mesh = new Mesh(miniLeafGeo, leafMats[i % leafMats.length]!);
    mesh.visible = false;
    leavesGroup.add(mesh);
    leafParticles.push({
      active: false,
      mesh,
      pos: new Vector3(),
      vel: new Vector3(),
      rot: new Vector3(),
      rotVel: new Vector3(),
      age: 0,
      life: 1.5,
      baseScale: 1,
      seed: i * 2.17,
    });
  }

  // ---------------------------------------------------------------------------
  // Physics, Carbonation & Interaction State
  // ---------------------------------------------------------------------------
  let active = initiallyActive;
  let reducedMotionActive = false;

  const propsSpring: Spring1D = { value: initiallyActive ? 1 : 0, velocity: 0, target: initiallyActive ? 1 : 0 };
  const sprigBounceSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const iceSpinSpring: Spring1D = { value: 0, velocity: 0, target: 0 };

  let fizzPressure = 0; // 0..1 carbonation gauge charged by dragging/shaking & clicking
  let geyserCooldownUntil = 0;
  let geyserQueue = 0;
  let geyserEmitTimer = 0;
  let geyserCount = 0;
  let iceFlash = 0;

  let popCombo = 0;
  let lastPopAt = 0;
  let ambientSpawnTimer = 0;
  let ventBubbleTimer = 0;
  let pendingPostShiverAt = 0;

  // Pointer tracking for bubble hover-highlight & cool mint breeze physics
  let pointerInside = false;
  const pointerNdc = new Vector2(0, 0);
  const pointerWorld = new Vector3(0, 0, 0.45);
  const prevPointerWorld = new Vector3(0, 0, 0.45);
  const pointerWorldVel = new Vector3(0, 0, 0);
  let hasPrevPointerWorld = false;
  let hoveredBubbleIdx = -1;

  // Pre-allocated scratch math objects (zero per-frame heap allocations)
  const raycaster = new Raycaster();
  const tempVec = new Vector3();
  const tempVec2 = new Vector3();
  const tempVec3 = new Vector3();
  const tempQuat = new Quaternion();
  const tempMat = new Matrix4();
  const baseGlowColor = new Color(0x64f7d8);
  const peakGlowColor = new Color(0x9effef);

  let nextRingIdx = 0;
  let nextDewIdx = 0;
  let nextLeafIdx = 0;

  // ---------------------------------------------------------------------------
  // Helper Spawners
  // ---------------------------------------------------------------------------
  function allocBubble(): BubbleState | null {
    let oldestIdx = -1;
    let oldestAge = -1;
    for (let i = 0; i < bubbles.length; i++) {
      const b = bubbles[i]!;
      if (!b.active) return b;
      if (b.chainPopAt === 0 && b.age > oldestAge) {
        oldestAge = b.age;
        oldestIdx = i;
      }
    }
    return oldestIdx >= 0 ? bubbles[oldestIdx]! : null;
  }

  function spawnBubble(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    radius: number,
    life = 9.5 + Math.random() * 5.0,
  ) {
    const b = allocBubble();
    if (!b) return;
    b.active = true;
    b.pos.set(x, y, z);
    b.vel.set(vx, vy, vz);
    b.radius = radius;
    b.age = 0;
    b.life = life;
    b.wobbleAmp = 0.24;
    b.wobblePhase = Math.random() * Math.PI * 2;
    b.hoverAmount = 0;
    b.chainPopAt = 0;
    b.group.visible = propsSpring.value > 0.015;
    b.group.position.copy(b.pos);
    b.group.scale.setScalar(0.01);
  }

  function spawnRestingBubbles() {
    for (let i = 0; i < bubbles.length; i++) {
      const b = bubbles[i]!;
      if (i < RESTING_BUBBLES.length) {
        const [rx, ry, rz, rad] = RESTING_BUBBLES[i]!;
        b.active = true;
        b.pos.set(rx, ry, rz);
        b.vel.set(0, 0, 0);
        b.radius = rad;
        b.age = 0.6 + i * 0.4;
        b.life = 11 + i * 1.4;
        b.wobbleAmp = 0.04;
        b.hoverAmount = 0;
        b.chainPopAt = 0;
        b.group.visible = propsSpring.value > 0.015;
        b.group.position.copy(b.pos);
        b.group.scale.setScalar(rad * Math.max(0.01, propsSpring.value));
      } else {
        b.active = false;
        b.chainPopAt = 0;
        b.group.visible = false;
      }
    }
  }

  function spawnPopRing(pos: Vector3, radius: number, life = 0.28) {
    const r = popRings[nextRingIdx % popRings.length]!;
    nextRingIdx++;
    r.active = true;
    r.age = 0;
    r.life = life;
    r.baseRadius = radius;
    r.mesh.visible = propsSpring.value > 0.015;
    r.mesh.position.copy(pos);
    r.mesh.lookAt(host.camera.position);
    r.mesh.scale.setScalar(radius * 0.7);
    r.mat.opacity = 0.88;
  }

  function spawnDewBurst(origin: Vector3, count: number, speedScale = 1.0) {
    for (let i = 0; i < count; i++) {
      const d = dewDrops[nextDewIdx % dewDrops.length]!;
      nextDewIdx++;
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.55;
      const spd = (1.1 + Math.random() * 1.9) * speedScale;
      d.active = true;
      d.age = 0;
      d.life = 0.38 + Math.random() * 0.28;
      d.pos.copy(origin);
      d.vel.set(Math.cos(angle) * spd, Math.sin(angle) * spd + 0.85, (Math.random() - 0.3) * 1.2 * speedScale);
      d.baseScale = 0.55 + Math.random() * 0.75;
    }
  }

  function spawnMintLeaf(origin: Vector3, dirX: number, dirY: number, speed = 1.5) {
    const lf = leafParticles[nextLeafIdx % leafParticles.length]!;
    nextLeafIdx++;
    lf.active = true;
    lf.age = 0;
    lf.life = 1.25 + Math.random() * 0.65;
    lf.pos.copy(origin);
    lf.vel.set(
      dirX * speed + (Math.random() - 0.5) * 0.7,
      dirY * speed + 0.85 + Math.random() * 0.55,
      0.35 + (Math.random() - 0.4) * 0.6,
    );
    lf.rot.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    lf.rotVel.set(
      (Math.random() - 0.5) * 8.5,
      (Math.random() - 0.5) * 9.5,
      (Math.random() > 0.5 ? 1 : -1) * (5.5 + Math.random() * 5.0),
    );
    lf.baseScale = 0.75 + Math.random() * 0.45;
    lf.mesh.visible = propsSpring.value > 0.015;
    lf.mesh.position.copy(lf.pos);
    lf.mesh.scale.setScalar(0.01);
  }

  function triggerMintGeyser(now: number) {
    geyserCooldownUntil = now + 850;
    geyserQueue = 16;
    geyserEmitTimer = 0;
    geyserCount++;
    fizzPressure = 0.35; // Vents smoothly down to 0 over the next few frames

    // Big joyful fizzy eruption!
    sound.playMintGeyser();
    tempVec.set(0, 0.25, 0.5);
    spawnPopRing(tempVec, 0.52, 0.44);
    tempVec.set(0, 0.1, 0.42);
    spawnPopRing(tempVec, 0.34, 0.36);
    spawnDewBurst(tempVec, 24, 1.55);

    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      tempVec2.set(Math.cos(a) * 0.45, Math.sin(a) * 0.35 + 0.15, 0.42);
      spawnMintLeaf(tempVec2, Math.cos(a), Math.sin(a) + 0.45, 2.0);
    }

    host.hopSpring.velocity = 6.2;
    host.lungeSpring.velocity = 3.2;
    host.squashSpring.value = 0.78;
    host.squashSpring.velocity = 8.4;
    host.spinVel.y = (geyserCount % 2 === 1 ? 1 : -1) * 14.2;
    host.spinVel.x = -2.2;
    sprigBounceSpring.velocity = 16.5;
    iceSpinSpring.velocity = -14.0;
    iceFlash = 1.0;

    if (geyserCount >= 2 && now - lastPopAt < 3800) {
      host.setExpression("dizzy", 2100);
      geyserCount = 0;
    } else {
      host.setExpression("happy", 1800);
    }
    lastPopAt = now;
  }

  function popBubble(idx: number, now: number, isChain: boolean) {
    const b = bubbles[idx];
    if (!b || !b.active) return;

    b.active = false;
    b.chainPopAt = 0;
    b.group.visible = false;

    popCombo = now - lastPopAt < 1650 ? popCombo + 1 : 1;
    lastPopAt = now;

    const radiusNorm = Math.max(0, Math.min(1, (b.radius - 0.1) / 0.1));
    sound.playBubblePop(popCombo, isChain, radiusNorm);

    spawnPopRing(b.pos, b.radius * (1.28 + Math.min(0.35, popCombo * 0.04)), 0.27);
    spawnDewBurst(b.pos, isChain ? 6 : 8, isChain ? 1.0 : 1.18);
    if (!isChain || popCombo % 2 === 0) {
      const dirX = b.pos.x >= 0 ? 0.7 : -0.7;
      spawnMintLeaf(b.pos, dirX, 0.55, 1.35);
    }

    // Domino chain reaction: nudge & arm neighboring bubbles within chain radius!
    let chained = 0;
    const chainRadiusSq = 0.86 * 0.86;
    for (let j = 0; j < bubbles.length; j++) {
      if (j === idx) continue;
      const other = bubbles[j]!;
      if (!other.active) continue;
      const distSq = other.pos.distanceToSquared(b.pos);
      if (distSq < chainRadiusSq) {
        tempVec.subVectors(other.pos, b.pos);
        const dist = Math.sqrt(distSq) || 0.01;
        tempVec.divideScalar(dist);
        other.vel.addScaledVector(tempVec, 1.35);
        other.wobbleAmp = Math.min(0.42, other.wobbleAmp + 0.28);
        if (other.chainPopAt === 0 && chained < 3) {
          other.chainPopAt = now + 68 + chained * 34 + Math.random() * 24;
          chained++;
        }
      }
    }

    // Add a touch of fizz energy & delightful mascot reactions scaled by combo
    if (now > geyserCooldownUntil) {
      fizzPressure = Math.min(1, fizzPressure + (isChain ? 0.055 : 0.085));
    }
    sprigBounceSpring.velocity += isChain ? 4.2 : 6.8;
    iceSpinSpring.velocity += (b.pos.x >= 0 ? -1 : 1) * (isChain ? 2.4 : 4.2);

    const hopBoost = Math.min(4.6, 2.1 + popCombo * 0.28);
    host.hopSpring.velocity = Math.max(host.hopSpring.velocity, hopBoost);
    host.squashSpring.value = Math.min(host.squashSpring.value, 0.9);
    host.squashSpring.velocity = Math.max(host.squashSpring.velocity, 4.6);
    host.spinVel.y += (b.pos.x >= 0 ? -1 : 1) * (isChain ? 2.2 : 4.4);

    if (popCombo >= 9) {
      host.setExpression("dizzy", 1900);
      host.spinVel.y = (Math.random() > 0.5 ? 1 : -1) * 13.5;
      popCombo = 0;
    } else if (popCombo >= 4 && popCombo % 3 === 1) {
      host.setExpression("wink", 1250);
    } else {
      host.setExpression("happy", 1350);
    }

    if (fizzPressure >= 1.0 && now > geyserCooldownUntil) {
      triggerMintGeyser(now);
    }
  }

  /** Find closest poppable bubble under screen NDC ray (with forgiving 1.42× hit radius). */
  function findBubbleAtNdc(ndc: Vector2): number {
    raycaster.setFromCamera(ndc, host.camera);
    let bestIdx = -1;
    let bestDistToCam = Infinity;
    for (let i = 0; i < bubbles.length; i++) {
      const b = bubbles[i]!;
      if (!b.active) continue;
      const hitRadius = b.radius * 1.42 + 0.035;
      const rayDistSq = raycaster.ray.distanceSqToPoint(b.pos);
      if (rayDistSq <= hitRadius * hitRadius) {
        const camDist = host.camera.position.distanceToSquared(b.pos);
        if (camDist < bestDistToCam) {
          bestDistToCam = camDist;
          bestIdx = i;
        }
      }
    }
    return bestIdx;
  }

  function clientToNdc(clientX: number, clientY: number, out: Vector2): boolean {
    const rect = host.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    out.set(((clientX - rect.left) / rect.width) * 2 - 1, -(((clientY - rect.top) / rect.height) * 2 - 1));
    return true;
  }

  // Passive hover tracking on the mascot container for tactile bubble plump & cool mint breeze!
  const containerEl = host.canvas.parentElement;
  const onContainerPointerMove = (e: PointerEvent) => {
    if (!active || host.isCompact() || reducedMotionActive) return;
    if (!clientToNdc(e.clientX, e.clientY, pointerNdc)) return;
    pointerInside = true;

    raycaster.setFromCamera(pointerNdc, host.camera);
    // Project ray onto z = 0.45 plane (center of bubble halo)
    const dirZ = raycaster.ray.direction.z;
    if (Math.abs(dirZ) > 1e-4) {
      const dist = (0.45 - raycaster.ray.origin.z) / dirZ;
      tempVec.copy(raycaster.ray.origin).addScaledVector(raycaster.ray.direction, dist);
      if (hasPrevPointerWorld) {
        pointerWorldVel.subVectors(tempVec, prevPointerWorld);
        // Clamp extreme jumps from re-entry
        if (pointerWorldVel.lengthSq() > 0.64) {
          pointerWorldVel.setLength(0.8);
        }
      } else {
        pointerWorldVel.set(0, 0, 0);
        hasPrevPointerWorld = true;
      }
      prevPointerWorld.copy(tempVec);
      pointerWorld.copy(tempVec);
    }

    const nextHoveredBubbleIdx = findBubbleAtNdc(pointerNdc);
    if (nextHoveredBubbleIdx >= 0 && nextHoveredBubbleIdx !== hoveredBubbleIdx) {
      sound.playHover(performance.now(), true);
    }
    hoveredBubbleIdx = nextHoveredBubbleIdx;
  };
  containerEl?.addEventListener("pointermove", onContainerPointerMove, { passive: true });

  function updateInternalPearls(scale: number, t: number, dt: number, advance: boolean) {
    const speedMult = 1 + fizzPressure * 3.8;
    const swirlSpeed = 0.4 + fizzPressure * 3.4;

    for (let i = 0; i < internalPearls.length; i++) {
      const p = internalPearls[i]!;
      if (advance) {
        p.y += p.speed * speedMult * dt;
        p.angle += swirlSpeed * dt * (i % 2 === 0 ? 1 : -0.75);
        if (p.y > 0.72) {
          p.y = -0.72;
          p.angle = (p.angle + 1.9) % (Math.PI * 2);
        }
      }
      const normY = p.y / 0.72; // -1..1
      const env = Math.max(0, 1 - normY * normY);
      const radialEnv = Math.sqrt(Math.max(0.08, 1 - normY * normY * 0.78));
      const x = Math.sin(p.angle) * (PAD_RX * 0.72 * p.radiusNorm) * radialEnv;
      const yLocal = p.y * (PAD_RY * 0.82);
      const frontZ = superellipsoidZ(x, yLocal, PAD_RX * 0.87, PAD_RY * 0.87, 0.34);
      const z = Math.max(0.255, frontZ * (0.85 + 0.14 * Math.cos(p.angle * 0.5)));

      const s = scale * p.baseScale * Math.pow(env, 0.45) * (1 + fizzPressure * 0.32 + Math.sin(t * 5 + p.phase) * 0.08);
      tempVec.set(x, PAD_Y + yLocal, z);
      tempQuat.identity();
      tempVec2.setScalar(Math.max(0.0001, s));
      tempMat.compose(tempVec, tempQuat, tempVec2);
      internalPearlMesh.setMatrixAt(i, tempMat);
    }
    internalPearlMesh.instanceMatrix.needsUpdate = true;
  }

  function resetExteriorState() {
    fizzPressure = 0;
    geyserQueue = 0;
    geyserEmitTimer = 0;
    geyserCount = 0;
    iceFlash = 0;
    popCombo = 0;
    pendingPostShiverAt = 0;
    hoveredBubbleIdx = -1;
    for (const b of bubbles) {
      b.active = false;
      b.chainPopAt = 0;
      b.group.visible = false;
    }
    for (const r of popRings) {
      r.active = false;
      r.mesh.visible = false;
    }
    for (const d of dewDrops) {
      d.active = false;
    }
    dewSprayMesh.count = 0;
    dewSprayMesh.visible = false;
    for (const lf of leafParticles) {
      lf.active = false;
      lf.mesh.visible = false;
    }
  }

  function resetTransientState() {
    resetExteriorState();
    pointerInside = false;
    hasPrevPointerWorld = false;
  }

  if (initiallyActive) {
    if (!host.isCompact()) {
      spawnRestingBubbles();
    }
    updateInternalPearls(1, 0, 0, false);
  }

  return {
    id: SPEC.id,

    setActive(nextActive, immediate) {
      const wasActive = active;
      active = nextActive;
      sound.setActive(nextActive);
      propsSpring.target = nextActive ? 1 : 0;

      if (nextActive && !wasActive && !host.isCompact()) {
        spawnRestingBubbles();
        fizzPressure = 0.22;
      }

      if (immediate) {
        propsSpring.value = propsSpring.target;
        propsSpring.velocity = 0;
        const show = propsSpring.value > 0.02;
        const showExt = show && !host.isCompact();
        mintSprig.visible = show;
        iceCubeGroup.visible = show;
        rimDewGroup.visible = show;
        internalPearlMesh.visible = show;
        bubblesGroup.visible = showExt;
        ringsGroup.visible = showExt;
        leavesGroup.visible = showExt;
        mintSprig.scale.setScalar(propsSpring.value);
        iceCubeGroup.scale.setScalar(propsSpring.value);
        rimDewGroup.scale.setScalar(propsSpring.value);
        if (show) {
          updateInternalPearls(propsSpring.value, 0, 0, false);
          if (showExt) {
            spawnRestingBubbles();
          } else {
            resetExteriorState();
          }
        } else {
          resetTransientState();
        }
      }
    },

    onCompactChange(compact) {
      if (compact) {
        hoveredBubbleIdx = -1;
        pointerInside = false;
        hasPrevPointerWorld = false;
      } else if (active && !bubbles.some((b) => b.active)) {
        spawnRestingBubbles();
      }
    },

    onActivateSpin(now) {
      sprigBounceSpring.velocity = 13.5;
      iceSpinSpring.velocity = -11.5;
      if (host.isCompact()) return;
      iceFlash = 0.85;
      fizzPressure = Math.max(fizzPressure, 0.35);

      // Refreshing welcome swirl of mint leaves & crisp bubbles!
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.3;
        const r = 1.08 + (i % 2) * 0.16;
        spawnBubble(
          Math.cos(a) * r,
          Math.sin(a) * r * 0.82,
          0.35 + (i % 3) * 0.08,
          Math.cos(a) * 0.55,
          Math.sin(a) * 0.45 + 0.25,
          0.12,
          0.13 + (i % 3) * 0.025,
        );
      }
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + 0.5;
        tempVec.set(Math.cos(a) * 0.55, Math.sin(a) * 0.45 + 0.2, 0.38);
        spawnMintLeaf(tempVec, Math.cos(a), Math.sin(a) + 0.4, 1.5);
      }
      lastPopAt = now;
    },

    onNudge() {
      sprigBounceSpring.velocity += 6.5;
      iceSpinSpring.velocity -= 5.2;
      if (host.isCompact()) return;
      const a = Math.random() * Math.PI * 2;
      spawnBubble(
        Math.cos(a) * 1.15,
        Math.sin(a) * 0.85,
        0.4,
        Math.cos(a) * 0.4,
        0.35,
        0.1,
        0.14 + Math.random() * 0.04,
      );
    },

    hitTestInteractive(clientX, clientY) {
      if (!active || host.isCompact() || !clientToNdc(clientX, clientY, pointerNdc)) return false;
      host.scene.updateMatrixWorld(true);
      if (findBubbleAtNdc(pointerNdc) >= 0) return true;
      raycaster.setFromCamera(pointerNdc, host.camera);
      if (mintSprig.visible && raycaster.intersectObjects(sprigHitTargets, false).length > 0) return true;
      return iceCubeGroup.visible && raycaster.intersectObject(iceMesh, false).length > 0;
    },
    onClick(clickCount, now, clientX, clientY) {
      if (host.isCompact()) return false;
      // Reduced-motion fallback: crisp expression & refreshed static bubble halo without rapid motion
      if (reducedMotionActive) {
        sound.playBodyTap(clickCount, fizzPressure);
        spawnRestingBubbles();
        host.setExpression(clickCount % 2 === 1 ? "happy" : "wink", 1200);
        return true;
      }

      const hasPointer =
        typeof clientX === "number" && typeof clientY === "number" && clientToNdc(clientX, clientY, pointerNdc);

      if (hasPointer) {
        // Priority 1: Pop a floating bubble (+ domino chain reaction!)
        const hitBubbleIdx = findBubbleAtNdc(pointerNdc);
        if (hitBubbleIdx >= 0) {
          popBubble(hitBubbleIdx, now, false);
          return true;
        }

        raycaster.setFromCamera(pointerNdc, host.camera);

        // Priority 2: Tap the fresh Mint Sprig crown -> shakes off dew bubbles & fluttering leaves!
        if (raycaster.intersectObjects(sprigHitTargets, false).length > 0) {
          sound.playSprigTap();
          sprigBounceSpring.velocity = 15.5;
          host.hopSpring.velocity = 3.2;
          host.squashSpring.value = 0.88;
          host.squashSpring.velocity = 5.4;
          host.spinVel.z = 2.6;
          host.spinVel.y = -4.8;

          mintSprig.getWorldPosition(tempVec);
          spawnDewBurst(tempVec, 10, 1.1);
          for (let i = 0; i < 4; i++) {
            const a = -0.3 + i * 0.55 + Math.random() * 0.2;
            spawnBubble(
              tempVec.x + Math.cos(a) * 0.18,
              tempVec.y + Math.sin(a) * 0.16,
              tempVec.z + 0.16,
              Math.cos(a) * 1.15 + 0.35,
              Math.sin(a) * 0.9 + 0.55,
              0.25,
              0.12 + Math.random() * 0.05,
            );
          }
          for (let i = 0; i < 3; i++) {
            spawnMintLeaf(tempVec, 0.5 + (i - 1) * 0.55, 0.7, 1.55);
          }
          if (now > geyserCooldownUntil) {
            fizzPressure = Math.min(1, fizzPressure + 0.15);
          }
          host.setExpression("wink", 1350);
          if (fizzPressure >= 1.0 && now > geyserCooldownUntil) {
            triggerMintGeyser(now);
          }
          return true;
        }

        // Priority 3: Tap the Frosted Ice Cube -> crisp icy shiver & frost-bubble burst!
        if (raycaster.intersectObject(iceMesh, false).length > 0) {
          sound.playIceCubeTap();
          iceSpinSpring.velocity = -16.0;
          iceFlash = 1.0;
          host.hopSpring.velocity = 3.6;
          host.squashSpring.value = 0.87;
          host.squashSpring.velocity = 5.8;
          host.spinVel.z = -4.2;
          host.spinVel.y = 5.6;

          iceCubeGroup.getWorldPosition(tempVec);
          spawnPopRing(tempVec, 0.24, 0.26);
          spawnDewBurst(tempVec, 12, 1.25);
          for (let i = 0; i < 4; i++) {
            const a = Math.PI * 0.6 + i * 0.42;
            spawnBubble(
              tempVec.x + Math.cos(a) * 0.16,
              tempVec.y + Math.sin(a) * 0.16,
              tempVec.z + 0.18,
              Math.cos(a) * 1.15 - 0.25,
              Math.sin(a) * 0.95 + 0.45,
              0.28,
              0.125 + Math.random() * 0.045,
            );
          }
          if (now > geyserCooldownUntil) {
            fizzPressure = Math.min(1, fizzPressure + 0.16);
          }
          host.setExpression("surprised", 420);
          pendingPostShiverAt = now + 360;
          if (fizzPressure >= 1.0 && now > geyserCooldownUntil) {
            triggerMintGeyser(now);
          }
          return true;
        }

        // Priority 4: Tap the crystal mascot body -> juicy carbonated squish & fresh bubble cluster!
        const padHits = raycaster.intersectObject(host.padMesh, false);
        let tapWorldX = 0;
        let tapWorldY = 0;
        let tapWorldZ = 0.46;
        let localX = 0;
        let localY = 0;

        if (padHits[0]) {
          const hitWorld = padHits[0].point;
          tapWorldX = hitWorld.x;
          tapWorldY = hitWorld.y;
          tapWorldZ = hitWorld.z + 0.08;
          tempVec.copy(hitWorld);
          host.spinPivot.worldToLocal(tempVec);
          localX = tempVec.x;
          localY = tempVec.y - PAD_Y;
          const n = superellipsoidNormal(localX, localY, Math.max(0.05, tempVec.z));
          tempVec2.copy(n).transformDirection(host.spinPivot.matrixWorld);
        } else {
          tempVec2.set(0, 0.6, 0.8).normalize();
        }

        tempVec.set(tapWorldX, tapWorldY, tapWorldZ);
        sound.playBodyTap(clickCount, fizzPressure);
        spawnPopRing(tempVec, 0.18, 0.24);
        spawnDewBurst(tempVec, 8, 1.05);
        spawnMintLeaf(tempVec, localX >= 0 ? 0.65 : -0.65, 0.6, 1.4);

        // Release a juicy cluster of 4–5 poppable bubbles ready to chain-pop!
        const burstCount = 4 + (clickCount % 2);
        const sideAngleBase = Math.atan2(localY + 0.18, localX || (clickCount % 2 === 0 ? 0.7 : -0.7));
        for (let i = 0; i < burstCount; i++) {
          const spread = (i - (burstCount - 1) / 2) * 0.44 + (Math.random() - 0.5) * 0.18;
          const a = sideAngleBase + spread;
          const spd = 1.25 + Math.random() * 0.65;
          spawnBubble(
            tapWorldX + Math.cos(a) * 0.18,
            tapWorldY + Math.sin(a) * 0.18,
            Math.max(0.32, tapWorldZ + 0.12),
            Math.cos(a) * spd + tempVec2.x * 0.35,
            Math.sin(a) * spd + 0.42,
            0.18 + Math.random() * 0.18,
            0.125 + Math.random() * 0.055,
          );
        }

        if (now > geyserCooldownUntil) {
          fizzPressure = Math.min(1, fizzPressure + 0.18);
        }

        host.hopSpring.velocity = 4.1;
        host.lungeSpring.velocity = -2.8;
        host.squashSpring.value = 0.83;
        host.squashSpring.velocity = 7.0;
        host.spinVel.y = -localX * 9.5 + (clickCount % 2 === 1 ? 3.5 : -3.5);
        host.spinVel.x = -localY * 6.5 - 1.4;
        sprigBounceSpring.velocity += 9.5;
        iceSpinSpring.velocity -= 6.5;

        if (fizzPressure >= 1.0 && now > geyserCooldownUntil) {
          triggerMintGeyser(now);
          host.resetClickCount();
        } else if (clickCount >= 5) {
          host.setExpression("dizzy", 1700);
          host.resetClickCount();
        } else {
          host.setExpression(clickCount % 2 === 1 ? "happy" : "wink", 1350);
        }
        return true;
      }

      // Keyboard activation (`Space` / `Enter`): pop an existing bubble if one exists, plus release fresh bubbles!
      let poppedOne = false;
      for (let i = 0; i < bubbles.length; i++) {
        if (bubbles[i]!.active) {
          popBubble(i, now, false);
          poppedOne = true;
          break;
        }
      }
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + now * 0.002;
        spawnBubble(
          Math.cos(a) * 0.95,
          Math.sin(a) * 0.8,
          0.42,
          Math.cos(a) * 0.9,
          Math.sin(a) * 0.7 + 0.35,
          0.15,
          0.14 + (i % 2) * 0.03,
        );
      }
      if (!poppedOne) {
        sound.playBodyTap(clickCount, fizzPressure);
        host.hopSpring.velocity = 4.4;
        host.squashSpring.value = 0.84;
        host.squashSpring.velocity = 6.8;
        host.setExpression(clickCount % 2 === 1 ? "happy" : "wink", 1300);
      }
      return true;
    },

    onPointerEnter() {
      sprigBounceSpring.velocity += 5.4;
      iceSpinSpring.velocity -= 3.6;
      if (host.isCompact()) return;
      pointerInside = true;
      hasPrevPointerWorld = false;
      sound.playHover(performance.now(), false);
    },

    onPointerLeave() {
      pointerInside = false;
      hasPrevPointerWorld = false;
      hoveredBubbleIdx = -1;
      pointerWorldVel.set(0, 0, 0);
    },

    onDrag(mx, my) {
      const speed = Math.hypot(mx, my);
      sprigBounceSpring.velocity += mx * 0.14;
      iceSpinSpring.velocity -= my * 0.12;
      if (host.isCompact()) return;

      // Shake-to-fizz: spinning or shaking the mascot charges carbonation pressure!
      const now = performance.now();
      if (speed > 5) {
        sound.playFizzDrag(speed, fizzPressure, now);
      }
      if (now > geyserCooldownUntil) {
        fizzPressure = Math.min(1, fizzPressure + speed * 0.0044);
        if (fizzPressure > 0.72 && host.getExpression() !== "dizzy") {
          host.setExpression("surprised", 700);
        }
        if (fizzPressure >= 1.0) {
          triggerMintGeyser(now);
        }
      }

      // Swirl orbiting bubbles with the spin!
      for (const b of bubbles) {
        if (!b.active) continue;
        b.vel.x += mx * 0.012 - b.pos.y * mx * 0.004;
        b.vel.y -= my * 0.012 - b.pos.x * mx * 0.004;
        b.wobbleAmp = Math.min(0.36, b.wobbleAmp + speed * 0.005);
      }
    },

    onVisibilityChange(visible) {
      sound.setViewportVisible(visible);
    },

    onFrame(frame) {
      const { now, t, dt, lookX, isHovered, isDragging, reducedMotion, surroundings } = frame;
      reducedMotionActive = reducedMotion;

      const mintScale = Math.max(0, stepSpring(propsSpring, 195, 14, dt));
      const sprigBounce = stepSpring(sprigBounceSpring, 128, 7.6, dt);
      const iceSpin = stepSpring(iceSpinSpring, 95, 6.2, dt);

      const show = mintScale > 0.015;
      const surroundFactor = Math.min(1, Math.max(0, surroundings));
      const extScale = mintScale * surroundFactor;
      const showExt = extScale > 0.015;

      mintSprig.visible = show;
      iceCubeGroup.visible = show;
      rimDewGroup.visible = show;
      internalPearlMesh.visible = show;
      bubblesGroup.visible = showExt;
      ringsGroup.visible = showExt;
      leavesGroup.visible = showExt;

      if (!show) {
        resetTransientState();
        return;
      }

      if (!showExt) {
        resetExteriorState();
      } else {
        // 1. Pressure relaxation & staged Mint Geyser emission
        if (!isDragging && geyserQueue === 0) {
          const relaxRate = isHovered ? 0.16 : 0.32;
          fizzPressure = Math.max(0, fizzPressure - relaxRate * dt);
        }

        if (pendingPostShiverAt > 0 && now >= pendingPostShiverAt) {
          pendingPostShiverAt = 0;
          if (host.getExpression() === "surprised") {
            host.setExpression("happy", 1100);
          }
        }

        if (geyserQueue > 0) {
          geyserEmitTimer -= dt;
          while (geyserQueue > 0 && geyserEmitTimer <= 0) {
            geyserQueue--;
            geyserEmitTimer += 0.016;
            const a = (geyserQueue / 16) * Math.PI * 2 + Math.random() * 0.35;
            const spd = 1.65 + Math.random() * 1.15;
            spawnBubble(
              Math.cos(a) * 0.42,
              Math.sin(a) * 0.36 + 0.1,
              0.42 + Math.random() * 0.25,
              Math.cos(a) * spd,
              Math.sin(a) * spd + 0.5,
              0.25 + Math.random() * 0.35,
              0.12 + Math.random() * 0.07,
              10.5 + Math.random() * 4.0,
            );
          }
        }

        // Vent playful fizz hiss-bubbles from top rings when carbonation pressure is high!
        if (fizzPressure > 0.52 && geyserQueue === 0) {
          ventBubbleTimer -= dt;
          if (ventBubbleTimer <= 0) {
            ventBubbleTimer = 0.14 + (1 - fizzPressure) * 0.22;
            const rx = (Math.random() - 0.5) * 0.95;
            spawnBubble(rx, 0.95, 0.36, rx * 0.9 + (Math.random() - 0.5) * 0.5, 1.2 + Math.random() * 0.6, 0.2, 0.095 + Math.random() * 0.035);
          }
        }
      }

      // 2. Animate Mint Sprig, Frosted Ice Cube & Dew Drops
      const fizzTremor = fizzPressure > 0.3 ? (fizzPressure - 0.3) * 0.055 : 0;
      const breezeRustle = Math.min(0.18, pointerWorldVel.length() * 0.4);

      mintSprig.scale.set(
        mintScale * (1 + sprigBounce * 0.028),
        mintScale * (1 - sprigBounce * 0.022),
        mintScale,
      );
      mintSprig.rotation.set(
        sprigBaseRotX - sprigBounce * 0.045 + Math.sin(t * 2.1) * 0.03,
        sprigBaseRotY + Math.cos(t * 1.7) * 0.04,
        sprigBaseRotZ + sprigBounce * 0.08 + Math.sin(t * 2.4) * (0.04 + breezeRustle) + Math.sin(t * 20) * fizzTremor,
      );

      for (let i = 0; i < sprigLeafHolders.length; i++) {
        const holder = sprigLeafHolders[i]!;
        const cfg = sprigLeafConfigs[i]!;
        holder.rotation.z = cfg.rot[2] + Math.sin(t * (2.6 + i * 0.4) + i) * (0.045 + fizzTremor * 1.4);
        const drop = sprigDewDrops[i]!;
        drop.scale.setScalar(0.86 + Math.sin(t * 3.1 + i * 1.7) * 0.05 + fizzPressure * 0.08);
      }

      iceFlash = Math.max(0, iceFlash - dt * 2.8);
      iceCubeMat.emissiveIntensity = 0.22 + iceFlash * 0.72 + fizzPressure * 0.24;
      iceCubeGroup.scale.setScalar(mintScale * (1 + iceFlash * 0.08));
      iceCubeGroup.rotation.set(
        iceBaseRotX + Math.sin(t * 1.65) * 0.05 + iceSpin * 0.06,
        iceBaseRotY + Math.cos(t * 1.4) * 0.06 + iceSpin * 0.12,
        iceBaseRotZ + Math.sin(t * 1.9) * 0.045 + Math.cos(t * 19) * fizzTremor,
      );

      rimDewGroup.scale.setScalar(mintScale);

      // 3. Smooth cool-mint core glow breathing (strictly <= 2 Hz, never strobing!)
      if (active) {
        const breathe = 0.5 + 0.5 * Math.sin(t * 2.2);
        const chargeBoost = fizzPressure * 0.82 + iceFlash * 0.35;
        host.coreMaterial.emissiveIntensity =
          SPEC.coreEmissiveIntensity * (1 + 0.12 * breathe + chargeBoost * 0.65);
        host.eerieLight.intensity = 0.85 + 0.3 * breathe + fizzPressure * 1.85 + iceFlash * 0.9;
        host.eerieLight.color.copy(baseGlowColor).lerp(peakGlowColor, Math.min(1, fizzPressure + iceFlash * 0.5));
      }

      // 4. Internal Rising Fizz Micro-Bubbles inside the crystal glass
      updateInternalPearls(mintScale, t, dt, true);

      if (!showExt) {
        return;
      }

      // 5. Step Poppable Iridescent Bubbles (buoyancy, soft halo containment, breeze push, chain pops!)
      let activeBubbleCount = 0;
      for (let i = 0; i < bubbles.length; i++) {
        const b = bubbles[i]!;
        if (!b.active) continue;

        // Fire queued domino chain pop!
        if (b.chainPopAt > 0 && now >= b.chainPopAt) {
          popBubble(i, now, true);
          continue;
        }

        b.age += dt;
        if (b.age >= b.life) {
          // Gracefully pop tiny fizz when old bubble finishes its life
          b.active = false;
          b.group.visible = false;
          spawnPopRing(b.pos, b.radius * 0.9, 0.2);
          continue;
        }
        activeBubbleCount++;

        // Buoyant gentle bob + soft orbital drift around the crystal pad
        const bobX = Math.sin(t * 1.35 + b.seed) * 0.24;
        const bobY = Math.cos(t * 1.15 + b.seed * 1.3) * 0.22 + 0.09;
        b.vel.x += (bobX + lookX * 0.08) * dt;
        b.vel.y += bobY * dt;

        // Keep bubbles in the welcoming halo outside the face (`r ~ 1.12..1.52`) & clickable inside container
        const distXY = Math.hypot(b.pos.x, b.pos.y) || 0.001;
        if (distXY < 1.06) {
          const push = (1.06 - distXY) * 4.4;
          b.vel.x += (b.pos.x / distXY) * push * dt;
          b.vel.y += (b.pos.y / distXY) * push * dt;
        } else if (distXY > 1.54) {
          const pull = (distXY - 1.54) * 3.8;
          b.vel.x -= (b.pos.x / distXY) * pull * dt;
          b.vel.y -= (b.pos.y / distXY) * pull * dt;
        }
        // Soft Z plane tether so bubbles float clearly beside & slightly ahead of the crystal
        b.vel.z += (0.46 - b.pos.z) * 2.8 * dt;

        // Cool mint breeze from pointer movement!
        if (pointerInside) {
          const pSpeed = pointerWorldVel.length();
          if (pSpeed > 0.015) {
            tempVec.subVectors(b.pos, pointerWorld);
            const pDist = tempVec.length();
            if (pDist < 0.72) {
              const strength = (1 - pDist / 0.72) * Math.min(1.6, pSpeed * 12.0);
              b.vel.addScaledVector(pointerWorldVel, strength * 4.5);
              if (pDist > 0.01) {
                b.vel.addScaledVector(tempVec.divideScalar(pDist), strength * 1.2);
              }
              b.wobbleAmp = Math.min(0.4, b.wobbleAmp + strength * 0.16);
            }
          }
        }

        // Gentle air drag
        const drag = Math.exp(-2.15 * dt);
        b.vel.multiplyScalar(drag);
        b.pos.addScaledVector(b.vel, dt);

        // Clamp bounds so bubbles never escape off-canvas
        b.pos.x = Math.max(-1.68, Math.min(1.68, b.pos.x));
        b.pos.y = Math.max(-1.42, Math.min(1.52, b.pos.y));
        b.pos.z = Math.max(0.14, Math.min(1.05, b.pos.z));
      }

      // Soft bubble-to-bubble elastic bounce (tactile jelly collisions!)
      for (let i = 0; i < bubbles.length; i++) {
        const a = bubbles[i]!;
        if (!a.active) continue;
        for (let j = i + 1; j < bubbles.length; j++) {
          const b = bubbles[j]!;
          if (!b.active) continue;
          tempVec.subVectors(b.pos, a.pos);
          const minDist = a.radius + b.radius + 0.03;
          const distSq = tempVec.lengthSq();
          if (distSq > 1e-6 && distSq < minDist * minDist) {
            const dist = Math.sqrt(distSq);
            const overlap = (minDist - dist) * 0.5;
            tempVec.divideScalar(dist);
            a.pos.addScaledVector(tempVec, -overlap);
            b.pos.addScaledVector(tempVec, overlap);
            a.vel.addScaledVector(tempVec, -0.55 * dt * 12);
            b.vel.addScaledVector(tempVec, 0.55 * dt * 12);
            a.wobbleAmp = Math.min(0.32, a.wobbleAmp + 0.04);
            b.wobbleAmp = Math.min(0.32, b.wobbleAmp + 0.04);
          }
        }
      }

      // Apply bubble transforms, jelly squash/stretch wobble & hover plumpness
      for (let i = 0; i < bubbles.length; i++) {
        const b = bubbles[i]!;
        if (!b.active) continue;

        const isHoverTarget = pointerInside && i === hoveredBubbleIdx;
        const hoverTarget = isHoverTarget ? 1 : 0;
        b.hoverAmount += (hoverTarget - b.hoverAmount) * (1 - Math.exp(-14 * dt));

        b.wobblePhase += dt * b.wobbleFreq;
        b.wobbleAmp *= Math.exp(-3.2 * dt);

        // Pre-pop anticipation bloat when armed in a domino chain!
        const chainBloat = b.chainPopAt > 0 ? 0.28 : 0;
        const popIn = Math.min(1, b.age / 0.16);
        const smoothIn = 1 - Math.pow(1 - popIn, 3);
        const fadeOut = b.age > b.life - 0.45 ? Math.max(0, (b.life - b.age) / 0.45) : 1;

        const baseR = b.radius * smoothIn * fadeOut * extScale * (1 + b.hoverAmount * 0.22 + chainBloat);
        const w = Math.sin(b.wobblePhase) * (b.wobbleAmp + b.hoverAmount * 0.06 + chainBloat * 0.35);

        b.group.visible = baseR > 0.004;
        b.group.position.copy(b.pos);
        b.group.scale.set(baseR * (1 + w), baseR * (1 - w * 0.85), baseR * (1 + w * 0.45));
        b.shellMat.emissiveIntensity = 0.2 + b.hoverAmount * 0.36 + chainBloat * 0.85;
        b.shellMat.opacity = (0.56 + b.hoverAmount * 0.18) * fadeOut * surroundFactor;
      }

      // Decay pointer breeze velocity smoothly between pointermove events
      pointerWorldVel.multiplyScalar(Math.exp(-12 * dt));

      // Gentle ambient bubble replenishment so there are always inviting bubbles to pop!
      if (activeBubbleCount < AMBIENT_BUBBLE_TARGET && geyserQueue === 0) {
        ambientSpawnTimer -= dt;
        if (ambientSpawnTimer <= 0) {
          ambientSpawnTimer = 0.72 + Math.random() * 0.45;
          const a = Math.random() * Math.PI * 2;
          const r = 1.12 + Math.random() * 0.26;
          spawnBubble(
            Math.cos(a) * r,
            Math.sin(a) * r * 0.82 - 0.15,
            0.38 + Math.random() * 0.18,
            Math.cos(a) * 0.25,
            0.22 + Math.random() * 0.22,
            0.05,
            0.125 + Math.random() * 0.055,
          );
        }
      }

      // 6. Step Expanding Pop Shockwave Rings
      for (const r of popRings) {
        if (!r.active) continue;
        r.age += dt;
        if (r.age >= r.life) {
          r.active = false;
          r.mesh.visible = false;
          continue;
        }
        const u = r.age / r.life;
        const ease = 1 - Math.pow(1 - u, 3);
        const s = r.baseRadius * (0.7 + ease * 1.45) * extScale;
        r.mesh.visible = s > 0.005;
        r.mesh.scale.setScalar(s);
        r.mesh.lookAt(host.camera.position);
        r.mat.opacity = (1 - u) * (1 - u) * 0.85 * surroundFactor;
      }

      // 7. Step Sparkling Dew Spray Droplets (InstancedMesh)
      let activeDewCount = 0;
      for (let i = 0; i < dewDrops.length; i++) {
        const d = dewDrops[i]!;
        if (!d.active) continue;
        d.age += dt;
        if (d.age >= d.life) {
          d.active = false;
          continue;
        }
        d.vel.y -= 5.8 * dt;
        d.vel.multiplyScalar(Math.exp(-2.2 * dt));
        d.pos.addScaledVector(d.vel, dt);
        const u = d.age / d.life;
        const s = d.baseScale * (1 - u * u) * extScale;
        tempQuat.identity();
        tempVec3.setScalar(Math.max(0.0001, s));
        tempMat.compose(d.pos, tempQuat, tempVec3);
        dewSprayMesh.setMatrixAt(activeDewCount, tempMat);
        activeDewCount++;
      }
      dewSprayMesh.count = activeDewCount;
      dewSprayMesh.visible = show && activeDewCount > 0;
      if (activeDewCount > 0) {
        dewSprayMesh.instanceMatrix.needsUpdate = true;
      }

      // 8. Step Spinning 3D Mint Leaves Drifting on the Breeze
      for (const lf of leafParticles) {
        if (!lf.active) continue;
        lf.age += dt;
        if (lf.age >= lf.life) {
          lf.active = false;
          lf.mesh.visible = false;
          continue;
        }
        const u = lf.age / lf.life;
        // Buoyant fluttering leaf aerodynamics
        lf.vel.x += Math.sin(t * 4.5 + lf.seed) * 1.1 * dt;
        lf.vel.y -= 1.35 * dt;
        lf.vel.multiplyScalar(Math.exp(-1.9 * dt));
        lf.pos.addScaledVector(lf.vel, dt);

        lf.rot.x += lf.rotVel.x * dt;
        lf.rot.y += lf.rotVel.y * dt;
        lf.rot.z += lf.rotVel.z * dt;

        const env = Math.sin(Math.min(1, u) * Math.PI);
        const s = lf.baseScale * Math.pow(Math.max(0, env), 0.55) * extScale;
        lf.mesh.visible = s > 0.005;
        lf.mesh.position.copy(lf.pos);
        lf.mesh.rotation.set(lf.rot.x, lf.rot.y, lf.rot.z);
        lf.mesh.scale.setScalar(s);
      }
    },

    snapToRest(_now, _activeExpression, surroundingsArg) {
      const ext = surroundingsArg ?? (host.isCompact() ? 0 : 1);
      const show = propsSpring.value > 0.02;
      const showExt = show && ext > 0.02;
      mintSprig.visible = show;
      iceCubeGroup.visible = show;
      rimDewGroup.visible = show;
      internalPearlMesh.visible = show;
      bubblesGroup.visible = showExt;
      ringsGroup.visible = false;
      leavesGroup.visible = false;
      dewSprayMesh.visible = false;
      if (!show) return;
      if (!showExt) {
        resetExteriorState();
      }

      mintSprig.scale.setScalar(propsSpring.value);
      mintSprig.rotation.set(sprigBaseRotX, sprigBaseRotY, sprigBaseRotZ);
      iceCubeGroup.scale.setScalar(propsSpring.value);
      iceCubeGroup.rotation.set(iceBaseRotX, iceBaseRotY, iceBaseRotZ);
      rimDewGroup.scale.setScalar(propsSpring.value);
      updateInternalPearls(propsSpring.value, 0, 0, false);

      if (!showExt) return;

      // Keep crisp resting decorative bubbles visible in reduced-motion / static snapshot
      let anyBubble = false;
      for (const b of bubbles) {
        if (b.active) {
          anyBubble = true;
          break;
        }
      }
      if (!anyBubble) spawnRestingBubbles();
    },

    dispose() {
      sound.dispose();
      containerEl?.removeEventListener("pointermove", onContainerPointerMove);
      internalPearlMesh.dispose();
      dewSprayMesh.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}

export const mintTheme: MascotThemeDefinition = {
  spec: SPEC,
  createPlugin: createMintPlugin,
};
