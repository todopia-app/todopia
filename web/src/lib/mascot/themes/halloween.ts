import {
  AdditiveBlending,
  BoxGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  ConeGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  Plane,
  Quaternion,
  Raycaster,
  RingGeometry,
  Shape,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  TorusGeometry,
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
  Expression,
  MascotHost,
  MascotThemeDefinition,
  MascotThemePlugin,
  MascotThemeSpec,
  Spring1D,
} from "../types";
import {
  classifyHalloweenHit,
  evaluateSelfZapReaction,
  evaluateVoltageStep,
  evaluateXRayFlash,
  GHOST_HOME_SPOTS,
  HALLOWEEN_BEAM_HIT_RADIUS,
  HALLOWEEN_GHOST_HIT_RADIUS,
  HALLOWEEN_MAX_GHOSTS,
  HALLOWEEN_OVERCHARGE_DURATION_S,
  HALLOWEEN_OVERCHARGE_VOLTAGE,
  HALLOWEEN_SELF_ZAP_DURATION_S,
  HALLOWEEN_VOLTAGE_DECAY_WINDOW_S,
  HALLOWEEN_XRAY_DURATION_S,
  nextHalloweenColor,
  pointToSegmentDistance2D,
  sampleLightningPath,
  stepGhostBurn,
  stepGhostSteering,
  type Point3Like,
  type VoltageSource,
} from "./halloween-model";

// Halloween (`halloween.css`): Frankenstein's Haunted Tesla Arena — toxic acid-lime glass,
// royal violet binder rings, high-voltage neck bolts with glowing Tesla coils, forehead stitch
// scar, continuous hover Tesla lightning beam to the cursor, elusive dodging parchment ghosts
// that sizzle and vaporize in puffs of smoke when zapped, transient electric shockwave ripples
// on the glass, cartoon X-ray skull electrocution flashes, and an "IT'S ALIVE!" Tesla Storm.

const MAX_SPARKS = 40;
const MAX_SMOKE_PUFFS = 20;
const MAX_STEAM_PUFFS = 18;
const MAX_SHOCK_RINGS = 6;
const ARC_SEGMENTS = 10;
const BURST_ARC_COUNT = 3;

const HALLOWEEN_ZOMBIE_PANELS: EnvPanelSpec[] = [
  { pos: [-5.2, 6.4, 5.8], scale: [8.2, 2.8, 0.2], color: 0xf2ffe6, intensity: 5.3 },
  { pos: [7.6, 2.0, 4.0], scale: [2.6, 8.0, 0.2], color: 0xc27dff, intensity: 5.0 },
  { pos: [-8.5, -2.0, 3.2], scale: [3.6, 7.0, 0.2], color: 0x9bff4d, intensity: 4.4 },
  { pos: [4.2, 8.4, -1.5], scale: [6.8, 2.8, 0.2], color: 0xd8b4ff, intensity: 4.5 },
  { pos: [0.2, -8.2, 4.5], scale: [9.0, 2.8, 0.2], color: 0x7be83c, intensity: 3.9 },
  { pos: [-1.5, 3.8, -8.6], scale: [8.8, 3.6, 0.2], color: 0xe8d4ff, intensity: 4.8 },
  { pos: [7.2, -5.0, -3.2], scale: [4.4, 3.0, 0.2], color: 0xff9b42, intensity: 3.0 },
];

const SPEC: MascotThemeSpec = {
  id: "halloween",
  glassColor: 0x86e04c,
  attenuationColor: 0x2f6e18,
  attenuationDistance: 0.78,
  ringColor: 0x9b6eff,
  ringAttenuationColor: 0x3b187a,
  coreColor: 0x5ca828,
  coreEmissive: 0x458f1a,
  coreEmissiveIntensity: 0.72,
  envDomeColor: 0x12071f,
  envMapIntensity: 2.38,
  ringEnvMapIntensity: 2.45,
  ambientColor: 0xddf5cc,
  ambientIntensity: 0.36,
  keyIntensity: 2.45,
  rimColor: 0xc27dff,
  rimIntensity: 3.3,
  bounceColor: 0x8be04e,
  bounceIntensity: 3.05,
  sparkleColor: 0xd09eff,
  sparkleIntensity: 2.5,
  iridescenceThickness: [180, 640],
  envPanels: HALLOWEEN_ZOMBIE_PANELS,
  floatSpeed: 1.55,
  floatAmp: 0.075,
  replacesDefaultFace: true,
  customCoreGlow: true,
  returnStrength: 4.8,
};

type GhostState = "roaming" | "respawning";

interface HauntedGhost {
  index: number;
  state: GhostState;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  jukeSign: number;
  driftPhase: number;
  panic: number;
  burnProgress: number;
  respawnTimer: number;
  fadeIn: number;
  sizzleSparkCooldown: number;
  outerGroup: Group;
  eyeL: Mesh;
  eyeR: Mesh;
  mouth: Mesh;
  bodyMat: MeshPhysicalMaterial;
  haloMat: SpriteMaterial;
}

interface SparkParticle {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  baseScale: number;
  mesh: Mesh;
  mat: MeshBasicMaterial;
}

interface SmokePuff {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  baseScale: number;
  sprite: Sprite;
  mat: SpriteMaterial;
}

interface ShockRing {
  active: boolean;
  age: number;
  duration: number;
  mesh: Mesh;
  mat: MeshBasicMaterial;
}

interface LightningArcRig {
  active: boolean;
  age: number;
  duration: number;
  seed: number;
  jitterAmp: number;
  arcLift: number;
  followBolts: "none" | "left_to_right" | "right_to_left";
  start: Vector3;
  end: Vector3;
  coreSegments: Mesh[];
  glowSegments: Mesh[];
  coreMat: MeshBasicMaterial;
  glowMat: MeshBasicMaterial;
}

