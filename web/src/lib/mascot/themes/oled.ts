import {
  BoxGeometry,
  CatmullRomCurve3,
  Color,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  Raycaster,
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
  buildOledSurfaceGrid,
  evaluateScanlineCell,
  evaluateShockwave,
  nextOledColor,
  OLED_GLITCH_DURATION_S,
  OLED_OVERCLOCK_CLICKS,
  OLED_OVERCLOCK_DURATION_S,
  OLED_SCANLINE_DURATION_S,
  OLED_SIGNAL_PALETTE,
  OLED_SLEEP_DELAY_S,
  sampleGlitchSplit,
} from "./oled-model";
import { createOledMascotSound } from "./oled-sound";

// OLED (`oled.css`): true obsidian #000 glass, razor-sharp pure white studio strips,
// crisp silver-white rings, and subtle cool edge reflections so neon pixels pop on interaction.
const OLED_PANELS: EnvPanelSpec[] = [
  { pos: [-5.4, 6.6, 5.8], scale: [8.6, 2.0, 0.2], color: 0xffffff, intensity: 6.4 },
  { pos: [7.8, 2.2, 4.2], scale: [2.0, 8.2, 0.2], color: 0xf0f6ff, intensity: 5.2 },
  { pos: [-8.6, -1.8, 3.4], scale: [2.4, 7.0, 0.2], color: 0x5ce8ff, intensity: 2.5 },
  { pos: [4.2, 8.4, -1.6], scale: [6.8, 2.0, 0.2], color: 0xffffff, intensity: 5.2 },
  { pos: [0.2, -8.2, 4.6], scale: [8.6, 1.8, 0.2], color: 0xc2d8ff, intensity: 1.75 },
  { pos: [-1.4, 3.8, -8.6], scale: [8.8, 3.0, 0.2], color: 0xffffff, intensity: 5.2 },
  { pos: [7.2, -4.8, -3.2], scale: [3.6, 2.6, 0.2], color: 0x8be8ff, intensity: 2.2 },
];

const SPEC: MascotThemeSpec = {
  id: "oled",
  glassColor: 0x090b10,
  attenuationColor: 0x010103,
  attenuationDistance: 0.22,
  ringColor: 0xf5f8fd,
  ringAttenuationColor: 0x9aa5b6,
  coreColor: 0x020205,
  coreEmissive: 0x050911,
  coreEmissiveIntensity: 0.3,
  envDomeColor: 0x010204,
  envMapIntensity: 2.45,
  ringEnvMapIntensity: 2.15,
  ambientColor: 0xeef5ff,
  ambientIntensity: 0.36,
  keyIntensity: 2.75,
  rimColor: 0xffffff,
  rimIntensity: 3.5,
  bounceColor: 0x62e2ff,
  bounceIntensity: 1.45,
  sparkleColor: 0xdbeeff,
  sparkleIntensity: 1.6,
  iridescenceThickness: [140, 420],
  envPanels: OLED_PANELS,
  floatSpeed: 1.9,
  floatAmp: 0.062,
  replacesDefaultFace: true,
  customCoreGlow: true,
  returnStrength: 6.4,
};

// 8 minimal floating OLED subpixel orbiters outside the silhouette:
// [cx, cy, cz, rx, ry, speed, phase, scale, colorHex]
const ORBITER_LANES: ReadonlyArray<
  readonly [number, number, number, number, number, number, number, number, number]
> = [
  [-1.32, 0.54, 0.28, 0.14, 0.2, 0.95, 0.2, 1.0, 0xffffff],
  [1.34, 0.44, 0.24, 0.16, 0.18, 0.88, 1.5, 0.92, 0x38e8ff],
  [-1.24, -0.58, 0.3, 0.15, 0.16, 1.02, 2.8, 0.88, 0xff38c7],
  [1.28, -0.52, 0.26, 0.15, 0.18, 0.92, 4.1, 0.96, 0xffffff],
  [-0.86, 1.24, -0.18, 0.18, 0.12, 0.82, 5.1, 0.82, 0x38e8ff],
  [0.9, 1.2, -0.2, 0.16, 0.13, 0.86, 0.9, 0.82, 0xff38c7],
  [-1.44, -0.02, -0.18, 0.12, 0.22, 0.9, 2.1, 0.78, 0xffffff],
  [1.44, -0.04, -0.16, 0.12, 0.2, 0.94, 3.6, 0.78, 0x3eff8b],
];

const MAX_WAVES = 6;
const MAX_BURST_VOXELS = 24;
const MAX_SCATTER_VOXELS = 18;
const PIXEL_PITCH = 0.045;

interface WaveState {
  active: boolean;
  ox: number;
  oy: number;
  oz: number;
  age: number;
  maxAge: number;
  speed: number;
  width: number;
  color: Color;
}

interface BurstVoxel {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  baseScale: number;
  mesh: Mesh;
  mat: MeshBasicMaterial;
}

interface ScatterVoxel {
  active: boolean;
  returning: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  flightTime: number;
  baseScale: number;
  mesh: Mesh;
  mat: MeshBasicMaterial;
}

/** Build a smooth closed superellipse loop hugging the monolith silhouette. */
function createSquircleContourGeometry(
  rx: number,
  ry: number,
  tubeRadius: number,
  zOffset: number,
  projectFront: boolean,
): TubeGeometry {
  const pts: Vector3[] = [];
  const count = 72;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const denom = Math.pow(Math.pow(Math.abs(ca), 5) + Math.pow(Math.abs(sa), 5), 0.2);
    const x = (ca / denom) * rx;
    const yLocal = (sa / denom) * ry;
    const z = projectFront ? superellipsoidZ(x, yLocal) + zOffset : zOffset;
    pts.push(new Vector3(x, yLocal + PAD_Y, z));
  }
  const curve = new CatmullRomCurve3(pts, true, "catmullrom", 0.3);
  return new TubeGeometry(curve, 96, tubeRadius, 10, true);
}

/** Build a crisp 3D micro-LED voxel pattern centered around `(0, 0)` in local grid coordinates. */
function buildPixelPattern(
  coords: ReadonlyArray<readonly [number, number]>,
  geo: BoxGeometry,
  mat: MeshBasicMaterial,
  pitch = PIXEL_PITCH,
): Group {
  const g = new Group();
  for (const [gx, gy] of coords) {
    const m = new Mesh(geo, mat);
    m.position.set(gx * pitch, gy * pitch, 0);
    g.add(m);
  }
  return g;
}

