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
import {
  ESPRESSO_BEAN_REGROW_DELAY_S,
  ESPRESSO_BEAN_SLOTS,
  ESPRESSO_POUR_DURATION_S,
  ESPRESSO_RUSH_DURATION_S,
  ESPRESSO_RUSH_THRESHOLD,
  evaluateBaristaRush,
  evaluateBeanRegrow,
  evaluateBrewCharge,
  evaluatePourStream,
  evaluateSteamWisp,
  evaluateSurfaceMarkFade,
  nextCremaColor,
  nextLatteArt,
  type LatteArtKind,
} from "./espresso-model";
import { createEspressoMascotSound } from "./espresso-sound";

// Espresso (`espresso.css`): Paper's night twin — warm roasted-espresso glass,
// luminous latte-gold rings, artisan demitasse cup with evolving 3D latte art,
// clinking & stirring brass teaspoon, pouring milk pitcher, crackable orbiting
// coffee beans, breeze-reactive steam, and Double-Shot Barista Rush.
const ESPRESSO_PANELS: EnvPanelSpec[] = [
  { pos: [-5.2, 6.4, 5.8], scale: [8.4, 2.8, 0.2], color: 0xfff3de, intensity: 5.4 },
  { pos: [7.6, 2.0, 4.0], scale: [2.6, 8.0, 0.2], color: 0xebc68e, intensity: 4.8 },
  { pos: [-8.5, -2.0, 3.2], scale: [3.6, 7.0, 0.2], color: 0xc99658, intensity: 4.1 },
  { pos: [4.2, 8.4, -1.5], scale: [6.8, 2.8, 0.2], color: 0xffe6bc, intensity: 4.5 },
  { pos: [0.2, -8.2, 4.5], scale: [9.0, 2.8, 0.2], color: 0xb87e42, intensity: 3.6 },
  { pos: [-1.5, 3.8, -8.6], scale: [8.8, 3.6, 0.2], color: 0xfff0d4, intensity: 4.7 },
  { pos: [7.2, -5.0, -3.2], scale: [4.4, 3.0, 0.2], color: 0xd9a86c, intensity: 3.3 },
];

const SPEC: MascotThemeSpec = {
  id: "espresso",
  glassColor: 0x8f5b38,
  attenuationColor: 0x2e1406,
  attenuationDistance: 0.9,
  ringColor: 0xebd09e,
  ringAttenuationColor: 0x8f622a,
  coreColor: 0x6e4225,
  coreEmissive: 0x5c3416,
  coreEmissiveIntensity: 0.68,
  envDomeColor: 0x1a0e07,
  envMapIntensity: 2.35,
  ringEnvMapIntensity: 2.3,
  ambientColor: 0xfae8ce,
  ambientIntensity: 0.52,
  keyIntensity: 2.45,
  rimColor: 0xffe2b3,
  rimIntensity: 3.1,
  bounceColor: 0xd99e57,
  bounceIntensity: 3.0,
  sparkleColor: 0xfff0d4,
  sparkleIntensity: 2.45,
  iridescenceThickness: [150, 480],
  envPanels: ESPRESSO_PANELS,
  floatSpeed: 1.85,
  floatAmp: 0.062,
  customCoreGlow: true,
};

const MAX_POUR_BEADS = 20;
const MAX_FOAM_HEARTS = 18;
const MAX_SPARKS = 52;
const MAX_BEAN_HALVES = 14;
const MAX_SHOT_ARCS = 8;
const MAX_SURFACE_MARKS = 14;
const INTERNAL_CREMA_COUNT = 26;
const STEAM_WISP_COUNT = 5;

interface BeanSlotState {
  group: Group;
  bodyMesh: Mesh;
  bodyMat: MeshPhysicalMaterial;
  slotIndex: number;
  crackedAt: number; // 0 when whole & clickable; > 0 when cracked and regrowing
  hoverSpring: Spring1D;
  nudgePos: Vector3;
  nudgeVel: Vector3;
  spinBoost: number;
  worldPos: Vector3;
}

interface BeanHalfParticle {
  active: boolean;
  mesh: Mesh;
  pos: Vector3;
  vel: Vector3;
  rot: Vector3;
  rotVel: Vector3;
  age: number;
  life: number;
  baseScale: number;
}

interface ShotArcParticle {
  active: boolean;
  mesh: Mesh;
  start: Vector3;
  ctrl: Vector3;
  end: Vector3;
  age: number;
  duration: number;
}

interface FloatingHeartParticle {
  active: boolean;
  mesh: Mesh;
  mat: MeshStandardMaterial;
  pos: Vector3;
  vel: Vector3;
  age: number;
  life: number;
  baseScale: number;
  phase: number;
}

interface AromaSpark {
  active: boolean;
  pos: Vector3;
  vel: Vector3;
  age: number;
  life: number;
  baseScale: number;
  colorHex: number;
}

interface SurfaceMark {
  active: boolean;
  mesh: Mesh;
  mat: MeshStandardMaterial;
  basePos: Vector3;
  normal: Vector3;
  baseQuat: Quaternion;
  age: number;
  baseScale: number;
}

interface InternalCremaBubble {
  angle: number;
  y: number;
  speed: number;
  radiusNorm: number;
  baseScale: number;
  phase: number;
}

function createHeartGeometry(scale = 1, depth = 0.012): ExtrudeGeometry {
  const s = new Shape();
  s.moveTo(0, -0.075 * scale);
  s.bezierCurveTo(-0.095 * scale, -0.01 * scale, -0.105 * scale, 0.075 * scale, -0.048 * scale, 0.088 * scale);
  s.bezierCurveTo(-0.016 * scale, 0.092 * scale, 0, 0.064 * scale, 0, 0.048 * scale);
  s.bezierCurveTo(0, 0.064 * scale, 0.016 * scale, 0.092 * scale, 0.048 * scale, 0.088 * scale);
  s.bezierCurveTo(0.105 * scale, 0.075 * scale, 0.095 * scale, -0.01 * scale, 0, -0.075 * scale);
  const geo = new ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: depth * 0.65,
    bevelSize: depth * 0.5,
    bevelSegments: 3,
    curveSegments: 14,
  });
  geo.center();
  return geo;
}

function createStarGeometry(outerR = 0.086, innerR = 0.042, depth = 0.01): ExtrudeGeometry {
  const s = new Shape();
  const points = 5;
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (i * Math.PI) / points + Math.PI / 2;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    if (i === 0) s.moveTo(x, y);
    else s.lineTo(x, y);
  }
  s.closePath();
  const geo = new ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: depth * 0.6,
    bevelSize: depth * 0.45,
    bevelSegments: 2,
  });
  geo.center();
  return geo;
}

function createPetalGeometry(scale = 1): ExtrudeGeometry {
  const s = new Shape();
  s.moveTo(0, -0.042 * scale);
  s.bezierCurveTo(-0.065 * scale, -0.025 * scale, -0.072 * scale, 0.03 * scale, -0.03 * scale, 0.042 * scale);
  s.quadraticCurveTo(0, 0.022 * scale, 0.03 * scale, 0.042 * scale);
  s.bezierCurveTo(0.072 * scale, 0.03 * scale, 0.065 * scale, -0.025 * scale, 0, -0.042 * scale);
  const geo = new ExtrudeGeometry(s, {
    depth: 0.009,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.004,
    bevelSegments: 2,
    curveSegments: 10,
  });
  geo.center();
  return geo;
}