function createRadialGlowTexture(inner: string, mid: string, outer: string): CanvasTexture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
    g.addColorStop(0, inner);
    g.addColorStop(0.42, mid);
    g.addColorStop(0.76, outer);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createHalloweenPlugin(host: MascotHost, initiallyActive: boolean): MascotThemePlugin {
  const disposables: Array<{ dispose(): void }> = [];

  // 1. Frankenstein neck bolts (with glowing Tesla coil rings) + interactive forehead stitch scar
  const boltMat = new MeshPhysicalMaterial({
    color: new Color(0xa8b2c4),
    roughness: 0.16,
    metalness: 0.84,
    clearcoat: 0.9,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.95,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const boltDarkMat = new MeshPhysicalMaterial({
    color: new Color(0x3a2854),
    roughness: 0.25,
    metalness: 0.55,
    clearcoat: 0.6,
    envMapIntensity: 1.3,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const boltCoilMat = new MeshStandardMaterial({
    color: new Color(0x523482),
    emissive: new Color(0x9bff4d),
    emissiveIntensity: 0.28,
    roughness: 0.22,
    metalness: 0.35,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const boltTipMat = new MeshBasicMaterial({
    color: new Color(0xd6ff9e),
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  const stitchMat = new MeshPhysicalMaterial({
    color: new Color(0x1f0d33),
    roughness: 0.28,
    metalness: 0.05,
    clearcoat: 0.45,
    envMapIntensity: 0.4,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const scarLineMat = new MeshStandardMaterial({
    color: new Color(0x2d5e1c),
    roughness: 0.5,
    metalness: 0.0,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  disposables.push(boltMat, boltDarkMat, boltCoilMat, boltTipMat, stitchMat, scarLineMat);

  const collarGeo = new CylinderGeometry(0.115, 0.125, 0.06, 24);
  collarGeo.rotateZ(Math.PI / 2);
  const shaftGeo = new CylinderGeometry(0.068, 0.068, 0.24, 20);
  shaftGeo.rotateZ(Math.PI / 2);
  const headGeo = new CylinderGeometry(0.128, 0.128, 0.11, 6);
  headGeo.rotateZ(Math.PI / 2);
  const coilRingGeo = new TorusGeometry(0.088, 0.017, 10, 22);
  coilRingGeo.rotateY(Math.PI / 2);
  const boltTipGeo = new SphereGeometry(0.044, 14, 12);
  disposables.push(collarGeo, shaftGeo, headGeo, coilRingGeo, boltTipGeo);

  function buildBolt(side: -1 | 1): Group {
    const g = new Group();
    const collar = new Mesh(collarGeo, boltDarkMat);
    collar.position.x = side * 0.02;
    const shaft = new Mesh(shaftGeo, boltMat);
    shaft.position.x = side * 0.11;
    const coilA = new Mesh(coilRingGeo, boltCoilMat);
    coilA.position.x = side * 0.085;
    const coilB = new Mesh(coilRingGeo, boltCoilMat);
    coilB.position.x = side * 0.145;
    const head = new Mesh(headGeo, boltMat);
    head.position.x = side * 0.23;
    const tip = new Mesh(boltTipGeo, boltTipMat);
    tip.position.x = side * 0.295;
    g.add(collar, shaft, coilA, coilB, head, tip);
    return g;
  }

  const leftBolt = buildBolt(-1);
  const rightBolt = buildBolt(1);
  const boltBaseX = PAD_RX - 0.02;
  const boltY = PAD_Y - 0.3;
  leftBolt.position.set(-boltBaseX, boltY, 0);
  rightBolt.position.set(boltBaseX, boltY, 0);

  const stitches = new Group();
  const seamCurve = new CatmullRomCurve3([
    new Vector3(-0.19, -0.04, 0.0),
    new Vector3(-0.06, 0.01, 0.01),
    new Vector3(0.07, 0.03, 0.008),
    new Vector3(0.19, 0.01, -0.004),
  ]);
  const seamGeo = new TubeGeometry(seamCurve, 20, 0.016, 10, false);
  stitches.add(new Mesh(seamGeo, scarLineMat));
  disposables.push(seamGeo);

  const crossGeo = new BoxGeometry(0.024, 0.095, 0.026);
  disposables.push(crossGeo);
  const crossSpecs: Array<[number, number, number, number]> = [
    [-0.1, -0.01, 0.014, 0.24],
    [0.01, 0.02, 0.018, 0.1],
    [0.12, 0.022, 0.012, -0.14],
  ];
  for (const [cx, cy, cz, rot] of crossSpecs) {
    const cross = new Mesh(crossGeo, stitchMat);
    cross.position.set(cx, cy, cz);
    cross.rotation.z = rot;
    stitches.add(cross);
  }
  const stitchBaseX = 0.42;
  const stitchBaseY = PAD_Y + 0.3;
  const stitchBaseZ = superellipsoidZ(stitchBaseX, 0.3) + 0.015;
  stitches.position.set(stitchBaseX, stitchBaseY, stitchBaseZ);
  stitches.rotation.set(-0.08, 0.16, -0.22);

  leftBolt.visible = initiallyActive;
  rightBolt.visible = initiallyActive;
  stitches.visible = initiallyActive;
  host.spinPivot.add(leftBolt, rightBolt, stitches);

  // 2. Cartoon 3D X-Ray Skull inside the blown-glass crystal cavity (opaque => physically refracted!)
  const xraySkullGroup = new Group();
  const xrayBoneMat = new MeshBasicMaterial({
    color: new Color(0xf4ffe8),
  });
  const xrayHollowMat = new MeshBasicMaterial({
    color: new Color(0x132b0d),
  });
  disposables.push(xrayBoneMat, xrayHollowMat);

  const craniumGeo = new SphereGeometry(0.32, 20, 16);
  const cranium = new Mesh(craniumGeo, xrayBoneMat);
  cranium.scale.set(1.06, 0.96, 0.56);
  cranium.position.set(0, 0.08, 0);

  const jawGeo = new BoxGeometry(0.34, 0.2, 0.24);
  const jaw = new Mesh(jawGeo, xrayBoneMat);
  jaw.position.set(0, -0.2, 0.01);

  const socketGeo = new SphereGeometry(0.095, 14, 12);
  const leftSocket = new Mesh(socketGeo, xrayHollowMat);
  leftSocket.scale.set(1.05, 1.0, 0.55);
  leftSocket.position.set(-0.125, 0.05, 0.145);
  const rightSocket = new Mesh(socketGeo, xrayHollowMat);
  rightSocket.scale.set(0.95, 0.92, 0.55);
  rightSocket.position.set(0.125, 0.05, 0.145);

  const noseGeo = new ConeGeometry(0.038, 0.072, 3);
  const nose = new Mesh(noseGeo, xrayHollowMat);
  nose.position.set(0, -0.055, 0.165);

  const toothGapGeo = new BoxGeometry(0.022, 0.09, 0.06);
  for (const tx of [-0.075, 0, 0.075]) {
    const gap = new Mesh(toothGapGeo, xrayHollowMat);
    gap.position.set(tx, -0.245, 0.12);
    xraySkullGroup.add(gap);
  }
  xraySkullGroup.add(cranium, jaw, leftSocket, rightSocket, nose);
  xraySkullGroup.position.set(0, PAD_Y + 0.02, 0.02);
  xraySkullGroup.visible = false;
  host.spinPivot.add(xraySkullGroup);
  disposables.push(craniumGeo, jawGeo, socketGeo, noseGeo, toothGapGeo);

  // 2b. Overheated crimson blush flush shell (wraps the crystal gently during self-zap blush!)
  const blushShellGeo = createSmoothSquircleGeometry(PAD_RX * 1.012, PAD_RY * 1.012, PAD_RZ * 1.012, 32, 16);
  const blushShellMat = new MeshBasicMaterial({
    color: new Color(0xff284d),
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const blushShell = new Mesh(blushShellGeo, blushShellMat);
  blushShell.position.y = PAD_Y;
  blushShell.visible = false;
  host.spinPivot.add(blushShell);
  disposables.push(blushShellGeo, blushShellMat);

  // 3. Googly zombie eyes, play-dead X-eyes, crooked mouth & bouncy pink tongue
  const scleraMat = new MeshStandardMaterial({
    color: new Color(0xf4ffd4),
    emissive: new Color(0xd8ff80),
    emissiveIntensity: 0.45,
    roughness: 0.16,
    metalness: 0.0,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const lidMat = new MeshPhysicalMaterial({
    color: new Color(0x55a82c),
    roughness: 0.14,
    metalness: 0.05,
    clearcoat: 0.9,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.5,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const tongueMat = new MeshPhysicalMaterial({
    color: new Color(0xe85ca8),
    emissive: new Color(0x5c113a),
    emissiveIntensity: 0.35,
    roughness: 0.22,
    metalness: 0.0,
    clearcoat: 0.85,
    clearcoatRoughness: 0.08,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const catchMat = new MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  disposables.push(scleraMat, lidMat, tongueMat, catchMat);

  const leftEye = new Group();
  const bigScleraGeo = new SphereGeometry(0.165, 24, 20);
  const bigRingGeo = new SphereGeometry(0.178, 24, 20);
  const bigSclera = new Mesh(bigScleraGeo, scleraMat);
  bigSclera.scale.set(1, 1.06, 0.36);
  const bigOutline = new Mesh(bigRingGeo, host.inkMaterial);
  bigOutline.scale.set(1, 1.06, 0.3);
  bigOutline.position.z = -0.01;
  leftEye.add(bigOutline, bigSclera);

  const leftPupil = new Group();
  const bigPupilGeo = new SphereGeometry(0.068, 18, 16);
  const bigPupilMesh = new Mesh(bigPupilGeo, host.inkMaterial);
  bigPupilMesh.scale.set(1, 1, 0.45);
  const bigCatchGeo = new SphereGeometry(0.024, 12, 10);
  const bigCatch = new Mesh(bigCatchGeo, catchMat);
  bigCatch.position.set(0.026, 0.032, 0.028);
  leftPupil.add(bigPupilMesh, bigCatch);
  leftPupil.position.z = 0.055;
  leftEye.add(leftPupil);
  disposables.push(bigScleraGeo, bigRingGeo, bigPupilGeo, bigCatchGeo);

  const rightEye = new Group();
  const smallScleraGeo = new SphereGeometry(0.132, 24, 20);
  const smallRingGeo = new SphereGeometry(0.145, 24, 20);
  const smallSclera = new Mesh(smallScleraGeo, scleraMat);
  smallSclera.scale.set(1.04, 0.96, 0.36);
  const smallOutline = new Mesh(smallRingGeo, host.inkMaterial);
  smallOutline.scale.set(1.04, 0.96, 0.3);
  smallOutline.position.z = -0.01;
  rightEye.add(smallOutline, smallSclera);

  const rightPupil = new Group();
  const smallPupilGeo = new SphereGeometry(0.052, 18, 16);
  const smallPupilMesh = new Mesh(smallPupilGeo, host.inkMaterial);
  smallPupilMesh.scale.set(1, 1, 0.45);
  const smallCatchGeo = new SphereGeometry(0.019, 12, 10);
  const smallCatch = new Mesh(smallCatchGeo, catchMat);
  smallCatch.position.set(0.02, 0.024, 0.024);
  rightPupil.add(smallPupilMesh, smallCatch);
  rightPupil.position.set(0, -0.015, 0.05);
  rightEye.add(rightPupil);

  const lidShape = new Shape();
  lidShape.moveTo(-0.155, 0.015);
  lidShape.quadraticCurveTo(0, -0.02, 0.155, 0.04);
  lidShape.quadraticCurveTo(0.13, 0.175, 0, 0.17);
  lidShape.quadraticCurveTo(-0.14, 0.165, -0.155, 0.015);
  const lidGeo = new ExtrudeGeometry(lidShape, {
    depth: 0.03,
    bevelEnabled: true,
    bevelThickness: 0.014,
    bevelSize: 0.01,
    bevelSegments: 4,
    curveSegments: 16,
  });
  const lidMesh = new Mesh(lidGeo, lidMat);
  lidMesh.position.set(0, 0.005, 0.042);
  rightEye.add(lidMesh);
  disposables.push(smallScleraGeo, smallRingGeo, smallPupilGeo, smallCatchGeo, lidGeo);

  const barGeo = new CylinderGeometry(0.032, 0.032, 0.25, 14);
  disposables.push(barGeo);
  function buildXEye(): Group {
    const g = new Group();
    const b1 = new Mesh(barGeo, host.inkMaterial);
    b1.rotation.z = Math.PI / 4;
    b1.scale.set(1, 1, 0.55);
    const b2 = new Mesh(barGeo, host.inkMaterial);
    b2.rotation.z = -Math.PI / 4;
    b2.scale.set(1, 1, 0.55);
    g.add(b1, b2);
    return g;
  }
  const leftXEye = buildXEye();
  const rightXEye = buildXEye();

  const idleCurve = new CatmullRomCurve3([
    new Vector3(-0.2, 0.02, 0),
    new Vector3(-0.1, -0.03, 0.01),
    new Vector3(0.0, 0.01, 0.014),
    new Vector3(0.1, -0.035, 0.01),
    new Vector3(0.21, 0.03, 0),
  ]);
  const idleMouthGeo = new TubeGeometry(idleCurve, 26, 0.026, 12, false);
  const idleMouth = new Mesh(idleMouthGeo, host.inkMaterial);
  disposables.push(idleMouthGeo);

  const grinGroup = new Group();
  const grinShape = new Shape();
  grinShape.moveTo(-0.23, 0.03);
  grinShape.quadraticCurveTo(0, 0.06, 0.24, 0.01);
  grinShape.bezierCurveTo(0.22, -0.15, -0.18, -0.17, -0.23, 0.03);
  const grinGeo = new ExtrudeGeometry(grinShape, {
    depth: 0.018,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.01,
    bevelSegments: 4,
    curveSegments: 18,
  });
  grinGeo.center();
  grinGroup.add(new Mesh(grinGeo, host.mouthCavityMaterial));

  const toothGeo = new BoxGeometry(0.068, 0.056, 0.026);
  const toothMesh = new Mesh(toothGeo, scleraMat);
  toothMesh.position.set(-0.075, 0.042, 0.015);
  toothMesh.rotation.z = -0.1;
  grinGroup.add(toothMesh);

  const tongueShape = new Shape();
  tongueShape.moveTo(-0.07, 0.01);
  tongueShape.quadraticCurveTo(0.0, 0.02, 0.07, 0.01);
  tongueShape.bezierCurveTo(0.085, -0.14, -0.085, -0.14, -0.07, 0.01);
  const tongueGeo = new ExtrudeGeometry(tongueShape, {
    depth: 0.024,
    bevelEnabled: true,
    bevelThickness: 0.016,
    bevelSize: 0.012,
    bevelSegments: 5,
    curveSegments: 16,
  });
  tongueGeo.center();
  const tongue = new Mesh(tongueGeo, tongueMat);
  tongue.position.set(0.085, -0.08, 0.024);
  tongue.rotation.z = 0.18;
  grinGroup.add(tongue);
  disposables.push(grinGeo, toothGeo, tongueGeo);

  leftEye.position.set(-host.eyeSpacing - 0.03, host.eyeY + 0.02, 0.006);
  rightEye.position.set(host.eyeSpacing + 0.03, host.eyeY - 0.005, 0.006);
  leftXEye.position.set(-host.eyeSpacing - 0.02, host.eyeY + 0.01, 0.014);
  rightXEye.position.set(host.eyeSpacing + 0.02, host.eyeY + 0.01, 0.014);
  idleMouth.position.set(0, -0.31, 0.006);
  grinGroup.position.set(0, -0.33, 0.008);
  leftEye.visible = false;
  rightEye.visible = false;
  leftXEye.visible = false;
  rightXEye.visible = false;
  idleMouth.visible = false;
  grinGroup.visible = false;

  // Rosy cartoon blush cheeks right under Frankenstein's googly eyes
  const blushCheekGeo = new SphereGeometry(0.105, 16, 12);
  const blushCheekMat = new MeshBasicMaterial({
    color: new Color(0xff3b70),
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const leftBlush = new Mesh(blushCheekGeo, blushCheekMat);
  leftBlush.position.set(-host.eyeSpacing - 0.13, host.eyeY - 0.19, 0.014);
  leftBlush.scale.set(1.38, 0.72, 0.16);
  leftBlush.visible = false;
  const rightBlush = new Mesh(blushCheekGeo, blushCheekMat);
  rightBlush.position.set(host.eyeSpacing + 0.13, host.eyeY - 0.19, 0.014);
  rightBlush.scale.set(1.38, 0.72, 0.16);
  rightBlush.visible = false;
  disposables.push(blushCheekGeo, blushCheekMat);

  host.faceGroup.add(leftEye, rightEye, leftXEye, rightXEye, idleMouth, grinGroup, leftBlush, rightBlush);

  // 4. Haunted Aura + 5 Elusive Dodging & Burnable 3D Parchment Ghosts
  const auraTex = createRadialGlowTexture(
    "rgba(180, 255, 115, 0.65)",
    "rgba(182, 118, 255, 0.34)",
    "rgba(128, 70, 210, 0.08)",
  );
  const ghostGlowTex = createRadialGlowTexture(
    "rgba(248, 244, 232, 0.85)",
    "rgba(186, 255, 165, 0.34)",
    "rgba(176, 124, 255, 0.08)",
  );
  const cursorSparkTex = createRadialGlowTexture(
    "rgba(255, 255, 255, 0.96)",
    "rgba(198, 134, 255, 0.58)",
    "rgba(155, 255, 77, 0.14)",
  );
  const smokeTex = createRadialGlowTexture(
    "rgba(218, 185, 255, 0.68)",
    "rgba(140, 102, 185, 0.34)",
    "rgba(70, 48, 102, 0.06)",
  );
  const steamTex = createRadialGlowTexture(
    "rgba(255, 245, 248, 0.9)",
    "rgba(255, 206, 220, 0.46)",
    "rgba(255, 160, 190, 0.08)",
  );
  const auraMat = new SpriteMaterial({
    map: auraTex,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: AdditiveBlending,
  });
  const auraSprite = new Sprite(auraMat);
  auraSprite.position.set(0, PAD_Y, -0.62);
  auraSprite.scale.setScalar(2.45);
  auraSprite.visible = false;
  host.mascotRoot.add(auraSprite);

  const cursorSparkMat = new SpriteMaterial({
    map: cursorSparkTex,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: AdditiveBlending,
  });
  const cursorSparkSprite = new Sprite(cursorSparkMat);
  cursorSparkSprite.scale.setScalar(0.32);
  cursorSparkSprite.visible = false;
  host.scene.add(cursorSparkSprite);
  disposables.push(auraTex, ghostGlowTex, cursorSparkTex, smokeTex, steamTex, auraMat, cursorSparkMat);

  const ghostLatheGeo = new LatheGeometry(
    [
      new Vector2(0.001, 0.124),
      new Vector2(0.056, 0.114),
      new Vector2(0.09, 0.075),
      new Vector2(0.096, 0.01),
      new Vector2(0.104, -0.058),
      new Vector2(0.12, -0.112),
      new Vector2(0.076, -0.1),
      new Vector2(0.001, -0.108),
    ],
    18,
  );
  const ghostEyeGeo = new SphereGeometry(0.019, 10, 8);
  const ghostMouthGeo = new SphereGeometry(0.015, 10, 8);
  const ghostEyeMat = new MeshBasicMaterial({
    color: new Color(0x180a29),
    transparent: true,
    opacity: 0.96,
    depthWrite: true,
  });
  disposables.push(ghostLatheGeo, ghostEyeGeo, ghostMouthGeo, ghostEyeMat);

  let isCompact = host.isCompact();
  let lastSurroundings = isCompact ? 0 : 1;
  const showInitialExterior = initiallyActive && !isCompact;
  const outerGhostsGroup = new Group();
  outerGhostsGroup.visible = showInitialExterior;
  host.scene.add(outerGhostsGroup);

  const ghosts: HauntedGhost[] = [];
  for (let i = 0; i < HALLOWEEN_MAX_GHOSTS; i++) {
    const home = GHOST_HOME_SPOTS[i]!;
    const outerGroup = new Group();
    const bodyMat = new MeshPhysicalMaterial({
      color: new Color(0xf8f3e6),
      emissive: new Color(i % 2 === 0 ? 0xb8ff8c : 0xc696ff),
      emissiveIntensity: 0.34,
      roughness: 0.34,
      metalness: 0.0,
      clearcoat: 0.4,
      transparent: true,
      opacity: 0.94,
      depthWrite: true,
    });
    const haloMat = new SpriteMaterial({
      map: ghostGlowTex,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    disposables.push(bodyMat, haloMat);

    const sheet = new Mesh(ghostLatheGeo, bodyMat);
    const eyeL = new Mesh(ghostEyeGeo, ghostEyeMat);
    eyeL.position.set(-0.03, 0.034, 0.088);
    eyeL.scale.set(0.85, 1.2, 0.6);
    const eyeR = new Mesh(ghostEyeGeo, ghostEyeMat);
    eyeR.position.set(0.03, 0.034, 0.088);
    eyeR.scale.set(0.85, 1.2, 0.6);
    const mouth = new Mesh(ghostMouthGeo, ghostEyeMat);
    mouth.position.set(0, -0.008, 0.09);
    mouth.scale.set(0.85, 1.15, 0.55);
    const halo = new Sprite(haloMat);
    halo.scale.setScalar(0.42);
    halo.position.z = -0.03;

    outerGroup.add(halo, sheet, eyeL, eyeR, mouth);
    outerGroup.position.set(home.x, home.y, home.z);
    outerGhostsGroup.add(outerGroup);

    ghosts.push({
      index: i,
      state: "roaming",
      x: home.x,
      y: home.y,
      z: home.z,
      vx: 0,
      vy: 0,
      jukeSign: i % 2 === 0 ? 1 : -1,
      driftPhase: i * 1.35 + 0.4,
      panic: 0,
      burnProgress: 0,
      respawnTimer: 0,
      fadeIn: 1,
      sizzleSparkCooldown: 0,
      outerGroup,
      eyeL,
      eyeR,
      mouth,
      bodyMat,
      haloMat,
    });
  }

  // 5. Transient Electric Shockwave Rings on the curved glass (replaces sticky splats!)
  const shockRingGeo = new RingGeometry(0.07, 0.105, 24);
  disposables.push(shockRingGeo);
  const shockRings: ShockRing[] = [];
  const shockGroup = new Group();
  shockGroup.visible = showInitialExterior;
  host.spinPivot.add(shockGroup);
  for (let i = 0; i < MAX_SHOCK_RINGS; i++) {
    const mat = new MeshBasicMaterial({
      color: new Color(0xc27dff),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    disposables.push(mat);
    const mesh = new Mesh(shockRingGeo, mat);
    mesh.visible = false;
    shockGroup.add(mesh);
    shockRings.push({ active: false, age: 0, duration: 0.36, mesh, mat });
  }

  // 6. Pre-allocated Dynamic 3D Jagged Lightning Arcs:
  //    - `liveBeamArc`: continuous live hover Tesla beam from nearer bolt -> cursor
  //    - `burnBranchArc`: scorching orange-white lock-on arc directly onto a zapped ghost!
  //    - `burstArcs[0..2]`: click / bolt / Overcharge / chain-lightning burst arcs
  const lightningGroup = new Group();
  lightningGroup.visible = showInitialExterior;
  host.scene.add(lightningGroup);

  const arcCoreGeo = new CylinderGeometry(0.015, 0.015, 1, 6);
  const arcGlowGeo = new CylinderGeometry(0.044, 0.044, 1, 6);
  disposables.push(arcCoreGeo, arcGlowGeo);

  function buildArcRig(glowHex: number, seedBase: number): LightningArcRig {
    const coreMat = new MeshBasicMaterial({
      color: new Color(0xf4ffe8),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    const glowMat = new MeshBasicMaterial({
      color: new Color(glowHex),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    disposables.push(coreMat, glowMat);

    const coreSegments: Mesh[] = [];
    const glowSegments: Mesh[] = [];
    for (let s = 0; s < ARC_SEGMENTS; s++) {
      const cMesh = new Mesh(arcCoreGeo, coreMat);
      const gMesh = new Mesh(arcGlowGeo, glowMat);
      cMesh.visible = false;
      gMesh.visible = false;
      lightningGroup.add(gMesh, cMesh);
      coreSegments.push(cMesh);
      glowSegments.push(gMesh);
    }

    return {
      active: false,
      age: 0,
      duration: 0.24,
      seed: seedBase,
      jitterAmp: 0.16,
      arcLift: 0.4,
      followBolts: "none",
      start: new Vector3(),
      end: new Vector3(),
      coreSegments,
      glowSegments,
      coreMat,
      glowMat,
    };
  }

  const liveBeamArc = buildArcRig(0xc27dff, 101);
  const burnBranchArc = buildArcRig(0xff8c2b, 202);
  const burstArcs: LightningArcRig[] = [];
  for (let a = 0; a < BURST_ARC_COUNT; a++) {
    burstArcs.push(buildArcRig(a % 2 === 0 ? 0xc27dff : 0x9bff4d, a * 31 + 17));
  }

  // 7. Pre-allocated Sparks + Rising Vaporized Ghost Smoke Puffs
  const fxGroup = new Group();
  fxGroup.visible = showInitialExterior;
  host.scene.add(fxGroup);

  const sparkGeo = new OctahedronGeometry(0.036, 0);
  disposables.push(sparkGeo);
  const sparks: SparkParticle[] = [];
  for (let i = 0; i < MAX_SPARKS; i++) {
    const mat = new MeshBasicMaterial({
      color: new Color(0x9bff4d),
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    disposables.push(mat);
    const mesh = new Mesh(sparkGeo, mat);
    mesh.visible = false;
    fxGroup.add(mesh);
    sparks.push({
      active: false,
      age: 0,
      life: 0.5,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      gravity: 1.8,
      baseScale: 1,
      mesh,
      mat,
    });
  }

  const smokePuffs: SmokePuff[] = [];
  for (let i = 0; i < MAX_SMOKE_PUFFS; i++) {
    const mat = new SpriteMaterial({
      map: smokeTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    disposables.push(mat);
    const sprite = new Sprite(mat);
    sprite.visible = false;
    fxGroup.add(sprite);
    smokePuffs.push({
      active: false,
      age: 0,
      life: 0.85,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      baseScale: 0.32,
      sprite,
      mat,
    });
  }

  const steamPuffs: SmokePuff[] = [];
  for (let i = 0; i < MAX_STEAM_PUFFS; i++) {
    const mat = new SpriteMaterial({
      map: steamTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    disposables.push(mat);
    const sprite = new Sprite(mat);
    sprite.visible = false;
    fxGroup.add(sprite);
    steamPuffs.push({
      active: false,
      age: 0,
      life: 0.62,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      baseScale: 0.24,
      sprite,
      mat,
    });
  }

  // 8. Physics, Voltage, Raycasting & State
  let active = initiallyActive;
  let reducedMotionActive = false;

  const propsSpring: Spring1D = { value: initiallyActive ? 1 : 0, velocity: 0, target: initiallyActive ? 1 : 0 };
  const boltJoltSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const playDeadTiltSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const eyePopSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const stitchJiggleSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const pupilLeftX: Spring1D = { value: 0, velocity: 0, target: 0 };
  const pupilLeftY: Spring1D = { value: 0, velocity: 0, target: 0 };
  const pupilRightX: Spring1D = { value: 0, velocity: 0, target: 0 };
  const pupilRightY: Spring1D = { value: 0, velocity: 0, target: 0 };
  const zEyesSpring: Spring1D = { value: initiallyActive ? 1 : 0, velocity: 0, target: initiallyActive ? 1 : 0 };
  const zXEyesSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const zIdleMouthSpring: Spring1D = { value: initiallyActive ? 1 : 0, velocity: 0, target: initiallyActive ? 1 : 0 };
  const zGrinSpring: Spring1D = { value: 0, velocity: 0, target: 0 };

  let boltSpinAngle = 0;
  let boltSpinVel = 0;
  let pupilSpinPhase = 0;
  let pupilSpinVel = 0;
  let nextTwitchAt = performance.now() + 3000 + Math.random() * 3500;
  let twitchImpulse = 0;

  let voltage = 0;
  let voltageDisplay = 0;
  let lastChargeAtS = 0;
  let overchargeElapsed = -1;
  let overchargePendingCollapse = false;
  let overchargeChainCount = 0;
  let xrayElapsed = -1;
  let xrayDuration = HALLOWEEN_XRAY_DURATION_S;
  let selfZapElapsed = -1;
  let selfZapTier = 0;
  let lastSelfZapAtS = 0;
  let boltSteamAccum = 0;
  let colorCounter = 0;
  let keyboardCycle = 0;
  let sparkCursor = 0;
  let smokeCursor = 0;
  let steamCursor = 0;
  let shockCursor = 0;
  let beamClickBoost = 0;

  const toxicLime = new Color(0xb2ff59);
  const zapViolet = new Color(0xc77dff);
  const scorchOrange = new Color(0xff7d1a);
  const blushRed = new Color(0xff2644);
  const blushGlassColor = new Color(0xff3b5c);
  const blushAttenColor = new Color(0x8c0c24);
  const blushCoreEmissive = new Color(0xff1438);
  const baseGlassColor = new Color(SPEC.glassColor);
  const baseAttenColor = new Color(SPEC.attenuationColor);
  const baseCoreColor = new Color(SPEC.coreColor);
  const baseCoreEmissive = new Color(SPEC.coreEmissive);
  const whiteHot = new Color(0xfffbe6);
  const padGlassMat = host.padMesh.material instanceof MeshPhysicalMaterial ? host.padMesh.material : null;
  const ghostBaseColor = new Color(0xf8f3e6);
  const ghostPanicTint = new Color(0xdce8ff);
  const ghostLimeEmissive = new Color(0xb8ff8c);
  const ghostVioletEmissive = new Color(0xc696ff);
  const coilIdleColor = new Color(0x523482);
  const coilMidColor = new Color(0x9bff4d);
  const coilHotColor = new Color(0xe0a8ff);
  const upAxis = new Vector3(0, 1, 0);
  const zAxis = new Vector3(0, 0, 1);

  // Reusable scratch objects (zero per-frame heap churn)
  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const hoverPlane = new Plane(new Vector3(0, 0, 1), -0.25);
  const hoverWorld = new Vector3();
  const leftBoltWorld = new Vector3();
  const rightBoltWorld = new Vector3();
  const tmpA = new Vector3();
  const tmpB = new Vector3();
  const tmpDir = new Vector3();
  const tmpMid = new Vector3();
  const tmpQuat = new Quaternion();

  let hoverClientX = 0;
  let hoverClientY = 0;
  let hasHoverClient = false;
  let pointerInside = false;

  const hoverTargetEl = host.canvas.parentElement ?? host.canvas;
  const onHoverPointerMove = (e: PointerEvent) => {
    if (!active) return;
    hoverClientX = e.clientX;
    hoverClientY = e.clientY;
    hasHoverClient = true;
    pointerInside = true;
  };
  hoverTargetEl.addEventListener("pointermove", onHoverPointerMove, { passive: true });

  function setRayFromClient(clientX?: number, clientY?: number): boolean {
    if (clientX === undefined || clientY === undefined) return false;
    const rect = host.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, host.camera);
    return true;
  }

  function updateBoltWorldPositions() {
    tmpA.set(-0.3, 0, 0);
    leftBoltWorld.copy(tmpA);
    leftBolt.localToWorld(leftBoltWorld);

    tmpA.set(0.3, 0, 0);
    rightBoltWorld.copy(tmpA);
    rightBolt.localToWorld(rightBoltWorld);
  }

  function triggerXRay(duration = HALLOWEEN_XRAY_DURATION_S) {
    if (reducedMotionActive) return;
    xrayElapsed = 0;
    xrayDuration = duration;
  }

  function fireBurstArc(
    arcIndex: number,
    start: Vector3,
    end: Vector3,
    duration: number,
    jitterAmp: number,
    arcLift: number,
    glowHex: number,
    followBolts: "none" | "left_to_right" | "right_to_left" = "none",
  ) {
    if (reducedMotionActive) return;
    const arc = burstArcs[arcIndex % BURST_ARC_COUNT]!;
    arc.active = true;
    arc.age = 0;
    arc.duration = duration;
    arc.seed = Math.floor(Math.random() * 10000) + arcIndex * 31;
    arc.jitterAmp = jitterAmp;
    arc.arcLift = arcLift;
    arc.followBolts = followBolts;
    arc.start.copy(start);
    arc.end.copy(end);
    arc.glowMat.color.setHex(glowHex);
  }

  function updateLightningArcMesh(
    arc: LightningArcRig,
    points: Point3Like[],
    coreOp: number,
    glowOp: number,
    thicknessScale = 1,
  ) {
    arc.coreMat.opacity = coreOp;
    arc.glowMat.opacity = glowOp;
    for (let s = 0; s < ARC_SEGMENTS; s++) {
      const p0 = points[s]!;
      const p1 = points[s + 1]!;
      tmpA.set(p0.x, p0.y, p0.z);
      tmpB.set(p1.x, p1.y, p1.z);
      tmpDir.subVectors(tmpB, tmpA);
      const len = Math.max(0.001, tmpDir.length());
      tmpMid.addVectors(tmpA, tmpB).multiplyScalar(0.5);
      tmpDir.multiplyScalar(1 / len);
      tmpQuat.setFromUnitVectors(upAxis, tmpDir);

      const cMesh = arc.coreSegments[s]!;
      const gMesh = arc.glowSegments[s]!;
      cMesh.visible = true;
      gMesh.visible = true;
      cMesh.position.copy(tmpMid);
      gMesh.position.copy(tmpMid);
      cMesh.quaternion.copy(tmpQuat);
      gMesh.quaternion.copy(tmpQuat);
      cMesh.scale.set(thicknessScale, len, thicknessScale);
      gMesh.scale.set(thicknessScale, len, thicknessScale);
    }
  }

  function hideLightningArc(arc: LightningArcRig) {
    arc.active = false;
    arc.coreMat.opacity = 0;
    arc.glowMat.opacity = 0;
    for (let s = 0; s < ARC_SEGMENTS; s++) {
      arc.coreSegments[s]!.visible = false;
      arc.glowSegments[s]!.visible = false;
    }
  }

  function spawnSparks(worldOrigin: Vector3, hex: number, count: number, boost = 1, upwardBias = 0.55) {
    if (reducedMotionActive) return;
    for (let i = 0; i < count; i++) {
      const sp = sparks[sparkCursor % MAX_SPARKS]!;
      sparkCursor++;
      const angle = (i / Math.max(1, count)) * Math.PI * 2 + Math.random() * 0.55;
      const speed = (1.1 + Math.random() * 1.55) * boost;
      sp.active = true;
      sp.age = 0;
      sp.life = 0.36 + Math.random() * 0.32;
      sp.x = worldOrigin.x;
      sp.y = worldOrigin.y;
      sp.z = worldOrigin.z + 0.04;
      sp.vx = Math.cos(angle) * speed;
      sp.vy = Math.sin(angle) * speed + upwardBias * boost;
      sp.vz = 0.3 + Math.random() * 0.85;
      sp.gravity = 1.9;
      sp.baseScale = 0.68 + Math.random() * 0.65;
      sp.mat.color.setHex(i % 3 === 0 ? 0xf4ffe8 : hex);
      sp.mat.opacity = 0.96;
      sp.mesh.visible = true;
      sp.mesh.position.set(sp.x, sp.y, sp.z);
      sp.mesh.scale.setScalar(sp.baseScale);
    }
  }

  function spawnSmokeBurst(worldOrigin: Vector3, count = 4) {
    if (reducedMotionActive) return;
    for (let i = 0; i < count; i++) {
      const p = smokePuffs[smokeCursor % MAX_SMOKE_PUFFS]!;
      smokeCursor++;
      p.active = true;
      p.age = 0;
      p.life = 0.65 + Math.random() * 0.35;
      p.x = worldOrigin.x + (Math.random() - 0.5) * 0.18;
      p.y = worldOrigin.y + (Math.random() - 0.5) * 0.14;
      p.z = worldOrigin.z + 0.04;
      p.vx = (Math.random() - 0.5) * 0.45;
      p.vy = 0.65 + Math.random() * 0.55;
      p.baseScale = 0.28 + Math.random() * 0.18;
      p.mat.opacity = 0.78;
      p.sprite.visible = true;
      p.sprite.position.set(p.x, p.y, p.z);
      p.sprite.scale.setScalar(p.baseScale);
    }
  }

  function spawnBoltSteam(side: -1 | 1, intensity = 1) {
    if (reducedMotionActive) return;
    const p = steamPuffs[steamCursor % MAX_STEAM_PUFFS]!;
    steamCursor++;
    const origin = side < 0 ? leftBoltWorld : rightBoltWorld;
    p.active = true;
    p.age = 0;
    p.life = 0.54 + Math.random() * 0.24;
    p.x = origin.x + side * 0.04;
    p.y = origin.y + (Math.random() - 0.5) * 0.06;
    p.z = origin.z + 0.06;
    p.vx = side * (1.25 + Math.random() * 0.65) * intensity;
    p.vy = 0.55 + Math.random() * 0.55;
    p.baseScale = (0.18 + Math.random() * 0.12) * Math.min(1.4, 0.85 + intensity * 0.35);
    p.mat.opacity = 0.88;
    p.sprite.visible = true;
    p.sprite.position.set(p.x, p.y, p.z);
    p.sprite.scale.setScalar(p.baseScale);
  }

  function triggerSelfZap(impactWorld: Vector3, impactLocal: Vector3 | null, nowSec: number, fromFace: boolean) {
    // Escalate comedy heat tier 1 -> 2 -> 3 on repeated pokes within 3.6 s
    if (nowSec - lastSelfZapAtS > 3.6 || selfZapTier >= 3) {
      selfZapTier = 1;
    } else {
      selfZapTier++;
    }
    lastSelfZapAtS = nowSec;
    selfZapElapsed = 0;
    boltSteamAccum = 0;

    updateBoltWorldPositions();

    // BOTH neck bolts zap straight back into Frankenstein's own body/head!
    const arcColor = selfZapTier >= 2 ? 0xff4d7a : 0xc27dff;
    fireBurstArc(0, leftBoltWorld, impactWorld, 0.32, 0.16, 0.18, arcColor);
    fireBurstArc(1, rightBoltWorld, impactWorld, 0.32, 0.16, 0.18, 0x9bff4d);
    if (selfZapTier >= 2) {
      fireBurstArc(2, leftBoltWorld, rightBoltWorld, 0.36, 0.22, 0.62, 0xff5a7a, "left_to_right");
    }

    if (impactLocal) {
      spawnShockRing(impactLocal, arcColor);
    }
    spawnSparks(impactWorld, 0xff5e8a, 8 + selfZapTier * 2, 1.05 + selfZapTier * 0.12, 0.55);
    spawnBoltSteam(-1, 0.9 + selfZapTier * 0.25);
    spawnBoltSteam(1, 0.9 + selfZapTier * 0.25);

    triggerXRay(selfZapTier >= 2 ? 0.38 : 0.26);
    boltJoltSpring.value = 1.0 + selfZapTier * 0.12;
    boltJoltSpring.velocity = 4.2 + selfZapTier * 1.1;
    boltSpinVel = (selfZapTier % 2 === 0 ? 1 : -1) * (18 + selfZapTier * 4);
    eyePopSpring.velocity = 5.4 + selfZapTier * 1.3;
    pupilSpinVel = (selfZapTier % 2 === 0 ? 1 : -1) * (16 + selfZapTier * 4);

    if (selfZapTier >= 3) {
      // Tier 3 Short-Circuit Meltdown: beet-red overheat + smoking bolts + comedic play-dead flop!
      host.setExpression("playdead", 1550);
      host.hopSpring.velocity = 3.6;
      host.lungeSpring.velocity = 5.4;
      host.squashSpring.value = 0.82;
      host.squashSpring.velocity = 6.6;
      host.spinVel.z = -4.2;
      host.spinVel.y = -2.2;
    } else {
      // Tier 1-2: sheepish blushing grin with popping googly eyes & front-facing wobble!
      host.setExpression(fromFace && selfZapTier === 1 ? "surprised" : "happy", 1450);
      host.hopSpring.velocity = 3.8 + selfZapTier * 0.4;
      host.lungeSpring.velocity = 6.4;
      host.squashSpring.value = 0.84;
      host.squashSpring.velocity = 6.8;
      host.spinVel.y = (impactWorld.x <= 0 ? -1 : 1) * 3.2;
      host.spinVel.z = (impactWorld.x <= 0 ? 1 : -1) * 2.4;
    }
  }

  function spawnShockRing(localPoint: Vector3, hex: number) {
    if (reducedMotionActive) return;
    const ring = shockRings[shockCursor % MAX_SHOCK_RINGS]!;
    shockCursor++;
    const yLocal = localPoint.y - PAD_Y;
    const zSurf = superellipsoidZ(localPoint.x, yLocal);
    const n = superellipsoidNormal(localPoint.x, yLocal, zSurf);
    ring.active = true;
    ring.age = 0;
    ring.duration = 0.38;
    ring.mat.color.setHex(hex);
    ring.mat.opacity = 0.95;
    ring.mesh.visible = true;
    ring.mesh.position.set(localPoint.x + n.x * 0.018, localPoint.y + n.y * 0.018, zSurf + n.z * 0.018);
    ring.mesh.quaternion.setFromUnitVectors(zAxis, n);
    ring.mesh.scale.setScalar(0.35);
  }

  function vaporizeGhost(g: HauntedGhost, nowSec: number, triggerVoltage = true) {
    tmpB.set(g.x, g.y, g.z);
    g.state = "respawning";
    g.burnProgress = 0;
    g.panic = 0;
    g.fadeIn = 0;
    g.respawnTimer = 2.2 + Math.random() * 1.1;
    g.outerGroup.visible = false;

    // Dramatic electric burn explosion + rising cartoon ghost smoke!
    spawnSparks(tmpB, 0xff8c2b, 8, 1.25, 0.55);
    spawnSparks(tmpB, 0xc27dff, 6, 1.1, 0.4);
    spawnSmokeBurst(tmpB, 4);

    updateBoltWorldPositions();
    const srcBolt = g.x <= 0 ? leftBoltWorld : rightBoltWorld;
    fireBurstArc(2, srcBolt, tmpB, 0.24, 0.18, 0.14, 0xff8c2b);

    boltJoltSpring.value = Math.max(boltJoltSpring.value, 0.9);
    boltJoltSpring.velocity += 3.2;
    boltSpinVel = (g.x <= 0 ? -1 : 1) * 20;
    host.setExpression("happy", 1200);
    host.hopSpring.velocity = Math.max(host.hopSpring.velocity, 3.6);
    host.squashSpring.value = 0.86;
    host.squashSpring.velocity = 6.0;

    if (triggerVoltage) {
      advanceVoltage("ghost_burn", nowSec);
    }
  }

  function triggerOvercharge(nowSec: number) {
    overchargeElapsed = 0;
    overchargePendingCollapse = true;
    overchargeChainCount = 0;
    lastChargeAtS = nowSec;
    boltJoltSpring.value = 1.25;
    boltJoltSpring.velocity = 5.4;
    boltSpinVel = 28;
    eyePopSpring.velocity = 5.5;
    pupilSpinVel = 22;

    triggerXRay(0.75);
    host.setExpression("happy", 1550);
    host.hopSpring.velocity = 5.2;
    host.lungeSpring.velocity = 9.0;
    host.squashSpring.value = 0.8;
    host.squashSpring.velocity = 8.4;
    host.spinVel.y = (Math.random() > 0.5 ? 1 : -1) * 3.2;
    host.spinVel.x = -1.6;
    host.resetClickCount();

    updateBoltWorldPositions();
    fireBurstArc(0, leftBoltWorld, rightBoltWorld, 0.45, 0.24, 0.72, 0xc27dff, "left_to_right");
    fireBurstArc(1, rightBoltWorld, leftBoltWorld, 0.38, 0.22, -0.45, 0x9bff4d, "right_to_left");
    spawnSparks(leftBoltWorld, 0xc27dff, 8, 1.35, 0.7);
    spawnSparks(rightBoltWorld, 0x9bff4d, 8, 1.35, 0.7);
  }

  function advanceVoltage(source: VoltageSource, nowSec: number) {
    if (overchargeElapsed >= 0) return;
    if (nowSec - lastChargeAtS > HALLOWEEN_VOLTAGE_DECAY_WINDOW_S) {
      voltage = 0;
    }
    lastChargeAtS = nowSec;
    const step = evaluateVoltageStep(voltage, source);
    voltage = step.nextVoltage;
    if (step.triggeredOvercharge) {
      triggerOvercharge(nowSec);
    }
  }

  function updateFaceTargets(expr: Expression) {
    zEyesSpring.target =
      active && (expr === "neutral" || expr === "smile" || expr === "happy" || expr === "wink" || expr === "surprised") ? 1 : 0;
    zXEyesSpring.target = active && expr === "playdead" ? 1 : 0;
    zIdleMouthSpring.target = active && expr === "neutral" ? 1 : 0;
    zGrinSpring.target = active && (expr === "smile" || expr === "happy" || expr === "wink" || expr === "playdead") ? 1 : 0;
    playDeadTiltSpring.target = active && expr === "playdead" ? 1 : 0;
  }

  function applyFaceScales(blinkScaleY: number, t: number, xrayFade: number, cheekScale: number, crossEyes: number) {
    const ze = Math.max(0, zEyesSpring.value);
    const zx = Math.max(0, zXEyesSpring.value);
    const zim = Math.max(0, zIdleMouthSpring.value);
    const zgr = Math.max(0, zGrinSpring.value);

    const eyePop = Math.max(-0.1, eyePopSpring.value);
    const zExcite = 1 + zgr * 0.08 + eyePop * 0.28;
    const faceDim = 1 - xrayFade * 0.72;
    scleraMat.opacity = faceDim;
    lidMat.opacity = faceDim;
    tongueMat.opacity = faceDim;
    catchMat.opacity = faceDim;

    leftEye.visible = ze > 0.02;
    leftEye.scale.set(ze * zExcite, ze * blinkScaleY * zExcite, ze * (1 + eyePop * 0.6));
    leftEye.position.z = 0.006 + Math.max(0, eyePop) * 0.075;

    rightEye.visible = ze > 0.02;
    rightEye.scale.set(ze * (1 + eyePop * 0.14), ze * blinkScaleY * (1 + eyePop * 0.14), ze);
    lidMesh.position.y = 0.005 + Math.max(0, eyePop) * 0.055;

    const spinAmp = Math.min(1, Math.abs(pupilSpinVel) * 0.08);
    const spinLX = Math.cos(pupilSpinPhase) * 0.85 * spinAmp;
    const spinLY = Math.sin(pupilSpinPhase) * 0.85 * spinAmp;
    const spinRX = Math.cos(-pupilSpinPhase * 1.35) * 0.85 * spinAmp;
    const spinRY = Math.sin(-pupilSpinPhase * 1.35) * 0.85 * spinAmp;

    // Cross-eyed inward pull when sheepishly blushing after zapping himself!
    const crossBlend = Math.min(1, crossEyes * (1 - spinAmp * 0.7));
    const baseLX = pupilLeftX.value * (1 - crossBlend) + 0.82 * crossBlend;
    const baseLY = pupilLeftY.value * (1 - crossBlend) - 0.18 * crossBlend;
    const baseRX = pupilRightX.value * (1 - crossBlend) - 0.82 * crossBlend;
    const baseRY = pupilRightY.value * (1 - crossBlend) - 0.12 * crossBlend;

    const dilate = 1 + (voltageDisplay / HALLOWEEN_OVERCHARGE_VOLTAGE) * 0.18 + Math.max(0, eyePop) * 0.15;
    leftPupil.scale.setScalar(dilate);
    rightPupil.scale.setScalar(dilate);
    leftPupil.position.x = (baseLX * (1 - spinAmp) + spinLX) * 0.055;
    leftPupil.position.y = (baseLY * (1 - spinAmp) + spinLY) * 0.05;
    rightPupil.position.x = (baseRX * (1 - spinAmp) + spinRX) * 0.042;
    rightPupil.position.y = -0.015 + (baseRY * (1 - spinAmp) + spinRY) * 0.036;

    // Rosy cartoon blush cheeks under his eyes
    const showBlush = active && cheekScale > 0.02 && xrayFade < 0.6;
    leftBlush.visible = showBlush;
    rightBlush.visible = showBlush;
    if (showBlush) {
      const bPulse = 1 + Math.sin(t * 10) * 0.06;
      const s = cheekScale * bPulse;
      leftBlush.scale.set(1.38 * s, 0.72 * s, 0.16);
      rightBlush.scale.set(1.38 * s, 0.72 * s, 0.16);
      blushCheekMat.opacity = Math.min(0.88, cheekScale * 0.82) * (1 - xrayFade * 0.8);
    } else {
      blushCheekMat.opacity = 0;
    }

    leftXEye.visible = zx > 0.02;
    leftXEye.scale.setScalar(zx);
    rightXEye.visible = zx > 0.02;
    rightXEye.scale.setScalar(zx);

    idleMouth.visible = zim > 0.015;
    idleMouth.scale.set(0.3 + 0.7 * zim, zim, zim);

    grinGroup.visible = zgr > 0.015;
    grinGroup.scale.set(0.25 + 0.75 * zgr, zgr, zgr);
    grinGroup.position.y = -0.35 + zgr * 0.025;
    tongue.rotation.z = 0.18 + Math.sin(t * (9.5 + voltageDisplay * 1.1)) * (0.14 + Math.max(0, eyePop) * 0.14) * zgr;
    tongue.scale.y = 0.85 + 0.28 * zgr;
  }

  return {
    id: SPEC.id,
    setActive(nextActive, immediate) {
      active = nextActive;
      propsSpring.target = nextActive ? 1 : 0;
      if (!nextActive) {
        voltage = 0;
        overchargeElapsed = -1;
        xrayElapsed = -1;
        selfZapElapsed = -1;
        selfZapTier = 0;
        overchargePendingCollapse = false;
        hideLightningArc(liveBeamArc);
        hideLightningArc(burnBranchArc);
        for (const arc of burstArcs) hideLightningArc(arc);
        cursorSparkSprite.visible = false;
        xraySkullGroup.visible = false;
        blushShell.visible = false;
        leftBlush.visible = false;
        rightBlush.visible = false;
        auraSprite.visible = false;
        scleraMat.opacity = 1;
        lidMat.opacity = 1;
        tongueMat.opacity = 1;
        catchMat.opacity = 1;
      }
      if (immediate) {
        propsSpring.value = propsSpring.target;
        propsSpring.velocity = 0;
        const show = propsSpring.value > 0.02;
        const showExt = show && !isCompact && lastSurroundings > 0.001;
        leftBolt.visible = show;
        rightBolt.visible = show;
        stitches.visible = show;
        outerGhostsGroup.visible = showExt;
        shockGroup.visible = showExt;
        lightningGroup.visible = showExt;
        fxGroup.visible = showExt;
        leftBolt.scale.setScalar(propsSpring.value);
        rightBolt.scale.setScalar(propsSpring.value);
        stitches.scale.setScalar(propsSpring.value);
      }
    },
    onCompactChange(compact) {
      isCompact = compact;
    },
    onActivateSpin() {
      boltJoltSpring.value = 1.0;
      boltSpinVel = 18;
      if (!isCompact) {
        updateBoltWorldPositions();
        fireBurstArc(0, leftBoltWorld, rightBoltWorld, 0.36, 0.2, 0.65, 0xc27dff, "left_to_right");
        triggerXRay(0.28);
      }
    },
    onNudge() {
      boltJoltSpring.velocity = 4.2;
    },
    hitTestInteractive(clientX, clientY) {
      if (isCompact) return false;
      if (!setRayFromClient(clientX, clientY)) return false;
      updateBoltWorldPositions();
      for (const g of ghosts) {
        if (g.state !== "roaming") continue;
        tmpA.set(g.x, g.y, g.z);
        if (raycaster.ray.distanceToPoint(tmpA) < 0.44) return true;
      }
      if (
        raycaster.ray.distanceToPoint(leftBoltWorld) < 0.34 ||
        raycaster.ray.distanceToPoint(rightBoltWorld) < 0.34
      ) {
        return true;
      }
      return false;
    },
    onClick(_clickCount, now, clientX, clientY) {
      if (isCompact) return false;
      const nowSec = now * 0.001;
      beamClickBoost = 1.0;
      updateBoltWorldPositions();

      // Keyboard / programmatic trigger without screen coordinates
      if (!setRayFromClient(clientX, clientY)) {
        const mode = keyboardCycle % 3;
        keyboardCycle++;
        if (mode === 0) {
          boltJoltSpring.value = 1.0;
          boltSpinVel = 20;
          fireBurstArc(0, leftBoltWorld, rightBoltWorld, 0.38, 0.2, 0.66, 0xc27dff, "left_to_right");
          triggerXRay(HALLOWEEN_XRAY_DURATION_S);
          spawnSparks(leftBoltWorld, 0xc27dff, 6, 1.0, 0.5);
          spawnSparks(rightBoltWorld, 0x9bff4d, 6, 1.0, 0.5);
          host.setExpression("happy", 1350);
          host.hopSpring.velocity = 4.0;
          advanceVoltage("bolt_left", nowSec);
          return true;
        }
        if (mode === 1) {
          const roaming = ghosts.find((g) => g.state === "roaming");
          if (roaming) {
            vaporizeGhost(roaming, nowSec, true);
            return true;
          }
        }
        boltJoltSpring.value = 0.9;
        boltSpinVel = -16;
        host.setExpression("playdead", 1300);
        host.hopSpring.velocity = 2.8;
        host.spinVel.z = -3.8;
        advanceVoltage("face", nowSec);
        return true;
      }

      // Priority 1: Instant High-Voltage Vaporize if clicking near any roaming ghost!
      let closestGhost: HauntedGhost | null = null;
      let closestDist = 0.44;
      for (const g of ghosts) {
        if (g.state !== "roaming") continue;
        tmpA.set(g.x, g.y, g.z);
        const d = raycaster.ray.distanceToPoint(tmpA);
        if (d < closestDist) {
          closestDist = d;
          closestGhost = g;
        }
      }
      if (closestGhost) {
        vaporizeGhost(closestGhost, nowSec, true);
        return true;
      }

      // Priority 2: Protruding Metallic Neck Bolts
      const leftBoltDist = raycaster.ray.distanceToPoint(leftBoltWorld);
      const rightBoltDist = raycaster.ray.distanceToPoint(rightBoltWorld);
      let zone: "bolt_left" | "bolt_right" | "stitches" | "face" | "body" | "air" = "air";
      let hitLocal: Vector3 | null = null;
      let hitWorld: Vector3 | null = null;

      if (leftBoltDist < 0.34 || rightBoltDist < 0.34) {
        zone = leftBoltDist <= rightBoltDist ? "bolt_left" : "bolt_right";
      } else {
        const padHits = raycaster.intersectObject(host.padMesh, false);
        const first = padHits[0];
        if (first) {
          hitWorld = first.point.clone();
          hitLocal = host.spinPivot.worldToLocal(first.point.clone());
          zone = classifyHalloweenHit(hitLocal.x, hitLocal.y);
        }
      }

      if (zone === "bolt_left" || zone === "bolt_right") {
        const side = zone === "bolt_left" ? -1 : 1;
        boltJoltSpring.value = 1.2;
        boltJoltSpring.velocity = 4.8;
        boltSpinVel = side * 26;
        fireBurstArc(0, leftBoltWorld, rightBoltWorld, 0.42, 0.22, 0.7, 0xc27dff, "left_to_right");
        triggerXRay(HALLOWEEN_XRAY_DURATION_S);
        spawnSparks(side < 0 ? leftBoltWorld : rightBoltWorld, 0xc27dff, 9, 1.2, 0.65);
        spawnSparks(side < 0 ? rightBoltWorld : leftBoltWorld, 0x9bff4d, 6, 1.0, 0.55);
        host.setExpression("surprised", 1050);
        host.hopSpring.velocity = 4.6;
        host.lungeSpring.velocity = 6.8;
        host.squashSpring.value = 0.82;
        host.squashSpring.velocity = 7.4;
        host.spinVel.y = side * 3.0;
        host.spinVel.z = -side * 3.8;
        advanceVoltage(zone, nowSec);
        return true;
      }

      if (zone === "stitches") {
        stitchJiggleSpring.velocity = 9.5;
        const hex = nextHalloweenColor(colorCounter++);
        if (hitWorld) spawnSparks(hitWorld, hex, 8, 1.05, 0.6);
        if (hitLocal) spawnShockRing(hitLocal, hex);
        boltJoltSpring.velocity += 3.0;
        eyePopSpring.velocity += 2.6;
        host.setExpression("wink", 1200);
        host.hopSpring.velocity = 3.2;
        host.squashSpring.value = 0.86;
        host.squashSpring.velocity = 5.8;
        host.spinVel.y = -6.4;
        host.spinVel.x = -1.5;
        advanceVoltage("stitches", nowSec);
        return true;
      }

      if (zone === "face") {
        const impactW = hitWorld ?? new Vector3(0, PAD_Y, 0.42);
        triggerSelfZap(impactW, hitLocal, nowSec, true);
        advanceVoltage("face", nowSec);
        return true;
      }

      if (zone === "body" && hitLocal && hitWorld) {
        triggerSelfZap(hitWorld, hitLocal, nowSec, false);
        advanceVoltage("body", nowSec);
        return true;
      }

      // Clicking in the open air around Frankenstein fires a high-voltage Tesla whip toward the cursor!
      if (raycaster.ray.intersectPlane(hoverPlane, hoverWorld)) {
        const nearerBolt = hoverWorld.x <= 0 ? leftBoltWorld : rightBoltWorld;
        const hex = nextHalloweenColor(colorCounter++);
        fireBurstArc(1, nearerBolt, hoverWorld, 0.24, 0.18, 0.16, hex);
        spawnSparks(hoverWorld, hex, 8, 1.05, 0.35);
        boltJoltSpring.value = 0.8;
        boltSpinVel = (hoverWorld.x <= 0 ? -1 : 1) * 16;
        host.hopSpring.velocity = 2.6;
        // Also check if the whipped bolt segment sliced through any roaming ghost!
        for (const g of ghosts) {
          if (g.state !== "roaming") continue;
          const segDist = pointToSegmentDistance2D(g.x, g.y, nearerBolt.x, nearerBolt.y, hoverWorld.x, hoverWorld.y);
          if (segDist < HALLOWEEN_BEAM_HIT_RADIUS + 0.1) {
            vaporizeGhost(g, nowSec, true);
            break;
          }
        }
      }
      return true;
    },
    onPointerEnter() {
      pointerInside = true;
      boltJoltSpring.velocity += 2.6;
    },
    onPointerLeave() {
      pointerInside = false;
      hasHoverClient = false;
    },
    onDrag(mx, my) {
      boltSpinVel += mx * 0.34;
      if (isCompact) return;
      const flick = Math.hypot(mx, my);
      if (flick > 14 && !reducedMotionActive) {
        updateBoltWorldPositions();
        const origin = mx >= 0 ? rightBoltWorld : leftBoltWorld;
        spawnSparks(origin, nextHalloweenColor(colorCounter++), 3, 1.15, 0.3);
        // Startle nearby ghosts gently outward when spinning rapidly
        for (const g of ghosts) {
          if (g.state !== "roaming") continue;
          const norm = Math.hypot(g.x, g.y) || 1;
          g.vx += (g.x / norm) * 0.55;
          g.vy += (g.y / norm) * 0.35;
        }
      }
    },
    onFrame(frame, out) {
      const { now, t, dt, lookX, lookY, isDragging, blinkScaleY, activeExpression, reducedMotion, compact, surroundings } = frame;
      reducedMotionActive = reducedMotion;
      isCompact = compact;
      lastSurroundings = surroundings;

      // Spontaneous zombie shamble twitch
      if (active && now >= nextTwitchAt) {
        twitchImpulse = (Math.random() > 0.5 ? 1 : -1) * 0.15;
        nextTwitchAt = now + 2800 + Math.random() * 3400;
      }
      twitchImpulse *= Math.exp(-12 * dt);
      beamClickBoost *= Math.exp(-9 * dt);

      const zPropsScale = Math.max(0, stepSpring(propsSpring, 200, 14, dt));
      const showProps = zPropsScale > 0.015;
      const showExt = showProps && surroundings > 0.001;
      const extScale = zPropsScale * surroundings;

      if (!showExt) {
        voltage = 0;
        voltageDisplay = 0;
        overchargeElapsed = -1;
        xrayElapsed = -1;
        selfZapElapsed = -1;
        selfZapTier = 0;
        overchargePendingCollapse = false;
        hideLightningArc(liveBeamArc);
        hideLightningArc(burnBranchArc);
        for (const arc of burstArcs) hideLightningArc(arc);
        cursorSparkSprite.visible = false;
        xraySkullGroup.visible = false;
        blushShell.visible = false;
        auraSprite.visible = false;
        for (const ring of shockRings) {
          ring.active = false;
          ring.mesh.visible = false;
        }
        for (const sp of sparks) {
          sp.active = false;
          sp.mesh.visible = false;
        }
        for (const p of smokePuffs) {
          p.active = false;
          p.sprite.visible = false;
        }
        for (const p of steamPuffs) {
          p.active = false;
          p.sprite.visible = false;
        }
        for (const g of ghosts) {
          const home = GHOST_HOME_SPOTS[g.index]!;
          g.state = "roaming";
          g.x = home.x;
          g.y = home.y;
          g.z = home.z;
          g.vx = 0;
          g.vy = 0;
          g.burnProgress = 0;
          g.panic = 0;
          g.fadeIn = 0;
          g.outerGroup.visible = false;
        }
      }

      // Voltage decay + smooth display meter
      if (active && showExt && overchargeElapsed < 0 && voltage > 0 && t - lastChargeAtS > HALLOWEEN_VOLTAGE_DECAY_WINDOW_S) {
        voltage = Math.max(0, voltage - dt * 1.6);
      }
      const targetDisplayVoltage = showExt && overchargeElapsed >= 0 ? HALLOWEEN_OVERCHARGE_VOLTAGE : voltage;
      voltageDisplay += (targetDisplayVoltage - voltageDisplay) * (1 - Math.exp(-8 * dt));
      const chargeFrac = showExt ? Math.min(1, voltageDisplay / HALLOWEEN_OVERCHARGE_VOLTAGE) : 0;

      // Overcharge ("IT'S ALIVE!") Tesla Storm timer
      let overchargeBoost = 0;
      if (showExt && overchargeElapsed >= 0) {
        const prevOver = overchargeElapsed;
        overchargeElapsed += dt;
        const progress = overchargeElapsed / HALLOWEEN_OVERCHARGE_DURATION_S;
        overchargeBoost = Math.max(0, 1 - progress * 0.65);

        // Mid-storm celebratory spin after the front-facing X-ray showcase
        if (prevOver < 0.85 && overchargeElapsed >= 0.85) {
          host.spinVel.y = (Math.random() > 0.5 ? 1 : -1) * 16.0;
        }

        // Auto-chain-lightning vaporizes up to 2 roaming ghosts during the Tesla Storm!
        if ((prevOver < 0.35 && overchargeElapsed >= 0.35) || (prevOver < 1.05 && overchargeElapsed >= 1.05)) {
          if (overchargeChainCount < 2) {
            const victim = ghosts.find((g) => g.state === "roaming");
            if (victim) {
              overchargeChainCount++;
              vaporizeGhost(victim, t, false);
            }
          }
        }

        if (Math.random() < dt * 7.5) {
          updateBoltWorldPositions();
          fireBurstArc(0, leftBoltWorld, rightBoltWorld, 0.28, 0.25, 0.62 + Math.random() * 0.28, 0xc27dff, "left_to_right");
          fireBurstArc(1, rightBoltWorld, leftBoltWorld, 0.25, 0.22, -0.35 - Math.random() * 0.25, 0x9bff4d, "right_to_left");
          if (xrayElapsed < 0 || xrayElapsed > xrayDuration * 0.65) {
            triggerXRay(0.36);
          }
          spawnSparks(Math.random() > 0.5 ? leftBoltWorld : rightBoltWorld, nextHalloweenColor(colorCounter++), 3, 1.1, 0.6);
        }

        if (overchargeElapsed >= HALLOWEEN_OVERCHARGE_DURATION_S) {
          overchargeElapsed = -1;
          if (overchargePendingCollapse) {
            overchargePendingCollapse = false;
            host.setExpression("playdead", 1350);
            host.spinVel.z = -3.8;
            boltJoltSpring.velocity = 2.4;
          }
        }
      }

      // Self-zap comedy reaction timer (beet-red blush + rosy cheeks + steaming bolts!)
      let selfZap = evaluateSelfZapReaction(-1, 1);
      if (active && showExt && selfZapElapsed >= 0) {
        selfZapElapsed += dt;
        selfZap = evaluateSelfZapReaction(selfZapElapsed, selfZapTier, HALLOWEEN_SELF_ZAP_DURATION_S);
        if (!selfZap.active) {
          selfZapElapsed = -1;
        } else if (selfZap.steamRate > 0 && !reducedMotion) {
          boltSteamAccum += selfZap.steamRate * dt;
          if (boltSteamAccum >= 1) {
            boltSteamAccum -= 1;
            updateBoltWorldPositions();
            const intensity = 0.85 + selfZapTier * 0.22;
            spawnBoltSteam(-1, intensity);
            spawnBoltSteam(1, intensity);
          }
        }
      }

      // Core springs
      updateFaceTargets(activeExpression);
      const deadTilt = stepSpring(playDeadTiltSpring, 120, 10, dt);
      if (active) {
        const zapShiver = showExt && xrayElapsed >= 0 ? Math.sin(t * 46) * 0.075 : 0;
        const selfShiver = selfZap.shiverAmp > 0 ? Math.sin(t * 54) * selfZap.shiverAmp : 0;
        const overJitter = showExt && overchargeElapsed >= 0 ? Math.sin(t * 36) * 0.085 : 0;
        out.shambleTilt = 0.1 + Math.sin(t * 1.25) * 0.068 + twitchImpulse + zapShiver + selfShiver + overJitter;
      }
      out.deadTilt = deadTilt;

      const boltJolt = Math.max(0, stepSpring(boltJoltSpring, 120, 9, dt));
      const stitchJig = stepSpring(stitchJiggleSpring, 260, 12, dt);
      stepSpring(eyePopSpring, 210, 11, dt);

      boltSpinAngle += boltSpinVel * dt;
      boltSpinVel *= Math.exp(-3.6 * dt);
      pupilSpinPhase += pupilSpinVel * dt;
      pupilSpinVel *= Math.exp(-3.4 * dt);

      leftBolt.visible = showProps;
      rightBolt.visible = showProps;
      stitches.visible = showProps;
      outerGhostsGroup.visible = showExt;
      shockGroup.visible = showExt;
      lightningGroup.visible = showExt;
      fxGroup.visible = showExt;

      if (showProps) {
        const boltOut = boltJolt * 0.06 + chargeFrac * 0.025;
        leftBolt.scale.setScalar(zPropsScale);
        rightBolt.scale.setScalar(zPropsScale);
        leftBolt.position.x = -(boltBaseX + boltOut);
        rightBolt.position.x = boltBaseX + boltOut;
        leftBolt.rotation.x = boltSpinAngle;
        rightBolt.rotation.x = -boltSpinAngle;

        if (chargeFrac < 0.55) {
          boltCoilMat.color.copy(coilIdleColor).lerp(coilMidColor, chargeFrac / 0.55);
          boltCoilMat.emissive.copy(toxicLime);
        } else {
          boltCoilMat.color.copy(coilMidColor).lerp(coilHotColor, (chargeFrac - 0.55) / 0.45);
          boltCoilMat.emissive.copy(toxicLime).lerp(zapViolet, (chargeFrac - 0.55) / 0.45);
        }
        boltCoilMat.emissiveIntensity = 0.26 + chargeFrac * 1.55 + boltJolt * 0.9;
        boltTipMat.opacity = Math.min(1, 0.52 + chargeFrac * 0.48 + boltJolt * 0.35);

        const sScale = zPropsScale * (1 + Math.abs(stitchJig) * 0.14);
        stitches.scale.set(sScale, zPropsScale * (1 - stitchJig * 0.08), zPropsScale);
        stitches.rotation.z = -0.22 + stitchJig * 0.24;
      }

      // Live Hover Tesla Lightning Beam (shoots from nearer neck bolt straight to the cursor!)
      let cursorActive = false;
      let beamStart: Vector3 | null = null;
      if (active && showExt && pointerInside && hasHoverClient && !isDragging && !reducedMotion) {
        if (setRayFromClient(hoverClientX, hoverClientY) && raycaster.ray.intersectPlane(hoverPlane, hoverWorld)) {
          cursorActive = true;
          updateBoltWorldPositions();
          const dL = hoverWorld.distanceTo(leftBoltWorld);
          const dR = hoverWorld.distanceTo(rightBoltWorld);
          beamStart = dL <= dR ? leftBoltWorld : rightBoltWorld;
          const beamLen = Math.min(dL, dR);

          // Render live crackling beam whenever cursor is outside the central face or near a bolt
          const overCenterFace = Math.abs(hoverWorld.x) < 0.52 && Math.abs(hoverWorld.y - PAD_Y) < 0.52;
          if (!overCenterFace && beamLen > 0.12) {
            const crackleSeed = Math.floor(t * 26) + 77;
            const jitter = 0.075 + Math.min(0.14, beamLen * 0.065) + beamClickBoost * 0.06;
            const pts = sampleLightningPath(beamStart, hoverWorld, ARC_SEGMENTS, crackleSeed, jitter, 0.06);
            liveBeamArc.glowMat.color.copy(dL <= dR ? zapViolet : toxicLime);
            const thick = 0.78 + beamClickBoost * 0.45 + chargeFrac * 0.22;
            updateLightningArcMesh(liveBeamArc, pts, 0.85, 0.64, thick);
            cursorSparkSprite.visible = true;
            cursorSparkSprite.position.set(hoverWorld.x, hoverWorld.y, hoverWorld.z + 0.03);
            cursorSparkSprite.scale.setScalar((0.24 + 0.08 * Math.sin(t * 32) + beamClickBoost * 0.16) * surroundings);
            cursorSparkMat.opacity = 0.82 * surroundings;
          } else {
            hideLightningArc(liveBeamArc);
            cursorSparkSprite.visible = false;
          }
        }
      }
      if (!cursorActive) {
        hideLightningArc(liveBeamArc);
        cursorSparkSprite.visible = false;
      }

      // Update 5 Elusive Dodging & Burnable Parchment Ghosts
      let burningTarget: HauntedGhost | null = null;
      if (showExt) {
        const cursor2D = cursorActive ? { x: hoverWorld.x, y: hoverWorld.y } : null;
        for (const g of ghosts) {
          g.driftPhase += dt;
          if (g.state === "respawning") {
            g.respawnTimer -= dt;
            if (g.respawnTimer <= 0) {
              // Respawn cleanly at a home anchor far from the cursor
              let chosen = GHOST_HOME_SPOTS[g.index]!;
              if (cursor2D) {
                let bestDist = -1;
                for (const spot of GHOST_HOME_SPOTS) {
                  const d = Math.hypot(spot.x - cursor2D.x, spot.y - cursor2D.y);
                  if (d > bestDist) {
                    bestDist = d;
                    chosen = spot;
                  }
                }
              }
              g.state = "roaming";
              g.x = chosen.x + (Math.random() - 0.5) * 0.25;
              g.y = chosen.y + (Math.random() - 0.5) * 0.2;
              g.z = chosen.z;
              g.vx = 0;
              g.vy = 0;
              g.burnProgress = 0;
              g.panic = 0;
              g.fadeIn = 0.02;
              g.outerGroup.visible = true;
            }
            continue;
          }

          // Smooth physics steering (dodges away from the approaching cursor!)
          const home = GHOST_HOME_SPOTS[g.index]!;
          const steered = stepGhostSteering(
            { x: g.x, y: g.y, vx: g.vx, vy: g.vy, jukeSign: g.jukeSign },
            home,
            cursor2D,
            dt,
            g.driftPhase,
          );
          g.x = steered.x;
          g.y = steered.y;
          g.vx = steered.vx;
          g.vy = steered.vy;
          g.jukeSign = steered.jukeSign;
          g.panic = steered.panic;
          g.fadeIn = Math.min(1, g.fadeIn + dt * 2.2);

          // Check if the live Tesla beam tip OR beam segment is zapping this ghost!
          let isZapped = false;
          if (cursorActive && beamStart && g.fadeIn > 0.65) {
            const tipDist = Math.hypot(g.x - hoverWorld.x, g.y - hoverWorld.y);
            const segDist = pointToSegmentDistance2D(g.x, g.y, beamStart.x, beamStart.y, hoverWorld.x, hoverWorld.y);
            isZapped = tipDist < HALLOWEEN_GHOST_HIT_RADIUS || segDist < HALLOWEEN_BEAM_HIT_RADIUS;
          }

          const burn = stepGhostBurn(g.burnProgress, isZapped, dt);
          g.burnProgress = burn.burnProgress;

          if (burn.vaporized) {
            vaporizeGhost(g, t, true);
            continue;
          }

          if (isZapped && (!burningTarget || g.burnProgress > burningTarget.burnProgress)) {
            burningTarget = g;
          }

          // Sizzle sparks while burning!
          g.sizzleSparkCooldown = Math.max(0, g.sizzleSparkCooldown - dt);
          if (isZapped && g.sizzleSparkCooldown <= 0) {
            g.sizzleSparkCooldown = 0.065;
            tmpA.set(g.x, g.y, g.z);
            spawnSparks(tmpA, 0xff8c2b, 2, 0.85, 0.35);
          }

          // Render ghost pose, panic eyes, and scorching burn tint
          const shakeX = g.burnProgress > 0.05 ? Math.sin(t * 72 + g.index) * 0.045 * g.burnProgress : 0;
          const shakeY = g.burnProgress > 0.05 ? Math.cos(t * 64 + g.index) * 0.045 * g.burnProgress : 0;
          const hemFlutter = Math.sin(g.driftPhase * 5.2);

          g.outerGroup.visible = true;
          g.outerGroup.position.set(g.x + shakeX, g.y + shakeY, g.z);
          const sc = extScale * g.fadeIn * (0.94 + hemFlutter * 0.04 + g.burnProgress * 0.14);
          g.outerGroup.scale.set(sc, sc * (1 + hemFlutter * 0.06), sc);
          const tiltZ = Math.max(-0.42, Math.min(0.42, -g.vx * 0.14));
          g.outerGroup.rotation.set(0.06, Math.sin(g.driftPhase * 1.2) * 0.24, tiltZ);

          // Wide panicked eyes when dodging / burning!
          const eyeBoost = 1 + g.panic * 0.42 + g.burnProgress * 0.5;
          g.eyeL.scale.set(0.85 * eyeBoost, 1.2 * eyeBoost, 0.6);
          g.eyeR.scale.set(0.85 * eyeBoost, 1.2 * eyeBoost, 0.6);
          g.mouth.scale.set(0.85 * (1 + g.panic * 0.55 + g.burnProgress * 0.7), 1.15 * (1 + g.panic * 0.55), 0.55);

          // Ghost sheet color shifts: parchment -> cool panic -> blazing ember-orange -> white-hot!
          g.bodyMat.color.copy(ghostBaseColor);
          if (g.panic > 0.05 && g.burnProgress < 0.05) {
            g.bodyMat.color.lerp(ghostPanicTint, g.panic * 0.45);
          }
          if (g.burnProgress > 0.02) {
            g.bodyMat.color.lerp(scorchOrange, Math.min(1, g.burnProgress * 1.15));
            if (g.burnProgress > 0.65) {
              g.bodyMat.color.lerp(whiteHot, (g.burnProgress - 0.65) / 0.35);
            }
            g.bodyMat.emissive.copy(scorchOrange);
            g.bodyMat.emissiveIntensity = 0.4 + g.burnProgress * 2.1;
          } else {
            g.bodyMat.emissive.copy(g.index % 2 === 0 ? ghostLimeEmissive : ghostVioletEmissive);
            g.bodyMat.emissiveIntensity = 0.32 + g.panic * 0.25;
          }
          g.bodyMat.opacity = 0.94 * g.fadeIn;
          g.haloMat.opacity = (0.5 + 0.16 * (0.5 + 0.5 * hemFlutter) + g.burnProgress * 0.45) * extScale * g.fadeIn;
        }
      }

      // Draw blazing orange-white lock-on burn arc straight onto the zapped ghost!
      if (showExt && burningTarget && cursorActive && beamStart && !reducedMotion) {
        tmpA.set(burningTarget.x, burningTarget.y, burningTarget.z);
        const seed = Math.floor(t * 32) + 303;
        const pts = sampleLightningPath(beamStart, tmpA, ARC_SEGMENTS, seed, 0.14, 0.08);
        burnBranchArc.glowMat.color.copy(scorchOrange);
        updateLightningArcMesh(burnBranchArc, pts, 0.98, 0.85, 1.15);
        boltJoltSpring.velocity += 2.2 * dt;
      } else {
        hideLightningArc(burnBranchArc);
      }

      // Ambient electric static snaps between bolts when Voltage >= 3
      if (active && showExt && chargeFrac >= 0.42 && overchargeElapsed < 0 && !reducedMotion) {
        if (Math.random() < dt * (1.2 + chargeFrac * 3.8)) {
          updateBoltWorldPositions();
          fireBurstArc(2, leftBoltWorld, rightBoltWorld, 0.18, 0.16, 0.46, 0x9bff4d, "left_to_right");
        }
      }

      // Update X-Ray Skull flash inside the crystal pad
      let xrayFade = 0;
      if (active && showExt && xrayElapsed >= 0) {
        xrayElapsed += dt;
        const sample = evaluateXRayFlash(xrayElapsed, xrayDuration);
        if (sample.active) {
          xraySkullGroup.visible = true;
          xraySkullGroup.scale.setScalar(extScale * sample.scale);
          xrayFade = sample.opacity;
          xrayBoneMat.color.setHex(sample.pulse > 0.78 ? 0xffffff : 0xdcffb8);
        } else {
          xrayElapsed = -1;
          xraySkullGroup.visible = false;
        }
      } else {
        xraySkullGroup.visible = false;
      }

      // Update transient electric shockwave rings on glass
      if (showExt) {
        for (const ring of shockRings) {
          if (!ring.active) continue;
          ring.age += dt;
          if (ring.age >= ring.duration) {
            ring.active = false;
            ring.mesh.visible = false;
            continue;
          }
          const u = ring.age / ring.duration;
          const ease = 1 - Math.pow(1 - u, 2.5);
          ring.mesh.scale.setScalar((0.35 + ease * 2.8) * extScale);
          ring.mat.opacity = (1 - u) * 0.9;
        }

        // Update burst 3D lightning arcs (bolt-to-bolt arcs stay magnetically locked to live bolt tips!)
        let boltsSyncedForArcs = false;
        for (const arc of burstArcs) {
          if (!arc.active) continue;
          arc.age += dt;
          if (arc.age >= arc.duration) {
            hideLightningArc(arc);
            continue;
          }
          if (arc.followBolts !== "none") {
            if (!boltsSyncedForArcs) {
              updateBoltWorldPositions();
              boltsSyncedForArcs = true;
            }
            if (arc.followBolts === "left_to_right") {
              arc.start.copy(leftBoltWorld);
              arc.end.copy(rightBoltWorld);
            } else {
              arc.start.copy(rightBoltWorld);
              arc.end.copy(leftBoltWorld);
            }
          }
          const u = arc.age / arc.duration;
          const fade = u < 0.2 ? u / 0.2 : Math.max(0, 1 - (u - 0.2) / 0.8);
          const crackleSeed = arc.seed + Math.floor(arc.age * 24);
          const pts = sampleLightningPath(arc.start, arc.end, ARC_SEGMENTS, crackleSeed, arc.jitterAmp, arc.arcLift);
          updateLightningArcMesh(arc, pts, Math.min(1, fade * 1.15), Math.min(0.85, fade * 0.8));
        }

        // Update sparks
        for (const sp of sparks) {
          if (!sp.active) continue;
          sp.age += dt;
          if (sp.age >= sp.life) {
            sp.active = false;
            sp.mesh.visible = false;
            continue;
          }
          sp.vy -= sp.gravity * dt;
          sp.x += sp.vx * dt;
          sp.y += sp.vy * dt;
          sp.z += sp.vz * dt;
          const remain = 1 - sp.age / sp.life;
          sp.mesh.position.set(sp.x, sp.y, sp.z);
          sp.mesh.rotation.x += dt * 9;
          sp.mesh.rotation.y += dt * 7;
          sp.mesh.scale.setScalar(sp.baseScale * Math.max(0.05, remain) * surroundings);
          sp.mat.opacity = remain * 0.95;
        }

        // Update rising ghost smoke puffs
        for (const p of smokePuffs) {
          if (!p.active) continue;
          p.age += dt;
          if (p.age >= p.life) {
            p.active = false;
            p.sprite.visible = false;
            continue;
          }
          const u = p.age / p.life;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.vx *= Math.exp(-2.2 * dt);
          p.sprite.position.set(p.x, p.y, p.z);
          p.sprite.scale.setScalar(p.baseScale * (1 + u * 1.45) * surroundings);
          p.mat.opacity = (1 - u) * 0.72;
        }

        // Update cartoon kettle steam puffs shooting sideways out of both neck bolts!
        for (const p of steamPuffs) {
          if (!p.active) continue;
          p.age += dt;
          if (p.age >= p.life) {
            p.active = false;
            p.sprite.visible = false;
            continue;
          }
          const u = p.age / p.life;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.vx *= Math.exp(-3.4 * dt);
          p.vy += 0.85 * dt;
          p.sprite.position.set(p.x, p.y, p.z);
          p.sprite.scale.setScalar(p.baseScale * (0.85 + u * 1.8) * surroundings);
          p.mat.opacity = (1 - u) * 0.86;
        }
      }

      // Crimson overheat blush shell + glass/core/eerieLight color modulation
      if (active) {
        const blush = showExt ? selfZap.blushIntensity : 0;
        const showBlushShell = blush > 0.01 && showExt;
        blushShell.visible = showBlushShell;
        if (showBlushShell) {
          blushShell.scale.setScalar(extScale);
          blushShellMat.opacity = Math.min(0.2, blush * 0.18) * (1 - xrayFade * 0.7);
          host.coreMaterial.color.copy(baseCoreColor).lerp(blushRed, blush * 0.96);
          host.coreMaterial.emissive.copy(baseCoreEmissive).lerp(blushCoreEmissive, blush * 0.98);
          if (padGlassMat) {
            padGlassMat.color.copy(baseGlassColor).lerp(blushGlassColor, blush * 0.92);
            padGlassMat.attenuationColor.copy(baseAttenColor).lerp(blushAttenColor, blush * 0.92);
          }
        }

        const eerieWave = 0.12 * Math.sin(t * 3.1) + 0.06 * Math.sin(t * 7.7);
        const burnBoost = showExt && burningTarget ? 0.65 : 0;
        const blushBoost = blush * 1.35;
        const zap = showExt
          ? boltJolt * 1.15 + chargeFrac * 0.85 + overchargeBoost * 1.4 + xrayFade * 1.3 + burnBoost + blushBoost
          : 0;
        host.coreMaterial.emissiveIntensity = SPEC.coreEmissiveIntensity * (1 + eerieWave + zap);
        host.eerieLight.intensity = 1.85 * (1 + eerieWave + zap * 1.35);

        if (blush > 0.18 && xrayFade < 0.25) {
          host.eerieLight.color.lerp(blushRed, 1 - Math.exp(-14 * dt));
        } else if (showExt && burningTarget) {
          host.eerieLight.color.lerp(scorchOrange, 1 - Math.exp(-12 * dt));
        } else if (activeExpression === "dizzy" || (showExt && (boltJolt > 0.25 || overchargeElapsed >= 0 || xrayFade > 0.1))) {
          const flash = 0.5 + 0.5 * Math.sin(t * 24);
          host.eerieLight.color.copy(toxicLime).lerp(zapViolet, flash * 0.88);
        } else {
          host.eerieLight.color.lerp(toxicLime, 1 - Math.exp(-6 * dt));
        }

        if (showExt) {
          const auraTargetOp = Math.min(
            0.85,
            (0.14 + chargeFrac * 0.44 + overchargeBoost * 0.45 + burnBoost * 0.3 + blush * 0.38) * extScale,
          );
          auraSprite.visible = auraTargetOp > 0.01;
          auraMat.opacity = auraTargetOp;
          auraSprite.scale.setScalar((2.35 + chargeFrac * 0.35 + overchargeBoost * 0.4 + blush * 0.25 + Math.sin(t * 3.2) * 0.08) * surroundings);
        } else {
          auraSprite.visible = false;
        }
      } else {
        blushShell.visible = false;
        auraSprite.visible = false;
      }

      // Asymmetric googly pupil springs (snappy left, laggy sleepy right)
      pupilLeftX.target = lookX;
      pupilLeftY.target = -lookY;
      pupilRightX.target = lookX * 0.85 - 0.12;
      pupilRightY.target = -lookY * 0.85 + 0.08;
      stepSpring(pupilLeftX, 150, 14, dt);
      stepSpring(pupilLeftY, 150, 14, dt);
      stepSpring(pupilRightX, 55, 9, dt);
      stepSpring(pupilRightY, 55, 9, dt);

      stepSpring(zEyesSpring, 240, 18, dt);
      stepSpring(zXEyesSpring, 220, 16, dt);
      stepSpring(zIdleMouthSpring, 180, 16, dt);
      stepSpring(zGrinSpring, 150, 14, dt);
      applyFaceScales(blinkScaleY, t, xrayFade, selfZap.cheekScale, selfZap.crossEyes);
    },
    snapToRest(now, activeExpression, surroundingsArg) {
      const surr = surroundingsArg ?? (isCompact ? 0 : 1);
      lastSurroundings = surr;
      const showProps = propsSpring.target > 0.02;
      const showExt = showProps && surr > 0.001;
      propsSpring.value = propsSpring.target;
      propsSpring.velocity = 0;
      leftBolt.visible = showProps;
      rightBolt.visible = showProps;
      stitches.visible = showProps;
      outerGhostsGroup.visible = showExt;
      shockGroup.visible = false;
      lightningGroup.visible = false;
      fxGroup.visible = false;
      auraSprite.visible = false;
      updateFaceTargets(activeExpression);
      for (const s of [zEyesSpring, zXEyesSpring, zIdleMouthSpring, zGrinSpring, playDeadTiltSpring, eyePopSpring]) {
        s.value = s.target;
        s.velocity = 0;
      }
      hideLightningArc(liveBeamArc);
      hideLightningArc(burnBranchArc);
      for (const arc of burstArcs) hideLightningArc(arc);
      cursorSparkSprite.visible = false;
      xraySkullGroup.visible = false;
      blushShell.visible = false;
      leftBlush.visible = false;
      rightBlush.visible = false;
      if (!showExt) {
        voltage = 0;
        overchargeElapsed = -1;
        xrayElapsed = -1;
        selfZapElapsed = -1;
        selfZapTier = 0;
        overchargePendingCollapse = false;
        for (const ring of shockRings) {
          ring.active = false;
          ring.mesh.visible = false;
        }
        for (const sp of sparks) {
          sp.active = false;
          sp.mesh.visible = false;
        }
        for (const p of smokePuffs) {
          p.active = false;
          p.sprite.visible = false;
        }
        for (const p of steamPuffs) {
          p.active = false;
          p.sprite.visible = false;
        }
      }
      if (active && showExt) {
        const t = now * 0.001;
        for (const g of ghosts) {
          const home = GHOST_HOME_SPOTS[g.index]!;
          g.state = "roaming";
          g.x = home.x;
          g.y = home.y;
          g.z = home.z;
          g.vx = 0;
          g.vy = 0;
          g.burnProgress = 0;
          g.panic = 0;
          g.fadeIn = 1;
          g.outerGroup.visible = true;
          g.outerGroup.position.set(home.x, home.y, home.z);
          g.outerGroup.scale.setScalar(0.95 * surr);
        }
        applyFaceScales(1, t, 0, 0, 0);
      } else {
        for (const g of ghosts) {
          g.outerGroup.visible = false;
        }
        applyFaceScales(1, now * 0.001, 0, 0, 0);
      }
    },
    dispose() {
      hoverTargetEl.removeEventListener("pointermove", onHoverPointerMove);
      host.scene.remove(outerGhostsGroup, lightningGroup, fxGroup, cursorSparkSprite);
      host.spinPivot.remove(leftBolt, rightBolt, stitches, xraySkullGroup, blushShell, shockGroup);
      host.mascotRoot.remove(auraSprite);
      host.faceGroup.remove(leftEye, rightEye, leftXEye, rightXEye, idleMouth, grinGroup, leftBlush, rightBlush);
      for (const d of disposables) d.dispose();
    },
  };
}

export const halloweenTheme: MascotThemeDefinition = {
  spec: SPEC,
  createPlugin: createHalloweenPlugin,
};
