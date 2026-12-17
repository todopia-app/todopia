import {
  BoxGeometry,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  Quaternion,
  Raycaster,
  Shape,
  Sphere,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from "three";
import { PAD_RX, PAD_Y, stepSpring, superellipsoidNormal, superellipsoidZ } from "../math";
import type {
  EnvPanelSpec,
  Expression,
  MascotHost,
  MascotThemeDefinition,
  MascotThemePlugin,
  MascotThemeSpec,
  Spring1D,
} from "../types";
import { createChristmasMascotSound } from "./christmas-sound";

const MAX_CHRISTMAS_SPLATS = 2048;
const SNOW_MELT_DELAY_S = 5.0;
const SNOW_MELT_DURATION_S = 1.45;
const SNOW_MELT_CUTOFF = 0.88;

const CHRISTMAS_PANELS: EnvPanelSpec[] = [
  { pos: [-5.2, 6.4, 5.8], scale: [8.4, 2.8, 0.2], color: 0xfff6e0, intensity: 5.3 },
  { pos: [7.6, 2.0, 4.0], scale: [2.6, 8.0, 0.2], color: 0xffd782, intensity: 4.7 },
  { pos: [-8.5, -2.0, 3.2], scale: [3.6, 7.0, 0.2], color: 0x52c484, intensity: 3.9 },
  { pos: [4.2, 8.4, -1.5], scale: [6.8, 2.8, 0.2], color: 0xffe6b3, intensity: 4.5 },
  { pos: [0.2, -8.2, 4.5], scale: [9.0, 2.8, 0.2], color: 0xd94848, intensity: 3.4 },
  { pos: [-1.5, 3.8, -8.6], scale: [8.8, 3.6, 0.2], color: 0xffffff, intensity: 4.7 },
  { pos: [7.2, -5.0, -3.2], scale: [4.4, 3.0, 0.2], color: 0xffe099, intensity: 3.3 },
];

const SPEC: MascotThemeSpec = {
  id: "christmas",
  glassColor: 0x45c47f,
  attenuationColor: 0x16693d,
  attenuationDistance: 1.15,
  ringColor: 0xf7cf72,
  ringAttenuationColor: 0xb07514,
  coreColor: 0x2ea866,
  coreEmissive: 0x22824d,
  coreEmissiveIntensity: 0.92,
  envDomeColor: 0x123824,
  envMapIntensity: 2.3,
  ringEnvMapIntensity: 2.35,
  ambientColor: 0xfff2d6,
  ambientIntensity: 0.58,
  keyIntensity: 2.4,
  rimColor: 0xffd98a,
  rimIntensity: 3.1,
  bounceColor: 0xe84848,
  bounceIntensity: 2.6,
  sparkleColor: 0xfff0c2,
  sparkleIntensity: 2.5,
  iridescenceThickness: [160, 540],
  envPanels: CHRISTMAS_PANELS,
  floatSpeed: 2.0,
  floatAmp: 0.068,
};

// [x, topY, bottomY, z, speedCyclesPerSec, seedOffset, scale]
const CHRISTMAS_SNOW_LANES: ReadonlyArray<readonly [number, number, number, number, number, number, number]> = [
  [-1.44, 1.32, -1.08, 0.28, 0.115, 0.08, 0.98],
  [1.48, 1.26, -1.1, 0.24, 0.125, 0.34, 0.94],
  [-0.86, 1.5, 0.62, -0.22, 0.105, 0.62, 0.86],
  [1.26, -0.18, -1.28, 0.36, 0.13, 0.2, 0.88],
  [-1.24, -0.24, -1.26, 0.32, 0.11, 0.5, 0.9],
  [0.92, 1.5, 0.54, -0.26, 0.12, 0.76, 0.82],
  [-1.54, 0.56, -0.84, -0.18, 0.108, 0.88, 0.84],
  [1.54, 0.48, -0.9, -0.16, 0.118, 0.46, 0.86],
  [-1.2, 1.4, 0.12, 0.22, 0.122, 0.28, 0.78],
  [1.36, 0.96, -0.42, -0.24, 0.112, 0.7, 0.8],
  [-1.12, 0.26, -1.16, -0.28, 0.102, 0.94, 0.76],
  [1.14, 1.38, 0.02, 0.2, 0.128, 0.14, 0.74],
];

interface SnowballHitPoint {
  localPos: Vector3;
  localNormal: Vector3;
}

interface SnowSplatInstance {
  pos: Vector3;
  normal: Vector3;
  quat: Quaternion;
  age: number;
  meltProgress: number;
  order: number;
  baseScale: number;
}

function createChristmasPlugin(host: MascotHost, initiallyActive: boolean): MascotThemePlugin {
  const disposables: Array<{ dispose(): void }> = [];

  const velvetRedMat = new MeshPhysicalMaterial({
    color: new Color(0xd11f30),
    emissive: new Color(0x700c15),
    emissiveIntensity: 0.28,
    roughness: 0.36,
    metalness: 0.04,
    clearcoat: 0.5,
    clearcoatRoughness: 0.24,
    envMapIntensity: 1.3,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const snowFurMat = new MeshPhysicalMaterial({
    color: new Color(0xfcf9f2),
    emissive: new Color(0xdcd5c8),
    emissiveIntensity: 0.28,
    roughness: 0.52,
    metalness: 0.0,
    clearcoat: 0.25,
    clearcoatRoughness: 0.35,
    envMapIntensity: 1.1,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const hollyLeafMat = new MeshPhysicalMaterial({
    color: new Color(0x1e6b36),
    emissive: new Color(0x0b3317),
    emissiveIntensity: 0.28,
    roughness: 0.2,
    metalness: 0.05,
    clearcoat: 0.95,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.5,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const berryMat = new MeshPhysicalMaterial({
    color: new Color(0xe82032),
    emissive: new Color(0x8a0a16),
    emissiveIntensity: 0.42,
    roughness: 0.1,
    metalness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    envMapIntensity: 1.8,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const goldMat = new MeshPhysicalMaterial({
    color: new Color(0xf2c65e),
    emissive: new Color(0x8a5d10),
    emissiveIntensity: 0.34,
    roughness: 0.16,
    metalness: 0.86,
    clearcoat: 0.95,
    envMapIntensity: 1.85,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const scarfRedMat = new MeshPhysicalMaterial({
    color: new Color(0xc71e2f),
    emissive: new Color(0x660b14),
    emissiveIntensity: 0.26,
    roughness: 0.56,
    metalness: 0.02,
    clearcoat: 0.22,
    clearcoatRoughness: 0.4,
    envMapIntensity: 1.05,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const scarfCreamMat = new MeshPhysicalMaterial({
    color: new Color(0xf7ebd2),
    emissive: new Color(0xc7ad7d),
    emissiveIntensity: 0.24,
    roughness: 0.54,
    metalness: 0.02,
    clearcoat: 0.22,
    envMapIntensity: 1.05,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const snowflakeMat = new MeshPhysicalMaterial({
    color: new Color(0xa8d4ff),
    emissive: new Color(0x6da6e0),
    emissiveIntensity: 0.46,
    roughness: 0.14,
    metalness: 0.12,
    clearcoat: 0.95,
    envMapIntensity: 1.65,
    transparent: true,
    opacity: 0.96,
    depthWrite: true,
  });
  const snowballMat = new MeshPhysicalMaterial({
    color: new Color(0xf2f8ff),
    emissive: new Color(0xbfd8f2),
    emissiveIntensity: 0.28,
    roughness: 0.52,
    metalness: 0.0,
    clearcoat: 0.22,
    clearcoatRoughness: 0.38,
    envMapIntensity: 1.15,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  disposables.push(
    velvetRedMat,
    snowFurMat,
    hollyLeafMat,
    berryMat,
    goldMat,
    scarfRedMat,
    scarfCreamMat,
    snowflakeMat,
    snowballMat,
  );

  // 1. Plush scalloped-fur Santa hat + holly sprig
  const santaHat = new Group();
  const cuffPuffGeo = new SphereGeometry(0.105, 16, 14);
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI * 2) / 12;
    const puff = new Mesh(cuffPuffGeo, snowFurMat);
    const jitter = 1 + (i % 2 === 0 ? 0.07 : -0.05);
    puff.position.set(Math.cos(a) * 0.275, i % 2 === 0 ? 0.012 : -0.008, Math.sin(a) * 0.275);
    puff.scale.set(1.06 * jitter, 0.88 * jitter, 1.06 * jitter);
    santaHat.add(puff);
  }

  const coneGeo = new CylinderGeometry(0.036, 0.28, 0.64, 30, 20);
  const conePos = coneGeo.attributes.position;
  if (conePos) {
    for (let i = 0; i < conePos.count; i++) {
      const vx = conePos.getX(i);
      const vy = conePos.getY(i);
      const vz = conePos.getZ(i);
      const u = Math.max(0, Math.min(1, (vy + 0.32) / 0.64));
      const bendAngle = u * u * 1.48;
      const cosA = Math.cos(bendAngle);
      const sinA = Math.sin(bendAngle);
      conePos.setXYZ(
        i,
        0.35 * Math.pow(u, 1.85) + vx * cosA,
        0.02 + 0.62 * u - 0.3 * Math.pow(u, 2.55) - vx * sinA,
        0.06 * Math.sin(u * Math.PI) + vz,
      );
    }
    coneGeo.computeVertexNormals();
  }
  santaHat.add(new Mesh(coneGeo, velvetRedMat));

  const hatPom = new Group();
  const pomCoreGeo = new SphereGeometry(0.098, 18, 16);
  const pomBumpGeo = new SphereGeometry(0.058, 12, 10);
  hatPom.add(new Mesh(pomCoreGeo, snowFurMat));
  const bumpOffsets: ReadonlyArray<[number, number, number]> = [
    [0.055, 0.02, 0.02],
    [-0.05, 0.035, 0.02],
    [0.01, -0.055, 0.025],
    [0.02, 0.045, -0.04],
  ];
  for (const [bx, by, bz] of bumpOffsets) {
    const bump = new Mesh(pomBumpGeo, snowFurMat);
    bump.position.set(bx, by, bz);
    hatPom.add(bump);
  }
  hatPom.position.set(0.39, 0.33, 0.015);
  santaHat.add(hatPom);

  const hollyLeafShape = new Shape();
  hollyLeafShape.moveTo(0, 0);
  hollyLeafShape.quadraticCurveTo(-0.065, 0.05, -0.045, 0.11);
  hollyLeafShape.quadraticCurveTo(-0.08, 0.155, -0.035, 0.21);
  hollyLeafShape.quadraticCurveTo(-0.045, 0.25, 0, 0.28);
  hollyLeafShape.quadraticCurveTo(0.045, 0.25, 0.035, 0.21);
  hollyLeafShape.quadraticCurveTo(0.08, 0.155, 0.045, 0.11);
  hollyLeafShape.quadraticCurveTo(0.065, 0.05, 0, 0);
  const hollyLeafGeo = new ExtrudeGeometry(hollyLeafShape, {
    depth: 0.016,
    bevelEnabled: true,
    bevelThickness: 0.009,
    bevelSize: 0.007,
    bevelSegments: 3,
    curveSegments: 12,
  });
  hollyLeafGeo.translate(0, 0, -0.008);
  const berryGeo = new SphereGeometry(0.042, 14, 12);

  const hollyGroup = new Group();
  const hl1 = new Mesh(hollyLeafGeo, hollyLeafMat);
  hl1.rotation.set(0.15, 0.1, 0.68);
  const hl2 = new Mesh(hollyLeafGeo, hollyLeafMat);
  hl2.rotation.set(0.15, -0.1, -0.52);
  hl2.scale.setScalar(0.9);
  const b1 = new Mesh(berryGeo, berryMat);
  b1.position.set(-0.025, 0.02, 0.038);
  const b2 = new Mesh(berryGeo, berryMat);
  b2.position.set(0.028, 0.015, 0.038);
  const b3 = new Mesh(berryGeo, berryMat);
  b3.position.set(0.002, 0.056, 0.042);
  hollyGroup.add(hl1, hl2, b1, b2, b3);
  hollyGroup.position.set(-0.14, 0.035, 0.295);
  hollyGroup.rotation.set(-0.1, -0.2, 0.22);
  santaHat.add(hollyGroup);
  disposables.push(cuffPuffGeo, coneGeo, pomCoreGeo, pomBumpGeo, hollyLeafGeo, berryGeo);

  const hatBaseRotX = 0.08;
  const hatBaseRotY = 0.14;
  const hatBaseRotZ = -0.45;
  santaHat.position.set(0.72, PAD_Y + 0.87, 0.08);
  santaHat.rotation.set(hatBaseRotX, hatBaseRotY, hatBaseRotZ);
  santaHat.visible = initiallyActive;

  // 2. Cozy 360° red-and-gold knitted winter scarf
  const scarf = new Group();
  const scarfY = PAD_Y - 0.66;
  const scarfPts: Vector3[] = [];
  const wrapSteps = 48;
  for (let i = 0; i < wrapSteps; i++) {
    const theta = (i / wrapSteps) * Math.PI * 2;
    const ux = Math.cos(theta);
    const uz = Math.sin(theta);
    const x = Math.sign(ux) * Math.pow(Math.abs(ux), 0.52) * (PAD_RX + 0.008);
    const zBase = superellipsoidZ(Math.min(PAD_RX * 0.94, Math.abs(x)), -0.66);
    const z = Math.sign(uz) * Math.pow(Math.abs(uz), 0.7) * (Math.max(0.24, zBase) + 0.036);
    const yDip = Math.cos(theta - Math.PI / 2) * 0.016;
    scarfPts.push(new Vector3(x, scarfY - yDip, z));
  }
  const scarfCurve = new CatmullRomCurve3(scarfPts, true, "catmullrom", 0.45);
  const scarfWrapGeo = new TubeGeometry(scarfCurve, 72, 0.086, 16, true);
  scarf.add(new Mesh(scarfWrapGeo, scarfRedMat));

  const stripeRingGeo = new TorusGeometry(0.085, 0.02, 10, 20);
  for (let i = 0; i < 12; i++) {
    const sp = (i + 0.5) / 12;
    const p = scarfCurve.getPoint(sp);
    const tang = scarfCurve.getTangent(sp);
    const ring = new Mesh(stripeRingGeo, i % 2 === 0 ? scarfCreamMat : goldMat);
    ring.position.copy(p);
    ring.lookAt(p.clone().add(tang));
    scarf.add(ring);
  }

  const knotX = -0.56;
  const knotZ = superellipsoidZ(knotX, -0.66) + 0.078;
  const knotGeo = new SphereGeometry(0.115, 18, 16);
  const knot = new Mesh(knotGeo, scarfRedMat);
  knot.scale.set(1.15, 0.92, 0.95);
  knot.position.set(knotX, scarfY - 0.01, knotZ);
  scarf.add(knot);

  const tailShape = new Shape();
  tailShape.moveTo(-0.07, 0);
  tailShape.lineTo(0.07, 0);
  tailShape.quadraticCurveTo(0.1, -0.22, 0.11, -0.4);
  tailShape.lineTo(-0.09, -0.4);
  tailShape.quadraticCurveTo(-0.085, -0.22, -0.07, 0);
  const tailGeo = new ExtrudeGeometry(tailShape, {
    depth: 0.036,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.012,
    bevelSegments: 4,
    curveSegments: 12,
  });
  tailGeo.translate(0, 0, -0.018);
  const tailStripeGeo = new BoxGeometry(0.215, 0.044, 0.078);
  const fringeGeo = new CylinderGeometry(0.012, 0.01, 0.085, 8);

  function buildScarfTail(lengthScale: number): Group {
    const g = new Group();
    const body = new Mesh(tailGeo, scarfRedMat);
    body.scale.set(1, lengthScale, 1);
    g.add(body);
    const stripe1 = new Mesh(tailStripeGeo, scarfCreamMat);
    stripe1.position.set(0.01, -0.27 * lengthScale, 0);
    const stripe2 = new Mesh(tailStripeGeo, goldMat);
    stripe2.position.set(0.01, -0.34 * lengthScale, 0);
    stripe2.scale.set(1.02, 0.65, 1.02);
    g.add(stripe1, stripe2);
    for (let f = -2; f <= 2; f++) {
      const tassel = new Mesh(fringeGeo, scarfCreamMat);
      tassel.position.set(0.01 + f * 0.038, -0.435 * lengthScale, 0);
      g.add(tassel);
    }
    return g;
  }

  const scarfTailFront = buildScarfTail(1.0);
  scarfTailFront.position.set(knotX - 0.02, scarfY - 0.04, knotZ + 0.03);
  scarfTailFront.rotation.set(0.08, 0.16, -0.24);
  const scarfTailBack = buildScarfTail(0.82);
  scarfTailBack.position.set(knotX + 0.06, scarfY - 0.05, knotZ - 0.02);
  scarfTailBack.rotation.set(0.05, 0.08, 0.16);
  scarf.add(scarfTailBack, scarfTailFront);
  scarf.visible = initiallyActive;
  disposables.push(scarfWrapGeo, stripeRingGeo, knotGeo, tailGeo, tailStripeGeo, fringeGeo);

  // 3. Twelve frosted 6-pointed 3D snowflakes mounted in independent world space (`scene`)
  const armGeo = new BoxGeometry(0.024, 0.21, 0.018);
  const barbGeo = new BoxGeometry(0.018, 0.065, 0.016);
  const coreGeo = new SphereGeometry(0.026, 10, 8);
  disposables.push(armGeo, barbGeo, coreGeo);

  const snowGroup = new Group();
  const snowflakes: Group[] = [];
  for (let i = 0; i < 12; i++) {
    const flake = new Group();
    for (let k = 0; k < 3; k++) {
      const arm = new Mesh(armGeo, snowflakeMat);
      arm.rotation.z = (k * Math.PI) / 3;
      flake.add(arm);
    }
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3;
      const bx = Math.sin(a) * 0.072;
      const by = Math.cos(a) * 0.072;
      const b1 = new Mesh(barbGeo, snowflakeMat);
      b1.position.set(bx, by, 0);
      b1.rotation.z = -a + 0.72;
      const b2 = new Mesh(barbGeo, snowflakeMat);
      b2.position.set(bx, by, 0);
      b2.rotation.z = -a - 0.72;
      flake.add(b1, b2);
    }
    flake.add(new Mesh(coreGeo, snowflakeMat));
    snowflakes.push(flake);
    snowGroup.add(flake);
  }
  let isCompact = host.isCompact();
  let lastSurroundings = isCompact ? 0 : 1;
  const showInitialExterior = initiallyActive && !isCompact;
  snowGroup.visible = showInitialExterior;

  // 4. Interactive snowball-fight pools: flying snowballs, infinite stackable InstancedMesh & burst puffs
  const sbCoreGeo = new SphereGeometry(0.165, 18, 14);
  const sbLumpGeo = new SphereGeometry(0.095, 12, 10);
  const puffGeo = new SphereGeometry(0.052, 10, 8);

  const splatGeo = new SphereGeometry(0.185, 16, 12);
  const sPos = splatGeo.attributes.position;
  if (sPos) {
    for (let i = 0; i < sPos.count; i++) {
      const x = sPos.getX(i);
      const y = sPos.getY(i);
      const z = sPos.getZ(i);
      const a = Math.atan2(y, x);
      const lump =
        1 +
        0.065 * Math.sin(a * 3 + 0.5) +
        0.05 * Math.cos(a * 2 - 0.9) +
        0.035 * Math.sin(x * 16 + y * 14);
      const zScaled = z >= 0 ? z * 0.68 : z * 0.32;
      sPos.setXYZ(i, x * lump, y * lump, zScaled);
    }
    splatGeo.computeVertexNormals();
  }
  disposables.push(sbCoreGeo, sbLumpGeo, puffGeo, splatGeo);

  const snowballsGroup = new Group();
  const snowballs: Group[] = [];
  const sbLumpOffsets: ReadonlyArray<[number, number, number]> = [
    [0.08, 0.05, 0.04],
    [-0.07, -0.06, 0.05],
    [0.03, -0.08, -0.05],
    [-0.06, 0.07, -0.04],
  ];
  for (let i = 0; i < 4; i++) {
    const sb = new Group();
    sb.add(new Mesh(sbCoreGeo, snowballMat));
    for (const [lx, ly, lz] of sbLumpOffsets) {
      const lump = new Mesh(sbLumpGeo, snowballMat);
      lump.position.set(lx, ly, lz);
      sb.add(lump);
    }
    sb.visible = false;
    snowballs.push(sb);
    snowballsGroup.add(sb);
  }
  snowballsGroup.visible = showInitialExterior;

  const splatMesh = new InstancedMesh(splatGeo, snowballMat, MAX_CHRISTMAS_SPLATS);
  splatMesh.count = 0;
  splatMesh.visible = false;
  splatMesh.frustumCulled = false;
  splatMesh.boundingSphere = new Sphere(new Vector3(0, 0, 0), 4.5);

  const burstGroup = new Group();
  const burstPuffs: Mesh[] = [];
  for (let i = 0; i < 14; i++) {
    const puff = new Mesh(puffGeo, snowballMat);
    puff.visible = false;
    burstPuffs.push(puff);
    burstGroup.add(puff);
  }
  burstGroup.visible = showInitialExterior;

  host.spinPivot.add(santaHat, scarf, splatMesh);
  host.scene.add(snowGroup, snowballsGroup, burstGroup);

  // 5. Simulation state (zero per-frame heap allocations in hot loops)
  const sound = createChristmasMascotSound(initiallyActive);
  const propsSpring: Spring1D = { value: initiallyActive ? 1 : 0, velocity: 0, target: initiallyActive ? 1 : 0 };
  const hatBounceSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const scarfSwingSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  let snowClock = 0;

  const raycaster = new Raycaster();
  const pointerNdc = new Vector2();
  const Z_AXIS = new Vector3(0, 0, 1);
  const splatTempMatrix = new Matrix4();
  const splatTempPos = new Vector3();
  const splatTempScale = new Vector3();

  const activeSplats: SnowSplatInstance[] = [];
  let snowIdleAfterLeave = 0;
  let nextSplatOrder = 0;
  let meltWaveMaxOrder = 0;
  let pendingSnowLaughAt = 0;
  function clearChristmasExterior() {
    pendingSnowLaughAt = 0;
    snowIdleAfterLeave = 0;
    nextSplatOrder = 0;
    meltWaveMaxOrder = 0;
    if (activeSplats.length > 0) {
      activeSplats.length = 0;
      splatMesh.count = 0;
    }
    splatMesh.visible = false;
    for (let i = 0; i < snowballStates.length; i++) {
      snowballStates[i]!.active = false;
      snowballs[i]!.visible = false;
    }
    for (let i = 0; i < puffStates.length; i++) {
      puffStates[i]!.active = false;
      burstPuffs[i]!.visible = false;
    }
  }
  let pendingSnowLaughExpr: Expression = "happy";
  let nextSnowballIdx = 0;
  let snowballThrowSide = 1;

  const snowballStates = snowballs.map(() => ({
    active: false,
    elapsed: 0,
    duration: 0.17,
    startX: 0,
    startY: 0,
    startZ: 4.2,
    localPos: new Vector3(),
    localNormal: new Vector3(0, 0, 1),
    clickNum: 1,
  }));

  const puffStates = burstPuffs.map(() => ({
    active: false,
    age: 0,
    life: 0.55,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    baseScale: 1,
  }));

  function writeSplatMatrix(index: number, ss: SnowSplatInstance, xmasScale: number) {
    const pop = Math.min(1, ss.age / 0.08);
    const m = ss.meltProgress;
    const base = (0.35 + 0.65 * pop) * ss.baseScale * xmasScale;
    const xyScale = base * Math.pow(Math.max(0, 1 - m), 1.15);
    const zScale = base * Math.pow(Math.max(0, 1 - m), 2.35);
    const tuck = 0.065 * m * m;
    splatTempPos.set(
      ss.pos.x - ss.normal.x * tuck,
      ss.pos.y - ss.normal.y * tuck,
      ss.pos.z - ss.normal.z * tuck,
    );
    splatTempScale.set(xyScale, xyScale, zScale);
    splatTempMatrix.compose(splatTempPos, ss.quat, splatTempScale);
    splatMesh.setMatrixAt(index, splatTempMatrix);
  }

  function pickBodyHitPoint(clientX?: number, clientY?: number): SnowballHitPoint {
    if (clientX !== undefined && clientY !== undefined) {
      const cRect = host.canvas.getBoundingClientRect();
      if (cRect.width > 0 && cRect.height > 0) {
        pointerNdc.x = ((clientX - cRect.left) / cRect.width) * 2 - 1;
        pointerNdc.y = -((clientY - cRect.top) / cRect.height) * 2 + 1;
        host.scene.updateMatrixWorld(true);
        raycaster.setFromCamera(pointerNdc, host.camera);
        const targets = activeSplats.length > 0 ? [host.padMesh, splatMesh] : [host.padMesh];
        const hits = raycaster.intersectObjects(targets, false);
        const hit = hits[0];
        if (hit) {
          const localPos = host.spinPivot.worldToLocal(hit.point.clone());
          let localNormal: Vector3;
          if (hit.object === host.padMesh && hit.face) {
            localNormal = hit.face.normal.clone().normalize();
          } else {
            const outward = superellipsoidNormal(localPos.x, localPos.y - PAD_Y, localPos.z);
            outward.x += (Math.random() - 0.5) * 0.16;
            outward.y += (Math.random() - 0.5) * 0.16;
            outward.z += (Math.random() - 0.5) * 0.12;
            localNormal = outward.normalize();
          }
          return { localPos, localNormal };
        }
      }
    }
    const rx = (Math.random() - 0.5) * 1.56;
    const ry = (Math.random() - 0.5) * 1.24;
    const rz = superellipsoidZ(rx, ry);
    return {
      localPos: new Vector3(rx, PAD_Y + ry, rz),
      localNormal: superellipsoidNormal(rx, ry, rz),
    };
  }

  function launchSnowball(hit: SnowballHitPoint, clickNum: number) {
    const idx = nextSnowballIdx % snowballStates.length;
    nextSnowballIdx++;
    const st = snowballStates[idx]!;
    const mesh = snowballs[idx]!;

    snowballThrowSide = -snowballThrowSide;
    st.active = true;
    st.elapsed = 0;
    st.duration = 0.17;
    st.startX = snowballThrowSide * 0.85 + hit.localPos.x * 0.3;
    st.startY = -1.25;
    st.startZ = 4.25;
    st.localPos.copy(hit.localPos);
    st.localNormal.copy(hit.localNormal);
    st.clickNum = clickNum;

    snowIdleAfterLeave = 0;
    meltWaveMaxOrder = 0;

    mesh.visible = true;
    mesh.position.set(st.startX, st.startY, st.startZ);
    mesh.scale.setScalar(1.1);
    sound.playThrow();
  }

  function triggerSnowballImpact(localPos: Vector3, localNormal: Vector3, clickNum: number, now: number) {
    if (activeSplats.length < MAX_CHRISTMAS_SPLATS) {
      const seatPos = localPos.clone().addScaledVector(localNormal, 0.036);
      const alignQ = new Quaternion().setFromUnitVectors(Z_AXIS, localNormal);
      const rollQ = new Quaternion().setFromAxisAngle(Z_AXIS, Math.random() * Math.PI * 2);
      const quat = alignQ.multiply(rollQ);
      const baseScale = 0.88 + Math.random() * 0.28;
      const idx = activeSplats.length;
      const splat: SnowSplatInstance = {
        pos: seatPos,
        normal: localNormal.clone(),
        quat,
        age: 0,
        meltProgress: 0,
        order: nextSplatOrder++,
        baseScale,
      };
      activeSplats.push(splat);
      writeSplatMatrix(idx, splat, Math.max(0.01, propsSpring.value));
      splatMesh.count = activeSplats.length;
      splatMesh.visible = propsSpring.value > 0.015;
      splatMesh.instanceMatrix.needsUpdate = true;
    }

    snowIdleAfterLeave = 0;
    meltWaveMaxOrder = 0;

    const worldImpact = localPos.clone().addScaledVector(localNormal, 0.06);
    host.spinPivot.localToWorld(worldImpact);
    for (let i = 0; i < puffStates.length; i++) {
      const p = puffStates[i]!;
      const mesh = burstPuffs[i]!;
      const angle = (i / puffStates.length) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const speed = 1.6 + Math.random() * 2.4;
      p.active = true;
      p.age = 0;
      p.life = 0.42 + Math.random() * 0.25;
      p.x = worldImpact.x;
      p.y = worldImpact.y;
      p.z = worldImpact.z;
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed + 1.15;
      p.vz = 0.8 + Math.random() * 1.4;
      p.baseScale = 0.65 + Math.random() * 0.75;
      mesh.visible = true;
      mesh.position.set(p.x, p.y, p.z);
      mesh.scale.setScalar(p.baseScale);
    }

    const hx = localPos.x;
    const hy = localPos.y - PAD_Y;
    host.lungeSpring.velocity = -7.6;
    host.hopSpring.velocity = 2.4;
    host.squashSpring.value = 0.83;
    host.squashSpring.velocity = 6.8;
    host.spinVel.y = -hx * 15.5 + (Math.random() - 0.5) * 2.2;
    host.spinVel.x = -hy * 9.5 - 3.4;
    host.spinVel.z = (hx >= 0 ? 1 : -1) * 2.4;
    hatBounceSpring.velocity = 13.5;
    scarfSwingSpring.velocity += (hx >= 0 ? 1 : -1) * 12.5;

    if (clickNum >= 4) {
      host.setExpression("dizzy", 2200);
      pendingSnowLaughAt = 0;
    } else {
      host.setExpression("surprised", 1500);
      pendingSnowLaughAt = now + 310;
      pendingSnowLaughExpr = clickNum % 2 === 1 ? "happy" : "wink";
    }
    sound.playSnowballImpact();
  }

  function updateSnowfall(scale: number, phase: number) {
    for (let i = 0; i < snowflakes.length; i++) {
      const flake = snowflakes[i];
      const lane = CHRISTMAS_SNOW_LANES[i];
      if (!flake || !lane) continue;
      const [bx, topY, botY, z, speed, seed, baseScale] = lane;
      const u = (((phase * speed + seed) % 1) + 1) % 1;
      const env = Math.pow(Math.max(0, Math.sin(u * Math.PI)), 0.48);
      const driftX = Math.sin(phase * (0.95 + i * 0.12) + i * 2.0) * 0.1;
      flake.position.set(bx + driftX, topY + (botY - topY) * u, z);
      flake.scale.setScalar(scale * baseScale * env);
      flake.rotation.set(
        Math.sin(phase * 0.7 + i * 1.9) * 0.32,
        Math.cos(phase * 0.65 + i * 1.5) * 0.36,
        phase * (0.45 + (i % 2 === 0 ? 0.15 : -0.15)) + i * 0.9,
      );
    }
  }
  if (showInitialExterior) updateSnowfall(1, 0);

  let reducedMotionActive = false;

  return {
    id: SPEC.id,
    setActive(nextActive, immediate) {
      sound.setActive(nextActive);
      propsSpring.target = nextActive ? 1 : 0;
      if (immediate) {
        propsSpring.value = propsSpring.target;
        propsSpring.velocity = 0;
        const show = propsSpring.value > 0.02;
        const showExt = show && !isCompact && lastSurroundings > 0.001;
        santaHat.visible = show;
        scarf.visible = show;
        snowGroup.visible = showExt;
        snowballsGroup.visible = showExt;
        burstGroup.visible = showExt;
        if (!showExt) clearChristmasExterior();
        splatMesh.visible = showExt && activeSplats.length > 0;
        santaHat.scale.setScalar(propsSpring.value);
        scarf.scale.setScalar(propsSpring.value);
        if (showExt) updateSnowfall(propsSpring.value * lastSurroundings, snowClock);
      }
    },
    onCompactChange(compact) {
      isCompact = compact;
    },
    onActivateSpin() {
      hatBounceSpring.velocity = 12.0;
      scarfSwingSpring.velocity = 9.0;
    },
    onClick(clickCount, now, clientX, clientY) {
      if (isCompact) return false;
      const hit = pickBodyHitPoint(clientX, clientY);
      const hitNum = clickCount;
      if (clickCount >= 4) host.resetClickCount();

      if (reducedMotionActive) {
        triggerSnowballImpact(hit.localPos, hit.localNormal, hitNum, now);
      } else {
        launchSnowball(hit, hitNum);
        host.setExpression("surprised", 900);
      }
      return true;
    },
    onPointerEnter() {
      hatBounceSpring.velocity += 5.0;
      scarfSwingSpring.velocity += 4.2;
      if (!isCompact) {
        snowIdleAfterLeave = 0;
        meltWaveMaxOrder = 0;
        sound.notifyPointerEnter();
      }
    },
    onPointerLeave() {
      snowIdleAfterLeave = 0;
      meltWaveMaxOrder = 0;
      sound.notifyPointerLeave();
    },
    onDrag(mx, my) {
      scarfSwingSpring.velocity += mx * 0.16;
      hatBounceSpring.velocity += my * 0.08;
      if (Math.hypot(mx, my) > 1.5) {
        sound.notifyPlay();
      }
    },
    onVisibilityChange(visible) {
      sound.setViewportVisible(visible);
    },
    onMusicAllowedChange(allowed) {
      sound.setMusicAllowed(allowed);
    },
    onFrame(frame) {
      const { now, t, dt, rawDt, lookX, isHovered, reducedMotion, compact, surroundings } = frame;
      reducedMotionActive = reducedMotion;
      isCompact = compact;
      lastSurroundings = surroundings;

      const xmasScale = Math.max(0, stepSpring(propsSpring, 195, 14, dt));
      const hatBounce = stepSpring(hatBounceSpring, 125, 7.8, dt);
      scarfSwingSpring.target = -lookX * 0.16 + Math.sin(t * 1.7) * 0.07;
      const scarfSwing = stepSpring(scarfSwingSpring, 58, 4.2, dt);
      const show = xmasScale > 0.015;
      const showExt = show && surroundings > 0.001;
      const extScale = xmasScale * surroundings;
      santaHat.visible = show;
      scarf.visible = show;
      snowGroup.visible = showExt;
      splatMesh.visible = showExt && activeSplats.length > 0;
      snowballsGroup.visible = showExt;
      burstGroup.visible = showExt;

      if (show) {
        santaHat.scale.set(xmasScale * (1 + hatBounce * 0.025), xmasScale * (1 - hatBounce * 0.02), xmasScale);
        santaHat.rotation.set(
          hatBaseRotX - hatBounce * 0.04,
          hatBaseRotY,
          hatBaseRotZ + hatBounce * 0.065 + Math.sin(t * 2.1) * 0.04,
        );
        hatPom.position.set(
          0.39 + hatBounce * 0.04,
          0.33 - Math.abs(hatBounce) * 0.03 + Math.sin(t * 3.8) * 0.018,
          0.015,
        );

        scarf.scale.setScalar(xmasScale);
        const clampedSwing = Math.max(-0.55, Math.min(0.55, scarfSwing));
        scarfTailFront.rotation.set(0.08 + Math.sin(t * 2.2) * 0.06, 0.16, -0.24 + clampedSwing * 0.85);
        scarfTailBack.rotation.set(0.05 + Math.cos(t * 2.0) * 0.05, 0.08, 0.16 + clampedSwing * 0.65);
      }

      if (showExt) {
        snowClock += dt;
        updateSnowfall(extScale, snowClock);

        if (pendingSnowLaughAt > 0 && now >= pendingSnowLaughAt) {
          pendingSnowLaughAt = 0;
          if (host.getExpression() === "surprised") {
            host.setExpression(pendingSnowLaughExpr, 1350);
          }
        }

        let anySnowballFlying = false;
        for (let i = 0; i < snowballStates.length; i++) {
          const st = snowballStates[i]!;
          const mesh = snowballs[i]!;
          if (!st.active) continue;
          anySnowballFlying = true;
          st.elapsed += dt;
          const u = Math.min(1, st.elapsed / st.duration);
          const targetWorld = st.localPos.clone();
          host.spinPivot.localToWorld(targetWorld);
          const arc = Math.sin(u * Math.PI) * 0.42;
          mesh.position.set(
            st.startX + (targetWorld.x - st.startX) * u,
            st.startY + (targetWorld.y - st.startY) * u + arc,
            st.startZ + (targetWorld.z - st.startZ) * u,
          );
          mesh.rotation.x += dt * 16;
          mesh.rotation.y += dt * 11;
          mesh.scale.setScalar((1.15 - u * 0.25) * extScale);
          if (u >= 1) {
            st.active = false;
            mesh.visible = false;
            triggerSnowballImpact(st.localPos, st.localNormal, st.clickNum, now);
          }
        }

        if (activeSplats.length > 0) {
          if (!isHovered && !anySnowballFlying) {
            snowIdleAfterLeave += rawDt;
          } else {
            snowIdleAfterLeave = 0;
            meltWaveMaxOrder = 0;
          }
          const isMelting = !isHovered && !anySnowballFlying && snowIdleAfterLeave >= SNOW_MELT_DELAY_S;
          if (isMelting && meltWaveMaxOrder === 0) {
            meltWaveMaxOrder = Math.max(1, nextSplatOrder);
          }
          const meltElapsed = isMelting ? snowIdleAfterLeave - SNOW_MELT_DELAY_S : 0;

          let dirty = false;
          for (let i = activeSplats.length - 1; i >= 0; i--) {
            const ss = activeSplats[i]!;
            const wasPopping = ss.age < 0.085;
            ss.age += dt;
            let changed = wasPopping || extScale < 0.995;

            if (isMelting) {
              const depthFrac = 1 - Math.min(1, ss.order / meltWaveMaxOrder);
              const delay = depthFrac * 0.4;
              if (meltElapsed >= delay) {
                ss.meltProgress = Math.min(1, ss.meltProgress + rawDt / SNOW_MELT_DURATION_S);
                changed = true;
              }
              if (ss.meltProgress >= SNOW_MELT_CUTOFF) {
                const lastIdx = activeSplats.length - 1;
                if (i !== lastIdx) {
                  const moved = activeSplats[lastIdx]!;
                  activeSplats[i] = moved;
                  writeSplatMatrix(i, moved, extScale);
                }
                activeSplats.pop();
                dirty = true;
                continue;
              }
            } else if (ss.meltProgress > 0) {
              ss.meltProgress = Math.max(0, ss.meltProgress - dt * 4.5);
              changed = true;
            }

            if (changed) {
              dirty = true;
              writeSplatMatrix(i, ss, extScale);
            }
          }

          splatMesh.count = activeSplats.length;
          splatMesh.visible = showExt && activeSplats.length > 0;
          if (activeSplats.length === 0) {
            snowIdleAfterLeave = 0;
            nextSplatOrder = 0;
            meltWaveMaxOrder = 0;
          } else if (dirty) {
            splatMesh.instanceMatrix.needsUpdate = true;
          }
        } else {
          snowIdleAfterLeave = 0;
          meltWaveMaxOrder = 0;
        }

        for (let i = 0; i < puffStates.length; i++) {
          const p = puffStates[i]!;
          const mesh = burstPuffs[i]!;
          if (!p.active) continue;
          p.age += dt;
          if (p.age >= p.life) {
            p.active = false;
            mesh.visible = false;
            continue;
          }
          p.vy -= 9.5 * dt;
          p.vx *= Math.exp(-2.4 * dt);
          p.vz *= Math.exp(-2.4 * dt);
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt;
          const u = p.age / p.life;
          mesh.position.set(p.x, p.y, p.z);
          mesh.scale.setScalar(p.baseScale * (1 - u * u) * extScale);
        }
      } else {
        clearChristmasExterior();
      }
    },
    snapToRest(_now, _activeExpression, surroundingsArg) {
      const surr = surroundingsArg ?? (isCompact ? 0 : 1);
      lastSurroundings = surr;
      const show = propsSpring.target > 0.02;
      const showExt = show && surr > 0.001;
      propsSpring.value = propsSpring.target;
      propsSpring.velocity = 0;
      santaHat.visible = show;
      scarf.visible = show;
      snowGroup.visible = showExt;
      snowballsGroup.visible = false;
      burstGroup.visible = false;
      if (!showExt) {
        clearChristmasExterior();
      }
      splatMesh.visible = showExt && activeSplats.length > 0;
      if (show) {
        santaHat.scale.setScalar(propsSpring.value);
        scarf.scale.setScalar(propsSpring.value);
      }
      if (showExt) {
        updateSnowfall(propsSpring.value * surr, snowClock);
      }
    },
    dispose() {
      sound.dispose();
      splatMesh.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}

export const christmasTheme: MascotThemeDefinition = {
  spec: SPEC,
  createPlugin: createChristmasPlugin,
};