// Micro-LED pixel patterns (grid units relative to eye/mouth center)
const PILL_EYE_PIXELS: ReadonlyArray<readonly [number, number]> = [
  [0, 2],
  [-1, 1],
  [0, 1],
  [1, 1],
  [-1, 0],
  [0, 0],
  [1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
  [0, -2],
];

const HAPPY_EYE_PIXELS: ReadonlyArray<readonly [number, number]> = [
  [-2, -1],
  [-1, 0],
  [0, 1],
  [1, 0],
  [2, -1],
];

const STAR_EYE_PIXELS: ReadonlyArray<readonly [number, number]> = [
  [0, 2],
  [-1, 1],
  [0, 1],
  [1, 1],
  [-2, 0],
  [-1, 0],
  [0, 0],
  [1, 0],
  [2, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
  [0, -2],
];

const WINK_EYE_PIXELS: ReadonlyArray<readonly [number, number]> = [
  [-1, 1.5],
  [0, 0.75],
  [1, 0],
  [0, -0.75],
  [-1, -1.5],
];

const SURPRISED_EYE_PIXELS: ReadonlyArray<readonly [number, number]> = [
  [-0.5, 1.5],
  [0.5, 1.5],
  [-1.5, 0.5],
  [1.5, 0.5],
  [-1.5, -0.5],
  [1.5, -0.5],
  [-0.5, -1.5],
  [0.5, -1.5],
];

const DIZZY_EYE_PIXELS: ReadonlyArray<readonly [number, number]> = [
  [-1.5, 1.5],
  [1.5, 1.5],
  [-0.75, 0.75],
  [0.75, 0.75],
  [0, 0],
  [-0.75, -0.75],
  [0.75, -0.75],
  [-1.5, -1.5],
  [1.5, -1.5],
];

const SMILE_MOUTH_PIXELS: ReadonlyArray<readonly [number, number]> = [
  [-2, 0.5],
  [-1, -0.4],
  [0, -0.6],
  [1, -0.4],
  [2, 0.5],
];

const GRIN_MOUTH_PIXELS: ReadonlyArray<readonly [number, number]> = [
  [-2, 0.4],
  [-1, 0.4],
  [0, 0.4],
  [1, 0.4],
  [2, 0.4],
  [-1.5, -0.6],
  [-0.5, -0.8],
  [0.5, -0.8],
  [1.5, -0.6],
];

const O_MOUTH_PIXELS: ReadonlyArray<readonly [number, number]> = [
  [0, 0.9],
  [-0.9, 0],
  [0.9, 0],
  [0, -0.9],
];

const WAVY_MOUTH_PIXELS: ReadonlyArray<readonly [number, number]> = [
  [-2, 0.3],
  [-1, -0.4],
  [0, 0.3],
  [1, -0.4],
  [2, 0.3],
];

function createOledPlugin(host: MascotHost, initiallyActive: boolean): MascotThemePlugin {
  const disposables: Array<{ dispose(): void }> = [];

  // 1. Luminous white perimeter hairline bezel (crisp silhouette on both light and dark pages)
  const outerBezelGeo = createSquircleContourGeometry(PAD_RX * 0.996, PAD_RY * 0.996, 0.013, 0.03, false);
  const innerBezelGeo = createSquircleContourGeometry(PAD_RX * 0.9, PAD_RY * 0.9, 0.0065, 0.008, true);
  const outerBezelMat = new MeshBasicMaterial({
    color: new Color(0xffffff),
    transparent: true,
    opacity: 0.92,
    depthWrite: true,
    toneMapped: false,
  });
  const innerBezelMat = new MeshBasicMaterial({
    color: new Color(0xdbe8ff),
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    toneMapped: false,
  });
  disposables.push(outerBezelGeo, innerBezelGeo, outerBezelMat, innerBezelMat);

  const bezelGroup = new Group();
  bezelGroup.add(new Mesh(outerBezelGeo, outerBezelMat), new Mesh(innerBezelGeo, innerBezelMat));
  bezelGroup.visible = initiallyActive;
  host.spinPivot.add(bezelGroup);

  // 2. 3D Cyan & Magenta chromatic split ghost shells + bezels (NormalBlending so they pop on BOTH white & black!)
  const ghostBodyGeo = createSmoothSquircleGeometry(PAD_RX * 1.005, PAD_RY * 1.005, PAD_RZ * 1.005, 24, 12);
  const ghostRimGeo = createSquircleContourGeometry(PAD_RX * 1.01, PAD_RY * 1.01, 0.022, 0.04, false);
  const ghostCyanShellMat = new MeshBasicMaterial({
    color: new Color(0x00e5ff),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    toneMapped: false,
  });
  const ghostMagentaShellMat = new MeshBasicMaterial({
    color: new Color(0xff1ec2),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    toneMapped: false,
  });
  const ghostCyanRimMat = new MeshBasicMaterial({
    color: new Color(0x00f0ff),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    toneMapped: false,
  });
  const ghostMagentaRimMat = new MeshBasicMaterial({
    color: new Color(0xff28cc),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    toneMapped: false,
  });
  disposables.push(ghostBodyGeo, ghostRimGeo, ghostCyanShellMat, ghostMagentaShellMat, ghostCyanRimMat, ghostMagentaRimMat);

  const ghostCyanGroup = new Group();
  const ghostCyanBody = new Mesh(ghostBodyGeo, ghostCyanShellMat);
  ghostCyanBody.position.y = PAD_Y;
  ghostCyanGroup.add(ghostCyanBody, new Mesh(ghostRimGeo, ghostCyanRimMat));
  ghostCyanGroup.visible = false;

  const ghostMagentaGroup = new Group();
  const ghostMagentaBody = new Mesh(ghostBodyGeo, ghostMagentaShellMat);
  ghostMagentaBody.position.y = PAD_Y;
  ghostMagentaGroup.add(ghostMagentaBody, new Mesh(ghostRimGeo, ghostMagentaRimMat));
  ghostMagentaGroup.visible = false;
  host.spinPivot.add(ghostCyanGroup, ghostMagentaGroup);

  // 3. 3D Micro-LED Pixel-Matrix Face (mounted in host.faceGroup for automatic cursor parallax)
  const faceVoxelGeo = new BoxGeometry(0.036, 0.036, 0.02);
  const faceLedMat = new MeshBasicMaterial({
    color: new Color(0xffffff),
    transparent: true,
    opacity: 1,
    depthWrite: true,
    toneMapped: false,
  });
  const faceStarMat = new MeshBasicMaterial({
    color: new Color(0x38e8ff),
    transparent: true,
    opacity: 1,
    depthWrite: true,
    toneMapped: false,
  });
  const faceDizzyMat = new MeshBasicMaterial({
    color: new Color(0xff38c7),
    transparent: true,
    opacity: 1,
    depthWrite: true,
    toneMapped: false,
  });
  const faceCyanEchoMat = new MeshBasicMaterial({
    color: new Color(0x00f0ff),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    toneMapped: false,
  });
  const faceMagentaEchoMat = new MeshBasicMaterial({
    color: new Color(0xff28cc),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    toneMapped: false,
  });
  const rebootBarMats: MeshBasicMaterial[] = [];
  disposables.push(faceVoxelGeo, faceLedMat, faceStarMat, faceDizzyMat, faceCyanEchoMat, faceMagentaEchoMat);

  const oledFace = new Group();
  oledFace.position.z = 0.012;
  oledFace.visible = initiallyActive;
  host.faceGroup.add(oledFace);

  const eyeX = host.eyeSpacing + 0.02;
  const eyeY = host.eyeY + 0.01;

  const leftPillEye = buildPixelPattern(PILL_EYE_PIXELS, faceVoxelGeo, faceLedMat);
  leftPillEye.position.set(-eyeX, eyeY, 0);
  const rightPillEye = buildPixelPattern(PILL_EYE_PIXELS, faceVoxelGeo, faceLedMat);
  rightPillEye.position.set(eyeX, eyeY, 0);

  const leftHappyEye = buildPixelPattern(HAPPY_EYE_PIXELS, faceVoxelGeo, faceLedMat);
  leftHappyEye.position.set(-eyeX, eyeY + 0.01, 0);
  const rightHappyEye = buildPixelPattern(HAPPY_EYE_PIXELS, faceVoxelGeo, faceLedMat);
  rightHappyEye.position.set(eyeX, eyeY + 0.01, 0);

  const leftStarEye = buildPixelPattern(STAR_EYE_PIXELS, faceVoxelGeo, faceStarMat, 0.036);
  leftStarEye.position.set(-eyeX, eyeY + 0.01, 0);
  const rightStarEye = buildPixelPattern(STAR_EYE_PIXELS, faceVoxelGeo, faceStarMat, 0.036);
  rightStarEye.position.set(eyeX, eyeY + 0.01, 0);

  const rightWinkEye = buildPixelPattern(WINK_EYE_PIXELS, faceVoxelGeo, faceLedMat);
  rightWinkEye.position.set(eyeX, eyeY + 0.01, 0);

  const leftSurprisedEye = buildPixelPattern(SURPRISED_EYE_PIXELS, faceVoxelGeo, faceLedMat);
  leftSurprisedEye.position.set(-eyeX, eyeY + 0.01, 0);
  const rightSurprisedEye = buildPixelPattern(SURPRISED_EYE_PIXELS, faceVoxelGeo, faceLedMat);
  rightSurprisedEye.position.set(eyeX, eyeY + 0.01, 0);

  const leftDizzyEye = buildPixelPattern(DIZZY_EYE_PIXELS, faceVoxelGeo, faceDizzyMat);
  leftDizzyEye.position.set(-eyeX, eyeY + 0.01, 0);
  const rightDizzyEye = buildPixelPattern(DIZZY_EYE_PIXELS, faceVoxelGeo, faceDizzyMat);
  rightDizzyEye.position.set(eyeX, eyeY + 0.01, 0);

  // Subtle RGB chromatic echo behind the eyes during glitch frames
  const eyeEchoCyan = new Group();
  const echoCL = buildPixelPattern(PILL_EYE_PIXELS, faceVoxelGeo, faceCyanEchoMat);
  echoCL.position.set(-eyeX, eyeY, -0.008);
  const echoCR = buildPixelPattern(PILL_EYE_PIXELS, faceVoxelGeo, faceCyanEchoMat);
  echoCR.position.set(eyeX, eyeY, -0.008);
  eyeEchoCyan.add(echoCL, echoCR);
  eyeEchoCyan.visible = false;

  const eyeEchoMagenta = new Group();
  const echoML = buildPixelPattern(PILL_EYE_PIXELS, faceVoxelGeo, faceMagentaEchoMat);
  echoML.position.set(-eyeX, eyeY, -0.008);
  const echoMR = buildPixelPattern(PILL_EYE_PIXELS, faceVoxelGeo, faceMagentaEchoMat);
  echoMR.position.set(eyeX, eyeY, -0.008);
  eyeEchoMagenta.add(echoML, echoMR);
  eyeEchoMagenta.visible = false;

  // Pixel mouths
  const smileMouth = buildPixelPattern(SMILE_MOUTH_PIXELS, faceVoxelGeo, faceLedMat);
  smileMouth.position.set(0, -0.28, 0);
  const grinMouth = buildPixelPattern(GRIN_MOUTH_PIXELS, faceVoxelGeo, faceLedMat);
  grinMouth.position.set(0, -0.29, 0);
  const oMouth = buildPixelPattern(O_MOUTH_PIXELS, faceVoxelGeo, faceLedMat);
  oMouth.position.set(0, -0.29, 0);
  const wavyMouth = buildPixelPattern(WAVY_MOUTH_PIXELS, faceVoxelGeo, faceDizzyMat);
  wavyMouth.position.set(0, -0.29, 0);

  // 7-LED Overclock reboot progress bar
  const rebootBarGroup = new Group();
  rebootBarGroup.position.set(0, -0.29, 0.004);
  const rebootPixels: Mesh[] = [];
  for (let i = 0; i < 7; i++) {
    const mat = new MeshBasicMaterial({
      color: new Color(0x3eff8b),
      transparent: true,
      opacity: 1,
      depthWrite: true,
      toneMapped: false,
    });
    rebootBarMats.push(mat);
    disposables.push(mat);
    const m = new Mesh(faceVoxelGeo, mat);
    m.position.set((i - 3) * 0.046, 0, 0);
    rebootBarGroup.add(m);
    rebootPixels.push(m);
  }
  rebootBarGroup.visible = false;

  oledFace.add(
    eyeEchoCyan,
    eyeEchoMagenta,
    leftPillEye,
    rightPillEye,
    leftHappyEye,
    rightHappyEye,
    leftStarEye,
    rightStarEye,
    rightWinkEye,
    leftSurprisedEye,
    rightSurprisedEye,
    leftDizzyEye,
    rightDizzyEye,
    smileMouth,
    grinMouth,
    oMouth,
    wavyMouth,
    rebootBarGroup,
  );

  // 4. Curved 3D Surface OLED Pixel Matrix (InstancedMesh)
  const gridCells = buildOledSurfaceGrid();
  const cellCount = gridCells.length;
  const surfacePixelGeo = new BoxGeometry(0.052, 0.052, 0.014);
  const surfacePixelMat = new MeshBasicMaterial({
    color: new Color(0xffffff),
    transparent: true,
    opacity: 1,
    depthWrite: true,
    toneMapped: false,
  });
  disposables.push(surfacePixelGeo, surfacePixelMat);

  const pixelMesh = new InstancedMesh(surfacePixelGeo, surfacePixelMat, cellCount);
  pixelMesh.frustumCulled = false;
  pixelMesh.visible = false;
  host.spinPivot.add(pixelMesh);

  const cellQuats: Quaternion[] = [];
  const upZ = new Vector3(0, 0, 1);
  const tmpNorm = new Vector3();
  const zeroMatrix = new Matrix4().makeScale(0, 0, 0);
  const tmpColor = new Color();
  const whiteColor = new Color(0xffffff);
  const cyanColor = new Color(0x38e8ff);
  const magentaColor = new Color(0xff38c7);
  const greenColor = new Color(0x3eff8b);
  const baseCoreColor = new Color(SPEC.coreEmissive);

  for (let i = 0; i < cellCount; i++) {
    const c = gridCells[i]!;
    tmpNorm.set(c.nx, c.ny, c.nz).normalize();
    cellQuats.push(new Quaternion().setFromUnitVectors(upZ, tmpNorm));
    pixelMesh.setMatrixAt(i, zeroMatrix);
    pixelMesh.setColorAt(i, whiteColor);
  }
  pixelMesh.instanceMatrix.needsUpdate = true;
  if (pixelMesh.instanceColor) pixelMesh.instanceColor.needsUpdate = true;

  // Per-cell flat typed buffers for zero-GC updates
  const paintEnergy = new Float32Array(cellCount);
  const paintSaved = new Float32Array(cellCount);
  const paintR = new Float32Array(cellCount);
  const paintG = new Float32Array(cellCount);
  const paintB = new Float32Array(cellCount);
  const streakEnergy = new Float32Array(cellCount);
  const streakR = new Float32Array(cellCount);
  const streakG = new Float32Array(cellCount);
  const streakB = new Float32Array(cellCount);

  // 5. Ambient floating OLED subpixel orbiters (8 crisp geometric cubes)
  const orbiterGeo = new BoxGeometry(0.056, 0.056, 0.056);
  disposables.push(orbiterGeo);
  let isCompact = host.isCompact();
  let lastSurroundings = isCompact ? 0 : 1;
  const showInitialExterior = initiallyActive && !isCompact;

  const orbitersGroup = new Group();
  orbitersGroup.visible = showInitialExterior;
  host.mascotRoot.add(orbitersGroup);

  const orbiterMeshes: Mesh[] = [];
  for (const lane of ORBITER_LANES) {
    const mat = new MeshBasicMaterial({
      color: new Color(lane[8]),
      transparent: true,
      opacity: 0.92,
      depthWrite: true,
      toneMapped: false,
    });
    disposables.push(mat);
    const m = new Mesh(orbiterGeo, mat);
    orbitersGroup.add(m);
    orbiterMeshes.push(m);
  }

  // 6. Click burst voxel pool & magnetic spin-scatter voxel pool
  const particleVoxelGeo = new BoxGeometry(0.048, 0.048, 0.048);
  disposables.push(particleVoxelGeo);

  const burstGroup = new Group();
  burstGroup.visible = showInitialExterior;
  host.scene.add(burstGroup);

  const burstPool: BurstVoxel[] = [];
  for (let i = 0; i < MAX_BURST_VOXELS; i++) {
    const mat = new MeshBasicMaterial({
      color: new Color(0x38e8ff),
      transparent: true,
      opacity: 1,
      depthWrite: true,
      toneMapped: false,
    });
    disposables.push(mat);
    const mesh = new Mesh(particleVoxelGeo, mat);
    mesh.visible = false;
    burstGroup.add(mesh);
    burstPool.push({
      active: false,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      age: 0,
      life: 0.55,
      baseScale: 1,
      mesh,
      mat,
    });
  }

  const scatterGroup = new Group();
  scatterGroup.visible = showInitialExterior;
  host.scene.add(scatterGroup);

  const scatterPool: ScatterVoxel[] = [];
  for (let i = 0; i < MAX_SCATTER_VOXELS; i++) {
    const mat = new MeshBasicMaterial({
      color: new Color(OLED_SIGNAL_PALETTE[i % OLED_SIGNAL_PALETTE.length]!),
      transparent: true,
      opacity: 1,
      depthWrite: true,
      toneMapped: false,
    });
    disposables.push(mat);
    const mesh = new Mesh(particleVoxelGeo, mat);
    mesh.visible = false;
    scatterGroup.add(mesh);
    scatterPool.push({
      active: false,
      returning: false,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      age: 0,
      flightTime: 0.42,
      baseScale: 1,
      mesh,
      mat,
    });
  }

  // 7. Shockwave pool
  const waves: WaveState[] = [];
  for (let i = 0; i < MAX_WAVES; i++) {
    waves.push({
      active: false,
      ox: 0,
      oy: PAD_Y,
      oz: PAD_RZ,
      age: 0,
      maxAge: 0.9,
      speed: 2.1,
      width: 0.22,
      color: new Color(0x38e8ff),
    });
  }

  // Interactive & animation state
  const sound = createOledMascotSound();
  let active = initiallyActive;
  let reducedMotionActive = false;
  const propsSpring: Spring1D = { value: initiallyActive ? 1 : 0, velocity: 0, target: initiallyActive ? 1 : 0 };
  const bezelPulseSpring: Spring1D = { value: 0, velocity: 0, target: 0 };

  let colorCounter = 0;
  let comboStreak = 0;
  let lastClickAtMs = 0;
  let starEyesUntilMs = 0;
  let oledDizzyUntilMs = 0;
  let oledSurprisedUntilMs = 0;

  let glitchElapsed = -1;
  let glitchDuration = OLED_GLITCH_DURATION_S;
  let glitchStrength = 1;

  let overclockElapsed = -1;
  let hasPaintedPixels = false;
  let idleAfterLeaveS = 0;
  let scanlineActive = false;
  let scanlineProgress = 0;

  let orbiterClock = 0;
  let scatterCursor = 0;
  let burstCursor = 0;
  let waveCursor = 0;
  const accentColor = new Color(0xffffff);

  // Passive hover pointer tracking for real-time curved OLED pixel spotlight
  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const hoverTargetLocal = new Vector3(0, PAD_Y, PAD_RZ);
  const hoverSmoothLocal = new Vector3(0, PAD_Y, PAD_RZ);
  let hoverClientX = 0;
  let hoverClientY = 0;
  let hasHoverClient = false;
  let hoverOnSurface = false;
  let hoverStrength = 0;

  const hoverTargetEl = host.canvas.parentElement ?? host.canvas;
  const onHoverPointerMove = (e: PointerEvent) => {
    if (!active) return;
    hoverClientX = e.clientX;
    hoverClientY = e.clientY;
    hasHoverClient = true;
  };
  hoverTargetEl.addEventListener("pointermove", onHoverPointerMove, { passive: true });

  const tmpPos = new Vector3();
  const tmpScale = new Vector3();
  const tmpMat = new Matrix4();
  const tmpWorld = new Vector3();
  const tmpLocal = new Vector3();
  const tmpCoreTarget = new Color();

  function raycastPadLocal(clientX?: number, clientY?: number): Vector3 | null {
    if (clientX === undefined || clientY === undefined) return null;
    const rect = host.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, host.camera);
    const hits = raycaster.intersectObject(host.padMesh, false);
    const first = hits[0];
    if (!first) return null;
    return host.spinPivot.worldToLocal(first.point.clone());
  }

  function pickImpactLocal(clientX?: number, clientY?: number): Vector3 {
    const hit = raycastPadLocal(clientX, clientY);
    if (hit) return hit;
    const angle = colorCounter * 2.399;
    const rx = Math.cos(angle) * 0.56;
    const ry = Math.sin(angle) * 0.42;
    return new Vector3(rx, ry + PAD_Y, superellipsoidZ(rx, ry));
  }

  function triggerGlitch(strength: number, duration = OLED_GLITCH_DURATION_S) {
    if (reducedMotionActive) return;
    glitchElapsed = 0;
    glitchDuration = duration;
    glitchStrength = strength;
  }

  function spawnWave(origin: Vector3, hex: number, speed = 2.15, maxAge = 0.88, width = 0.22) {
    const w = waves[waveCursor % MAX_WAVES]!;
    waveCursor++;
    w.active = true;
    w.ox = origin.x;
    w.oy = origin.y;
    w.oz = origin.z;
    w.age = 0;
    w.maxAge = maxAge;
    w.speed = speed;
    w.width = width;
    w.color.setHex(hex);
  }

  function paintCluster(origin: Vector3, hex: number, radius = 0.29) {
    tmpColor.setHex(hex);
    const r = tmpColor.r;
    const g = tmpColor.g;
    const b = tmpColor.b;
    let paintedAny = false;
    for (let i = 0; i < cellCount; i++) {
      const c = gridCells[i]!;
      const dist = Math.hypot(c.x - origin.x, c.y - origin.y, (c.z - origin.z) * 0.7);
      if (dist > radius) continue;
      // Crisp organic pixel-cluster falloff so painted patches feel alive, never a blunt disc
      const edgeJitter = 0.82 + 0.36 * Math.abs(Math.sin(i * 12.9898 + colorCounter * 7.23));
      const u = dist / (radius * edgeJitter);
      if (u > 1) continue;
      const e = Math.max(0.42, 1 - u * 0.65);
      if (e >= paintEnergy[i]! * 0.85) {
        paintEnergy[i] = Math.min(1, Math.max(paintEnergy[i]!, e));
        paintSaved[i] = paintEnergy[i]!;
        paintR[i] = r;
        paintG[i] = g;
        paintB[i] = b;
        paintedAny = true;
      }
    }
    if (paintedAny) hasPaintedPixels = true;
  }

  function spawnBurst(localOrigin: Vector3, hex: number, count: number, boost = 1) {
    if (reducedMotionActive) return;
    tmpWorld.copy(localOrigin);
    host.spinPivot.localToWorld(tmpWorld);
    for (let i = 0; i < count; i++) {
      const v = burstPool[burstCursor % MAX_BURST_VOXELS]!;
      burstCursor++;
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.55;
      const speed = (1.35 + Math.random() * 1.6) * boost;
      v.active = true;
      v.age = 0;
      v.life = 0.42 + Math.random() * 0.28;
      v.x = tmpWorld.x;
      v.y = tmpWorld.y;
      v.z = tmpWorld.z + 0.05;
      v.vx = Math.cos(angle) * speed;
      v.vy = Math.sin(angle) * speed + 0.45 * boost;
      v.vz = 0.6 + Math.random() * 1.1;
      v.baseScale = 0.65 + Math.random() * 0.65;
      const pickHex = count >= 12 ? OLED_SIGNAL_PALETTE[i % OLED_SIGNAL_PALETTE.length]! : hex;
      v.mat.color.setHex(pickHex);
      v.mesh.visible = true;
      v.mesh.position.set(v.x, v.y, v.z);
      v.mesh.scale.setScalar(v.baseScale);
    }
  }

  function flingScatterPixels(mx: number, my: number) {
    if (reducedMotionActive) return;
    const speed = Math.hypot(mx, my);
    const count = speed > 14 ? 3 : 2;
    const dirX = mx / Math.max(1, speed);
    const dirY = -my / Math.max(1, speed);
    for (let i = 0; i < count; i++) {
      const sv = scatterPool[scatterCursor % MAX_SCATTER_VOXELS]!;
      scatterCursor++;
      const rx = (Math.random() - 0.5) * 1.25;
      const ry = (Math.random() - 0.5) * 1.1;
      tmpWorld.set(rx, ry + PAD_Y, superellipsoidZ(rx, ry) + 0.04);
      host.spinPivot.localToWorld(tmpWorld);
      sv.active = true;
      sv.returning = false;
      sv.age = 0;
      sv.flightTime = 0.34 + Math.random() * 0.2;
      sv.x = tmpWorld.x;
      sv.y = tmpWorld.y;
      sv.z = tmpWorld.z;
      const kick = Math.min(3.4, 1.3 + speed * 0.08);
      sv.vx = dirX * kick + (Math.random() - 0.5) * 0.9;
      sv.vy = dirY * kick + (Math.random() - 0.5) * 0.9;
      sv.vz = 0.5 + (Math.random() - 0.5) * 0.7;
      sv.baseScale = 0.75 + Math.random() * 0.55;
      sv.mat.color.setHex(OLED_SIGNAL_PALETTE[(scatterCursor + i) % OLED_SIGNAL_PALETTE.length]!);
      sv.mesh.visible = true;
      sv.mesh.position.set(sv.x, sv.y, sv.z);
    }
  }

  function wakeDragStreak(mx: number, my: number) {
    const pickIdx = (colorCounter + (mx >= 0 ? 0 : 1)) % 2;
    tmpColor.setHex(pickIdx === 0 ? 0x38e8ff : 0xff38c7);
    const bandY = Math.max(-0.65, Math.min(0.45, -my * 0.015 + Math.sin(orbiterClock * 4.5) * 0.32));
    for (let i = 0; i < cellCount; i++) {
      const c = gridCells[i]!;
      const dy = Math.abs(c.y - PAD_Y - bandY);
      if (dy < 0.16 && Math.abs(c.x) > 0.35) {
        const boost = (1 - dy / 0.16) * 0.78;
        if (boost > streakEnergy[i]!) {
          streakEnergy[i] = boost;
          streakR[i] = tmpColor.r;
          streakG[i] = tmpColor.g;
          streakB[i] = tmpColor.b;
        }
      }
    }
  }

  function cancelScanlineAndRevive() {
    idleAfterLeaveS = 0;
    if (!scanlineActive) return;
    scanlineActive = false;
    scanlineProgress = 0;
    for (let i = 0; i < cellCount; i++) {
      if (paintSaved[i]! > paintEnergy[i]!) {
        paintEnergy[i] = paintSaved[i]!;
      }
    }
  }

  function clearExteriorEphemeralState() {
    paintEnergy.fill(0);
    paintSaved.fill(0);
    streakEnergy.fill(0);
    hasPaintedPixels = false;
    idleAfterLeaveS = 0;
    scanlineActive = false;
    scanlineProgress = 0;
    glitchElapsed = -1;
    overclockElapsed = -1;
    comboStreak = 0;
    starEyesUntilMs = 0;
    hoverOnSurface = false;
    hoverStrength = 0;
    ghostCyanGroup.visible = false;
    ghostMagentaGroup.visible = false;
    eyeEchoCyan.visible = false;
    eyeEchoMagenta.visible = false;
    pixelMesh.visible = false;
    for (const w of waves) w.active = false;
    for (const v of burstPool) {
      v.active = false;
      v.mesh.visible = false;
    }
    for (const sv of scatterPool) {
      sv.active = false;
      sv.mesh.visible = false;
    }
  }

  function clearAllEphemeralState() {
    clearExteriorEphemeralState();
    oledDizzyUntilMs = 0;
    oledSurprisedUntilMs = 0;
  }

  function applyFaceExpression(
    expr: Expression,
    blinkScaleY: number,
    now: number,
    t: number,
    scale: number,
  ) {
    const inOverclock = overclockElapsed >= 0 && overclockElapsed < OLED_OVERCLOCK_DURATION_S;
    const inRebootPhase = inOverclock && overclockElapsed >= 0.9;
    const starEyes = !inOverclock && now < starEyesUntilMs && (expr === "happy" || expr === "wink");

    const showDizzy = now < oledDizzyUntilMs || (inOverclock && !inRebootPhase);
    const showSurprised = !showDizzy && !inRebootPhase && now < oledSurprisedUntilMs;
    const showStar = !showDizzy && !inRebootPhase && !showSurprised && starEyes;
    const showHappy = !showDizzy && !inRebootPhase && !showSurprised && !showStar && expr === "happy";
    const showWink = !showDizzy && !inRebootPhase && !showSurprised && !showStar && expr === "wink";
    const showOpenLeft = !showDizzy && !showSurprised && !showStar && !showHappy;
    const showOpenRight = showOpenLeft && !showWink;

    const perk = expr === "smile" ? 1.05 : 1.0;

    leftPillEye.visible = showOpenLeft;
    rightPillEye.visible = showOpenRight;
    if (showOpenLeft) leftPillEye.scale.set(1, blinkScaleY * perk, 1);
    if (showOpenRight) rightPillEye.scale.set(1, blinkScaleY * perk, 1);

    leftHappyEye.visible = showHappy;
    rightHappyEye.visible = showHappy;
    leftStarEye.visible = showStar;
    rightStarEye.visible = showStar;
    if (showStar) {
      const pulse = 1 + Math.sin(t * 9) * 0.08;
      leftStarEye.scale.setScalar(pulse);
      rightStarEye.scale.setScalar(pulse);
    }

    rightWinkEye.visible = showWink;
    leftSurprisedEye.visible = showSurprised;
    rightSurprisedEye.visible = showSurprised;

    leftDizzyEye.visible = showDizzy;
    rightDizzyEye.visible = showDizzy;
    if (showDizzy) {
      // Smooth slow tint oscillation (<= 1.8 Hz, WCAG 2.3.1 flash-safe)
      const mix = 0.5 + 0.5 * Math.sin(t * Math.PI * 2.4);
      faceDizzyMat.color.copy(cyanColor).lerp(magentaColor, mix);
    }

    // Mouths & Overclock reboot progress bar
    rebootBarGroup.visible = inRebootPhase;
    if (inRebootPhase) {
      const u = Math.min(1, (overclockElapsed - 0.9) / (OLED_OVERCLOCK_DURATION_S - 0.9));
      const litCount = Math.ceil(u * rebootPixels.length);
      for (let i = 0; i < rebootPixels.length; i++) {
        const px = rebootPixels[i]!;
        const mat = rebootBarMats[i]!;
        const lit = i < litCount;
        px.scale.setScalar(lit ? 1 : 0.45);
        mat.color.copy(lit ? (u > 0.82 ? whiteColor : greenColor) : cyanColor);
        mat.opacity = lit ? 1 : 0.28;
      }
      smileMouth.visible = false;
      grinMouth.visible = false;
      oMouth.visible = false;
      wavyMouth.visible = false;
    } else {
      smileMouth.visible = expr === "smile" || expr === "wink";
      grinMouth.visible = expr === "happy" || showStar;
      oMouth.visible = showSurprised;
      wavyMouth.visible = showDizzy;
    }

    oledFace.scale.setScalar(scale);
  }

  function updateOrbiters(scale: number, clock: number, excitement: number) {
    for (let i = 0; i < ORBITER_LANES.length; i++) {
      const m = orbiterMeshes[i]!;
      const lane = ORBITER_LANES[i]!;
      const [cx, cy, cz, rx, ry, spd, phase, baseScale] = lane;
      const a = clock * spd + phase;
      const spread = 1 + excitement * 0.16;
      m.position.set(cx * spread + Math.cos(a) * rx, cy * spread + Math.sin(a * 1.15) * ry, cz + Math.sin(a) * 0.12);
      m.rotation.set(a * 0.9, a * 1.25, a * 0.5);
      m.scale.setScalar(scale * baseScale * (0.9 + excitement * 0.25));
    }
  }

  if (initiallyActive) {
    applyFaceExpression("neutral", 1, performance.now(), 0, 1);
    if (showInitialExterior) updateOrbiters(1, 0, 0);
  }

  return {
    id: SPEC.id,
    setActive(nextActive, immediate) {
      active = nextActive;
      propsSpring.target = nextActive ? 1 : 0;
      if (!nextActive) {
        hasHoverClient = false;
      }
      if (immediate) {
        propsSpring.value = propsSpring.target;
        propsSpring.velocity = 0;
        const show = propsSpring.value > 0.02;
        const showExt = show && !isCompact && lastSurroundings > 0.001;
        bezelGroup.visible = show;
        oledFace.visible = show;
        orbitersGroup.visible = showExt;
        burstGroup.visible = showExt;
        scatterGroup.visible = showExt;
        if (show) {
          bezelGroup.scale.setScalar(propsSpring.value);
          applyFaceExpression(host.getExpression(), 1, performance.now(), 0, propsSpring.value);
          if (showExt) updateOrbiters(propsSpring.value * lastSurroundings, orbiterClock, 0);
          else clearExteriorEphemeralState();
        } else {
          clearAllEphemeralState();
        }
      }
    },
    onCompactChange(compact) {
      isCompact = compact;
      if (compact) hasHoverClient = false;
    },
    onActivateSpin() {
      bezelPulseSpring.velocity = 8.5;
      if (isCompact) return;
      accentColor.setHex(0x38e8ff);
      triggerGlitch(1.25, 0.28);
      spawnWave(new Vector3(0, PAD_Y, PAD_RZ), 0x38e8ff, 2.4, 0.78, 0.24);
      sound.playActivate();
    },
    onNudge() {
      bezelPulseSpring.velocity = 6.0;
      if (!isCompact) triggerGlitch(0.85, 0.2);
      sound.playNudge();
    },
    onClick(_clickCount, now, clientX, clientY) {
      if (isCompact) return false;
      cancelScanlineAndRevive();

      comboStreak = now - lastClickAtMs < 2200 ? comboStreak + 1 : 1;
      lastClickAtMs = now;

      const hex = nextOledColor(colorCounter);
      colorCounter++;
      accentColor.setHex(hex);
      bezelPulseSpring.velocity = 9.5;

      const impactLocal = pickImpactLocal(clientX, clientY);
      paintCluster(impactLocal, hex, comboStreak >= 4 ? 0.34 : 0.28);
      spawnWave(impactLocal, hex, 2.15 + Math.min(0.6, comboStreak * 0.08), 0.88, 0.22);

      // Directional kinetic recoil + snappy hop
      const hx = impactLocal.x;
      const hy = impactLocal.y - PAD_Y;
      host.hopSpring.velocity = 3.8 + Math.min(1.4, comboStreak * 0.18);
      host.squashSpring.value = 0.84;
      host.squashSpring.velocity = 6.8;
      host.lungeSpring.velocity = -4.2;

      if (comboStreak >= OLED_OVERCLOCK_CLICKS) {
        // OVERCLOCK HYPER-GLITCH!
        comboStreak = 0;
        host.resetClickCount();
        overclockElapsed = reducedMotionActive ? -1 : 0;
        triggerGlitch(1.85, 0.44);
        spawnWave(impactLocal, 0xffffff, 2.7, 1.05, 0.28);
        spawnBurst(impactLocal, hex, 16, 1.35);

        host.hopSpring.velocity = 4.8;
        host.squashSpring.value = 0.78;
        host.squashSpring.velocity = 8.0;
        // Keep the front display visible after a brisk celebratory kick so the visitor sees
        // the cascading rainbow matrix, glitch X-eyes, and reboot bar!
        host.spinVel.y = (Math.random() > 0.5 ? 1 : -1) * 9.2;
        host.spinVel.x = -1.8;
        host.spinVel.z = (Math.random() - 0.5) * 2.4;
        oledDizzyUntilMs = now + 900;
        host.setExpression("playdead", 1800);
        sound.playOverclock();
      } else {
        const glitchAmp = 0.95 + comboStreak * 0.14;
        triggerGlitch(glitchAmp, OLED_GLITCH_DURATION_S);
        spawnBurst(impactLocal, hex, comboStreak >= 4 ? 9 : 6, 0.95 + comboStreak * 0.06);
        sound.playClick(comboStreak);

        // Snappy directional wobble that keeps the OLED display facing the visitor while painting
        host.spinVel.y = -hx * 5.2 + (comboStreak % 2 === 1 ? 1.6 : -1.6);
        host.spinVel.x = -hy * 4.2 - 1.0;
        host.spinVel.z = (hx >= 0 ? 1 : -1) * 1.1;

        if (comboStreak >= 4) {
          starEyesUntilMs = now + 1350;
          host.setExpression("happy", 1350);
        } else if (comboStreak % 2 === 1) {
          host.setExpression("happy", 1250);
        } else {
          host.setExpression("wink", 1200);
        }
      }
      return true;
    },
    onPointerEnter() {
      bezelPulseSpring.velocity += 4.5;
      if (!isCompact) {
        cancelScanlineAndRevive();
        sound.playHover(performance.now());
      }
    },
    onPointerLeave() {
      hasHoverClient = false;
      hoverOnSurface = false;
      idleAfterLeaveS = 0;
    },
    onDrag(mx, my) {
      const dragSpeed = Math.hypot(mx, my);
      if (isCompact) {
        if (dragSpeed > 4.5) {
          bezelPulseSpring.velocity = Math.min(9.0, bezelPulseSpring.velocity + 2.4);
          sound.playDragTick(dragSpeed, performance.now());
        }
        return;
      }
      cancelScanlineAndRevive();
      wakeDragStreak(mx, my);
      if (dragSpeed > 4.5) {
        flingScatterPixels(mx, my);
        bezelPulseSpring.velocity = Math.min(9.0, bezelPulseSpring.velocity + 2.4);
        sound.playDragTick(dragSpeed, performance.now());
      }
    },
    onVisibilityChange(visible) {
      sound.setViewportVisible(visible);
    },
    onFrame(frame, out) {
      const { now, t, dt, rawDt, isHovered, isDragging, blinkScaleY, activeExpression, reducedMotion, compact, surroundings } = frame;
      reducedMotionActive = reducedMotion;
      isCompact = compact;
      lastSurroundings = surroundings;

      const scale = Math.max(0, stepSpring(propsSpring, 195, 14, dt));
      const bezelPulse = stepSpring(bezelPulseSpring, 110, 8.2, dt);
      const show = scale > 0.015;
      const showExt = show && surroundings > 0.001;
      const extScale = scale * surroundings;

      bezelGroup.visible = show;
      oledFace.visible = show;
      orbitersGroup.visible = showExt;
      burstGroup.visible = showExt;
      scatterGroup.visible = showExt;

      if (!show) {
        clearAllEphemeralState();
        return;
      }

      if (!showExt) {
        clearExteriorEphemeralState();
      }

      // Intercept engine-triggered dizzy/surprised (from fast flicks/drags) onto the silent
      // `playdead` slot so default ink spirals/O-mouth in `face.ts` never overlap the OLED LED face.
      if (active) {
        if (activeExpression === "dizzy") {
          oledDizzyUntilMs = Math.max(oledDizzyUntilMs, now + 1500);
          host.setExpression("playdead", 1500);
          sound.playDizzy(now);
        } else if (activeExpression === "surprised") {
          oledSurprisedUntilMs = Math.max(oledSurprisedUntilMs, now + 750);
          host.setExpression("playdead", 750);
        }
      }

      // 1. Step Overclock timer
      let inOverclock = false;
      let overclockPhase = 0;
      if (showExt && overclockElapsed >= 0) {
        overclockElapsed += dt;
        if (overclockElapsed >= OLED_OVERCLOCK_DURATION_S) {
          overclockElapsed = -1;
          host.setExpression("happy", 1050);
          bezelPulseSpring.velocity = 6.5;
          accentColor.setHex(0x3eff8b);
          sound.playRebootComplete();
        } else {
          inOverclock = true;
          overclockPhase = overclockElapsed / OLED_OVERCLOCK_DURATION_S;
          // Secondary mid-overclock 4-step glitch beat for tactile richness
          if (overclockElapsed > 0.58 && overclockElapsed - dt <= 0.58) {
            triggerGlitch(1.45, 0.26);
          }
          out.rootOffsetX += Math.sin(overclockElapsed * 22) * 0.018 * (1 - overclockPhase);
        }
      }

      // 2. Step 4-step quantized 3D Cyan/Magenta RGB chromatic glitch shells
      let glitchSample = { active: false, step: -1, offsetX: 0, offsetY: 0, opacity: 0 };
      if (showExt && glitchElapsed >= 0) {
        glitchElapsed += dt;
        glitchSample = sampleGlitchSplit(glitchElapsed, glitchDuration, glitchStrength);
        if (!glitchSample.active) glitchElapsed = -1;
      }

      if (showExt && glitchSample.active && !reducedMotion) {
        ghostCyanGroup.visible = true;
        ghostMagentaGroup.visible = true;
        ghostCyanGroup.position.set(glitchSample.offsetX, glitchSample.offsetY, 0.02);
        ghostMagentaGroup.position.set(-glitchSample.offsetX, -glitchSample.offsetY, 0.02);
        ghostCyanGroup.scale.setScalar(extScale);
        ghostMagentaGroup.scale.setScalar(extScale);
        ghostCyanShellMat.opacity = glitchSample.opacity * 0.34;
        ghostMagentaShellMat.opacity = glitchSample.opacity * 0.34;
        ghostCyanRimMat.opacity = Math.min(1, glitchSample.opacity * 1.55);
        ghostMagentaRimMat.opacity = Math.min(1, glitchSample.opacity * 1.55);

        eyeEchoCyan.visible = true;
        eyeEchoMagenta.visible = true;
        eyeEchoCyan.position.set(glitchSample.offsetX * 0.48, glitchSample.offsetY * 0.4, 0);
        eyeEchoMagenta.position.set(-glitchSample.offsetX * 0.48, -glitchSample.offsetY * 0.4, 0);
        faceCyanEchoMat.opacity = glitchSample.opacity * 0.9;
        faceMagentaEchoMat.opacity = glitchSample.opacity * 0.9;
      } else {
        ghostCyanGroup.visible = false;
        ghostMagentaGroup.visible = false;
        eyeEchoCyan.visible = false;
        eyeEchoMagenta.visible = false;
      }

      // 3. Hairline bezel & subtle inner OLED core glow
      const excitement = showExt
        ? Math.min(
            1.4,
            (now - lastClickAtMs < 2200 ? comboStreak / OLED_OVERCLOCK_CLICKS : 0) + (inOverclock ? 0.9 : 0),
          )
        : 0;
      bezelGroup.scale.setScalar(scale * (1 + Math.max(-0.02, bezelPulse * 0.008)));
      const tintMix = Math.min(0.75, Math.max(0, bezelPulse * 0.18) + (inOverclock ? 0.55 : excitement * 0.25));
      outerBezelMat.color.copy(whiteColor).lerp(accentColor, tintMix);
      outerBezelMat.opacity = Math.min(1, 0.86 + (isHovered ? 0.12 : 0) + Math.min(0.14, Math.abs(bezelPulse) * 0.05));
      innerBezelMat.color.copy(whiteColor).lerp(accentColor, Math.min(0.85, tintMix + 0.15));
      innerBezelMat.opacity = Math.min(0.65, 0.18 + (isHovered ? 0.14 : 0) + excitement * 0.24);

      if (active) {
        const breathe = 0.5 + 0.5 * Math.sin(t * 2.2);
        host.coreMaterial.emissiveIntensity =
          SPEC.coreEmissiveIntensity * (0.9 + 0.15 * breathe + excitement * 0.75);
        tmpCoreTarget.copy(baseCoreColor).lerp(accentColor, Math.min(0.5, excitement * 0.35));
        host.coreMaterial.emissive.lerp(tmpCoreTarget, 1 - Math.exp(-8 * dt));
        host.eerieLight.intensity = 0.25 + 0.15 * breathe + excitement * 1.4;
        host.eerieLight.color.copy(cyanColor).lerp(magentaColor, 0.5 + 0.5 * Math.sin(t * 1.8));
      }

      // 4. 3D Micro-LED pixel face
      applyFaceExpression(activeExpression, blinkScaleY, now, t, scale);

      if (!showExt) {
        return;
      }

      // 5. Real-time hover spotlight raycast on the curved OLED glass
      if (active && isHovered && !isDragging && hasHoverClient && !reducedMotion) {
        const hit = raycastPadLocal(hoverClientX, hoverClientY);
        if (hit) {
          hoverTargetLocal.copy(hit);
          if (!hoverOnSurface) {
            hoverSmoothLocal.copy(hit);
            hoverOnSurface = true;
          } else {
            hoverSmoothLocal.lerp(hoverTargetLocal, 1 - Math.exp(-18 * dt));
          }
        } else {
          hoverOnSurface = false;
        }
      } else {
        hoverOnSurface = false;
      }
      const targetHoverStr = hoverOnSurface ? 1 : 0;
      hoverStrength += (targetHoverStr - hoverStrength) * (1 - Math.exp(-12 * dt));

      // 6. Step shockwaves
      let anyWaveActive = false;
      for (const w of waves) {
        if (!w.active) continue;
        w.age += dt;
        if (w.age >= w.maxAge) {
          w.active = false;
        } else {
          anyWaveActive = true;
        }
      }

      // 7. Step idle 5 s OLED scanline sleep sweep
      if (hasPaintedPixels && !isHovered && !isDragging && !inOverclock && !anyWaveActive) {
        idleAfterLeaveS += rawDt;
        if (idleAfterLeaveS >= OLED_SLEEP_DELAY_S) {
          if (!scanlineActive) {
            scanlineActive = true;
            scanlineProgress = -0.05;
            sound.playScanline();
          }
          scanlineProgress += rawDt / OLED_SCANLINE_DURATION_S;
          if (scanlineProgress >= 1.15) {
            paintEnergy.fill(0);
            paintSaved.fill(0);
            hasPaintedPixels = false;
            scanlineActive = false;
            scanlineProgress = 0;
            idleAfterLeaveS = 0;
          }
        }
      } else if (isHovered || isDragging) {
        cancelScanlineAndRevive();
      }

      // 8. Update curved 3D OLED surface pixel matrix (`InstancedMesh`)
      let anyStreakActive = false;
      const streakDecay = Math.exp(-2.8 * dt);
      for (let i = 0; i < cellCount; i++) {
        if (streakEnergy[i]! > 0.01) {
          streakEnergy[i] = streakEnergy[i]! * streakDecay;
          if (streakEnergy[i]! <= 0.01) streakEnergy[i] = 0;
          else anyStreakActive = true;
        }
      }

      const needsSurfaceRender =
        hasPaintedPixels || anyWaveActive || anyStreakActive || hoverStrength > 0.02 || inOverclock || scanlineActive;
      pixelMesh.visible = show && needsSurfaceRender;

      if (pixelMesh.visible) {
        for (let i = 0; i < cellCount; i++) {
          const c = gridCells[i]!;
          let r = 0;
          let g = 0;
          let b = 0;
          let lum = 0;

          // Persistent painted neon cluster (with optional scanline sweep fade)
          let pE = paintEnergy[i]!;
          if (scanlineActive) {
            const scan = evaluateScanlineCell(c.rowFrac, scanlineProgress);
            pE = paintSaved[i]! * scan.keepPainted;
            paintEnergy[i] = pE;
            if (scan.onBar > 0.02) {
              const barE = scan.onBar * 0.95;
              r += barE;
              g += barE;
              b += barE;
              lum = Math.max(lum, barE);
            }
          }
          if (pE > 0.01) {
            r += paintR[i]! * pE;
            g += paintG[i]! * pE;
            b += paintB[i]! * pE;
            lum = Math.max(lum, pE);
          }

          // Drag RGB streak
          const sE = streakEnergy[i]!;
          if (sE > 0.01) {
            r += streakR[i]! * sE;
            g += streakG[i]! * sE;
            b += streakB[i]! * sE;
            lum = Math.max(lum, sE);
          }

          // Hover white OLED spotlight
          if (hoverStrength > 0.02) {
            const hd = Math.hypot(c.x - hoverSmoothLocal.x, c.y - hoverSmoothLocal.y);
            if (hd < 0.27) {
              const hE = (1 - hd / 0.27) * 0.72 * hoverStrength;
              r += hE;
              g += hE;
              b += hE;
              lum = Math.max(lum, hE);
            }
          }

          // Expanding click shockwaves (blazing white leading edge + neon trail)
          if (anyWaveActive) {
            for (let wi = 0; wi < MAX_WAVES; wi++) {
              const w = waves[wi]!;
              if (!w.active) continue;
              const wd = Math.hypot(c.x - w.ox, c.y - w.oy, (c.z - w.oz) * 0.65);
              const sample = evaluateShockwave(wd, w.age, w.speed, w.width, w.maxAge);
              if (sample.ring > 0.02) {
                const trail = sample.ring;
                const flash = sample.coreFlash * 0.85;
                r += w.color.r * trail + flash;
                g += w.color.g * trail + flash;
                b += w.color.b * trail + flash;
                lum = Math.max(lum, Math.min(1, trail + flash * 0.5));
              }
            }
          }

          // Overclock smooth cascading rainbow signal wave (liquid flow, zero high-Hz strobing)
          if (inOverclock) {
            const wavePhase = (c.x * 1.45 - c.y * 1.35 + overclockElapsed * 3.8) * 1.6;
            const env = Math.sin(overclockPhase * Math.PI);
            const band = 0.5 + 0.5 * Math.sin(wavePhase);
            const ocE = band * env * 0.92;
            if (ocE > 0.04) {
              const hueIdx = Math.abs(Math.floor(wavePhase * 0.65)) % (OLED_SIGNAL_PALETTE.length - 1);
              tmpColor.setHex(OLED_SIGNAL_PALETTE[hueIdx]!);
              r += tmpColor.r * ocE;
              g += tmpColor.g * ocE;
              b += tmpColor.b * ocE;
              lum = Math.max(lum, ocE);
            }
          }

          if (lum < 0.02) {
            pixelMesh.setMatrixAt(i, zeroMatrix);
          } else {
            const pixScale = scale * Math.min(1, Math.max(0, surroundings));
            const pScale = pixScale * (0.48 + 0.56 * Math.min(1, lum));
            tmpPos.set(c.x, c.y, c.z);
            tmpScale.set(pScale, pScale, pixScale * (0.7 + 0.5 * Math.min(1, lum)));
            tmpMat.compose(tmpPos, cellQuats[i]!, tmpScale);
            pixelMesh.setMatrixAt(i, tmpMat);

            const normMax = Math.max(1, r, g, b);
            tmpColor.setRGB(Math.min(1, r / normMax), Math.min(1, g / normMax), Math.min(1, b / normMax));
            pixelMesh.setColorAt(i, tmpColor);
          }
        }
        pixelMesh.instanceMatrix.needsUpdate = true;
        if (pixelMesh.instanceColor) pixelMesh.instanceColor.needsUpdate = true;
      }

      // 9. Orbiters, burst sparks & magnetic spin-scatter pixels
      orbiterClock += dt * (1 + excitement * 1.85);
      updateOrbiters(extScale, orbiterClock, excitement);

      for (let i = 0; i < MAX_BURST_VOXELS; i++) {
        const v = burstPool[i]!;
        if (!v.active) continue;
        v.age += dt;
        if (v.age >= v.life) {
          v.active = false;
          v.mesh.visible = false;
          continue;
        }
        const u = v.age / v.life;
        v.vy -= 4.2 * dt;
        v.vx *= Math.exp(-2.4 * dt);
        v.vz *= Math.exp(-2.4 * dt);
        v.x += v.vx * dt;
        v.y += v.vy * dt;
        v.z += v.vz * dt;
        v.mesh.position.set(v.x, v.y, v.z);
        v.mesh.rotation.x += dt * 9;
        v.mesh.rotation.y += dt * 11;
        v.mesh.scale.setScalar(v.baseScale * (1 - u * u) * extScale);
      }

      tmpLocal.set(0, PAD_Y, 0);
      host.spinPivot.localToWorld(tmpLocal);
      for (let i = 0; i < MAX_SCATTER_VOXELS; i++) {
        const sv = scatterPool[i]!;
        if (!sv.active) continue;
        sv.age += dt;
        if (!sv.returning && sv.age >= sv.flightTime) {
          sv.returning = true;
        }
        if (sv.returning) {
          const dx = tmpLocal.x - sv.x;
          const dy = tmpLocal.y - sv.y;
          const dz = tmpLocal.z - sv.z;
          const dist = Math.hypot(dx, dy, dz);
          if (dist < 0.24 || sv.age > 1.4) {
            sv.active = false;
            sv.mesh.visible = false;
            continue;
          }
          const pull = 18 * dt;
          sv.vx = sv.vx * Math.exp(-4.5 * dt) + (dx / dist) * pull;
          sv.vy = sv.vy * Math.exp(-4.5 * dt) + (dy / dist) * pull;
          sv.vz = sv.vz * Math.exp(-4.5 * dt) + (dz / dist) * pull;
          sv.x += sv.vx * dt;
          sv.y += sv.vy * dt;
          sv.z += sv.vz * dt;
          sv.mesh.scale.setScalar(sv.baseScale * Math.min(1, dist * 1.4) * extScale);
        } else {
          sv.vx *= Math.exp(-2.2 * dt);
          sv.vy *= Math.exp(-2.2 * dt);
          sv.vz *= Math.exp(-2.2 * dt);
          sv.x += sv.vx * dt;
          sv.y += sv.vy * dt;
          sv.z += sv.vz * dt;
          sv.mesh.scale.setScalar(sv.baseScale * extScale);
        }
        sv.mesh.position.set(sv.x, sv.y, sv.z);
        sv.mesh.rotation.x += dt * 10;
        sv.mesh.rotation.y += dt * 8;
      }
    },
    snapToRest(now, activeExpression, surroundingsArg) {
      const surr = surroundingsArg ?? (isCompact ? 0 : 1);
      lastSurroundings = surr;
      const show = propsSpring.target > 0.5;
      const showExt = show && surr > 0.001;
      propsSpring.value = propsSpring.target;
      propsSpring.velocity = 0;
      bezelGroup.visible = show;
      oledFace.visible = show;
      orbitersGroup.visible = showExt;
      burstGroup.visible = false;
      scatterGroup.visible = false;
      ghostCyanGroup.visible = false;
      ghostMagentaGroup.visible = false;
      eyeEchoCyan.visible = false;
      eyeEchoMagenta.visible = false;
      if (!showExt) {
        clearExteriorEphemeralState();
      }
      if (show) {
        bezelGroup.scale.setScalar(propsSpring.value);
        applyFaceExpression(activeExpression, 1, now, 0, propsSpring.value);
        if (showExt) {
          updateOrbiters(propsSpring.value * surr, orbiterClock, 0);
        }
      }
    },
    dispose() {
      sound.dispose();
      hoverTargetEl.removeEventListener("pointermove", onHoverPointerMove);
      pixelMesh.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}

export const oledTheme: MascotThemeDefinition = {
  spec: SPEC,
  createPlugin: createOledPlugin,
};

/** Neon (owner 2026-12-19): OLED's black screen switched on — a ring each of cyan, magenta and green, cyan light from the
 *  left and magenta from the right. The same face, play and sounds. */
const NEON_SPEC: MascotThemeSpec = {
  ...SPEC,
  id: "neon",
  ringLights: [0x22e6ff, 0xff2bbf, 0x3eff8b],
  envPanels: OLED_PANELS.map((panel) => {
    if (panel.intensity > 6 || panel.pos[2] < -8 || Math.abs(panel.pos[0]) < 5) return panel; // the white key and top lights
    return { ...panel, color: panel.pos[0] < 0 ? 0x22e6ff : 0xff2bbf, intensity: 3.4 };
  }),
};

export const neonTheme: MascotThemeDefinition = {
  spec: NEON_SPEC,
  createPlugin: (host, initiallyActive) => ({ ...createOledPlugin(host, initiallyActive), id: NEON_SPEC.id }),
};