function createEspressoPlugin(host: MascotHost, initiallyActive: boolean): MascotThemePlugin {
  const disposables: Array<{ dispose(): void }> = [];
  const sound = createEspressoMascotSound(initiallyActive);

  // Shared materials — `transparent: true, opacity: 1, depthWrite: true` keeps exterior props out of
  // Three.js's opaque transmission pass so they never cast dark refracted silhouettes inside the crystal body.
  const porcelainMat = new MeshPhysicalMaterial({
    color: new Color(0xf8f0e2),
    emissive: new Color(0xc9b493),
    emissiveIntensity: 0.24,
    roughness: 0.11,
    metalness: 0.04,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.55,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const goldRimMat = new MeshPhysicalMaterial({
    color: new Color(0xe3bc6b),
    emissive: new Color(0x7a5614),
    emissiveIntensity: 0.28,
    roughness: 0.15,
    metalness: 0.88,
    clearcoat: 0.92,
    envMapIntensity: 1.8,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const brassMat = new MeshPhysicalMaterial({
    color: new Color(0xd6a656),
    emissive: new Color(0x634210),
    emissiveIntensity: 0.26,
    roughness: 0.2,
    metalness: 0.86,
    clearcoat: 0.85,
    envMapIntensity: 1.75,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const walnutMat = new MeshPhysicalMaterial({
    color: new Color(0x472613),
    emissive: new Color(0x210f06),
    emissiveIntensity: 0.2,
    roughness: 0.36,
    metalness: 0.05,
    clearcoat: 0.55,
    envMapIntensity: 1.1,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const cremaMat = new MeshPhysicalMaterial({
    color: new Color(0x703e1d),
    emissive: new Color(0x401e08),
    emissiveIntensity: 0.36,
    roughness: 0.14,
    metalness: 0.03,
    clearcoat: 0.95,
    envMapIntensity: 1.5,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const foamMat = new MeshStandardMaterial({
    color: new Color(0xfff6e6),
    emissive: new Color(0xf0dbb8),
    emissiveIntensity: 0.45,
    roughness: 0.32,
    metalness: 0.0,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const milkStreamMat = new MeshPhysicalMaterial({
    color: new Color(0xfff8ec),
    emissive: new Color(0xf2e1c4),
    emissiveIntensity: 0.48,
    roughness: 0.14,
    metalness: 0.0,
    clearcoat: 0.9,
    transparent: true,
    opacity: 0.96,
    depthWrite: true,
  });
  const rippleMat = new MeshBasicMaterial({
    color: new Color(0xffe6bd),
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const beanCreaseMat = new MeshStandardMaterial({
    color: new Color(0x200f06),
    roughness: 0.55,
    metalness: 0.0,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const beanHalfMat = new MeshPhysicalMaterial({
    color: new Color(0x734222),
    emissive: new Color(0x42200a),
    emissiveIntensity: 0.42,
    roughness: 0.2,
    metalness: 0.05,
    clearcoat: 0.85,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const shotDropMat = new MeshPhysicalMaterial({
    color: new Color(0xd68c3a),
    emissive: new Color(0xb5681d),
    emissiveIntensity: 0.85,
    roughness: 0.12,
    metalness: 0.15,
    clearcoat: 1.0,
    transparent: true,
    opacity: 0.96,
    depthWrite: true,
  });
  const cremaBubbleMat = new MeshStandardMaterial({
    color: new Color(0xffdf9e),
    emissive: new Color(0xe09b3d),
    emissiveIntensity: 0.9,
    roughness: 0.18,
    metalness: 0.1,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  const sparkMat = new MeshBasicMaterial({
    color: new Color(0xffffff),
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });

  disposables.push(
    porcelainMat,
    goldRimMat,
    brassMat,
    walnutMat,
    cremaMat,
    foamMat,
    milkStreamMat,
    rippleMat,
    beanCreaseMat,
    beanHalfMat,
    shotDropMat,
    cremaBubbleMat,
    sparkMat,
  );

  // ---------------------------------------------------------------------------
  // 1. Porcelain demitasse espresso cup, saucer, brass teaspoon & 5 latte arts
  // ---------------------------------------------------------------------------
  const cup = new Group();
  const cupGeo = new LatheGeometry(
    [
      new Vector2(0.001, -0.15),
      new Vector2(0.118, -0.15),
      new Vector2(0.15, -0.11),
      new Vector2(0.194, 0.02),
      new Vector2(0.212, 0.145),
      new Vector2(0.192, 0.15),
      new Vector2(0.178, 0.06),
      new Vector2(0.001, 0.06),
    ],
    28,
  );
  const cupMesh = new Mesh(cupGeo, porcelainMat);
  cup.add(cupMesh);

  const saucerGeo = new LatheGeometry(
    [
      new Vector2(0.001, -0.188),
      new Vector2(0.145, -0.185),
      new Vector2(0.268, -0.15),
      new Vector2(0.278, -0.136),
      new Vector2(0.25, -0.132),
      new Vector2(0.128, -0.158),
      new Vector2(0.001, -0.158),
    ],
    28,
  );
  const saucerMesh = new Mesh(saucerGeo, porcelainMat);
  cup.add(saucerMesh);

  const cupRimGeo = new TorusGeometry(0.202, 0.01, 10, 30);
  cupRimGeo.rotateX(Math.PI / 2);
  const cupRim = new Mesh(cupRimGeo, goldRimMat);
  cupRim.position.y = 0.146;
  cup.add(cupRim);

  const saucerGoldGeo = new TorusGeometry(0.262, 0.006, 8, 30);
  saucerGoldGeo.rotateX(Math.PI / 2);
  const saucerGold = new Mesh(saucerGoldGeo, goldRimMat);
  saucerGold.position.y = -0.136;
  cup.add(saucerGold);

  const handleGeo = new TorusGeometry(0.092, 0.025, 12, 22, Math.PI * 1.2);
  const handle = new Mesh(handleGeo, porcelainMat);
  handle.position.set(0.196, 0.018, 0);
  handle.rotation.z = -Math.PI * 0.6;
  cup.add(handle);

  const cremaGeo = new CylinderGeometry(0.188, 0.18, 0.026, 28);
  const crema = new Mesh(cremaGeo, cremaMat);
  crema.position.y = 0.112;
  cup.add(crema);

  // Expanding crema impact ripple ring
  const rippleGeo = new TorusGeometry(0.14, 0.0085, 8, 28);
  rippleGeo.rotateX(Math.PI / 2);
  const cremaRippleMesh = new Mesh(rippleGeo, rippleMat);
  cremaRippleMesh.position.y = 0.129;
  cremaRippleMesh.visible = false;
  cup.add(cremaRippleMesh);

  // 5 switchable 3D milk-foam latte art patterns mounted on `latteArtGroup`
  const latteArtGroup = new Group();
  latteArtGroup.position.set(0, 0.131, 0.004);
  cup.add(latteArtGroup);

  const heartGeo = createHeartGeometry(1.0, 0.012);
  heartGeo.rotateX(-Math.PI / 2);
  const miniHeartGeo = createHeartGeometry(0.56, 0.01);
  miniHeartGeo.rotateX(-Math.PI / 2);
  const petalGeo = createPetalGeometry(1.0);
  petalGeo.rotateX(-Math.PI / 2);
  const starGeo = createStarGeometry(0.092, 0.044, 0.01);
  starGeo.rotateX(-Math.PI / 2);
  const dotGeo = new SphereGeometry(0.02, 12, 10);
  const stemGeo = new TubeGeometry(
    new CatmullRomCurve3([new Vector3(0, 0, 0.085), new Vector3(0.008, 0, 0), new Vector3(0, 0, -0.075)]),
    14,
    0.009,
    8,
    false,
  );
  disposables.push(
    cupGeo,
    saucerGeo,
    cupRimGeo,
    saucerGoldGeo,
    handleGeo,
    cremaGeo,
    rippleGeo,
    heartGeo,
    miniHeartGeo,
    petalGeo,
    starGeo,
    dotGeo,
    stemGeo,
  );

  const artHeart = new Group();
  artHeart.add(new Mesh(heartGeo, foamMat));

  const artTulip = new Group();
  const tulipBottom = new Mesh(petalGeo, foamMat);
  tulipBottom.position.set(0, 0, 0.048);
  tulipBottom.scale.set(1.22, 1, 1.05);
  const tulipMid = new Mesh(petalGeo, foamMat);
  tulipMid.position.set(0, 0.003, -0.002);
  tulipMid.scale.set(0.95, 1, 0.95);
  const tulipTop = new Mesh(miniHeartGeo, foamMat);
  tulipTop.position.set(0, 0.005, -0.056);
  tulipTop.scale.setScalar(0.86);
  artTulip.add(tulipBottom, tulipMid, tulipTop);

  const artRosetta = new Group();
  artRosetta.add(new Mesh(stemGeo, foamMat));
  const frondSpecs: ReadonlyArray<readonly [number, number, number]> = [
    [0.052, 0.62, 0.72],
    [0.012, 0.56, 0.92],
    [-0.028, 0.48, 0.84],
  ];
  for (const [fz, ang, fScale] of frondSpecs) {
    for (const side of [-1, 1] as const) {
      const leaf = new Mesh(petalGeo, foamMat);
      leaf.position.set(side * 0.044 * fScale, 0.002, fz);
      leaf.rotation.y = side * ang;
      leaf.scale.set(0.54 * fScale, 0.9, 0.8 * fScale);
      artRosetta.add(leaf);
    }
  }
  const rosettaTip = new Mesh(miniHeartGeo, foamMat);
  rosettaTip.position.set(0, 0.004, -0.072);
  rosettaTip.scale.setScalar(0.68);
  artRosetta.add(rosettaTip);

  const artStar = new Group();
  artStar.add(new Mesh(starGeo, foamMat));
  const starPearl = new Mesh(dotGeo, goldRimMat);
  starPearl.position.set(0, 0.011, 0);
  starPearl.scale.set(1.15, 0.55, 1.15);
  artStar.add(starPearl);

  const artCrown = new Group();
  const crownHeart = new Mesh(heartGeo, foamMat);
  crownHeart.scale.setScalar(0.86);
  crownHeart.position.set(0, 0, 0.02);
  const crownInner = new Mesh(miniHeartGeo, goldRimMat);
  crownInner.position.set(0, 0.01, 0.024);
  crownInner.scale.setScalar(0.65);
  artCrown.add(crownHeart, crownInner);
  for (const cx of [-0.062, 0, 0.062]) {
    const jewel = new Mesh(dotGeo, goldRimMat);
    jewel.position.set(cx, 0.009, -0.072 + Math.abs(cx) * 0.25);
    jewel.scale.set(0.85, 0.5, 0.85);
    artCrown.add(jewel);
  }

  const latteArtMeshes: Record<LatteArtKind, Group> = {
    heart: artHeart,
    tulip: artTulip,
    rosetta: artRosetta,
    star: artStar,
    crown: artCrown,
  };
  for (const kind of Object.keys(latteArtMeshes) as LatteArtKind[]) {
    const g = latteArtMeshes[kind];
    g.visible = kind === "heart";
    latteArtGroup.add(g);
  }

  // Golden café brass teaspoon (rests on saucer, clinks on tap, flies into cup to stir on drag!)
  const spoonGroup = new Group();
  const spoonStemGeo = new TubeGeometry(
    new CatmullRomCurve3([
      new Vector3(0, 0, 0),
      new Vector3(0.075, 0.01, 0.005),
      new Vector3(0.165, 0.024, 0.006),
      new Vector3(0.24, 0.036, 0),
    ]),
    16,
    0.009,
    8,
    false,
  );
  const spoonBowlGeo = new SphereGeometry(0.044, 14, 10);
  const spoonFinialGeo = new SphereGeometry(0.016, 10, 8);
  disposables.push(spoonStemGeo, spoonBowlGeo, spoonFinialGeo);

  const spoonStem = new Mesh(spoonStemGeo, brassMat);
  const spoonBowl = new Mesh(spoonBowlGeo, brassMat);
  spoonBowl.scale.set(1.25, 0.34, 0.82);
  spoonBowl.position.set(-0.026, -0.002, 0);
  const spoonFinial = new Mesh(spoonFinialGeo, goldRimMat);
  spoonFinial.position.set(0.244, 0.037, 0);
  spoonGroup.add(spoonStem, spoonBowl, spoonFinial);

  const spoonRestPos = new Vector3(-0.08, -0.118, 0.205);
  const spoonRestRot = new Vector3(0.06, -0.52, -0.04);
  spoonGroup.position.copy(spoonRestPos);
  spoonGroup.rotation.set(spoonRestRot.x, spoonRestRot.y, spoonRestRot.z);
  cup.add(spoonGroup);

  const cupBaseX = 1.22;
  const cupBaseY = PAD_Y + 0.44;
  const cupBaseZ = 0.28;
  const cupBaseRotX = 0.62;
  const cupBaseRotY = -0.26;
  const cupBaseRotZ = -0.13;
  cup.position.set(cupBaseX, cupBaseY, cupBaseZ);
  cup.rotation.set(cupBaseRotX, cupBaseRotY, cupBaseRotZ);
  cup.scale.setScalar(0.95);
  cup.visible = initiallyActive;

  const cupHitTargets = [cupMesh, saucerMesh, crema];

  // ---------------------------------------------------------------------------
  // 2. Floating Artisan Barista Brass Milk Pitcher (upper-left, swoops in to pour)
  // ---------------------------------------------------------------------------
  const pitcher = new Group();
  const pitcherBodyGeo = new LatheGeometry(
    [
      new Vector2(0.001, -0.15),
      new Vector2(0.118, -0.15),
      new Vector2(0.135, -0.11),
      new Vector2(0.124, 0.02),
      new Vector2(0.102, 0.135),
      new Vector2(0.112, 0.155),
      new Vector2(0.095, 0.152),
      new Vector2(0.088, 0.085),
      new Vector2(0.001, 0.085),
    ],
    24,
  );
  const pitcherBodyMesh = new Mesh(pitcherBodyGeo, brassMat);
  pitcher.add(pitcherBodyMesh);

  const pitcherSpoutGeo = new CylinderGeometry(0.012, 0.042, 0.09, 14, 1, false, -Math.PI * 0.45, Math.PI * 0.9);
  const pitcherSpout = new Mesh(pitcherSpoutGeo, brassMat);
  pitcherSpout.position.set(0.114, 0.132, 0);
  pitcherSpout.rotation.z = -0.82;
  pitcher.add(pitcherSpout);

  const pitcherHandleGeo = new TubeGeometry(
    new CatmullRomCurve3([
      new Vector3(-0.105, 0.098, 0),
      new Vector3(-0.205, 0.088, 0),
      new Vector3(-0.215, -0.02, 0),
      new Vector3(-0.13, -0.112, 0),
    ]),
    18,
    0.017,
    10,
    false,
  );
  const pitcherHandle = new Mesh(pitcherHandleGeo, walnutMat);
  pitcher.add(pitcherHandle);

  const pitcherRimGeo = new TorusGeometry(0.104, 0.008, 8, 24);
  pitcherRimGeo.rotateX(Math.PI / 2);
  const pitcherRim = new Mesh(pitcherRimGeo, goldRimMat);
  pitcherRim.position.y = 0.152;
  pitcher.add(pitcherRim);

  const pitcherMilkGeo = new CylinderGeometry(0.092, 0.09, 0.018, 20);
  const pitcherMilk = new Mesh(pitcherMilkGeo, milkStreamMat);
  pitcherMilk.position.y = 0.104;
  pitcher.add(pitcherMilk);

  // Little eager milk bead at the spout tip when hovering the pitcher
  const spoutBeadGeo = new SphereGeometry(0.02, 12, 10);
  const spoutBead = new Mesh(spoutBeadGeo, milkStreamMat);
  spoutBead.position.set(0.154, 0.148, 0);
  spoutBead.scale.setScalar(0);
  pitcher.add(spoutBead);

  disposables.push(pitcherBodyGeo, pitcherSpoutGeo, pitcherHandleGeo, pitcherRimGeo, pitcherMilkGeo, spoutBeadGeo);

  const pitcherRestPos = new Vector3(-1.24, PAD_Y + 0.62, 0.28);
  const pitcherPourPos = new Vector3(0.84, PAD_Y + 0.94, 0.44);
  const pitcherRestRot = new Vector3(0.18, 0.26, -0.08);
  const pitcherPourRot = new Vector3(0.14, 0.08, -1.18);
  pitcher.position.copy(pitcherRestPos);
  pitcher.rotation.set(pitcherRestRot.x, pitcherRestRot.y, pitcherRestRot.z);
  pitcher.scale.setScalar(0.95);
  let isCompact = host.isCompact();
  let lastSurroundings = isCompact ? 0 : 1;
  const showInitialExterior = initiallyActive && !isCompact;
  pitcher.visible = showInitialExterior;

  const pitcherHitTargets = [pitcherBodyMesh, pitcherHandle, pitcherSpout];

  // Instanced smooth 3D steamed-milk pour ribbon (zero allocations during pours)
  const pourBeadGeo = new SphereGeometry(0.03, 12, 10);
  disposables.push(pourBeadGeo);
  const pourStreamInstanced = new InstancedMesh(pourBeadGeo, milkStreamMat, MAX_POUR_BEADS);
  pourStreamInstanced.frustumCulled = false;
  pourStreamInstanced.visible = false;

  // ---------------------------------------------------------------------------
  // 3. Five breeze-reactive curling aromatic steam wisps
  // ---------------------------------------------------------------------------
  const steamGeo = new TubeGeometry(
    new CatmullRomCurve3([
      new Vector3(0, 0, 0),
      new Vector3(-0.048, 0.14, 0.012),
      new Vector3(0.052, 0.3, -0.012),
      new Vector3(-0.032, 0.46, 0.012),
    ]),
    20,
    0.0155,
    8,
    false,
  );
  disposables.push(steamGeo);

  const steamGroup = new Group();
  const steamWisps: Array<{ mesh: Mesh; mat: MeshBasicMaterial }> = [];
  for (let i = 0; i < STEAM_WISP_COUNT; i++) {
    const mat = new MeshBasicMaterial({
      color: new Color(0xf7e8d2),
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    disposables.push(mat);
    const mesh = new Mesh(steamGeo, mat);
    steamWisps.push({ mesh, mat });
    steamGroup.add(mesh);
  }
  steamGroup.position.set(cupBaseX - 0.02, cupBaseY + 0.16, cupBaseZ);
  steamGroup.visible = showInitialExterior;

  // ---------------------------------------------------------------------------
  // 4. Internal rising golden crema micro-bubbles inside the crystal body
  // ---------------------------------------------------------------------------
  const cremaBubbleGeo = new SphereGeometry(0.026, 10, 8);
  disposables.push(cremaBubbleGeo);
  const internalBubblesMesh = new InstancedMesh(cremaBubbleGeo, cremaBubbleMat, INTERNAL_CREMA_COUNT);
  internalBubblesMesh.frustumCulled = false;
  internalBubblesMesh.visible = initiallyActive;
  const internalBubbles: InternalCremaBubble[] = [];
  for (let i = 0; i < INTERNAL_CREMA_COUNT; i++) {
    internalBubbles.push({
      angle: (i / INTERNAL_CREMA_COUNT) * Math.PI * 2 + (i % 3) * 0.4,
      y: -0.66 + (i / INTERNAL_CREMA_COUNT) * 1.24,
      speed: 0.16 + (i % 5) * 0.045,
      radiusNorm: 0.32 + ((i * 37) % 100) * 0.0038,
      baseScale: 0.55 + ((i * 23) % 10) * 0.09,
      phase: i * 1.37,
    });
  }

  // ---------------------------------------------------------------------------
  // 5. Surface latte-foam doodle stamps (on `spinPivot`)
  // ---------------------------------------------------------------------------
  const stampHeartGeo = createHeartGeometry(0.84, 0.009);
  const stampRingGeo = new TorusGeometry(0.068, 0.015, 10, 22);
  disposables.push(stampHeartGeo, stampRingGeo);

  const surfaceMarksGroup = new Group();
  surfaceMarksGroup.visible = showInitialExterior;
  const surfaceMarks: SurfaceMark[] = [];
  for (let i = 0; i < MAX_SURFACE_MARKS; i++) {
    const mat = new MeshStandardMaterial({
      color: new Color(0xfff4e2),
      emissive: new Color(0xe8cba0),
      emissiveIntensity: 0.42,
      roughness: 0.3,
      metalness: 0.02,
      transparent: true,
      opacity: 0,
      depthWrite: true,
    });
    disposables.push(mat);
    const mesh = new Mesh(i % 3 === 2 ? stampRingGeo : stampHeartGeo, mat);
    mesh.visible = false;
    surfaceMarksGroup.add(mesh);
    surfaceMarks.push({
      active: false,
      mesh,
      mat,
      basePos: new Vector3(),
      normal: new Vector3(0, 0, 1),
      baseQuat: new Quaternion(),
      age: 0,
      baseScale: 1,
    });
  }

  host.spinPivot.add(cup, pitcher, pourStreamInstanced, steamGroup, internalBubblesMesh, surfaceMarksGroup);

  // ---------------------------------------------------------------------------
  // 6. Five clickable, crackable roasted coffee beans + particles (on `mascotRoot`)
  // ---------------------------------------------------------------------------
  const beanGeo = new SphereGeometry(0.112, 20, 16);
  const beanHalfGeo = new SphereGeometry(0.092, 14, 12, 0, Math.PI);
  const creaseGeo = new TubeGeometry(
    new CatmullRomCurve3([
      new Vector3(0, 0.092, 0.059),
      new Vector3(-0.019, 0.03, 0.069),
      new Vector3(0.019, -0.03, 0.069),
      new Vector3(0, -0.092, 0.059),
    ]),
    16,
    0.0135,
    8,
    false,
  );
  const shotDropGeo = new SphereGeometry(0.056, 12, 10);
  const floatingHeartGeo = createHeartGeometry(0.68, 0.01);
  const sparkGeo = new SphereGeometry(0.024, 8, 6);
  disposables.push(beanGeo, beanHalfGeo, creaseGeo, shotDropGeo, floatingHeartGeo, sparkGeo);

  const beansGroup = new Group();
  const beans: BeanSlotState[] = [];
  for (let i = 0; i < ESPRESSO_BEAN_SLOTS.length; i++) {
    const bodyMat = new MeshPhysicalMaterial({
      color: new Color(0x6b3d1e),
      emissive: new Color(0x3b1c08),
      emissiveIntensity: 0.36,
      roughness: 0.17,
      metalness: 0.07,
      clearcoat: 0.96,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.9,
      transparent: true,
      opacity: 1,
      depthWrite: true,
    });
    disposables.push(bodyMat);

    const g = new Group();
    const body = new Mesh(beanGeo, bodyMat);
    body.scale.set(0.75, 1.09, 0.59);
    const crease = new Mesh(creaseGeo, beanCreaseMat);
    g.add(body, crease);
    beansGroup.add(g);

    beans.push({
      group: g,
      bodyMesh: body,
      bodyMat,
      slotIndex: i,
      crackedAt: 0,
      hoverSpring: { value: 0, velocity: 0, target: 0 },
      nudgePos: new Vector3(),
      nudgeVel: new Vector3(),
      spinBoost: 0,
      worldPos: new Vector3(),
    });
  }
  beansGroup.visible = showInitialExterior;

  // Tumbling cracked bean halves pool
  const fxGroup = new Group();
  fxGroup.visible = showInitialExterior;
  const beanHalves: BeanHalfParticle[] = [];
  for (let i = 0; i < MAX_BEAN_HALVES; i++) {
    const mesh = new Mesh(beanHalfGeo, beanHalfMat);
    mesh.scale.set(0.72, 1.02, 0.58);
    mesh.visible = false;
    fxGroup.add(mesh);
    beanHalves.push({
      active: false,
      mesh,
      pos: new Vector3(),
      vel: new Vector3(),
      rot: new Vector3(),
      rotVel: new Vector3(),
      age: 0,
      life: 0.7,
      baseScale: 1,
    });
  }

  // Flying golden espresso shot droplets arcing from cracked beans into the cup
  const shotArcs: ShotArcParticle[] = [];
  for (let i = 0; i < MAX_SHOT_ARCS; i++) {
    const mesh = new Mesh(shotDropGeo, shotDropMat);
    mesh.visible = false;
    fxGroup.add(mesh);
    shotArcs.push({
      active: false,
      mesh,
      start: new Vector3(),
      ctrl: new Vector3(),
      end: new Vector3(),
      age: 0,
      duration: 0.36,
    });
  }

  // Rising 3D milk-foam hearts floating up from the cup
  const floatingHearts: FloatingHeartParticle[] = [];
  for (let i = 0; i < MAX_FOAM_HEARTS; i++) {
    const mat = new MeshStandardMaterial({
      color: new Color(i % 3 === 0 ? 0xffdfa8 : 0xfff6e6),
      emissive: new Color(i % 3 === 0 ? 0xe0aa52 : 0xeed4ad),
      emissiveIntensity: 0.55,
      roughness: 0.28,
      metalness: 0.04,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    disposables.push(mat);
    const mesh = new Mesh(floatingHeartGeo, mat);
    mesh.visible = false;
    fxGroup.add(mesh);
    floatingHearts.push({
      active: false,
      mesh,
      mat,
      pos: new Vector3(),
      vel: new Vector3(),
      age: 0,
      life: 1.4,
      baseScale: 0.65,
      phase: i * 1.1,
    });
  }

  // Golden roast & aroma sparks (InstancedMesh)
  const sparksMesh = new InstancedMesh(sparkGeo, sparkMat, MAX_SPARKS);
  sparksMesh.frustumCulled = false;
  sparksMesh.visible = showInitialExterior;
  const sparks: AromaSpark[] = [];
  for (let i = 0; i < MAX_SPARKS; i++) {
    sparks.push({
      active: false,
      pos: new Vector3(),
      vel: new Vector3(),
      age: 0,
      life: 0.7,
      baseScale: 1,
      colorHex: 0xffe4b3,
    });
  }
  fxGroup.add(sparksMesh);

  host.mascotRoot.add(beansGroup, fxGroup);

  // ---------------------------------------------------------------------------
  // 7. Interactive simulation state & pre-allocated scratch vectors
  // ---------------------------------------------------------------------------
  let active = initiallyActive;
  let reducedMotionActive = false;

  const propsSpring: Spring1D = { value: initiallyActive ? 1 : 0, velocity: 0, target: initiallyActive ? 1 : 0 };
  const caffeineBuzzSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const cupHopSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const spoonHopSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const pitcherHoverSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const cupHoverSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const stirSpring: Spring1D = { value: 0, velocity: 0, target: 0 };

  let steamClock = 0;
  let orbitClock = 0;
  let stirAngle = 0;
  let brewCharge = 0;
  let latteArtIndex = 0;
  let stampCounter = 0;
  let nextStampIdx = 0;

  let pourStartedAt = -10000;
  let pourArtSwitched = true;
  let rushStartedAt = -10000;
  let rushHeartCooldown = 0;
  let rushDizzyApplied = false;

  let pointerInside = false;
  let idleAfterLeaveSec = 0;
  let hoveredBeanIdx = -1;
  let hoveredCup = false;
  let hoveredPitcher = false;

  // Live cursor wind field for parting steam & nudging beans
  let steamWindX = 0;
  let steamWindY = 0;
  let hasPrevPointerWorld = false;
  const prevPointerWorld = new Vector3();
  const pointerWorldVel = new Vector3();

  // Pre-allocated scratch math objects (zero allocations inside onFrame)
  const raycaster = new Raycaster();
  const pointerNdc = new Vector2();
  const tmpVec = new Vector3();
  const tmpVec2 = new Vector3();
  const tmpVec3 = new Vector3();
  const tmpVec4 = new Vector3();
  const tmpScale = new Vector3();
  const tmpQuat = new Quaternion();
  const tmpMat = new Matrix4();
  const tmpColor = new Color();
  const upVec = new Vector3(0, 0, 1);
  const baseCoreEmissive = new Color(SPEC.coreEmissive);
  const hotCoreEmissive = new Color(0xe39b3b);
  const baseBeanEmissive = new Color(0x3b1c08);
  const hotBeanEmissive = new Color(0x9e5914);
  const baseGoldEmissive = new Color(0x7a5614);
  const hotGoldEmissive = new Color(0xd69b2b);
  const eerieAmber = new Color(0xffbe63);

  function setLatteArt(kind: LatteArtKind) {
    for (const k of Object.keys(latteArtMeshes) as LatteArtKind[]) {
      latteArtMeshes[k].visible = k === kind;
    }
  }

  function clientToNdc(clientX: number, clientY: number, out: Vector2): boolean {
    const rect = host.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    out.set(((clientX - rect.left) / rect.width) * 2 - 1, -(((clientY - rect.top) / rect.height) * 2 - 1));
    return true;
  }

  function getCupMouthInRoot(out: Vector3): Vector3 {
    tmpVec3.set(0, 0.14, 0);
    cup.localToWorld(tmpVec3);
    return host.mascotRoot.worldToLocal(out.copy(tmpVec3));
  }

  function spawnSparkBurst(originInRoot: Vector3, count: number, speedScale = 1, paletteShift = 0) {
    let spawned = 0;
    for (let i = 0; i < sparks.length && spawned < count; i++) {
      const sp = sparks[i];
      if (!sp || sp.active) continue;
      sp.active = true;
      sp.age = 0;
      sp.life = 0.45 + Math.random() * 0.42;
      sp.baseScale = 0.65 + Math.random() * 0.9;
      sp.colorHex = nextCremaColor(spawned + paletteShift);
      sp.pos.copy(originInRoot);
      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.35) * Math.PI;
      const spd = (0.75 + Math.random() * 1.45) * speedScale;
      sp.vel.set(Math.cos(theta) * Math.cos(phi) * spd, Math.sin(phi) * spd + 0.55 * speedScale, Math.sin(theta) * Math.cos(phi) * spd * 0.6);
      spawned++;
    }
  }

  function spawnFloatingHearts(originInRoot: Vector3, count: number, spread = 0.32) {
    let spawned = 0;
    for (let i = 0; i < floatingHearts.length && spawned < count; i++) {
      const fh = floatingHearts[i];
      if (!fh || fh.active) continue;
      fh.active = true;
      fh.age = 0;
      fh.life = 1.05 + Math.random() * 0.55;
      fh.baseScale = 0.52 + Math.random() * 0.42;
      fh.phase = Math.random() * Math.PI * 2;
      fh.pos.set(
        originInRoot.x + (Math.random() - 0.5) * 0.14,
        originInRoot.y + 0.04,
        originInRoot.z + (Math.random() - 0.5) * 0.08,
      );
      fh.vel.set((Math.random() - 0.5) * spread, 0.62 + Math.random() * 0.52, (Math.random() - 0.5) * 0.18);
      fh.mesh.visible = true;
      spawned++;
    }
  }

  function spawnBeanHalves(originInRoot: Vector3) {
    let spawned = 0;
    for (let i = 0; i < beanHalves.length && spawned < 2; i++) {
      const h = beanHalves[i];
      if (!h || h.active) continue;
      const side = spawned === 0 ? -1 : 1;
      h.active = true;
      h.age = 0;
      h.life = 0.68 + Math.random() * 0.18;
      h.baseScale = 0.92;
      h.pos.copy(originInRoot);
      h.vel.set(side * (0.9 + Math.random() * 0.45), 0.75 + Math.random() * 0.45, 0.35 + Math.random() * 0.3);
      h.rot.set(Math.random() * 3, Math.random() * 3, side * 0.4);
      h.rotVel.set((Math.random() - 0.5) * 14, side * 12, (Math.random() - 0.5) * 14);
      h.mesh.visible = true;
      spawned++;
    }
  }

  function spawnShotArc(startInRoot: Vector3) {
    for (let i = 0; i < shotArcs.length; i++) {
      const arc = shotArcs[i];
      if (!arc || arc.active) continue;
      arc.active = true;
      arc.age = 0;
      arc.duration = 0.34;
      arc.start.copy(startInRoot);
      getCupMouthInRoot(arc.end);
      arc.ctrl.lerpVectors(arc.start, arc.end, 0.5);
      arc.ctrl.y = Math.max(arc.start.y, arc.end.y) + 0.58;
      arc.ctrl.z += 0.25;
      arc.mesh.visible = true;
      arc.mesh.position.copy(arc.start);
      return;
    }
  }

  function triggerPour(now: number, advanceArt = true) {
    pourStartedAt = now;
    pourArtSwitched = !advanceArt;
    cupHopSpring.velocity += 2.8;
    spoonHopSpring.velocity += 4.2;
    caffeineBuzzSpring.value = Math.min(1.15, caffeineBuzzSpring.value + 0.55);
    caffeineBuzzSpring.velocity += 2.2;
  }

  function triggerBaristaRush(now: number) {
    rushStartedAt = now;
    rushHeartCooldown = 0;
    rushDizzyApplied = false;
    setLatteArt("crown");
    latteArtIndex = 4;
    triggerPour(now, false);
    sound.playBaristaRush();

    host.hopSpring.velocity = 6.2;
    host.squashSpring.value = 0.78;
    host.squashSpring.velocity = 9.2;
    host.spinVel.y = (Math.random() > 0.5 ? 1 : -1) * 18.5;
    host.spinVel.z = (Math.random() - 0.5) * 3.4;
    host.setExpression("happy", 1300);
    host.resetClickCount();

    caffeineBuzzSpring.value = 1.25;
    caffeineBuzzSpring.velocity = 4.2;
    spoonHopSpring.velocity = 8.5;
    cupHopSpring.velocity = 5.2;

    // Immediately revive all beans into a celebratory golden spiral
    for (const b of beans) {
      b.crackedAt = 0;
      b.spinBoost = 16;
    }

    const cupMouth = getCupMouthInRoot(tmpVec);
    spawnFloatingHearts(cupMouth, 6, 0.72);
    spawnSparkBurst(cupMouth, 18, 1.35, 1);
  }

  function addBrewCharge(now: number, delta: number): boolean {
    const res = evaluateBrewCharge(brewCharge, delta, ESPRESSO_RUSH_THRESHOLD);
    brewCharge = res.nextCharge;
    if (res.triggeredRush) {
      triggerBaristaRush(now);
      return true;
    }
    return false;
  }

  function stampSurfaceAt(localPoint: Vector3) {
    // Keep the front face zone clear so expressions always read crisply
    let px = localPoint.x;
    let py = localPoint.y;
    const yRel = py - PAD_Y;
    if (Math.abs(px) < 0.46 && yRel > -0.52 && yRel < 0.3) {
      const angle = stampCounter * 2.39996;
      px = Math.cos(angle) * 0.68;
      py = PAD_Y + Math.sin(angle) * 0.58;
    }
    const clampedX = Math.max(-PAD_RX * 0.78, Math.min(PAD_RX * 0.78, px));
    const clampedYRel = Math.max(-PAD_RY * 0.78, Math.min(PAD_RY * 0.52, py - PAD_Y));
    const pz = superellipsoidZ(clampedX, clampedYRel) + 0.018;
    const norm = superellipsoidNormal(clampedX, clampedYRel, pz);

    const mark = surfaceMarks[nextStampIdx];
    nextStampIdx = (nextStampIdx + 1) % surfaceMarks.length;
    if (!mark) return;

    const colorHex = nextCremaColor(stampCounter++);
    mark.active = true;
    mark.age = 0;
    mark.baseScale = 0.72 + (stampCounter % 3) * 0.14;
    mark.basePos.set(clampedX, PAD_Y + clampedYRel, pz);
    mark.normal.copy(norm);
    mark.baseQuat.setFromUnitVectors(upVec, norm);
    mark.mat.color.setHex(colorHex);
    mark.mat.emissive.setHex(colorHex);
    mark.mat.opacity = 1;
    mark.mesh.position.copy(mark.basePos);
    mark.mesh.quaternion.copy(mark.baseQuat);
    mark.mesh.scale.setScalar(0.01);
    mark.mesh.visible = true;
  }

  function findBeanAtNdc(ndc: Vector2): number {
    raycaster.setFromCamera(ndc, host.camera);
    let bestIdx = -1;
    let bestDistToCam = Infinity;
    for (let i = 0; i < beans.length; i++) {
      const b = beans[i];
      if (!b || b.crackedAt > 0 || !b.group.visible) continue;
      b.group.getWorldPosition(b.worldPos);
      const hitRadius = 0.27;
      const distSq = raycaster.ray.distanceSqToPoint(b.worldPos);
      if (distSq <= hitRadius * hitRadius) {
        const camDist = host.camera.position.distanceToSquared(b.worldPos);
        if (camDist < bestDistToCam) {
          bestDistToCam = camDist;
          bestIdx = i;
        }
      }
    }
    return bestIdx;
  }

  function crackBean(idx: number, now: number) {
    const bean = beans[idx];
    if (!bean || bean.crackedAt > 0) return;

    bean.crackedAt = now;
    bean.hoverSpring.target = 0;
    bean.group.visible = false;

    const originInRoot = tmpVec.copy(bean.group.position);
    spawnBeanHalves(originInRoot);
    spawnShotArc(originInRoot);
    spawnSparkBurst(originInRoot, 10, 1.05, idx);

    // Send a warm kinetic wave to neighboring beans
    for (let i = 0; i < beans.length; i++) {
      if (i === idx) continue;
      const other = beans[i];
      if (!other || other.crackedAt > 0) continue;
      tmpVec2.subVectors(other.group.position, originInRoot);
      const d = tmpVec2.length();
      if (d > 0.05 && d < 1.9) {
        tmpVec2.normalize().multiplyScalar(1.4 / (0.6 + d));
        other.nudgeVel.add(tmpVec2);
        other.spinBoost = Math.min(12, other.spinBoost + 5.5);
      }
    }

    host.hopSpring.velocity = 4.2;
    host.squashSpring.value = 0.85;
    host.squashSpring.velocity = 6.8;
    host.spinVel.y = originInRoot.x >= 0 ? -9.5 : 9.5;
    caffeineBuzzSpring.value = Math.min(1.1, caffeineBuzzSpring.value + 0.55);
    caffeineBuzzSpring.velocity += 2.6;

    const triggeredRush = addBrewCharge(now, 1);
    sound.playBeanCrack(triggeredRush ? ESPRESSO_RUSH_THRESHOLD : brewCharge, idx);
    if (!triggeredRush) {
      host.setExpression(idx % 2 === 0 ? "happy" : "wink", 1300);
    }
  }

  // Passive hover tracking on the mascot container for live steam wind & target plumping
  const containerEl = host.canvas.parentElement;
  const onContainerPointerMove = (e: PointerEvent) => {
    if (!active || isCompact || reducedMotionActive) return;
    if (!clientToNdc(e.clientX, e.clientY, pointerNdc)) return;
    pointerInside = true;
    idleAfterLeaveSec = 0;

    raycaster.setFromCamera(pointerNdc, host.camera);
    const dirZ = raycaster.ray.direction.z;
    if (Math.abs(dirZ) > 1e-4) {
      const dist = (0.34 - raycaster.ray.origin.z) / dirZ;
      tmpVec.copy(raycaster.ray.origin).addScaledVector(raycaster.ray.direction, dist);
      if (hasPrevPointerWorld) {
        pointerWorldVel.subVectors(tmpVec, prevPointerWorld);
        if (pointerWorldVel.lengthSq() > 0.49) {
          pointerWorldVel.setLength(0.7);
        }
        // Deflect steam & gently nudge nearby orbiting beans
        steamWindX = Math.max(-1.4, Math.min(1.4, steamWindX + pointerWorldVel.x * 2.4));
        steamWindY = Math.max(-0.9, Math.min(1.2, steamWindY + pointerWorldVel.y * 1.6));

        for (const b of beans) {
          if (b.crackedAt > 0) continue;
          const d = b.group.position.distanceTo(tmpVec);
          if (d < 0.55) {
            const push = (1 - d / 0.55) * 3.4;
            b.nudgeVel.x += pointerWorldVel.x * push;
            b.nudgeVel.y += pointerWorldVel.y * push;
            b.spinBoost = Math.min(10, b.spinBoost + pointerWorldVel.length() * 6);
          }
        }
      } else {
        hasPrevPointerWorld = true;
      }
      prevPointerWorld.copy(tmpVec);
    }

    // Hover target detection (bean > pitcher > cup)
    const nextHoveredBeanIdx = findBeanAtNdc(pointerNdc);
    let nextHoveredPitcher = false;
    let nextHoveredCup = false;
    if (nextHoveredBeanIdx < 0) {
      raycaster.setFromCamera(pointerNdc, host.camera);
      nextHoveredPitcher = raycaster.intersectObjects(pitcherHitTargets, false).length > 0;
      nextHoveredCup = !nextHoveredPitcher && raycaster.intersectObjects(cupHitTargets, false).length > 0;
    }
    if (nextHoveredBeanIdx >= 0 && nextHoveredBeanIdx !== hoveredBeanIdx) {
      sound.playHover(performance.now(), "bean");
    } else if (nextHoveredPitcher && !hoveredPitcher) {
      sound.playHover(performance.now(), "pitcher");
    } else if (nextHoveredCup && !hoveredCup) {
      sound.playHover(performance.now(), "cup");
    }
    hoveredBeanIdx = nextHoveredBeanIdx;
    hoveredPitcher = nextHoveredPitcher;
    hoveredCup = nextHoveredCup;

    for (let i = 0; i < beans.length; i++) {
      const b = beans[i];
      if (b) b.hoverSpring.target = i === hoveredBeanIdx ? 1 : 0;
    }
    pitcherHoverSpring.target = hoveredPitcher ? 1 : 0;
    cupHoverSpring.target = hoveredCup ? 1 : 0;
  };

  containerEl?.addEventListener("pointermove", onContainerPointerMove, { passive: true });

  function updateSteamAndBeans(scale: number, phase: number, buzz: number, rushIntensity: number, dt: number, now: number) {
    for (let i = 0; i < steamWisps.length; i++) {
      const wisp = steamWisps[i];
      if (!wisp) continue;
      const sample = evaluateSteamWisp(phase, i, buzz + rushIntensity * 0.85, steamWindX, steamWindY);
      wisp.mesh.position.set(sample.x, sample.y, sample.z);
      wisp.mesh.scale.set(scale * sample.scaleX, scale * sample.scaleY, scale);
      wisp.mesh.rotation.y = sample.rotY;
      wisp.mat.opacity = sample.opacity * Math.min(1, scale);
    }

    for (let i = 0; i < beans.length; i++) {
      const bean = beans[i];
      const slot = ESPRESSO_BEAN_SLOTS[i];
      if (!bean || !slot) continue;
      const [bx, by, bz, baseScale, offset, baseRotZ] = slot;

      let lifeScale = 1;
      if (bean.crackedAt > 0) {
        const regrow = evaluateBeanRegrow((now - bean.crackedAt) * 0.001, ESPRESSO_BEAN_REGROW_DELAY_S);
        if (regrow.ready) {
          bean.crackedAt = 0;
          lifeScale = 1;
        } else {
          lifeScale = regrow.scale;
        }
      }

      if (lifeScale <= 0.01) {
        bean.group.visible = false;
        continue;
      }
      bean.group.visible = scale > 0.015;

      // Elastic return for cursor/drag nudges
      bean.nudgeVel.x += -bean.nudgePos.x * 26 * dt;
      bean.nudgeVel.y += -bean.nudgePos.y * 26 * dt;
      bean.nudgeVel.z += -bean.nudgePos.z * 26 * dt;
      const damp = Math.exp(-5.8 * dt);
      bean.nudgeVel.multiplyScalar(damp);
      bean.nudgePos.addScaledVector(bean.nudgeVel, dt);
      bean.spinBoost *= Math.exp(-3.4 * dt);

      const hoverVal = Math.max(0, stepSpring(bean.hoverSpring, 190, 14, dt));
      const burst = 1 + buzz * 0.16 + rushIntensity * 0.24;

      // During Barista Rush, all 5 beans swirl in an energetic golden halo around the mascot
      const baseAngle = Math.atan2(by, bx);
      const baseRadius = Math.hypot(bx, by);
      const swirlAngle = baseAngle + orbitClock * (0.28 + rushIntensity * 2.8);
      const swirlX = Math.cos(swirlAngle) * baseRadius;
      const swirlY = Math.sin(swirlAngle) * baseRadius;
      const x = bx + (swirlX - bx) * rushIntensity;
      const y = by + (swirlY - by) * rushIntensity;

      const bobX = Math.cos(phase * 0.72 + offset) * 0.048;
      const bobY = Math.sin(phase * 0.96 + offset) * 0.072;

      bean.group.position.set(
        x * burst + bobX + bean.nudgePos.x,
        y * burst + bobY + bean.nudgePos.y,
        bz + hoverVal * 0.12 + bean.nudgePos.z,
      );

      const plump = 1 + hoverVal * 0.26;
      bean.group.scale.setScalar(
        scale * lifeScale * baseScale * plump * (0.95 + 0.05 * Math.sin(phase * 1.5 + offset)),
      );
      bean.group.rotation.set(
        Math.sin(phase * 0.9 + offset) * 0.26 + hoverVal * 0.35,
        Math.cos(phase * 0.8 + offset) * 0.36 + orbitClock * (0.3 + hoverVal * 2.2) + bean.spinBoost * 0.2,
        baseRotZ + Math.sin(phase * 1.1 + offset) * 0.18 + Math.sin(phase * 18) * hoverVal * 0.08,
      );

      bean.bodyMat.emissive.lerpColors(baseBeanEmissive, hotBeanEmissive, Math.min(1, hoverVal * 0.85 + rushIntensity * 0.9));
      bean.bodyMat.emissiveIntensity = 0.36 + hoverVal * 0.42 + rushIntensity * 0.48;
    }
  }

  function updateInternalCremaBubbles(scale: number, swirlSpeed: number, brewNorm: number, dt: number) {
    if (scale <= 0.02) {
      internalBubblesMesh.visible = false;
      return;
    }
    internalBubblesMesh.visible = true;
    const showScale = Math.min(1, scale);
    for (let i = 0; i < internalBubbles.length; i++) {
      const b = internalBubbles[i];
      if (!b) continue;
      b.y += b.speed * (1 + swirlSpeed * 1.8 + brewNorm * 1.1) * dt;
      if (b.y > 0.56) b.y = -0.66;
      b.angle += (0.45 + swirlSpeed * 3.8 + brewNorm * 1.2) * dt;

      const r = b.radiusNorm * PAD_RX * 0.66;
      const bx = Math.cos(b.angle) * r;
      const bz = Math.sin(b.angle) * 0.16;
      const by = PAD_Y + b.y;
      const env = Math.sin(((b.y + 0.66) / 1.22) * Math.PI);
      const s = showScale * b.baseScale * Math.max(0.001, env) * (0.88 + brewNorm * 0.35);

      tmpVec.set(bx, by, bz);
      tmpScale.setScalar(s);
      tmpQuat.identity();
      tmpMat.compose(tmpVec, tmpQuat, tmpScale);
      internalBubblesMesh.setMatrixAt(i, tmpMat);
    }
    internalBubblesMesh.instanceMatrix.needsUpdate = true;
    cremaBubbleMat.emissiveIntensity = 0.85 + brewNorm * 1.25;
  }

  function updatePourAndPitcher(scale: number, t: number, now: number, rushIntensity: number, dt: number) {
    const hoverPitch = Math.max(0, stepSpring(pitcherHoverSpring, 180, 14, dt));
    const pourAge = (now - pourStartedAt) * 0.001;
    const pour = evaluatePourStream(pourAge, ESPRESSO_POUR_DURATION_S);

    if (pour.active && !pourArtSwitched && pourAge >= ESPRESSO_POUR_DURATION_S * 0.24) {
      pourArtSwitched = true;
      latteArtIndex = (latteArtIndex + 1) % 5;
      setLatteArt(nextLatteArt(latteArtIndex));
      const cupMouth = getCupMouthInRoot(tmpVec);
      spawnFloatingHearts(cupMouth, 3, 0.38);
      spawnSparkBurst(cupMouth, 9, 0.9, latteArtIndex);
    }

    const tilt = pour.active ? pour.pitcherTilt : 0;
    pitcher.position.lerpVectors(pitcherRestPos, pitcherPourPos, tilt);
    pitcher.position.y += Math.sin(t * 1.7 + 1.4) * 0.032 * (1 - tilt) + hoverPitch * 0.06;

    pitcher.rotation.set(
      pitcherRestRot.x + (pitcherPourRot.x - pitcherRestRot.x) * tilt,
      pitcherRestRot.y + (pitcherPourRot.y - pitcherRestRot.y) * tilt + Math.sin(t * 1.2) * 0.05 * (1 - tilt),
      pitcherRestRot.z + (pitcherPourRot.z - pitcherRestRot.z) * tilt - hoverPitch * 0.24 * (1 - tilt),
    );
    pitcher.scale.setScalar(scale * 0.95 * (1 + hoverPitch * 0.09 + rushIntensity * 0.06));
    spoutBead.scale.setScalar(pour.active ? 0.9 : hoverPitch * (0.85 + Math.sin(t * 9) * 0.15));

    // Update arched 3D steamed-milk pour stream beads
    if (pour.active && pour.headT > pour.tailT + 0.01 && scale > 0.05) {
      pourStreamInstanced.visible = true;
      // Spout tip in spinPivot space (approximate from tilted pitcher)
      tmpVec.set(0.155, 0.15, 0).applyEuler(pitcher.rotation).multiplyScalar(pitcher.scale.x).add(pitcher.position);
      // Cup crema center in spinPivot space
      tmpVec2.set(0, 0.13, 0).applyEuler(cup.rotation).multiplyScalar(cup.scale.x).add(cup.position);
      // Control point arcs cleanly upward and over
      tmpVec3.lerpVectors(tmpVec, tmpVec2, 0.42);
      tmpVec3.y = Math.max(tmpVec.y, tmpVec2.y) + 0.18;

      for (let i = 0; i < MAX_POUR_BEADS; i++) {
        const u = i / Math.max(1, MAX_POUR_BEADS - 1);
        const sT = pour.tailT + (pour.headT - pour.tailT) * u;
        const inv = 1 - sT;
        const bx = inv * inv * tmpVec.x + 2 * inv * sT * tmpVec3.x + sT * sT * tmpVec2.x;
        const by = inv * inv * tmpVec.y + 2 * inv * sT * tmpVec3.y + sT * sT * tmpVec2.y;
        const bz = inv * inv * tmpVec.z + 2 * inv * sT * tmpVec3.z + sT * sT * tmpVec2.z;
        const taper = 0.65 + 0.55 * Math.sin(u * Math.PI);
        tmpVec4.set(bx, by, bz);
        tmpScale.set(taper * 0.88, taper * 1.25, taper * 0.88).multiplyScalar(scale);
        tmpQuat.identity();
        tmpMat.compose(tmpVec4, tmpQuat, tmpScale);
        pourStreamInstanced.setMatrixAt(i, tmpMat);
      }
      pourStreamInstanced.instanceMatrix.needsUpdate = true;
    } else {
      pourStreamInstanced.visible = false;
    }

    // Crema ripple ring & latte-art bloom scale
    const stirVal = Math.max(0, stirSpring.value);
    const rippleWeight = Math.max(pour.cupRipple, stirVal * 0.65);
    if (rippleWeight > 0.02 && scale > 0.05) {
      cremaRippleMesh.visible = true;
      const rScale = 0.28 + (pour.active ? pour.cupRipple * 0.92 : ((t * 1.4) % 1) * 0.85);
      cremaRippleMesh.scale.set(rScale, 1, rScale);
      rippleMat.opacity = Math.min(0.78, rippleWeight * 0.82);
    } else {
      cremaRippleMesh.visible = false;
      rippleMat.opacity = 0;
    }

    latteArtGroup.scale.setScalar(pour.foamScale);
    latteArtGroup.rotation.y += (stirVal * 4.5 + rushIntensity * 1.6) * dt;
  }

  function updateParticles(scale: number, dt: number, now: number) {
    // 1. Tumbling cracked bean halves
    for (const h of beanHalves) {
      if (!h.active) continue;
      h.age += dt;
      if (h.age >= h.life) {
        h.active = false;
        h.mesh.visible = false;
        continue;
      }
      h.vel.y -= 3.6 * dt;
      h.pos.addScaledVector(h.vel, dt);
      h.rot.addScaledVector(h.rotVel, dt);
      const fade = Math.max(0, 1 - h.age / h.life);
      h.mesh.position.copy(h.pos);
      h.mesh.rotation.set(h.rot.x, h.rot.y, h.rot.z);
      h.mesh.scale.set(0.72 * fade * scale, 1.02 * fade * scale, 0.58 * fade * scale);
    }

    // 2. Flying espresso shot arcs splashing straight into the cup
    for (const arc of shotArcs) {
      if (!arc.active) continue;
      arc.age += dt;
      const u = Math.min(1, arc.age / arc.duration);
      const inv = 1 - u;
      arc.mesh.position.set(
        inv * inv * arc.start.x + 2 * inv * u * arc.ctrl.x + u * u * arc.end.x,
        inv * inv * arc.start.y + 2 * inv * u * arc.ctrl.y + u * u * arc.end.y,
        inv * inv * arc.start.z + 2 * inv * u * arc.ctrl.z + u * u * arc.end.z,
      );
      arc.mesh.scale.setScalar(scale * (1.15 - u * 0.35));

      if (u >= 1) {
        arc.active = false;
        arc.mesh.visible = false;
        // Splash into cup!
        sound.playShotSplash(brewCharge / ESPRESSO_RUSH_THRESHOLD);
        cupHopSpring.velocity += 3.2;
        spoonHopSpring.velocity += 4.6;
        caffeineBuzzSpring.value = Math.min(1.15, caffeineBuzzSpring.value + 0.32);
        const cupMouth = getCupMouthInRoot(tmpVec);
        spawnSparkBurst(cupMouth, 7, 0.85, 2);
        spawnFloatingHearts(cupMouth, 1, 0.28);
        // Subtle impact ripple even without full pitcher pour
        if ((now - pourStartedAt) * 0.001 > ESPRESSO_POUR_DURATION_S) {
          cremaRippleMesh.visible = true;
          rippleMat.opacity = 0.65;
        }
      }
    }

    // 3. Floating 3D milk-foam hearts rising from cup
    for (const fh of floatingHearts) {
      if (!fh.active) continue;
      fh.age += dt;
      if (fh.age >= fh.life) {
        fh.active = false;
        fh.mesh.visible = false;
        continue;
      }
      const u = fh.age / fh.life;
      fh.pos.x += (fh.vel.x + Math.sin(fh.age * 5.2 + fh.phase) * 0.16 + steamWindX * 0.32) * dt;
      fh.pos.y += fh.vel.y * dt;
      fh.pos.z += fh.vel.z * dt;
      const env = Math.sin(Math.min(1, u) * Math.PI);
      fh.mesh.position.copy(fh.pos);
      fh.mesh.rotation.y = Math.sin(fh.age * 3.5 + fh.phase) * 0.55;
      fh.mesh.rotation.z = Math.cos(fh.age * 2.8 + fh.phase) * 0.22;
      fh.mesh.scale.setScalar(scale * fh.baseScale * (0.45 + 0.72 * env));
      fh.mat.opacity = Math.min(0.95, env * 1.15);
    }

    // 4. Golden roast & aroma sparks (InstancedMesh)
    let anySpark = false;
    for (let i = 0; i < sparks.length; i++) {
      const sp = sparks[i];
      if (!sp || !sp.active) {
        tmpScale.setScalar(0);
        tmpQuat.identity();
        tmpMat.compose(tmpVec.set(0, -10, 0), tmpQuat, tmpScale);
        sparksMesh.setMatrixAt(i, tmpMat);
        continue;
      }
      sp.age += dt;
      if (sp.age >= sp.life) {
        sp.active = false;
        tmpScale.setScalar(0);
        tmpQuat.identity();
        tmpMat.compose(tmpVec.set(0, -10, 0), tmpQuat, tmpScale);
        sparksMesh.setMatrixAt(i, tmpMat);
        continue;
      }
      anySpark = true;
      sp.vel.y -= 1.85 * dt;
      sp.vel.multiplyScalar(Math.exp(-1.9 * dt));
      sp.pos.addScaledVector(sp.vel, dt);
      const u = sp.age / sp.life;
      const s = scale * sp.baseScale * Math.sin(Math.min(1, u) * Math.PI);
      tmpScale.setScalar(Math.max(0.001, s));
      tmpQuat.identity();
      tmpMat.compose(sp.pos, tmpQuat, tmpScale);
      sparksMesh.setMatrixAt(i, tmpMat);
      sparksMesh.setColorAt(i, tmpColor.setHex(sp.colorHex));
    }
    sparksMesh.visible = anySpark && scale > 0.02;
    if (anySpark) {
      sparksMesh.instanceMatrix.needsUpdate = true;
      if (sparksMesh.instanceColor) sparksMesh.instanceColor.needsUpdate = true;
    }

    // 5. Surface latte-foam doodle marks (evaporate gently when idle)
    const fadeSample = evaluateSurfaceMarkFade(idleAfterLeaveSec);
    for (const m of surfaceMarks) {
      if (!m.active) continue;
      m.age += dt;
      if (!fadeSample.visible) {
        m.active = false;
        m.mesh.visible = false;
        continue;
      }
      const pop = Math.min(1, m.age / 0.18);
      const easePop = 1 - Math.pow(1 - pop, 3) + Math.sin(pop * Math.PI) * 0.15;
      m.mesh.position.copy(m.basePos);
      m.mesh.position.y += fadeSample.liftY;
      m.mesh.scale.setScalar(scale * m.baseScale * easePop * (0.75 + 0.25 * fadeSample.alpha));
      m.mat.opacity = fadeSample.alpha;
    }
  }

  function resetEspressoExteriorState() {
    brewCharge = 0;
    pourStartedAt = -10000;
    pourArtSwitched = true;
    rushStartedAt = -10000;
    rushHeartCooldown = 0;
    rushDizzyApplied = false;
    pourStreamInstanced.visible = false;
    cremaRippleMesh.visible = false;
    for (const m of surfaceMarks) {
      m.active = false;
      m.mesh.visible = false;
    }
    for (const b of beans) {
      b.crackedAt = 0;
      b.hoverSpring.target = 0;
      b.nudgeVel.set(0, 0, 0);
      b.spinBoost = 0;
      b.group.visible = true;
    }
    for (const h of beanHalves) {
      h.active = false;
      h.mesh.visible = false;
    }
    for (const arc of shotArcs) {
      arc.active = false;
      arc.mesh.visible = false;
    }
    for (const fh of floatingHearts) {
      fh.active = false;
      fh.mesh.visible = false;
    }
    for (const sp of sparks) sp.active = false;
    sparksMesh.visible = false;
  }

  function applyReducedMotionRest(surr = lastSurroundings) {
    lastSurroundings = surr;
    const show = propsSpring.value > 0.02;
    const showExt = show && !isCompact && surr > 0.001;
    const extScale = propsSpring.value * surr;
    if (!showExt) {
      resetEspressoExteriorState();
    }
    cup.visible = show;
    internalBubblesMesh.visible = show;
    pitcher.visible = showExt;
    steamGroup.visible = showExt;
    beansGroup.visible = showExt;
    pourStreamInstanced.visible = false;
    surfaceMarksGroup.visible = showExt;
    fxGroup.visible = false;
    cremaRippleMesh.visible = false;

    cup.position.set(cupBaseX, cupBaseY, cupBaseZ);
    cup.rotation.set(cupBaseRotX, cupBaseRotY, cupBaseRotZ);
    cup.scale.setScalar(propsSpring.value * 0.95);
    spoonGroup.position.copy(spoonRestPos);
    spoonGroup.rotation.set(spoonRestRot.x, spoonRestRot.y, spoonRestRot.z);

    pitcher.position.copy(pitcherRestPos);
    pitcher.rotation.set(pitcherRestRot.x, pitcherRestRot.y, pitcherRestRot.z);
    pitcher.scale.setScalar(extScale * 0.95);
    spoutBead.scale.setScalar(0);

    steamGroup.position.set(cupBaseX - 0.02, cupBaseY + 0.16, cupBaseZ);
    steamWindX = 0;
    steamWindY = 0;
    if (show) {
      updateInternalCremaBubbles(propsSpring.value, 0, 0, 0.016);
    }
    if (showExt) {
      updateSteamAndBeans(extScale, 0.8, 0, 0, 0.016, performance.now());
    }
  }

  if (initiallyActive) {
    if (showInitialExterior) {
      updateSteamAndBeans(1, 0.4, 0, 0, 0.016, performance.now());
    }
    updateInternalCremaBubbles(1, 0, 0, 0.016);
  }

  const IDLE_RUSH = {
    active: false,
    phase: "idle" as const,
    intensity: 0,
    coreGlow: 0,
    jitterAmp: 0,
    orbitBoost: 0,
  };

  return {
    id: SPEC.id,
    setActive(nextActive, immediate) {
      active = nextActive;
      sound.setActive(nextActive);
      propsSpring.target = nextActive ? 1 : 0;
      if (!nextActive) {
        caffeineBuzzSpring.target = 0;
        pitcherHoverSpring.target = 0;
        cupHoverSpring.target = 0;
        stirSpring.target = 0;
        pointerInside = false;
        hoveredBeanIdx = -1;
        hoveredCup = false;
        hoveredPitcher = false;
        hasPrevPointerWorld = false;
      }
      if (immediate) {
        propsSpring.value = propsSpring.target;
        propsSpring.velocity = 0;
        applyReducedMotionRest(lastSurroundings);
      }
    },
    onCompactChange(compact) {
      isCompact = compact;
      if (compact) {
        pitcherHoverSpring.target = 0;
        hoveredBeanIdx = -1;
        hoveredPitcher = false;
      }
    },
    onActivateSpin(now) {
      caffeineBuzzSpring.value = 1.0;
      if (!isCompact) triggerPour(now, false);
    },
    onNudge() {
      caffeineBuzzSpring.value = Math.min(1.1, caffeineBuzzSpring.value + 0.6);
      spoonHopSpring.velocity += 3.8;
      cupHopSpring.velocity += 2.2;
    },
    hitTestInteractive(clientX, clientY) {
      if (isCompact || !active || !clientToNdc(clientX, clientY, pointerNdc)) return false;
      host.scene.updateMatrixWorld(true);
      if (findBeanAtNdc(pointerNdc) >= 0) return true;
      raycaster.setFromCamera(pointerNdc, host.camera);
      return (
        raycaster.intersectObjects(pitcherHitTargets, false).length > 0 ||
        raycaster.intersectObjects(cupHitTargets, false).length > 0
      );
    },
    onClick(clickCount, now, clientX, clientY) {
      if (isCompact) return false;
      idleAfterLeaveSec = 0;

      const hasPointer =
        typeof clientX === "number" && typeof clientY === "number" && clientToNdc(clientX, clientY, pointerNdc);

      if (hasPointer) {
        // Priority 1: Crack an orbiting roasted coffee bean -> espresso shot flies into cup!
        const hitBean = findBeanAtNdc(pointerNdc);
        if (hitBean >= 0) {
          crackBean(hitBean, now);
          return true;
        }

        raycaster.setFromCamera(pointerNdc, host.camera);

        // Priority 2: Tap the brass milk pitcher OR demitasse cup -> silky front-facing latte-art pour!
        const hitPitcher = raycaster.intersectObjects(pitcherHitTargets, false).length > 0;
        const hitCup = !hitPitcher && raycaster.intersectObjects(cupHitTargets, false).length > 0;
        if (hitPitcher || hitCup) {
          triggerPour(now, true);
          host.hopSpring.velocity = 3.8;
          host.squashSpring.value = 0.87;
          host.squashSpring.velocity = 6.2;
          // Gentle cozy front-facing nod so the milk pour ribbon & latte-art bloom stay in clear view
          host.spinVel.y = hitPitcher ? 1.8 : -1.8;
          host.spinVel.x = -1.6;
          host.spinVel.z = hitPitcher ? -0.9 : 0.9;
          if (!addBrewCharge(now, 1)) {
            sound.playLattePour(hitPitcher ? "pitcher" : "cup", (latteArtIndex + 1) % 5);
            host.setExpression("happy", 1450);
          }
          return true;
        }

        // Priority 3: Click mascot crystal body -> stamp a warm 3D latte-foam heart / crema mark!
        const padHits = raycaster.intersectObject(host.padMesh, false);
        const firstHit = padHits[0];
        if (firstHit) {
          const localPt = host.spinPivot.worldToLocal(firstHit.point.clone());
          stampSurfaceAt(localPt);
          spawnSparkBurst(host.mascotRoot.worldToLocal(tmpVec.copy(firstHit.point)), 8, 0.9, stampCounter);
        } else {
          // Clicked near the edge — stamp at a pleasant golden-angle spot on the glass
          const angle = stampCounter * 2.39996;
          stampSurfaceAt(new Vector3(Math.cos(angle) * 0.62, PAD_Y + Math.sin(angle) * 0.52, 0.35));
        }
      } else {
        // Keyboard Space/Enter activation: alternate between latte-art pour & bean crack!
        if (clickCount % 2 === 1) {
          triggerPour(now, true);
        } else {
          const wholeIdx = beans.findIndex((b) => b.crackedAt === 0);
          if (wholeIdx >= 0) {
            crackBean(wholeIdx, now);
            return true;
          }
          triggerPour(now, true);
        }
      }

      host.hopSpring.velocity = 5.0;
      host.squashSpring.value = 0.82;
      host.squashSpring.velocity = 7.6;
      caffeineBuzzSpring.value = Math.min(1.15, caffeineBuzzSpring.value + 0.72);
      caffeineBuzzSpring.velocity += 2.8;
      spoonHopSpring.velocity += 3.6;

      if (!addBrewCharge(now, 1)) {
        if (hasPointer) {
          sound.playBodyStamp(clickCount, brewCharge / ESPRESSO_RUSH_THRESHOLD);
        } else {
          sound.playLattePour(clickCount % 2 === 1 ? "cup" : "pitcher", (latteArtIndex + 1) % 5);
        }
        if (clickCount % 2 === 1) {
          host.setExpression("happy", 1400);
          host.spinVel.y = 11.8;
          host.spinVel.x = -1.5;
        } else {
          host.setExpression("wink", 1320);
          host.spinVel.y = -11.4;
          host.spinVel.z = 1.6;
        }
      }
      return true;
    },
    onPointerEnter() {
      pointerInside = true;
      idleAfterLeaveSec = 0;
      caffeineBuzzSpring.target = 0.26;
      caffeineBuzzSpring.velocity += 2.0;
      sound.playHover(performance.now(), "body");
    },
    onPointerLeave() {
      pointerInside = false;
      hasPrevPointerWorld = false;
      hoveredBeanIdx = -1;
      hoveredCup = false;
      hoveredPitcher = false;
      caffeineBuzzSpring.target = 0;
      pitcherHoverSpring.target = 0;
      cupHoverSpring.target = 0;
      for (const b of beans) b.hoverSpring.target = 0;
    },
    onDrag(mx, my) {
      idleAfterLeaveSec = 0;
      const speed = Math.hypot(mx, my);
      if (speed > 4) {
        sound.playStirDrag(speed, brewCharge / ESPRESSO_RUSH_THRESHOLD, performance.now());
      }
      stirSpring.target = 1;
      stirSpring.velocity += Math.min(6, speed * 0.14);
      stirAngle += (mx - my * 0.5) * 0.08;
      caffeineBuzzSpring.value = Math.min(1.15, caffeineBuzzSpring.value + speed * 0.008);

      if (isCompact) return;
      // Fast flicks sling coffee beans outward & release warm golden aroma sparks
      if (speed > 12) {
        const fling = Math.min(2.6, speed * 0.045);
        for (const b of beans) {
          if (b.crackedAt > 0) continue;
          const len = Math.hypot(b.group.position.x, b.group.position.y) || 1;
          // Tangential + outward impulse
          b.nudgeVel.x += (-b.group.position.y / len) * Math.sign(mx || 1) * fling + (b.group.position.x / len) * fling * 0.45;
          b.nudgeVel.y += (b.group.position.x / len) * Math.sign(mx || 1) * fling + (b.group.position.y / len) * fling * 0.45;
          b.spinBoost = Math.min(14, b.spinBoost + fling * 3.5);
        }
        const cupMouth = getCupMouthInRoot(tmpVec);
        spawnSparkBurst(cupMouth, 3, 0.75, Math.floor(speed));
      }
    },
    onVisibilityChange(visible) {
      sound.setViewportVisible(visible);
    },
    onFrame(frame, out) {
      const { now, t, dt, isHovered, isDragging, reducedMotion, compact, surroundings } = frame;
      reducedMotionActive = reducedMotion;
      isCompact = compact;
      lastSurroundings = surroundings;

      const espressoScale = Math.max(0, stepSpring(propsSpring, 195, 14, dt));
      const caffeineBuzz = Math.max(0, stepSpring(caffeineBuzzSpring, 75, 6.2, dt));
      const cupHop = stepSpring(cupHopSpring, 180, 11, dt);
      const spoonHop = stepSpring(spoonHopSpring, 230, 10.5, dt);
      const cupHover = Math.max(0, stepSpring(cupHoverSpring, 180, 14, dt));

      if (!isDragging) {
        stirSpring.target = 0;
      }
      const stirVal = Math.max(0, Math.min(1, stepSpring(stirSpring, 110, 10, dt)));

      // Decay cursor breeze smoothly
      const windDecay = Math.exp(-4.6 * dt);
      steamWindX *= windDecay;
      steamWindY *= windDecay;

      if (!pointerInside && !isHovered && !isDragging) {
        idleAfterLeaveSec += dt;
      } else {
        idleAfterLeaveSec = 0;
      }

      const show = espressoScale > 0.015;
      const showExt = show && surroundings > 0.001;
      const extScale = espressoScale * surroundings;
      cup.visible = show;
      internalBubblesMesh.visible = show;
      pitcher.visible = showExt;
      steamGroup.visible = showExt;
      beansGroup.visible = showExt;
      surfaceMarksGroup.visible = showExt;
      fxGroup.visible = showExt;

      if (!show) {
        resetEspressoExteriorState();
        return;
      }

      if (!showExt) {
        resetEspressoExteriorState();
      }

      // Evaluate Double-Shot Barista Rush climax
      const rushAge = showExt ? (now - rushStartedAt) * 0.001 : 1e9;
      const rush = showExt ? evaluateBaristaRush(rushAge, ESPRESSO_RUSH_DURATION_S) : IDLE_RUSH;
      if (showExt && rush.active) {
        rushHeartCooldown -= dt;
        if (rushHeartCooldown <= 0) {
          rushHeartCooldown = 0.16;
          const cupMouth = getCupMouthInRoot(tmpVec);
          spawnFloatingHearts(cupMouth, 2, 0.62);
          spawnSparkBurst(cupMouth, 4, 1.15, Math.floor(t * 10));
        }
        if (rush.phase === "peak" && !rushDizzyApplied && rushAge > ESPRESSO_RUSH_DURATION_S * 0.48) {
          rushDizzyApplied = true;
          host.setExpression("dizzy", 680);
        }
      }

      const brewNorm = showExt ? (rush.active ? 1 : brewCharge / ESPRESSO_RUSH_THRESHOLD) : 0;

      // Subtle energetic caffeine buzz + Barista Rush turbo wiggle
      const totalJitter = Math.max(0, caffeineBuzz - 0.16) * 0.024 + rush.jitterAmp;
      out.rootOffsetX += Math.sin(t * 48) * totalJitter;

      // Dynamic inner espresso core glow & warm café amber light
      if (active) {
        const glowMix = Math.min(1, brewNorm * 0.72 + rush.coreGlow * 0.5 + caffeineBuzz * 0.2);
        host.coreMaterial.emissive.lerpColors(baseCoreEmissive, hotCoreEmissive, glowMix);
        host.coreMaterial.emissiveIntensity =
          SPEC.coreEmissiveIntensity + brewNorm * 0.65 + rush.coreGlow * 0.95 + Math.sin(t * 3.4) * 0.08;
        host.eerieLight.color.copy(eerieAmber);
        host.eerieLight.intensity = 0.55 + brewNorm * 1.35 + rush.coreGlow * 1.9 + (isHovered ? 0.35 : 0);

        // Warm latte-gold rim shimmer tracks brew energy
        goldRimMat.emissive.lerpColors(baseGoldEmissive, hotGoldEmissive, glowMix);
        goldRimMat.emissiveIntensity = 0.28 + glowMix * 0.62;
      }

      // Cup bob, sip tilt, hover showcase & hop
      const hoverSip = (isHovered ? 0.12 : 0) + cupHover * 0.16;
      cup.scale.setScalar(espressoScale * 0.95 * (1 + caffeineBuzz * 0.045 + cupHover * 0.06 + rush.intensity * 0.06));
      cup.position.set(
        cupBaseX,
        cupBaseY + Math.sin(t * 1.85 + 0.8) * 0.028 + caffeineBuzz * 0.06 + cupHop * 0.08 + cupHover * 0.04,
        cupBaseZ + cupHover * 0.06,
      );
      cup.rotation.set(
        cupBaseRotX + hoverSip * 0.45,
        cupBaseRotY + Math.sin(t * 1.3) * 0.05,
        cupBaseRotZ - hoverSip - Math.sin(t * 1.7) * 0.04 + caffeineBuzz * 0.06,
      );

      // Brass teaspoon: rests & hops on saucer, or leaps inside cup to stir during drag/rush!
      const effectiveStir = Math.min(1, stirVal + rush.intensity * 0.85);
      if (effectiveStir > 0.01) {
        stirAngle += dt * (7.5 + rush.intensity * 9.5);
        const stirX = Math.cos(stirAngle) * 0.085;
        const stirZ = Math.sin(stirAngle) * 0.085;
        tmpVec.set(stirX, 0.155, stirZ);
        spoonGroup.position.lerpVectors(spoonRestPos, tmpVec, effectiveStir);
        spoonGroup.rotation.set(
          spoonRestRot.x * (1 - effectiveStir) + 0.12 * effectiveStir,
          spoonRestRot.y * (1 - effectiveStir) - stirAngle * effectiveStir,
          spoonRestRot.z * (1 - effectiveStir) + 1.18 * effectiveStir,
        );
      } else {
        spoonGroup.position.set(
          spoonRestPos.x,
          spoonRestPos.y + Math.max(0, spoonHop * 0.045) + cupHover * 0.018,
          spoonRestPos.z,
        );
        spoonGroup.rotation.set(
          spoonRestRot.x + spoonHop * 0.12,
          spoonRestRot.y + cupHover * 0.14,
          spoonRestRot.z + Math.max(0, spoonHop * 0.22),
        );
      }

      updateInternalCremaBubbles(espressoScale, effectiveStir + rush.intensity * 1.4, brewNorm, dt);

      if (showExt) {
        steamGroup.position.set(cupBaseX - 0.02, cup.position.y + 0.16, cupBaseZ);
        steamClock += dt * (1 + caffeineBuzz * 2.2 + rush.intensity * 2.8 + effectiveStir * 1.2);
        orbitClock += dt * (1 + rush.orbitBoost);

        updatePourAndPitcher(extScale, t, now, rush.intensity, dt);
        updateSteamAndBeans(extScale, steamClock, caffeineBuzz, rush.intensity, dt, now);
        updateParticles(extScale, dt, now);
      }
    },
    snapToRest(_now, _activeExpression, surroundingsArg) {
      applyReducedMotionRest(surroundingsArg ?? (isCompact ? 0 : 1));
    },
    dispose() {
      sound.dispose();
      containerEl?.removeEventListener("pointermove", onContainerPointerMove);
      pourStreamInstanced.dispose();
      internalBubblesMesh.dispose();
      sparksMesh.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}

export const espressoTheme: MascotThemeDefinition = {
  spec: SPEC,
  createPlugin: createEspressoPlugin,
};
