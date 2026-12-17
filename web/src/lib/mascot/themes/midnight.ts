import {
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Quaternion,
  Raycaster,
  Shape,
  Sphere,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  TorusGeometry,
  Vector2,
  Vector3,
} from "three";
import { PAD_Y, stepSpring, superellipsoidNormal, superellipsoidZ } from "../math";
import type {
  EnvPanelSpec,
  MascotHost,
  MascotThemeDefinition,
  MascotThemePlugin,
  MascotThemeSpec,
  Spring1D,
} from "../types";
import { createMidnightMascotSound } from "./midnight-sound";

// Midnight (`midnight.css`): a deep navy night sky — luminous sapphire crystal, moonlit
// periwinkle-silver binder rings, warm moon-gold accents, perched midnight owl & shooting stars.
const MIDNIGHT_PANELS: EnvPanelSpec[] = [
  { pos: [-5.2, 6.4, 5.8], scale: [8.4, 2.8, 0.2], color: 0xeaf2ff, intensity: 5.2 },
  { pos: [7.6, 2.0, 4.0], scale: [2.6, 8.0, 0.2], color: 0x99bdff, intensity: 4.9 },
  { pos: [-8.5, -2.0, 3.2], scale: [3.6, 7.0, 0.2], color: 0x5278e6, intensity: 4.3 },
  { pos: [4.2, 8.4, -1.5], scale: [6.8, 2.8, 0.2], color: 0xfff0c2, intensity: 4.6 },
  { pos: [0.2, -8.2, 4.5], scale: [9.0, 2.8, 0.2], color: 0xffe08a, intensity: 3.1 },
  { pos: [-1.5, 3.8, -8.6], scale: [8.8, 3.6, 0.2], color: 0xdce8ff, intensity: 4.9 },
  { pos: [7.2, -5.0, -3.2], scale: [4.4, 3.0, 0.2], color: 0x82a8ff, intensity: 3.6 },
];

const SPEC: MascotThemeSpec = {
  id: "midnight",
  glassColor: 0x4f78e8,
  attenuationColor: 0x1a2f7a,
  attenuationDistance: 1.2,
  ringColor: 0xb2ccff,
  ringAttenuationColor: 0x3b59a8,
  coreColor: 0x3f65d4,
  coreEmissive: 0x4672eb,
  coreEmissiveIntensity: 0.96,
  envDomeColor: 0x13204d,
  envMapIntensity: 2.35,
  ringEnvMapIntensity: 2.3,
  ambientColor: 0xdce9ff,
  ambientIntensity: 0.62,
  keyIntensity: 2.4,
  rimColor: 0xa6c6ff,
  rimIntensity: 3.15,
  bounceColor: 0xffe08a,
  bounceIntensity: 2.85,
  sparkleColor: 0xf2f7ff,
  sparkleIntensity: 2.6,
  iridescenceThickness: [170, 560],
  envPanels: MIDNIGHT_PANELS,
  floatSpeed: 1.5,
  floatAmp: 0.062,
  useSereneHappy: true,
  customCoreGlow: true,
};

const MAX_CONSTELLATION_STARS = 160;
const MAX_CONSTELLATION_LINKS = 240;
const MAX_METEORS = 6;
const MAX_SPARKS = 22;
const SKY_DISSOLVE_DELAY_S = 5.0;
const SKY_DISSOLVE_DURATION_S = 1.5;
const SKY_DISSOLVE_CUTOFF = 0.92;
const LOOP_CLOSE_DIST = 0.28;
const NEARBY_LINK_DIST = 0.56;

// 10 ambient floating night-sky stars clear of the face:
// [cx, cy, cz, rx, ry, speedX, speedY, phase, twinkleSpeed, baseScale, isGold]
const AMBIENT_STAR_LANES: ReadonlyArray<
  readonly [number, number, number, number, number, number, number, number, number, number, boolean]
> = [
  [-1.34, 0.54, 0.28, 0.14, 0.18, 0.55, 0.72, 0.2, 2.0, 1.05, true],
  [1.36, 0.36, 0.26, 0.16, 0.16, 0.48, 0.68, 1.5, 2.3, 0.96, false],
  [-1.24, -0.56, 0.3, 0.14, 0.15, 0.62, 0.64, 2.8, 1.8, 0.88, false],
  [1.26, -0.52, 0.28, 0.15, 0.16, 0.52, 0.74, 3.9, 2.5, 1.0, true],
  [-0.78, 1.28, -0.2, 0.16, 0.11, 0.46, 0.62, 5.0, 2.1, 0.86, false],
  [0.84, 1.24, -0.22, 0.16, 0.12, 0.58, 0.58, 5.8, 1.9, 0.92, true],
  [-1.48, -0.04, -0.18, 0.13, 0.18, 0.5, 0.66, 1.0, 2.2, 0.82, false],
  [1.46, -0.08, -0.16, 0.13, 0.18, 0.54, 0.64, 2.2, 2.4, 0.84, true],
  [-0.58, -1.16, 0.24, 0.18, 0.1, 0.56, 0.6, 4.3, 1.7, 0.8, true],
  [0.64, -1.14, 0.22, 0.18, 0.11, 0.6, 0.62, 5.4, 2.1, 0.84, false],
];

interface StarNode {
  pos: Vector3;
  normal: Vector3;
  quat: Quaternion;
  age: number;
  dissolveProgress: number;
  order: number;
  baseScale: number;
  pulse: number;
  color: Color;
  chainId: number;
}

interface StarLink {
  aPos: Vector3;
  bPos: Vector3;
  mid: Vector3;
  quat: Quaternion;
  length: number;
  age: number;
  dissolveProgress: number;
  order: number;
  pulse: number;
  color: Color;
}

interface MeteorState {
  active: boolean;
  elapsed: number;
  duration: number;
  start: Vector3;
  end: Vector3;
  arcLift: number;
  scale: number;
  isGold: boolean;
  group: Group;
  headMat: MeshBasicMaterial;
  tailMat: MeshBasicMaterial;
  haloMat: SpriteMaterial;
}

interface AmbientStarUnit {
  group: Group;
  gem: Mesh;
  halo: Sprite;
  haloMat: SpriteMaterial;
  pos: Vector3;
}

/** Procedural soft radial glow texture so stars and meteors look dreamy and edge-free. */
function createGlowTexture(innerRgba: string, midRgba: string, outerRgba: string): CanvasTexture {
  const size = 64;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (ctx) {
    const half = size / 2;
    const g = ctx.createRadialGradient(half, half, 0, half, half, half);
    g.addColorStop(0.0, innerRgba);
    g.addColorStop(0.28, midRgba);
    g.addColorStop(0.65, outerRgba);
    g.addColorStop(1.0, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

/** Build a sculpted 3D four-point faceted star gem oriented with its face along +Z. */
function createFourPointStarGeometry(outerR: number, innerR: number, thickness: number): BufferGeometry {
  const shape = new Shape();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const r = i % 2 === 0 ? outerR : innerR;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  const geo = new ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: thickness * 0.65,
    bevelSize: outerR * 0.08,
    bevelSegments: 2,
    curveSegments: 6,
  });
  geo.translate(0, 0, -thickness * 0.5);
  return geo;
}

/** Build a sleek tapered 3D beam cylinder aligned along +Y of unit length 1. */
function createLinkBeamGeometry(): BufferGeometry {
  const geo = new CylinderGeometry(0.012, 0.012, 1, 8, 1, true);
  // Ensure vertex normals are clean and smooth.
  geo.computeVertexNormals();
  return geo;
}

/** Create a small rounded-triangle beak geometry for the Midnight owl. */
function createOwlBeakGeometry(): BufferGeometry {
  const geo = new ConeGeometry(0.028, 0.052, 4);
  geo.rotateX(Math.PI);
  geo.rotateY(Math.PI / 4);
  geo.scale(1.0, 1.0, 0.65);
  return geo;
}

function createMidnightPlugin(host: MascotHost, initiallyActive: boolean): MascotThemePlugin {
  const disposables: Array<{ dispose(): void }> = [];
  const sound = createMidnightMascotSound(initiallyActive);

  // Shared materials (`transparent: true, opacity: 1, depthWrite: true` on opaque props
  // keeps them out of Three.js's transmission pass so they never cast ghost silhouettes inside the crystal).
  const starGoldMat = new MeshPhysicalMaterial({
    color: new Color(0xffe28a),
    emissive: new Color(0xc78e28),
    emissiveIntensity: 0.44,
    roughness: 0.16,
    metalness: 0.72,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.9,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const starSilverMat = new MeshPhysicalMaterial({
    color: new Color(0xdce8ff),
    emissive: new Color(0x6e95e8),
    emissiveIntensity: 0.48,
    roughness: 0.14,
    metalness: 0.78,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.85,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const owlBodyMat = new MeshPhysicalMaterial({
    color: new Color(0x3a4a86),
    emissive: new Color(0x16214d),
    emissiveIntensity: 0.32,
    roughness: 0.36,
    metalness: 0.06,
    clearcoat: 0.55,
    clearcoatRoughness: 0.2,
    envMapIntensity: 1.35,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const owlBellyMat = new MeshPhysicalMaterial({
    color: new Color(0x6479bf),
    emissive: new Color(0x283870),
    emissiveIntensity: 0.28,
    roughness: 0.42,
    metalness: 0.04,
    clearcoat: 0.4,
    envMapIntensity: 1.2,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const owlEyeMat = new MeshStandardMaterial({
    color: new Color(0xffe48f),
    emissive: new Color(0xffcc4d),
    emissiveIntensity: 0.72,
    roughness: 0.16,
    metalness: 0.05,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const owlPupilMat = new MeshStandardMaterial({
    color: new Color(0x09102b),
    roughness: 0.22,
    metalness: 0.05,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const owlBeakMat = new MeshPhysicalMaterial({
    color: new Color(0xeba83b),
    emissive: new Color(0x87500b),
    emissiveIntensity: 0.32,
    roughness: 0.22,
    metalness: 0.12,
    clearcoat: 0.85,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const whiteGlintMat = new MeshBasicMaterial({
    color: new Color(0xffffff),
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const paintedStarMat = new MeshPhysicalMaterial({
    color: new Color(0xffffff),
    emissive: new Color(0xd8e8ff),
    emissiveIntensity: 0.92,
    roughness: 0.12,
    metalness: 0.24,
    clearcoat: 1.0,
    envMapIntensity: 1.75,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const constellationLinkMat = new MeshBasicMaterial({
    color: new Color(0xffffff),
    transparent: true,
    opacity: 0.84,
    depthWrite: false,
  });
  const sparkGoldMat = new MeshBasicMaterial({
    color: new Color(0xffe99c),
    transparent: true,
    opacity: 0.94,
    depthWrite: false,
  });
  const sparkBlueMat = new MeshBasicMaterial({
    color: new Color(0xa8cbff),
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });
  const rippleRingGeo = new TorusGeometry(0.11, 0.011, 10, 32);
  disposables.push(rippleRingGeo);

  const goldGlowTex = createGlowTexture(
    "rgba(255, 252, 224, 1)",
    "rgba(255, 224, 138, 0.62)",
    "rgba(235, 180, 72, 0.14)",
  );
  const blueGlowTex = createGlowTexture(
    "rgba(242, 248, 255, 1)",
    "rgba(150, 192, 255, 0.6)",
    "rgba(90, 136, 245, 0.14)",
  );
  disposables.push(
    starGoldMat,
    starSilverMat,
    owlBodyMat,
    owlBellyMat,
    owlEyeMat,
    owlPupilMat,
    owlBeakMat,
    whiteGlintMat,
    paintedStarMat,
    constellationLinkMat,
    sparkGoldMat,
    sparkBlueMat,
    goldGlowTex,
    blueGlowTex,
  );

  // 1. Perched Little Midnight Owl on upper-left rim (echoing Midnight's cursor icon!)
  const owlGroup = new Group();
  const owlHitTargets: Mesh[] = [];

  const owlTorsoGeo = new SphereGeometry(0.155, 20, 16);
  const owlTorso = new Mesh(owlTorsoGeo, owlBodyMat);
  owlTorso.scale.set(0.95, 1.08, 0.88);
  owlTorso.position.set(0, 0.02, 0);
  owlHitTargets.push(owlTorso);

  const owlBellyGeo = new SphereGeometry(0.115, 16, 14);
  const owlBelly = new Mesh(owlBellyGeo, owlBellyMat);
  owlBelly.scale.set(0.92, 0.96, 0.62);
  owlBelly.position.set(0, -0.015, 0.072);

  // Cute wings that flap joyfully on spin, constellation completion, or direct click!
  const owlWingGeo = new SphereGeometry(0.092, 14, 12);
  const owlLeftWingPivot = new Group();
  owlLeftWingPivot.position.set(-0.132, 0.045, 0.01);
  const owlLeftWing = new Mesh(owlWingGeo, owlBodyMat);
  owlLeftWing.scale.set(0.42, 1.08, 0.72);
  owlLeftWing.position.set(-0.024, -0.048, 0);
  owlLeftWingPivot.add(owlLeftWing);
  owlHitTargets.push(owlLeftWing);

  const owlRightWingPivot = new Group();
  owlRightWingPivot.position.set(0.132, 0.045, 0.01);
  const owlRightWing = new Mesh(owlWingGeo, owlBodyMat);
  owlRightWing.scale.set(0.42, 1.08, 0.72);
  owlRightWing.position.set(0.024, -0.048, 0);
  owlRightWingPivot.add(owlRightWing);
  owlHitTargets.push(owlRightWing);

  // Two tiny talons gripping the crystal rim
  const talonGeo = new SphereGeometry(0.024, 10, 8);
  const talonL = new Mesh(talonGeo, owlBeakMat);
  talonL.scale.set(1.2, 0.65, 1.4);
  talonL.position.set(-0.055, -0.135, 0.04);
  const talonR = new Mesh(talonGeo, owlBeakMat);
  talonR.scale.set(1.2, 0.65, 1.4);
  talonR.position.set(0.055, -0.135, 0.04);

  // Expressive turning Owl Head (tracks cursor & newly painted stars!)
  const owlHeadPivot = new Group();
  owlHeadPivot.position.set(0, 0.165, 0.01);

  const owlHeadGeo = new SphereGeometry(0.132, 20, 16);
  const owlHead = new Mesh(owlHeadGeo, owlBodyMat);
  owlHead.scale.set(1.06, 0.92, 0.95);
  owlHeadPivot.add(owlHead);
  owlHitTargets.push(owlHead);

  // Characteristic Midnight Owl ear tufts
  const tuftGeo = new ConeGeometry(0.046, 0.11, 10);
  const leftTuft = new Mesh(tuftGeo, owlBodyMat);
  leftTuft.position.set(-0.095, 0.105, -0.005);
  leftTuft.rotation.set(0.06, 0, 0.36);
  const rightTuft = new Mesh(tuftGeo, owlBodyMat);
  rightTuft.position.set(0.095, 0.105, -0.005);
  rightTuft.rotation.set(0.06, 0, -0.36);
  owlHeadPivot.add(leftTuft, rightTuft);

  // Big moon-gold owl eyes with dark pupils & crisp white catchlights
  const eyeSocketGeo = new SphereGeometry(0.054, 16, 14);
  const pupilGeo = new SphereGeometry(0.028, 12, 10);
  const glintGeo = new SphereGeometry(0.011, 8, 8);

  const owlLeftEye = new Group();
  owlLeftEye.position.set(-0.055, 0.015, 0.104);
  const leftIris = new Mesh(eyeSocketGeo, owlEyeMat);
  leftIris.scale.set(1, 1, 0.42);
  const leftPupil = new Mesh(pupilGeo, owlPupilMat);
  leftPupil.scale.set(1, 1, 0.5);
  leftPupil.position.set(0, 0, 0.02);
  const leftGlint = new Mesh(glintGeo, whiteGlintMat);
  leftGlint.position.set(-0.014, 0.016, 0.032);
  owlLeftEye.add(leftIris, leftPupil, leftGlint);

  const owlRightEye = new Group();
  owlRightEye.position.set(0.055, 0.015, 0.104);
  const rightIris = new Mesh(eyeSocketGeo, owlEyeMat);
  rightIris.scale.set(1, 1, 0.42);
  const rightPupil = new Mesh(pupilGeo, owlPupilMat);
  rightPupil.scale.set(1, 1, 0.5);
  rightPupil.position.set(0, 0, 0.02);
  const rightGlint = new Mesh(glintGeo, whiteGlintMat);
  rightGlint.position.set(-0.014, 0.016, 0.032);
  owlRightEye.add(rightIris, rightPupil, rightGlint);

  const beakGeo = createOwlBeakGeometry();
  const owlBeak = new Mesh(beakGeo, owlBeakMat);
  owlBeak.position.set(0, -0.026, 0.125);
  owlHeadPivot.add(owlLeftEye, owlRightEye, owlBeak);

  owlGroup.add(owlTorso, owlBelly, owlLeftWingPivot, owlRightWingPivot, talonL, talonR, owlHeadPivot);

  const owlBaseX = -0.82;
  const owlBaseY = PAD_Y + 0.87;
  const owlBaseZ = 0.22;
  const owlBaseRotX = 0.05;
  const owlBaseRotY = 0.22;
  const owlBaseRotZ = 0.22;
  owlGroup.position.set(owlBaseX, owlBaseY, owlBaseZ);
  owlGroup.rotation.set(owlBaseRotX, owlBaseRotY, owlBaseRotZ);
  owlGroup.visible = initiallyActive;
  disposables.push(
    owlTorsoGeo,
    owlBellyGeo,
    owlWingGeo,
    talonGeo,
    owlHeadGeo,
    tuftGeo,
    eyeSocketGeo,
    pupilGeo,
    glintGeo,
    beakGeo,
  );

  // 2. Interactive 3D Constellation Painter (InstancedMesh stars + glowing thread segments on spinPivot)
  const paintedStarGeo = createFourPointStarGeometry(0.088, 0.032, 0.024);
  const starInstanced = new InstancedMesh(paintedStarGeo, paintedStarMat, MAX_CONSTELLATION_STARS);
  starInstanced.count = 0;
  starInstanced.visible = false;
  starInstanced.frustumCulled = false;
  starInstanced.boundingSphere = new Sphere(new Vector3(0, 0, 0), 3.6);

  const linkBeamGeo = createLinkBeamGeometry();
  const linkInstanced = new InstancedMesh(linkBeamGeo, constellationLinkMat, MAX_CONSTELLATION_LINKS);
  linkInstanced.count = 0;
  linkInstanced.visible = false;
  linkInstanced.frustumCulled = false;
  linkInstanced.boundingSphere = new Sphere(new Vector3(0, 0, 0), 3.6);
  disposables.push(paintedStarGeo, linkBeamGeo);

  // Expanding 3D starlight ripple rings on each click / constellation completion (attached to spinPivot)
  const ripplesGroup = new Group();
  const rippleStates = Array.from({ length: 5 }, (_, idx) => {
    const mat = new MeshBasicMaterial({
      color: new Color(idx % 2 === 0 ? 0xffe694 : 0x9ec4ff),
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    disposables.push(mat);
    const mesh = new Mesh(rippleRingGeo, mat);
    mesh.visible = false;
    ripplesGroup.add(mesh);
    return { active: false, age: 0, life: 0.52, maxScale: 2.6, mesh, mat };
  });
  let isCompact = host.isCompact();
  let lastSurroundings = isCompact ? 0 : 1;
  const showInitialExterior = initiallyActive && !isCompact;
  ripplesGroup.visible = showInitialExterior;

  host.spinPivot.add(owlGroup, starInstanced, linkInstanced, ripplesGroup);

  // 3. Ambient floating stars, shooting stars (meteors), and burst stardust in world space (`scene`)
  const ambientStarsGroup = new Group();
  const ambientStarGeo = createFourPointStarGeometry(0.068, 0.024, 0.018);
  disposables.push(ambientStarGeo);
  const ambientStars: AmbientStarUnit[] = [];
  for (let i = 0; i < AMBIENT_STAR_LANES.length; i++) {
    const lane = AMBIENT_STAR_LANES[i]!;
    const isGold = lane[10];
    const g = new Group();
    const gem = new Mesh(ambientStarGeo, isGold ? starGoldMat : starSilverMat);
    const haloMat = new SpriteMaterial({
      map: isGold ? goldGlowTex : blueGlowTex,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    disposables.push(haloMat);
    const halo = new Sprite(haloMat);
    halo.scale.setScalar(0.26);
    g.add(halo, gem);
    ambientStarsGroup.add(g);
    ambientStars.push({ group: g, gem, halo, haloMat, pos: new Vector3(lane[0], lane[1], lane[2]) });
  }
  ambientStarsGroup.visible = showInitialExterior;

  // Shooting stars (faithful to Midnight's `--moment: meteor`)
  const meteorsGroup = new Group();
  const meteorHeadGeo = new SphereGeometry(0.048, 12, 10);
  const meteorTailGeo = new ConeGeometry(0.036, 0.72, 10, 1, true);
  // Orient tail pointing behind -Z with tip at z = -0.72 so `lookAt` aligns +Z along flight direction!
  meteorTailGeo.rotateX(-Math.PI / 2);
  meteorTailGeo.translate(0, 0, -0.36);
  disposables.push(meteorHeadGeo, meteorTailGeo);

  const meteors: MeteorState[] = [];
  for (let i = 0; i < MAX_METEORS; i++) {
    const isGold = i % 2 === 1;
    const g = new Group();
    const headMat = new MeshBasicMaterial({
      color: new Color(0xffffff),
      transparent: true,
      opacity: 1,
      depthWrite: false,
    });
    const tailMat = new MeshBasicMaterial({
      color: new Color(isGold ? 0xffe08a : 0x8fb8ff),
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const haloMat = new SpriteMaterial({
      map: isGold ? goldGlowTex : blueGlowTex,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    disposables.push(headMat, tailMat, haloMat);

    const head = new Mesh(meteorHeadGeo, headMat);
    const tail = new Mesh(meteorTailGeo, tailMat);
    const halo = new Sprite(haloMat);
    halo.scale.setScalar(0.42);
    g.add(tail, halo, head);
    g.visible = false;
    meteorsGroup.add(g);

    meteors.push({
      active: false,
      elapsed: 0,
      duration: 0.56,
      start: new Vector3(),
      end: new Vector3(),
      arcLift: 0.35,
      scale: 1,
      isGold,
      group: g,
      headMat,
      tailMat,
      haloMat,
    });
  }
  meteorsGroup.visible = showInitialExterior;

  // Stardust burst sparks
  const sparksGroup = new Group();
  const sparkGeo = createFourPointStarGeometry(0.042, 0.015, 0.012);
  disposables.push(sparkGeo);
  const sparkMeshes: Mesh[] = [];
  const sparkStates = Array.from({ length: MAX_SPARKS }, (_, idx) => {
    const m = new Mesh(sparkGeo, idx % 2 === 0 ? sparkGoldMat : sparkBlueMat);
    m.visible = false;
    sparkMeshes.push(m);
    sparksGroup.add(m);
    return {
      active: false,
      age: 0,
      life: 0.8,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      seed: idx * 1.37,
      baseScale: 1,
    };
  });
  sparksGroup.visible = showInitialExterior;

  host.scene.add(ambientStarsGroup, meteorsGroup, sparksGroup);

  // 4. Simulation state & zero-allocation scratch objects
  let active = initiallyActive;
  let reducedMotionActive = false;

  const propsSpring: Spring1D = { value: initiallyActive ? 1 : 0, velocity: 0, target: initiallyActive ? 1 : 0 };
  const owlHopSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const owlSpinSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const owlFlapSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const cosmicFlareSpring: Spring1D = { value: 0, velocity: 0, target: 0 };

  let skyClock = 0;
  let swirlMomentum = 0;
  let dragShowerAccum = 0;
  let owlLookTargetX = 0;
  let owlLookTargetY = 0;
  let owlLookTimer = 0;
  let owlBlinkPhase = 0;
  let nextOwlBlinkAt = performance.now() + 3100;

  let skyIdleAfterLeave = 0;
  let nextStarOrder = 0;
  let dissolveWaveMaxOrder = 0;
  let currentChainId = 1;
  let lastChainStarIndex = -1;
  let chainStarCount = 0;
  let nextMeteorIdx = 0;
  let nextSparkIdx = 0;
  let nextRippleIdx = 0;

  const starNodes: StarNode[] = [];
  const starLinks: StarLink[] = [];

  // Scratch objects (reused every frame to keep GC quiet)
  const raycaster = new Raycaster();
  const pointerNdc = new Vector2();
  const Z_AXIS = new Vector3(0, 0, 1);
  const Y_AXIS = new Vector3(0, 1, 0);
  const tempMatrix = new Matrix4();
  const tempPos = new Vector3();
  const tempPos2 = new Vector3();
  const tempDir = new Vector3();
  const tempScale = new Vector3();
  const tempWorld = new Vector3();
  const tempColor = new Color();

  const STAR_PALETTE = [new Color(0xffe694), new Color(0x9ec4ff), new Color(0xf4f8ff), new Color(0xffd26b)];
  const LINK_GOLD = new Color(0xffe296);
  const LINK_BLUE = new Color(0x9bc2ff);
  const EERIE_BLUE = new Color(0x7aa8ff);
  const EERIE_GOLD = new Color(0xffe08a);

  /** Elastic pop curve (0 -> 1.26 overshoot -> 1.0) so stars twinkle into existence briskly. */
  function starElasticPop(age: number): number {
    if (age >= 0.3) return 1;
    const u = Math.max(0, age / 0.3);
    return 1 - Math.exp(-10 * u) * Math.cos(u * Math.PI * 2.0);
  }

  function writeStarMatrix(index: number, node: StarNode, midScale: number, t: number) {
    const pop = reducedMotionActive ? 1 : Math.max(0.05, starElasticPop(node.age));
    const d = node.dissolveProgress;
    const fadeScale = Math.pow(Math.max(0, 1 - d), 1.35);
    const twinkle = 1 + Math.sin(t * 2.8 + node.order * 1.4) * 0.08 + node.pulse * 0.42;
    const s = pop * fadeScale * node.baseScale * twinkle * midScale;

    // On dissolve, stars lift softly off the crystal and float upward like drifting stardust.
    const lift = d * d * 0.32;
    tempPos.set(
      node.pos.x + node.normal.x * lift,
      node.pos.y + node.normal.y * lift + d * d * 0.24,
      node.pos.z + node.normal.z * lift,
    );
    tempScale.set(s, s, s);
    tempMatrix.compose(tempPos, node.quat, tempScale);
    starInstanced.setMatrixAt(index, tempMatrix);

    tempColor.copy(node.color);
    if (node.pulse > 0.01) {
      tempColor.lerp(STAR_PALETTE[2]!, Math.min(1, node.pulse * 0.85));
    }
    starInstanced.setColorAt(index, tempColor);
  }

  function writeLinkMatrix(index: number, link: StarLink, midScale: number) {
    const grow = reducedMotionActive ? 1 : Math.min(1, link.age / 0.22);
    // Ease-out beam extension from star A to star B!
    const easedGrow = 1 - Math.pow(1 - grow, 3);
    const d = link.dissolveProgress;
    const fade = Math.pow(Math.max(0, 1 - d), 1.5);
    const len = Math.max(0.0001, link.length * easedGrow * fade * midScale);
    const thickness = (0.72 + link.pulse * 0.78) * fade * midScale;

    // Position the growing segment starting from aPos toward bPos
    tempPos.copy(link.aPos).lerp(link.bPos, easedGrow * 0.5);
    if (d > 0) {
      tempPos.y += d * d * 0.14;
    }
    tempScale.set(thickness, len, thickness);
    tempMatrix.compose(tempPos, link.quat, tempScale);
    linkInstanced.setMatrixAt(index, tempMatrix);

    tempColor.copy(link.color);
    if (link.pulse > 0.01) {
      tempColor.lerp(STAR_PALETTE[2]!, Math.min(1, link.pulse * 0.9));
    }
    linkInstanced.setColorAt(index, tempColor);
  }

  function spawnStarRipple(localPos: Vector3, localNormal: Vector3, isGold: boolean, maxScale = 2.4) {
    if (reducedMotionActive) return;
    const r = rippleStates[nextRippleIdx % rippleStates.length]!;
    nextRippleIdx++;
    r.active = true;
    r.age = 0;
    r.life = 0.48 + (maxScale > 3 ? 0.16 : 0);
    r.maxScale = maxScale;
    r.mat.color.setHex(isGold ? 0xffe694 : 0x9ec4ff);
    r.mat.opacity = 0.92;
    r.mesh.position.copy(localPos).addScaledVector(localNormal, 0.022);
    r.mesh.quaternion.setFromUnitVectors(Z_AXIS, localNormal);
    r.mesh.scale.setScalar(0.35);
    r.mesh.visible = true;
  }

  function spawnStardustBurst(originWorld: Vector3, count = 10, outwardBoost = 1.0) {
    for (let k = 0; k < count; k++) {
      const idx = nextSparkIdx % sparkStates.length;
      nextSparkIdx++;
      const s = sparkStates[idx]!;
      const m = sparkMeshes[idx]!;
      const angle = (k / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const speed = (0.85 + Math.random() * 1.25) * outwardBoost;
      s.active = true;
      s.age = 0;
      s.life = 0.65 + Math.random() * 0.45;
      s.x = originWorld.x + Math.cos(angle) * 0.04;
      s.y = originWorld.y + Math.sin(angle) * 0.04;
      s.z = originWorld.z + 0.04;
      s.vx = Math.cos(angle) * speed;
      s.vy = Math.sin(angle) * speed + 0.45;
      s.vz = 0.35 + (Math.random() - 0.5) * 0.65;
      s.seed = Math.random() * Math.PI * 2;
      s.baseScale = 0.6 + Math.random() * 0.72;
      m.visible = true;
      m.position.set(s.x, s.y, s.z);
      m.scale.setScalar(s.baseScale);
    }
  }

  function launchMeteor(fromRight = Math.random() > 0.4, goldOverride?: boolean, zLayer?: number) {
    if (reducedMotionActive) return;
    const idx = nextMeteorIdx % meteors.length;
    nextMeteorIdx++;
    const m = meteors[idx]!;
    m.active = true;
    m.elapsed = 0;
    m.duration = 0.46 + Math.random() * 0.2;
    m.scale = 0.82 + Math.random() * 0.42;
    m.arcLift = 0.22 + Math.random() * 0.28;
    const isGold = goldOverride ?? idx % 2 === 1;
    m.isGold = isGold;
    m.tailMat.color.setHex(isGold ? 0xffe08a : 0x8fb8ff);
    m.haloMat.map = isGold ? goldGlowTex : blueGlowTex;

    const z = zLayer ?? (Math.random() > 0.45 ? 0.55 + Math.random() * 0.35 : -0.45 - Math.random() * 0.35);
    const yStart = 0.75 + Math.random() * 0.75;
    const yEnd = -0.75 + Math.random() * 0.9;
    if (fromRight) {
      m.start.set(1.85 + Math.random() * 0.35, yStart, z);
      m.end.set(-1.85 - Math.random() * 0.35, yEnd, z * 0.7);
    } else {
      m.start.set(-1.85 - Math.random() * 0.35, yStart, z);
      m.end.set(1.85 + Math.random() * 0.35, yEnd, z * 0.7);
    }
    m.group.visible = true;
    m.group.position.copy(m.start);
  }

  function addLink(aPos: Vector3, bPos: Vector3, isGold: boolean, pulse = 0.85) {
    if (starLinks.length >= MAX_CONSTELLATION_LINKS) return;
    tempDir.subVectors(bPos, aPos);
    const len = tempDir.length();
    if (len < 0.04) return;
    tempDir.divideScalar(len);

    const quat = new Quaternion().setFromUnitVectors(Y_AXIS, tempDir);
    const mid = aPos.clone().add(bPos).multiplyScalar(0.5);
    const link: StarLink = {
      aPos: aPos.clone(),
      bPos: bPos.clone(),
      mid,
      quat,
      length: len,
      age: 0,
      dissolveProgress: 0,
      order: nextStarOrder,
      pulse,
      color: (isGold ? LINK_GOLD : LINK_BLUE).clone(),
    };
    const idx = starLinks.length;
    starLinks.push(link);
    writeLinkMatrix(idx, link, Math.max(0.01, propsSpring.value));
    linkInstanced.count = starLinks.length;
    linkInstanced.visible = propsSpring.value > 0.015;
    linkInstanced.instanceMatrix.needsUpdate = true;
    if (linkInstanced.instanceColor) linkInstanced.instanceColor.needsUpdate = true;
  }

  function triggerConstellationCelebration(chainId: number, focusWorld: Vector3) {
    // Ripple bright starlight across every node & thread in the completed constellation!
    for (let i = 0; i < starNodes.length; i++) {
      const n = starNodes[i]!;
      if (n.chainId === chainId) n.pulse = 1.0;
    }
    for (let i = 0; i < starLinks.length; i++) {
      starLinks[i]!.pulse = Math.max(starLinks[i]!.pulse, 0.9);
    }

    spawnStardustBurst(focusWorld, 14, 1.35);
    launchMeteor(true, true, 0.7);
    launchMeteor(false, false, -0.45);
    sound.playConstellationComplete();

    cosmicFlareSpring.value = 1.0;
    cosmicFlareSpring.velocity = 2.8;
    owlHopSpring.velocity = 7.2;
    owlFlapSpring.velocity = 14.5;
    swirlMomentum += 3.2;

    host.hopSpring.velocity = 4.2;
    host.squashSpring.value = 0.85;
    host.squashSpring.velocity = 7.2;
    host.setExpression("happy", 1800);
  }

  function placeConstellationStar(localPos: Vector3, localNormal: Vector3, clickCount: number) {
    skyIdleAfterLeave = 0;
    dissolveWaveMaxOrder = 0;

    // Slight seat above surface so star facets gleam cleanly above the curved glass
    const seatPos = localPos.clone().addScaledVector(localNormal, 0.024);

    // Check if the user clicked near an existing star in the current chain to close a constellation loop!
    let closedLoopTarget: StarNode | null = null;
    if (chainStarCount >= 3 && lastChainStarIndex >= 0) {
      let bestDist = LOOP_CLOSE_DIST;
      for (let i = 0; i < starNodes.length; i++) {
        const candidate = starNodes[i]!;
        if (candidate.chainId !== currentChainId || i === lastChainStarIndex) continue;
        const dist = candidate.pos.distanceTo(seatPos);
        if (dist < bestDist) {
          bestDist = dist;
          closedLoopTarget = candidate;
        }
      }
    }

    if (closedLoopTarget && lastChainStarIndex >= 0) {
      const prev = starNodes[lastChainStarIndex]!;
      addLink(prev.pos, closedLoopTarget.pos, true, 1.0);
      spawnStarRipple(closedLoopTarget.pos, closedLoopTarget.normal, true, 4.2);
      spawnStarRipple(closedLoopTarget.pos, closedLoopTarget.normal, false, 3.1);
      tempWorld.copy(closedLoopTarget.pos);
      host.spinPivot.localToWorld(tempWorld);
      triggerConstellationCelebration(currentChainId, tempWorld);
      // Start a brand new constellation chain on the next click!
      currentChainId++;
      lastChainStarIndex = -1;
      chainStarCount = 0;
      return;
    }

    if (starNodes.length >= MAX_CONSTELLATION_STARS) {
      // Gently clear the oldest constellation so you can keep drawing forever!
      starNodes.shift();
      if (lastChainStarIndex > 0) lastChainStarIndex--;
      else lastChainStarIndex = -1;
    }

    const alignQ = new Quaternion().setFromUnitVectors(Z_AXIS, localNormal);
    const rollQ = new Quaternion().setFromAxisAngle(Z_AXIS, Math.random() * Math.PI * 0.5);
    const quat = alignQ.multiply(rollQ);
    const color = STAR_PALETTE[nextStarOrder % STAR_PALETTE.length]!.clone();

    const node: StarNode = {
      pos: seatPos,
      normal: localNormal.clone(),
      quat,
      age: 0,
      dissolveProgress: 0,
      order: nextStarOrder++,
      baseScale: 0.82 + Math.random() * 0.36,
      pulse: 0.95,
      color,
      chainId: currentChainId,
    };

    const newIdx = starNodes.length;
    starNodes.push(node);

    // Connect glowing thread from the previous star in this constellation chain
    if (lastChainStarIndex >= 0 && lastChainStarIndex < starNodes.length - 1) {
      const prev = starNodes[lastChainStarIndex]!;
      addLink(prev.pos, node.pos, nextStarOrder % 2 === 0, 0.85);
    }

    // Also link to 1 nearby earlier star (if close) for rich astronomical geometry
    let bonusDist = NEARBY_LINK_DIST;
    let bonusNeighbor: StarNode | null = null;
    for (let i = 0; i < newIdx - 1; i++) {
      const other = starNodes[i]!;
      if (other.chainId !== currentChainId) continue;
      const dist = other.pos.distanceTo(node.pos);
      if (dist > 0.14 && dist < bonusDist) {
        bonusDist = dist;
        bonusNeighbor = other;
      }
    }
    if (bonusNeighbor) {
      addLink(bonusNeighbor.pos, node.pos, false, 0.55);
    }

    lastChainStarIndex = newIdx;
    chainStarCount++;

    writeStarMatrix(newIdx, node, Math.max(0.01, propsSpring.value), skyClock);
    starInstanced.count = starNodes.length;
    starInstanced.visible = propsSpring.value > 0.015;
    starInstanced.instanceMatrix.needsUpdate = true;
    if (starInstanced.instanceColor) starInstanced.instanceColor.needsUpdate = true;

    // Make the perched owl glance curiously toward the freshly painted star!
    owlLookTargetX = Math.max(-1, Math.min(1, (localPos.x - owlBaseX) * 0.75));
    owlLookTargetY = Math.max(-1, Math.min(1, (localPos.y - owlBaseY) * 0.75));
    owlLookTimer = 1.45;

    // Spark burst & starlight ripple ring right at the painted star
    spawnStarRipple(seatPos, localNormal, nextStarOrder % 2 === 0, 2.3);
    tempWorld.copy(seatPos).addScaledVector(localNormal, 0.04);
    host.spinPivot.localToWorld(tempWorld);
    spawnStardustBurst(tempWorld, 9, 1.0);
    sound.playStarPlace(chainStarCount, bonusNeighbor !== null);

    // Every 4th star in an open chain triggers a celebratory shooting star!
    if (chainStarCount % 4 === 0) {
      launchMeteor(chainStarCount % 8 === 0);
      sound.playMeteor();
      owlFlapSpring.velocity = 9.5;
    }

    // Playful tactile crystal reaction
    host.hopSpring.velocity = 3.1;
    host.squashSpring.value = 0.88;
    host.squashSpring.velocity = 6.0;
    cosmicFlareSpring.value = Math.min(1, cosmicFlareSpring.value + 0.55);
    cosmicFlareSpring.velocity = 2.0;
    swirlMomentum += 1.1;

    if (clickCount >= 5) {
      host.setExpression("dizzy", 1800);
      host.spinVel.y = (Math.random() > 0.5 ? 1 : -1) * 12.0;
      host.spinVel.z = (Math.random() - 0.5) * 2.2;
      host.resetClickCount();
    } else if (clickCount % 2 === 1) {
      host.setExpression("happy", 1450);
      host.spinVel.y = -localPos.x * 5.8 + (Math.random() - 0.5) * 1.2;
      host.spinVel.x = -(localPos.y - PAD_Y) * 4.2 - 0.9;
    } else {
      host.setExpression("wink", 1350);
      host.spinVel.y = -localPos.x * 5.8 + (Math.random() - 0.5) * 1.2;
      host.spinVel.x = -(localPos.y - PAD_Y) * 4.2 + 0.8;
    }
  }

  function handleOwlClick() {
    skyIdleAfterLeave = 0;
    dissolveWaveMaxOrder = 0;
    owlHopSpring.velocity = 9.2;
    owlSpinSpring.target += Math.PI * 2;
    owlFlapSpring.velocity = 18.0;
    cosmicFlareSpring.value = 0.95;

    tempWorld.copy(owlGroup.position);
    host.spinPivot.localToWorld(tempWorld);
    spawnStarRipple(owlGroup.position, Z_AXIS, true, 3.0);
    spawnStardustBurst(tempWorld, 12, 1.25);
    launchMeteor(false, true, 0.65);
    sound.playOwlHoot();

    host.hopSpring.velocity = 3.5;
    host.squashSpring.value = 0.87;
    host.squashSpring.velocity = 6.4;
    host.spinVel.y = 6.4;
    host.setExpression("wink", 1600);
  }

  function updateAmbientStars(
    scale: number,
    phase: number,
    flare: number,
    lookX: number,
    lookY: number,
    isHovered: boolean,
    dt: number,
  ) {
    const follow = dt > 0 ? 1 - Math.exp(-3.2 * dt) : 1;
    for (let i = 0; i < ambientStars.length; i++) {
      const unit = ambientStars[i]!;
      const lane = AMBIENT_STAR_LANES[i]!;
      const [cx, cy, cz, rx, ry, sx, sy, seed, twinkleSpeed, baseScale] = lane;

      const swirl = swirlMomentum * 0.14;
      let tx = cx + Math.sin(phase * sx + seed + swirl) * rx;
      let ty = cy + Math.cos(phase * sy + seed * 1.2) * ry + flare * 0.14;
      const tz = cz + Math.sin(phase * 0.55 + seed) * 0.12;

      if (isHovered) {
        tx += (lookX * 1.1 - tx) * 0.16;
        ty += (-lookY * 0.9 - ty) * 0.16;
      }

      if (dt > 0) {
        unit.pos.x += (tx - unit.pos.x) * follow;
        unit.pos.y += (ty - unit.pos.y) * follow;
        unit.pos.z += (tz - unit.pos.z) * follow;
      } else {
        unit.pos.set(tx, ty, tz);
      }

      // Gentle smooth twinkle (< 0.5 Hz, well under WCAG flash limits)
      const wave = 0.5 + 0.5 * Math.sin(phase * twinkleSpeed + seed);
      const glow = Math.min(1, 0.35 + 0.65 * wave + flare * 0.45);
      unit.group.position.copy(unit.pos);
      unit.group.scale.setScalar(scale * baseScale * (0.78 + 0.28 * glow));
      unit.gem.rotation.z = phase * (i % 2 === 0 ? 0.4 : -0.4) + seed;
      unit.haloMat.opacity = Math.min(0.92, 0.24 + 0.62 * glow);
      unit.halo.scale.setScalar(0.2 + 0.18 * glow);
    }
  }
  if (showInitialExterior) updateAmbientStars(1, 0, 0, 0, 0, false, 0);

  function resetMidnightExteriorState() {
    skyIdleAfterLeave = 0;
    nextStarOrder = 0;
    dissolveWaveMaxOrder = 0;
    lastChainStarIndex = -1;
    chainStarCount = 0;
    starNodes.length = 0;
    starLinks.length = 0;
    starInstanced.count = 0;
    starInstanced.visible = false;
    linkInstanced.count = 0;
    linkInstanced.visible = false;
    for (const m of meteors) {
      m.active = false;
      m.group.visible = false;
    }
    for (let i = 0; i < sparkStates.length; i++) {
      sparkStates[i]!.active = false;
      sparkMeshes[i]!.visible = false;
    }
    for (let i = 0; i < rippleStates.length; i++) {
      rippleStates[i]!.active = false;
      rippleStates[i]!.mesh.visible = false;
    }
  }

  return {
    id: SPEC.id,
    setActive(nextActive, immediate) {
      active = nextActive;
      sound.setActive(nextActive);
      propsSpring.target = nextActive ? 1 : 0;
      if (!nextActive) cosmicFlareSpring.target = 0;
      if (immediate) {
        propsSpring.value = propsSpring.target;
        propsSpring.velocity = 0;
        const show = propsSpring.value > 0.02;
        const showExt = show && !isCompact && lastSurroundings > 0.001;
        owlGroup.visible = show;
        ambientStarsGroup.visible = showExt;
        meteorsGroup.visible = showExt;
        sparksGroup.visible = showExt;
        ripplesGroup.visible = showExt;
        if (!showExt) resetMidnightExteriorState();
        starInstanced.visible = showExt && starNodes.length > 0;
        linkInstanced.visible = showExt && starLinks.length > 0;
        owlGroup.scale.setScalar(propsSpring.value);
        if (showExt) updateAmbientStars(propsSpring.value * lastSurroundings, skyClock, 0, 0, 0, false, 0);
      }
    },
    onCompactChange(compact) {
      isCompact = compact;
      if (compact) {
        cosmicFlareSpring.target = 0;
        dragShowerAccum = 0;
      }
    },
    onActivateSpin() {
      owlHopSpring.velocity = 7.5;
      owlFlapSpring.velocity = 12.0;
      if (!isCompact) {
        cosmicFlareSpring.value = 0.9;
        swirlMomentum += 3.2;
        launchMeteor(true, true, 0.65);
      }
    },
    hitTestInteractive(clientX, clientY) {
      if (isCompact || !owlGroup.visible) return false;
      const cRect = host.canvas.getBoundingClientRect();
      if (cRect.width <= 0 || cRect.height <= 0) return false;
      pointerNdc.x = ((clientX - cRect.left) / cRect.width) * 2 - 1;
      pointerNdc.y = -((clientY - cRect.top) / cRect.height) * 2 + 1;
      host.scene.updateMatrixWorld(true);
      raycaster.setFromCamera(pointerNdc, host.camera);
      return raycaster.intersectObjects(owlHitTargets, false).length > 0;
    },
    onClick(clickCount, _now, clientX, clientY) {
      if (isCompact) return false;
      if (clientX !== undefined && clientY !== undefined) {
        const cRect = host.canvas.getBoundingClientRect();
        if (cRect.width > 0 && cRect.height > 0) {
          pointerNdc.x = ((clientX - cRect.left) / cRect.width) * 2 - 1;
          pointerNdc.y = -((clientY - cRect.top) / cRect.height) * 2 + 1;
          host.scene.updateMatrixWorld(true);
          raycaster.setFromCamera(pointerNdc, host.camera);

          // 1. Check secret interactive prop first: Perched Midnight Owl!
          const owlHits = raycaster.intersectObjects(owlHitTargets, false);
          if (owlHits.length > 0) {
            handleOwlClick();
            return true;
          }

          // 2. Otherwise paint a 3D constellation star directly on the crystal body!
          const padHits = raycaster.intersectObject(host.padMesh, false);
          const hit = padHits[0];
          if (hit) {
            const localPos = host.spinPivot.worldToLocal(hit.point.clone());
            const localNormal = hit.face
              ? hit.face.normal.clone().normalize()
              : superellipsoidNormal(localPos.x, localPos.y - PAD_Y, localPos.z);
            placeConstellationStar(localPos, localNormal, clickCount);
            return true;
          }
        }
      }

      // Keyboard (Enter/Space) or off-body click: paint a star at a balanced sky spot on the front crystal
      const rx = (Math.random() - 0.5) * 1.48;
      const ry = (Math.random() - 0.5) * 1.18;
      const rz = superellipsoidZ(rx, ry);
      placeConstellationStar(new Vector3(rx, PAD_Y + ry, rz), superellipsoidNormal(rx, ry, rz), clickCount);
      return true;
    },
    onPointerEnter() {
      owlFlapSpring.velocity += 5.5;
      cosmicFlareSpring.target = 0.25;
      skyIdleAfterLeave = 0;
      dissolveWaveMaxOrder = 0;
    },
    onPointerLeave() {
      cosmicFlareSpring.target = 0;
      skyIdleAfterLeave = 0;
      dissolveWaveMaxOrder = 0;
    },
    onDrag(mx, my) {
      const speed = Math.hypot(mx, my);
      swirlMomentum = Math.min(10, swirlMomentum + speed * 0.045);
      if (speed > 3.5) {
        owlFlapSpring.velocity = Math.min(18, owlFlapSpring.velocity + speed * 0.25);
        if (!isCompact) {
          cosmicFlareSpring.velocity = Math.min(4.0, cosmicFlareSpring.velocity + speed * 0.06);
        }
        sound.playDragSwirl(speed, performance.now());
      }
      if (isCompact) return;
      dragShowerAccum += speed;
      if (dragShowerAccum > 135) {
        dragShowerAccum = 0;
        launchMeteor(mx < 0);
        sound.playMeteor(performance.now());
      }
    },
    onVisibilityChange(visible) {
      sound.setViewportVisible(visible);
    },
    onFrame(frame) {
      const { now, t, dt, rawDt, lookX, lookY, isHovered, isDragging, reducedMotion, compact, surroundings } = frame;
      reducedMotionActive = reducedMotion;
      isCompact = compact;
      lastSurroundings = surroundings;

      const midScale = Math.max(0, stepSpring(propsSpring, 190, 14, dt));
      const owlHop = stepSpring(owlHopSpring, 155, 10.2, dt);
      const owlSpin = stepSpring(owlSpinSpring, 110, 10.0, dt);
      const owlFlap = stepSpring(owlFlapSpring, 130, 7.2, dt);
      const flare = isCompact ? 0 : Math.max(0, stepSpring(cosmicFlareSpring, 68, 5.4, dt));
      swirlMomentum *= Math.exp(-2.1 * dt);

      const show = midScale > 0.015;
      const showExt = show && surroundings > 0.001;
      const extScale = midScale * surroundings;
      owlGroup.visible = show;
      ambientStarsGroup.visible = showExt;
      meteorsGroup.visible = showExt;
      sparksGroup.visible = showExt;
      ripplesGroup.visible = showExt;

      if (show) {
        // 1. Animate Perched Midnight Owl (head tracks cursor or new star, blinks, flaps wings!)
        owlGroup.scale.setScalar(midScale);
        owlGroup.position.set(owlBaseX, owlBaseY + Math.max(-0.02, owlHop * 0.045), owlBaseZ);
        owlGroup.rotation.set(
          owlBaseRotX,
          owlBaseRotY + owlSpin,
          owlBaseRotZ + Math.sin(t * 1.4) * 0.035,
        );

        if (owlLookTimer > 0) {
          owlLookTimer = Math.max(0, owlLookTimer - dt);
        }
        const targetHeadY = owlLookTimer > 0 ? owlLookTargetX * 0.55 : lookX * 0.48;
        const targetHeadX = owlLookTimer > 0 ? -owlLookTargetY * 0.35 : lookY * 0.3;
        const headFollow = 1 - Math.exp(-8.5 * dt);
        owlHeadPivot.rotation.y += (targetHeadY - owlHeadPivot.rotation.y) * headFollow;
        owlHeadPivot.rotation.x += (targetHeadX - owlHeadPivot.rotation.x) * headFollow;

        // Natural owl blink every few seconds
        if (now >= nextOwlBlinkAt && owlBlinkPhase === 0) {
          owlBlinkPhase = 0.001;
        }
        let owlBlinkScaleY = 1;
        if (owlBlinkPhase > 0) {
          owlBlinkPhase += dt * 7.5;
          if (owlBlinkPhase >= 1) {
            owlBlinkPhase = 0;
            nextOwlBlinkAt = now + 2800 + Math.random() * 3600;
          } else {
            owlBlinkScaleY = 1 - Math.sin(owlBlinkPhase * Math.PI) * 0.88;
          }
        }
        owlLeftEye.scale.y = owlBlinkScaleY;
        owlRightEye.scale.y = owlBlinkScaleY;

        const wingSpread = Math.max(0, Math.min(1.15, Math.abs(owlFlap) * 0.34));
        const wingWave = Math.sin(t * 20) * Math.min(0.45, wingSpread * 0.65);
        owlLeftWingPivot.rotation.z = -(0.08 + wingSpread + wingWave);
        owlRightWingPivot.rotation.z = 0.08 + wingSpread + wingWave;

        // 3. Breathing cosmic nebula core glow (grows brighter as you paint constellations!)
        if (active) {
          const breathe = 0.5 + 0.5 * Math.sin(t * 1.7);
          const starBoost = showExt ? Math.min(0.75, starNodes.length * 0.045) : 0;
          host.coreMaterial.emissiveIntensity =
            SPEC.coreEmissiveIntensity * (1 + 0.1 * breathe + flare * 0.32 + starBoost * 0.45);
          host.eerieLight.intensity = 1.15 + 0.32 * breathe + flare * 1.65 + starBoost * 0.9;
          host.eerieLight.color
            .copy(EERIE_BLUE)
            .lerp(EERIE_GOLD, Math.min(1, flare * 0.55 + starBoost * 0.25));
        }
      }

      if (showExt) {
        // 2. Ambient twinkling sky stars
        skyClock += dt * (1 + flare * 1.1);
        updateAmbientStars(extScale, skyClock, flare, lookX, lookY, isHovered, dt);

        // 6. Step painted constellations & threads (persist while playing; drift off as stardust 5s after leave)
        const hasConstellations = starNodes.length > 0 || starLinks.length > 0;
        if (hasConstellations) {
          if (!isHovered && !isDragging) {
            skyIdleAfterLeave += rawDt;
          } else {
            skyIdleAfterLeave = 0;
            dissolveWaveMaxOrder = 0;
          }
          const isDissolving = !isHovered && !isDragging && skyIdleAfterLeave >= SKY_DISSOLVE_DELAY_S;
          if (isDissolving && dissolveWaveMaxOrder === 0) {
            dissolveWaveMaxOrder = Math.max(1, nextStarOrder);
          }
          const dissolveElapsed = isDissolving ? skyIdleAfterLeave - SKY_DISSOLVE_DELAY_S : 0;

          // Update stars
          let starsDirty = false;
          for (let i = starNodes.length - 1; i >= 0; i--) {
            const node = starNodes[i]!;
            node.age += dt;
            if (node.pulse > 0) {
              node.pulse = Math.max(0, node.pulse - dt * 1.7);
            }
            if (isDissolving) {
              const frac = Math.min(1, node.order / dissolveWaveMaxOrder);
              const delay = frac * 0.48;
              if (dissolveElapsed >= delay) {
                node.dissolveProgress = Math.min(1, node.dissolveProgress + rawDt / SKY_DISSOLVE_DURATION_S);
              }
              if (node.dissolveProgress >= SKY_DISSOLVE_CUTOFF) {
                const lastIdx = starNodes.length - 1;
                if (i !== lastIdx) {
                  starNodes[i] = starNodes[lastIdx]!;
                }
                starNodes.pop();
                if (lastChainStarIndex === i) lastChainStarIndex = -1;
                else if (lastChainStarIndex === lastIdx) lastChainStarIndex = i;
                starsDirty = true;
                continue;
              }
            } else if (node.dissolveProgress > 0) {
              node.dissolveProgress = Math.max(0, node.dissolveProgress - dt * 4.2);
            }
            writeStarMatrix(i, node, extScale, skyClock);
            starsDirty = true;
          }
          starInstanced.count = starNodes.length;
          starInstanced.visible = showExt && starNodes.length > 0;
          if (starsDirty && starNodes.length > 0) {
            starInstanced.instanceMatrix.needsUpdate = true;
            if (starInstanced.instanceColor) starInstanced.instanceColor.needsUpdate = true;
          }

          // Update constellation links (fade slightly ahead of the stars so threads vanish gracefully)
          let linksDirty = false;
          for (let i = starLinks.length - 1; i >= 0; i--) {
            const link = starLinks[i]!;
            const wasGrowing = link.age < 0.26;
            const hadPulse = link.pulse > 0.005;
            link.age += dt;
            if (link.pulse > 0) {
              link.pulse = Math.max(0, link.pulse - dt * 1.6);
            }
            let changed = wasGrowing || hadPulse || extScale < 0.995;

            if (isDissolving) {
              const frac = Math.min(1, link.order / dissolveWaveMaxOrder);
              const delay = frac * 0.3;
              if (dissolveElapsed >= delay) {
                link.dissolveProgress = Math.min(1, link.dissolveProgress + rawDt / (SKY_DISSOLVE_DURATION_S * 0.72));
                changed = true;
              }
              if (link.dissolveProgress >= SKY_DISSOLVE_CUTOFF) {
                const lastIdx = starLinks.length - 1;
                if (i !== lastIdx) {
                  starLinks[i] = starLinks[lastIdx]!;
                  writeLinkMatrix(i, starLinks[i]!, extScale);
                }
                starLinks.pop();
                linksDirty = true;
                continue;
              }
            } else if (link.dissolveProgress > 0) {
              link.dissolveProgress = Math.max(0, link.dissolveProgress - dt * 4.5);
              changed = true;
            }

            if (changed) {
              writeLinkMatrix(i, link, extScale);
              linksDirty = true;
            }
          }
          linkInstanced.count = starLinks.length;
          linkInstanced.visible = showExt && starLinks.length > 0;
          if (linksDirty && starLinks.length > 0) {
            linkInstanced.instanceMatrix.needsUpdate = true;
            if (linkInstanced.instanceColor) linkInstanced.instanceColor.needsUpdate = true;
          }

          if (starNodes.length === 0 && starLinks.length === 0) {
            skyIdleAfterLeave = 0;
            nextStarOrder = 0;
            dissolveWaveMaxOrder = 0;
            lastChainStarIndex = -1;
            chainStarCount = 0;
          }
        } else {
          skyIdleAfterLeave = 0;
          dissolveWaveMaxOrder = 0;
          starInstanced.visible = false;
          linkInstanced.visible = false;
        }

        // 7. Step shooting stars (meteors) along smooth parabolic sky arcs
        for (let i = 0; i < meteors.length; i++) {
          const m = meteors[i]!;
          if (!m.active) continue;
          m.elapsed += dt;
          if (m.elapsed >= m.duration) {
            m.active = false;
            m.group.visible = false;
            continue;
          }
          const u = m.elapsed / m.duration;
          const uNext = Math.min(1, u + 0.02);
          tempPos.lerpVectors(m.start, m.end, u);
          tempPos.y += Math.sin(u * Math.PI) * m.arcLift;
          tempPos2.lerpVectors(m.start, m.end, uNext);
          tempPos2.y += Math.sin(uNext * Math.PI) * m.arcLift;

          m.group.position.copy(tempPos);
          m.group.lookAt(tempPos2);

          const env = Math.sin(u * Math.PI);
          const s = m.scale * extScale * (0.45 + 0.65 * env);
          m.group.scale.set(s, s, s * (0.85 + 0.7 * env));
          m.headMat.opacity = Math.min(1, env * 1.4);
          m.tailMat.opacity = Math.min(0.88, env * 1.15);
          m.haloMat.opacity = Math.min(0.92, env * 1.2);
        }

        // 8. Step stardust burst sparks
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
          s.vy *= Math.exp(-1.1 * dt);
          s.x += (s.vx + Math.sin(t * 4.2 + s.seed) * 0.16) * dt;
          s.y += s.vy * dt;
          s.z += s.vz * dt;
          m.position.set(s.x, s.y, s.z);
          m.rotation.z = t * 3.5 + s.seed;
          m.scale.setScalar(s.baseScale * Math.sin(u * Math.PI) * extScale);
        }

        // 9. Step expanding starlight ripple rings
        for (let i = 0; i < rippleStates.length; i++) {
          const r = rippleStates[i]!;
          if (!r.active) continue;
          r.age += dt;
          if (r.age >= r.life) {
            r.active = false;
            r.mesh.visible = false;
            continue;
          }
          const u = r.age / r.life;
          const easeOut = 1 - Math.pow(1 - u, 3);
          r.mesh.scale.setScalar((0.35 + (r.maxScale - 0.35) * easeOut) * extScale);
          r.mat.opacity = Math.max(0, (1 - u) * (1 - u) * 0.88);
        }
      } else {
        resetMidnightExteriorState();
      }
    },
    snapToRest(_now, _activeExpression, surroundingsArg) {
      const surr = surroundingsArg ?? (isCompact ? 0 : 1);
      lastSurroundings = surr;
      const show = propsSpring.target > 0.02;
      const showExt = show && surr > 0.001;
      propsSpring.value = propsSpring.target;
      propsSpring.velocity = 0;
      owlGroup.visible = show;
      ambientStarsGroup.visible = showExt;
      meteorsGroup.visible = false;
      sparksGroup.visible = false;
      ripplesGroup.visible = false;
      if (!showExt) {
        resetMidnightExteriorState();
      }
      starInstanced.visible = showExt && starNodes.length > 0;
      linkInstanced.visible = showExt && starLinks.length > 0;
      if (show) {
        owlGroup.scale.setScalar(propsSpring.value);
      }
      if (showExt) {
        const extScale = propsSpring.value * surr;
        updateAmbientStars(extScale, skyClock, 0, 0, 0, false, 0);
        for (let i = 0; i < starNodes.length; i++) {
          writeStarMatrix(i, starNodes[i]!, extScale, skyClock);
        }
        if (starNodes.length > 0) {
          starInstanced.instanceMatrix.needsUpdate = true;
          if (starInstanced.instanceColor) starInstanced.instanceColor.needsUpdate = true;
        }
        for (let i = 0; i < starLinks.length; i++) {
          writeLinkMatrix(i, starLinks[i]!, extScale);
        }
        if (starLinks.length > 0) {
          linkInstanced.instanceMatrix.needsUpdate = true;
          if (linkInstanced.instanceColor) linkInstanced.instanceColor.needsUpdate = true;
        }
      }
    },
    dispose() {
      sound.dispose();
      starInstanced.dispose();
      linkInstanced.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}

export const midnightTheme: MascotThemeDefinition = {
  spec: SPEC,
  createPlugin: createMidnightPlugin,
};
