import {
  CanvasTexture,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Raycaster,
  Shape,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector2,
  Vector3,
} from "three";
import { PAD_Y, stepSpring, superellipsoidZ } from "../math";
import type {
  EnvPanelSpec,
  MascotHost,
  MascotThemeDefinition,
  MascotThemePlugin,
  MascotThemeSpec,
  Spring1D,
} from "../types";

// Forest (`forest.css`): a calm night in the woods — deep pine-emerald crystal, pale fern rings,
// mossy mushrooms & acorn, and an interactive Firefly Lantern catch-and-release swarm.
const FOREST_PANELS: EnvPanelSpec[] = [
  { pos: [-5.2, 6.4, 5.8], scale: [8.4, 2.8, 0.2], color: 0xeaffea, intensity: 4.8 },
  { pos: [7.6, 2.0, 4.0], scale: [2.6, 8.0, 0.2], color: 0xa6e0b3, intensity: 4.4 },
  { pos: [-8.5, -2.0, 3.2], scale: [3.6, 7.0, 0.2], color: 0x3b8c60, intensity: 3.9 },
  { pos: [4.2, 8.4, -1.5], scale: [6.8, 2.8, 0.2], color: 0xe6f7b0, intensity: 4.2 },
  { pos: [0.2, -8.2, 4.5], scale: [9.0, 2.8, 0.2], color: 0x4ca66b, intensity: 2.6 },
  { pos: [-1.5, 3.8, -8.6], scale: [8.8, 3.6, 0.2], color: 0xd8f5e3, intensity: 4.5 },
  { pos: [7.2, -5.0, -3.2], scale: [4.4, 3.0, 0.2], color: 0x7bc98d, intensity: 3.1 },
];

const SPEC: MascotThemeSpec = {
  id: "forest",
  glassColor: 0x266b4c,
  attenuationColor: 0x092418,
  attenuationDistance: 0.86,
  ringColor: 0xa8deb0,
  ringAttenuationColor: 0x366e43,
  coreColor: 0x1a4d36,
  coreEmissive: 0x15402b,
  coreEmissiveIntensity: 0.64,
  envDomeColor: 0x06120c,
  envMapIntensity: 2.25,
  ringEnvMapIntensity: 2.15,
  ambientColor: 0xdbf5e1,
  ambientIntensity: 0.44,
  keyIntensity: 2.25,
  rimColor: 0xb0e8b8,
  rimIntensity: 3.0,
  bounceColor: 0xd9d466,
  bounceIntensity: 2.6,
  sparkleColor: 0xf0ff9e,
  sparkleIntensity: 2.5,
  iridescenceThickness: [160, 500],
  envPanels: FOREST_PANELS,
  floatSpeed: 1.55,
  floatAmp: 0.064,
  useSereneHappy: true,
  customCoreGlow: true,
};

// 12 bioluminescent fireflies drifting around the woods before being caught inside the crystal lantern:
// [cx, cy, cz, rx, ry, speedX, speedY, phase, blinkSpeed, blinkOffset, baseScale]
const FIREFLY_LANES: ReadonlyArray<
  readonly [number, number, number, number, number, number, number, number, number, number, number]
> = [
  [-1.28, 0.58, 0.34, 0.2, 0.24, 0.72, 0.94, 0.2, 2.3, 0.0, 1.06],
  [1.32, 0.44, 0.3, 0.22, 0.24, 0.66, 0.88, 1.4, 2.6, 1.1, 1.02],
  [-1.2, -0.58, 0.34, 0.18, 0.22, 0.78, 0.82, 2.7, 2.1, 2.2, 0.96],
  [1.24, -0.46, 0.32, 0.2, 0.24, 0.68, 0.96, 3.8, 2.8, 3.3, 0.98],
  [-0.76, 1.24, -0.16, 0.22, 0.16, 0.62, 0.84, 4.9, 2.4, 4.1, 0.92],
  [0.88, 1.18, -0.18, 0.22, 0.18, 0.74, 0.76, 5.6, 2.2, 5.0, 0.9],
  [-1.44, -0.02, -0.14, 0.18, 0.26, 0.64, 0.9, 0.9, 2.5, 1.9, 0.88],
  [1.44, -0.06, -0.16, 0.18, 0.26, 0.7, 0.86, 2.1, 2.7, 3.7, 0.86],
  [-0.58, -1.14, 0.28, 0.24, 0.14, 0.68, 0.78, 4.2, 2.0, 2.8, 0.88],
  [0.64, -1.1, 0.26, 0.24, 0.16, 0.76, 0.82, 5.3, 2.9, 0.6, 0.9],
  [-1.12, 0.98, 0.22, 0.18, 0.18, 0.7, 0.92, 1.8, 2.4, 1.5, 0.84],
  [1.14, 0.92, 0.2, 0.18, 0.18, 0.68, 0.86, 3.4, 2.5, 4.6, 0.84],
];

type FireflyState = "outside" | "entering" | "inside" | "releasing";

interface LanternFirefly {
  state: FireflyState;
  // Exterior world-space rig (transparent sprites + wings; never casts ghosts into glass while outside)
  outerGroup: Group;
  outerHalo: Sprite;
  outerHaloMat: SpriteMaterial;
  outerCoreMat: MeshBasicMaterial;
  leftWing: Mesh;
  rightWing: Mesh;
  worldPos: Vector3;
  // Interior crystal-chamber rig (opaque orb refracted through blown glass + soft radial glow sprite!)
  innerGroup: Group;
  innerOrb: Mesh;
  innerMat: MeshBasicMaterial;
  innerHalo: Sprite;
  innerHaloMat: SpriteMaterial;
  // Motion parameters for catching, swimming inside the glass jar, and explosive fountain release
  enterFrom: Vector3;
  enterT: number;
  enterDuration: number;
  releaseVel: Vector3;
  releaseTimer: number;
  innerPhase: number;
  innerSpeedX: number;
  innerSpeedY: number;
  innerRx: number;
  innerRy: number;
  innerLayer: number; // +1 front chamber, -1 back chamber
}

/** Procedural soft radial Gaussian glow texture so fireflies have a dreamy edge-free halo. */
function createFireflyGlowTexture(innerRgba: string, midRgba: string, outerRgba: string): CanvasTexture {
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

function createForestPlugin(host: MascotHost, initiallyActive: boolean): MascotThemePlugin {
  const disposables: Array<{ dispose(): void }> = [];

  // Shared materials (`transparent: true, opacity: 1, depthWrite: true` on exterior solid props
  // so nothing outside casts refracted ghost silhouettes inside the pine-emerald crystal).
  const mossMat = new MeshPhysicalMaterial({
    color: new Color(0x4b7d40),
    emissive: new Color(0x1f3d18),
    emissiveIntensity: 0.28,
    roughness: 0.66,
    metalness: 0.0,
    clearcoat: 0.18,
    envMapIntensity: 1.0,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const fernLightMat = new MeshPhysicalMaterial({
    color: new Color(0x95d496),
    emissive: new Color(0x3a703e),
    emissiveIntensity: 0.28,
    roughness: 0.24,
    metalness: 0.04,
    clearcoat: 0.75,
    clearcoatRoughness: 0.12,
    envMapIntensity: 1.35,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const fernDeepMat = new MeshPhysicalMaterial({
    color: new Color(0x489457),
    emissive: new Color(0x1b4724),
    emissiveIntensity: 0.24,
    roughness: 0.26,
    metalness: 0.04,
    clearcoat: 0.75,
    clearcoatRoughness: 0.12,
    envMapIntensity: 1.3,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const stemMat = new MeshPhysicalMaterial({
    color: new Color(0xf4ead4),
    emissive: new Color(0x9c8b6d),
    emissiveIntensity: 0.2,
    roughness: 0.42,
    metalness: 0.0,
    clearcoat: 0.35,
    envMapIntensity: 1.1,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const toadstoolCapMat = new MeshPhysicalMaterial({
    color: new Color(0xd63e2c),
    emissive: new Color(0x75170c),
    emissiveIntensity: 0.3,
    roughness: 0.18,
    metalness: 0.04,
    clearcoat: 0.95,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.6,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const spotMat = new MeshStandardMaterial({
    color: new Color(0xfff9ea),
    emissive: new Color(0xded1b4),
    emissiveIntensity: 0.35,
    roughness: 0.38,
    metalness: 0.0,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const acornNutMat = new MeshPhysicalMaterial({
    color: new Color(0xb86e2e),
    emissive: new Color(0x572b0a),
    emissiveIntensity: 0.28,
    roughness: 0.16,
    metalness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.75,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const acornCapMat = new MeshPhysicalMaterial({
    color: new Color(0x694524),
    emissive: new Color(0x2e1b0b),
    emissiveIntensity: 0.22,
    roughness: 0.54,
    metalness: 0.04,
    clearcoat: 0.35,
    envMapIntensity: 1.1,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const wingMat = new MeshBasicMaterial({
    color: new Color(0xe8ffd6),
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  const sparkMat = new MeshBasicMaterial({
    color: new Color(0xfff694),
    transparent: true,
    opacity: 0.94,
    depthWrite: false,
  });
  disposables.push(
    mossMat,
    fernLightMat,
    fernDeepMat,
    stemMat,
    toadstoolCapMat,
    spotMat,
    acornNutMat,
    acornCapMat,
    wingMat,
    sparkMat,
  );

  // 1. Mossy woodland crown on the upper-left rim: velvety moss + 2 spotted mushrooms + 2 fern fronds
  const grove = new Group();
  const mossPuffGeo = new SphereGeometry(0.11, 14, 12);
  const mossSpecs: ReadonlyArray<[number, number, number, number, number, number]> = [
    [0.0, 0.0, 0.0, 1.55, 0.62, 1.15],
    [-0.13, -0.02, 0.03, 1.05, 0.56, 0.92],
    [0.14, -0.02, 0.02, 1.1, 0.58, 0.94],
    [0.02, -0.01, -0.09, 1.15, 0.55, 0.86],
  ];
  for (const [mx, my, mz, sx, sy, sz] of mossSpecs) {
    const m = new Mesh(mossPuffGeo, mossMat);
    m.position.set(mx, my, mz);
    m.scale.set(sx, sy, sz);
    grove.add(m);
  }

  const mushroomCapGeo = new LatheGeometry(
    [
      new Vector2(0.001, 0.135),
      new Vector2(0.075, 0.128),
      new Vector2(0.145, 0.088),
      new Vector2(0.185, 0.024),
      new Vector2(0.188, -0.004),
      new Vector2(0.155, -0.014),
      new Vector2(0.055, -0.008),
      new Vector2(0.001, -0.008),
    ],
    24,
  );
  const mushroomStemGeo = new CylinderGeometry(0.046, 0.068, 0.21, 16);
  const spotGeo = new SphereGeometry(0.025, 10, 8);

  function buildMushroom(scale: number): Group {
    const g = new Group();
    const stem = new Mesh(mushroomStemGeo, stemMat);
    stem.position.y = 0.1;
    const cap = new Mesh(mushroomCapGeo, toadstoolCapMat);
    cap.position.y = 0.19;
    g.add(stem, cap);

    const spotCoords: ReadonlyArray<[number, number, number, number]> = [
      [0.0, 0.312, 0.032, 1.0],
      [0.105, 0.272, 0.072, 0.92],
      [-0.1, 0.268, 0.076, 0.88],
      [0.04, 0.245, 0.148, 0.84],
      [-0.068, 0.238, -0.12, 0.82],
      [0.112, 0.236, -0.092, 0.8],
    ];
    for (const [sx, sy, sz, ss] of spotCoords) {
      const spot = new Mesh(spotGeo, spotMat);
      spot.position.set(sx, sy, sz);
      spot.scale.set(ss, ss * 0.62, ss);
      g.add(spot);
    }
    g.scale.setScalar(scale);
    return g;
  }

  const bigMushroom = buildMushroom(1.0);
  bigMushroom.position.set(-0.04, 0.02, 0.02);
  bigMushroom.rotation.set(0.08, 0.18, 0.14);
  const smallMushroom = buildMushroom(0.62);
  smallMushroom.position.set(0.14, 0.01, 0.06);
  smallMushroom.rotation.set(0.12, -0.25, -0.26);
  grove.add(bigMushroom, smallMushroom);

  const leafletShape = new Shape();
  leafletShape.moveTo(0, 0);
  leafletShape.bezierCurveTo(-0.034, 0.035, -0.032, 0.095, 0, 0.145);
  leafletShape.bezierCurveTo(0.032, 0.095, 0.034, 0.035, 0, 0);
  const leafletGeo = new ExtrudeGeometry(leafletShape, {
    depth: 0.01,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.004,
    bevelSegments: 2,
    curveSegments: 10,
  });
  leafletGeo.translate(0, 0, -0.005);

  function buildFernFrond(mat: MeshPhysicalMaterial, lengthScale: number): Group {
    const g = new Group();
    for (let i = 0; i < 5; i++) {
      const u = i / 4;
      const y = 0.04 + u * 0.28 * lengthScale;
      const z = -u * u * 0.08;
      const s = (1.0 - u * 0.48) * lengthScale;
      const left = new Mesh(leafletGeo, mat);
      left.position.set(-0.012, y, z);
      left.rotation.set(-0.12 - u * 0.2, 0.15, 0.85 - u * 0.22);
      left.scale.setScalar(s);
      const right = new Mesh(leafletGeo, mat);
      right.position.set(0.012, y, z);
      right.rotation.set(-0.12 - u * 0.2, -0.15, -(0.85 - u * 0.22));
      right.scale.setScalar(s);
      g.add(left, right);
    }
    const tip = new Mesh(leafletGeo, mat);
    tip.position.set(0, 0.34 * lengthScale, -0.09);
    tip.rotation.set(-0.35, 0, 0);
    tip.scale.setScalar(0.55 * lengthScale);
    g.add(tip);
    return g;
  }

  const fernBack = buildFernFrond(fernDeepMat, 1.05);
  fernBack.position.set(-0.12, 0.02, -0.06);
  fernBack.rotation.set(-0.18, 0.2, 0.62);
  const fernSide = buildFernFrond(fernLightMat, 0.86);
  fernSide.position.set(-0.17, -0.01, 0.01);
  fernSide.rotation.set(-0.06, -0.15, 1.08);
  grove.add(fernBack, fernSide);

  const groveBaseX = -0.74;
  const groveBaseY = PAD_Y + 0.78;
  const groveBaseZ = superellipsoidZ(groveBaseX, 0.78) + 0.07;
  const groveBaseRotX = 0.06;
  const groveBaseRotY = -0.24;
  const groveBaseRotZ = 0.32;
  grove.position.set(groveBaseX, groveBaseY, groveBaseZ);
  grove.rotation.set(groveBaseRotX, groveBaseRotY, groveBaseRotZ);
  grove.visible = initiallyActive;
  disposables.push(mossPuffGeo, mushroomCapGeo, mushroomStemGeo, spotGeo, leafletGeo);

  // 2. Sculpted glossy woodland oak acorn + oak leaf nestled on the lower-right rim
  const acornGroup = new Group();
  const nutGeo = new LatheGeometry(
    [
      new Vector2(0.001, -0.15),
      new Vector2(0.042, -0.125),
      new Vector2(0.1, -0.06),
      new Vector2(0.118, 0.02),
      new Vector2(0.11, 0.085),
      new Vector2(0.001, 0.085),
    ],
    20,
  );
  acornGroup.add(new Mesh(nutGeo, acornNutMat));

  const acornCapGeo = new LatheGeometry(
    [
      new Vector2(0.115, 0.062),
      new Vector2(0.132, 0.075),
      new Vector2(0.128, 0.118),
      new Vector2(0.085, 0.152),
      new Vector2(0.025, 0.165),
      new Vector2(0.001, 0.165),
    ],
    20,
  );
  acornGroup.add(new Mesh(acornCapGeo, acornCapMat));

  const acornStemGeo = new CylinderGeometry(0.014, 0.018, 0.075, 10);
  const acornStem = new Mesh(acornStemGeo, acornCapMat);
  acornStem.position.set(0.008, 0.195, 0);
  acornStem.rotation.z = -0.18;
  acornGroup.add(acornStem);

  const oakLeaf = new Mesh(leafletGeo, fernLightMat);
  oakLeaf.position.set(0.02, 0.14, -0.055);
  oakLeaf.rotation.set(-0.14, 0.25, -0.78);
  oakLeaf.scale.set(1.55, 1.45, 1.1);
  acornGroup.add(oakLeaf);
  disposables.push(nutGeo, acornCapGeo, acornStemGeo);

  const acornBaseX = 0.85;
  const acornBaseY = PAD_Y - 0.62;
  const acornBaseZ = superellipsoidZ(acornBaseX, -0.62) + 0.08;
  const acornBaseRotX = 0.12;
  const acornBaseRotY = 0.26;
  const acornBaseRotZ = -0.34;
  acornGroup.position.set(acornBaseX, acornBaseY, acornBaseZ);
  acornGroup.rotation.set(acornBaseRotX, acornBaseRotY, acornBaseRotZ);
  acornGroup.visible = initiallyActive;

  // 3. Firefly Lantern System:
  //    - Outside fireflies float in world space (`scene`) with soft Gaussian glow sprites + wings.
  //    - Caught fireflies swim INSIDE the blown-glass crystal cavity (`spinPivot`) as opaque glowing orbs
  //      that are physically refracted through `padMesh`'s optical transmission shader!
  const outerFirefliesGroup = new Group();
  const innerChamberGroup = new Group();
  const ffCoreGeo = new SphereGeometry(0.038, 12, 10);
  const ffInnerOrbGeo = new SphereGeometry(0.058, 14, 12);
  const ffWingGeo = new SphereGeometry(0.032, 10, 8);
  const limeGlowTex = createFireflyGlowTexture(
    "rgba(255, 255, 210, 1)",
    "rgba(218, 255, 112, 0.58)",
    "rgba(155, 240, 75, 0.14)",
  );
  const goldGlowTex = createFireflyGlowTexture(
    "rgba(255, 250, 200, 1)",
    "rgba(255, 215, 92, 0.58)",
    "rgba(240, 178, 52, 0.14)",
  );
  const lanternAuraTex = createFireflyGlowTexture(
    "rgba(255, 246, 175, 0.72)",
    "rgba(195, 255, 105, 0.34)",
    "rgba(125, 235, 95, 0.08)",
  );
  disposables.push(ffCoreGeo, ffInnerOrbGeo, ffWingGeo, limeGlowTex, goldGlowTex, lanternAuraTex);

  // Warm dreamy outer lantern halo sprite that blooms gently behind the mascot as it fills with fireflies!
  const lanternAuraMat = new SpriteMaterial({
    map: lanternAuraTex,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  disposables.push(lanternAuraMat);
  const lanternAura = new Sprite(lanternAuraMat);
  lanternAura.position.set(0, PAD_Y, -0.58);
  lanternAura.scale.setScalar(2.4);
  lanternAura.visible = false;
  host.mascotRoot.add(lanternAura);

  const fireflies: LanternFirefly[] = [];
  for (let i = 0; i < FIREFLY_LANES.length; i++) {
    const lane = FIREFLY_LANES[i]!;
    const isLime = i % 2 === 0;

    // Exterior firefly rig
    const outerGroup = new Group();
    const outerCoreMat = new MeshBasicMaterial({
      color: new Color(isLime ? 0xf6ff9e : 0xffe484),
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
    });
    const outerHaloMat = new SpriteMaterial({
      map: isLime ? limeGlowTex : goldGlowTex,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });
    const outerCore = new Mesh(ffCoreGeo, outerCoreMat);
    const outerHalo = new Sprite(outerHaloMat);
    outerHalo.scale.setScalar(0.32);
    const leftWing = new Mesh(ffWingGeo, wingMat);
    leftWing.scale.set(1.25, 0.32, 0.6);
    leftWing.position.set(-0.038, 0.022, 0);
    const rightWing = new Mesh(ffWingGeo, wingMat);
    rightWing.scale.set(1.25, 0.32, 0.6);
    rightWing.position.set(0.038, 0.022, 0);
    outerGroup.add(outerHalo, outerCore, leftWing, rightWing);
    outerFirefliesGroup.add(outerGroup);

    // Interior crystal-chamber rig: opaque core refracted by glass + soft radial lantern glow sprite
    const innerGroup = new Group();
    const innerMat = new MeshBasicMaterial({
      color: new Color(isLime ? 0xffffb5 : 0xffe885),
    });
    const innerOrb = new Mesh(ffInnerOrbGeo, innerMat);
    const innerHaloMat = new SpriteMaterial({
      map: isLime ? limeGlowTex : goldGlowTex,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      depthTest: false,
    });
    const innerHalo = new Sprite(innerHaloMat);
    innerHalo.scale.setScalar(0.34);
    innerHalo.renderOrder = 4;
    innerGroup.add(innerOrb, innerHalo);
    innerGroup.visible = false;
    innerChamberGroup.add(innerGroup);
    disposables.push(outerCoreMat, outerHaloMat, innerMat, innerHaloMat);

    fireflies.push({
      state: "outside",
      outerGroup,
      outerHalo,
      outerHaloMat,
      outerCoreMat,
      leftWing,
      rightWing,
      worldPos: new Vector3(lane[0], lane[1], lane[2]),
      innerGroup,
      innerOrb,
      innerMat,
      innerHalo,
      innerHaloMat,
      enterFrom: new Vector3(),
      enterT: 0,
      enterDuration: 0.3,
      releaseVel: new Vector3(),
      releaseTimer: 0,
      innerPhase: i * 1.37,
      innerSpeedX: 1.05 + (i % 4) * 0.24,
      innerSpeedY: 0.88 + ((i + 1) % 3) * 0.28,
      innerRx: 0.48 + (i % 3) * 0.14,
      innerRy: 0.44 + ((i + 2) % 3) * 0.12,
      innerLayer: i % 4 === 0 ? -1 : 1,
    });
  }
  let isCompact = host.isCompact();
  let lastSurroundings = isCompact ? 0 : 1;
  const showInitialExterior = initiallyActive && !isCompact;
  outerFirefliesGroup.visible = showInitialExterior;
  innerChamberGroup.visible = showInitialExterior;

  // 18 golden release-fountain sparks
  const sparksGroup = new Group();
  const sparkGeo = new SphereGeometry(0.032, 8, 8);
  disposables.push(sparkGeo);
  const sparkMeshes: Mesh[] = [];
  const sparkStates = Array.from({ length: 18 }, () => ({
    active: false,
    age: 0,
    life: 1.0,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    seed: 0,
    baseScale: 1,
  }));
  for (let i = 0; i < sparkStates.length; i++) {
    const m = new Mesh(sparkGeo, sparkMat);
    m.visible = false;
    sparkMeshes.push(m);
    sparksGroup.add(m);
  }
  sparksGroup.visible = showInitialExterior;

  host.spinPivot.add(grove, acornGroup, innerChamberGroup);
  host.scene.add(outerFirefliesGroup, sparksGroup);

  // 4. Simulation state
  let active = initiallyActive;
  const propsSpring: Spring1D = { value: initiallyActive ? 1 : 0, velocity: 0, target: initiallyActive ? 1 : 0 };
  const groveBounceSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const lanternPulseSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const chargeSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  let fireflyClock = 0;
  let innerSlosh = 0;
  let shakeEnergy = 0;
  let pendingHappyAt = 0;

  const baseCoreColor = new Color(SPEC.coreColor);
  const baseCoreEmissive = new Color(SPEC.coreEmissive);
  const chargedCoreColor = new Color(0x9be052);
  const chargedCoreEmissive = new Color(0xffe65c);
  const fireflyLightColor = new Color(0xdcff78);
  const fullLanternLightColor = new Color(0xffe169);
  const tempTargetWorld = new Vector3();
  const tempInnerPos = new Vector3();
  const tempFrontDir = new Vector3();

  function countCaptured(): number {
    let n = 0;
    for (const ff of fireflies) {
      if (ff.state === "inside" || ff.state === "entering") n++;
    }
    return n;
  }

  function spawnReleaseSparks(grandBurst: boolean) {
    const count = grandBurst ? sparkStates.length : 8;
    for (let i = 0; i < count; i++) {
      const s = sparkStates[i]!;
      const m = sparkMeshes[i]!;
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const speed = grandBurst ? 1.4 + Math.random() * 1.6 : 0.65 + Math.random() * 0.6;
      s.active = true;
      s.age = 0;
      s.life = grandBurst ? 1.05 + Math.random() * 0.55 : 0.75 + Math.random() * 0.35;
      s.x = Math.cos(angle) * 0.18;
      s.y = PAD_Y + (grandBurst ? 0.25 : 0.05) + Math.sin(angle) * 0.14;
      s.z = 0.32 + (Math.random() - 0.5) * 0.2;
      s.vx = Math.cos(angle) * speed;
      s.vy = (grandBurst ? 1.45 : 0.7) + Math.random() * 1.1;
      s.vz = 0.4 + Math.random() * 0.8;
      s.seed = Math.random() * Math.PI * 2;
      s.baseScale = grandBurst ? 0.8 + Math.random() * 0.75 : 0.55 + Math.random() * 0.5;
      m.visible = true;
      m.position.set(s.x, s.y, s.z);
      m.scale.setScalar(s.baseScale);
    }
  }

  function releaseAllFireflies(now: number) {
    let released = 0;
    for (let i = 0; i < fireflies.length; i++) {
      const ff = fireflies[i]!;
      if (ff.state !== "inside" && ff.state !== "entering") continue;
      released++;
      if (ff.state === "inside") {
        tempTargetWorld.copy(ff.innerGroup.position);
        host.spinPivot.localToWorld(tempTargetWorld);
        ff.worldPos.copy(tempTargetWorld);
      }
      ff.innerGroup.visible = false;
      ff.outerGroup.visible = true;
      ff.outerGroup.position.copy(ff.worldPos);
      ff.state = "releasing";
      ff.releaseTimer = 0.72 + Math.random() * 0.22;
      const angle = (i / fireflies.length) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const radialSpeed = 1.9 + Math.random() * 1.4;
      ff.releaseVel.set(
        Math.cos(angle) * radialSpeed,
        1.55 + Math.random() * 1.35,
        0.55 + (Math.random() - 0.5) * 0.9,
      );
    }

    if (released === 0) return;
    spawnReleaseSparks(true);
    lanternPulseSpring.value = 1.25;
    lanternPulseSpring.velocity = 3.2;
    groveBounceSpring.velocity = 14.5;
    host.hopSpring.velocity = 5.4;
    host.squashSpring.value = 0.8;
    host.squashSpring.velocity = 8.4;
    host.spinVel.y = (Math.random() > 0.5 ? 1 : -1) * 14.5;
    host.spinVel.x = -1.6;
    pendingHappyAt = 0;
    host.setExpression("happy", 1950);
    host.resetClickCount();
    shakeEnergy = 0;
    // Slight immediate feedback on now unused param? No, keep now used for pendingHappyAt consistency
    if (now < 0) pendingHappyAt = 0;
  }

  function catchNextFireflies(now: number) {
    // Pick up to 3 outside fireflies closest to the mascot center and spiral them inside the glass crystal!
    const candidates = fireflies
      .map((ff, index) => ({ ff, index, distSq: ff.worldPos.lengthSq() }))
      .filter((c) => c.ff.state === "outside")
      .sort((a, b) => a.distSq - b.distSq);

    if (candidates.length === 0) {
      releaseAllFireflies(now);
      return;
    }

    const batch = candidates.slice(0, 3);
    for (let k = 0; k < batch.length; k++) {
      const ff = batch[k]!.ff;
      ff.state = "entering";
      ff.enterFrom.copy(ff.worldPos);
      ff.enterT = 0;
      ff.enterDuration = 0.28 + k * 0.055;
    }

    // Cute "inhale" squeeze + O mouth -> beams into proud happy smile as fireflies light up inside!
    host.squashSpring.value = 1.13;
    host.squashSpring.velocity = -5.6;
    host.hopSpring.velocity = 2.6;
    host.lungeSpring.velocity = 3.2;
    host.spinVel.y = (countCaptured() % 2 === 0 ? 1 : -1) * 5.8;
    groveBounceSpring.velocity = 9.5;
    lanternPulseSpring.value = 0.85;
    lanternPulseSpring.velocity = 2.4;
    innerSlosh += 4.5;
    spawnReleaseSparks(false);

    host.setExpression("surprised", 420);
    pendingHappyAt = now + 260;
  }

  function computeInnerPosition(ff: LanternFirefly, phase: number, slosh: number, out: Vector3) {
    const p = phase + ff.innerPhase + slosh;
    const x = Math.sin(p * ff.innerSpeedX) * ff.innerRx;
    const yLocal = Math.cos(p * ff.innerSpeedY + 0.7) * ff.innerRy;
    // Keep strictly inside the hollow crystal chamber between coreMesh and padMesh front/back walls!
    const maxZ = Math.max(0.29, superellipsoidZ(x, yLocal) - 0.068);
    const zDepth = Math.min(maxZ, 0.285 + (0.5 + 0.5 * Math.sin(p * 1.4)) * 0.055);
    out.set(x, PAD_Y + yLocal, ff.innerLayer * zDepth);
  }

  function updateAllFireflies(
    scale: number,
    phase: number,
    pulse: number,
    lookX: number,
    lookY: number,
    isHovered: boolean,
    dt: number,
  ) {
    const followRate = 1 - Math.exp(-3.6 * dt);
    const mascotWorldCenter = tempTargetWorld.set(0, PAD_Y, 0.16);
    host.spinPivot.localToWorld(mascotWorldCenter);

    // Front-facing orientation in world space so inner firefly glow sprites dim smoothly on the far side of the crystal
    tempFrontDir.set(0, 0, 1).applyQuaternion(host.spinPivot.quaternion);
    const frontFacing = tempFrontDir.z; // +1 when facing camera, -1 when spun 180°

    for (let i = 0; i < fireflies.length; i++) {
      const ff = fireflies[i]!;
      const lane = FIREFLY_LANES[i]!;
      const [cx, cy, cz, rx, ry, sx, sy, seed, blinkSpeed, blinkOffset, baseScale] = lane;

      const blinkWave = 0.5 + 0.5 * Math.sin(phase * blinkSpeed + blinkOffset);
      const glow = Math.min(1, 0.28 + 0.72 * Math.pow(blinkWave, 1.7) + pulse * 0.65 + (isHovered ? 0.16 : 0));

      if (ff.state === "outside") {
        let tx = cx + Math.sin(phase * sx + seed) * rx;
        let ty = cy + Math.cos(phase * sy + seed * 1.3) * ry;
        const tz = cz + Math.sin(phase * 0.6 + seed) * 0.14;

        if (isHovered) {
          tx += (lookX * 1.15 - tx) * 0.24;
          ty += (-lookY * 0.95 - ty) * 0.24;
        }
        if (dt > 0) {
          ff.worldPos.x += (tx - ff.worldPos.x) * followRate;
          ff.worldPos.y += (ty - ff.worldPos.y) * followRate;
          ff.worldPos.z += (tz - ff.worldPos.z) * followRate;
        } else {
          ff.worldPos.set(tx, ty, tz);
        }

        ff.innerGroup.visible = false;
        ff.outerGroup.visible = scale > 0.015;
        ff.outerGroup.position.copy(ff.worldPos);
        ff.outerGroup.scale.setScalar(scale * baseScale * (0.76 + 0.34 * glow));
        ff.outerCoreMat.opacity = Math.min(1, 0.38 + 0.62 * glow);
        ff.outerHaloMat.opacity = Math.min(0.95, 0.18 + 0.76 * glow);
        ff.outerHalo.scale.setScalar(0.24 + 0.26 * glow);
        const flap = Math.sin(phase * 28 + i * 2.1) * 0.58;
        ff.leftWing.rotation.z = 0.35 + flap;
        ff.rightWing.rotation.z = -0.35 - flap;
      } else if (ff.state === "entering") {
        ff.enterT += dt / ff.enterDuration;
        const u = Math.min(1, ff.enterT);
        const ease = u * u * (3 - 2 * u);
        // Spiral gracefully inward straight into the glowing crystal center!
        const swirlAngle = (1 - ease) * Math.PI * 1.4;
        const swirlR = Math.sin(u * Math.PI) * 0.32;
        ff.worldPos.set(
          ff.enterFrom.x + (mascotWorldCenter.x - ff.enterFrom.x) * ease + Math.cos(swirlAngle) * swirlR,
          ff.enterFrom.y + (mascotWorldCenter.y - ff.enterFrom.y) * ease + Math.sin(swirlAngle) * swirlR,
          ff.enterFrom.z + (mascotWorldCenter.z - ff.enterFrom.z) * ease + Math.sin(u * Math.PI) * 0.25,
        );
        ff.outerGroup.visible = scale > 0.015;
        ff.outerGroup.position.copy(ff.worldPos);
        ff.outerGroup.scale.setScalar(scale * baseScale * (1.15 - u * 0.45));
        ff.outerCoreMat.opacity = 1;
        ff.outerHaloMat.opacity = 0.95;
        ff.outerHalo.scale.setScalar(0.42);
        const flap = Math.sin(phase * 42 + i) * 0.7;
        ff.leftWing.rotation.z = 0.35 + flap;
        ff.rightWing.rotation.z = -0.35 - flap;

        if (u >= 1) {
          ff.state = "inside";
          ff.outerGroup.visible = false;
          ff.innerGroup.visible = scale > 0.015;
          computeInnerPosition(ff, phase, innerSlosh, tempInnerPos);
          ff.innerGroup.position.copy(tempInnerPos);
        }
      } else if (ff.state === "inside") {
        ff.outerGroup.visible = false;
        ff.innerGroup.visible = scale > 0.015;
        computeInnerPosition(ff, phase, innerSlosh, tempInnerPos);
        ff.innerGroup.position.copy(tempInnerPos);
        const pulseScale = 0.78 + 0.44 * glow;
        ff.innerOrb.scale.setScalar(scale * pulseScale);
        // Soft radial interior firefly glow dimmed smoothly when orbiting on the far side of the crystal
        const sideVisibility = Math.max(0.18, Math.min(1, 0.55 + 0.65 * frontFacing * ff.innerLayer));
        ff.innerHaloMat.opacity = Math.min(0.9, (0.28 + 0.62 * glow) * sideVisibility * scale);
        ff.innerHalo.scale.setScalar(scale * (0.24 + 0.26 * glow));
      } else {
        // "releasing" — burst outward in a jubilant golden fountain, then rejoin twilight orbits!
        ff.releaseTimer -= dt;
        ff.releaseVel.multiplyScalar(Math.exp(-2.8 * dt));
        ff.releaseVel.y -= 1.2 * dt;
        ff.worldPos.addScaledVector(ff.releaseVel, dt);

        ff.innerGroup.visible = false;
        ff.outerGroup.visible = scale > 0.015;
        ff.outerGroup.position.copy(ff.worldPos);
        ff.outerGroup.scale.setScalar(scale * baseScale * 1.18);
        ff.outerCoreMat.opacity = 1;
        ff.outerHaloMat.opacity = 0.95;
        ff.outerHalo.scale.setScalar(0.46);
        const flap = Math.sin(phase * 40 + i * 1.7) * 0.72;
        ff.leftWing.rotation.z = 0.35 + flap;
        ff.rightWing.rotation.z = -0.35 - flap;

        if (ff.releaseTimer <= 0) {
          ff.state = "outside";
        }
      }
    }
  }
  const raycaster = new Raycaster();
  const pointerNdc = new Vector2();

  if (showInitialExterior) updateAllFireflies(1, 0, 0, 0, 0, false, 0);

  return {
    id: SPEC.id,
    setActive(nextActive, immediate) {
      active = nextActive;
      propsSpring.target = nextActive ? 1 : 0;
      if (!nextActive) {
        lanternPulseSpring.target = 0;
        pendingHappyAt = 0;
      }
      if (immediate) {
        propsSpring.value = propsSpring.target;
        propsSpring.velocity = 0;
        const show = propsSpring.value > 0.02;
        const showExt = show && !isCompact && lastSurroundings > 0.001;
        grove.visible = show;
        acornGroup.visible = show;
        outerFirefliesGroup.visible = showExt;
        innerChamberGroup.visible = showExt;
        sparksGroup.visible = showExt;
        if (!showExt) {
          chargeSpring.target = 0;
          chargeSpring.value = 0;
          chargeSpring.velocity = 0;
          for (const ff of fireflies) {
            ff.state = "outside";
            ff.innerGroup.visible = false;
            ff.outerGroup.visible = false;
          }
          for (let i = 0; i < sparkStates.length; i++) {
            sparkStates[i]!.active = false;
            sparkMeshes[i]!.visible = false;
          }
        }
        grove.scale.setScalar(propsSpring.value);
        acornGroup.scale.setScalar(propsSpring.value);
        if (showExt) updateAllFireflies(propsSpring.value * lastSurroundings, fireflyClock, 0, 0, 0, false, 0);
      }
    },
    onCompactChange(compact) {
      isCompact = compact;
      if (compact) shakeEnergy = 0;
    },
    onActivateSpin() {
      groveBounceSpring.velocity = 11.0;
      if (!isCompact) {
        lanternPulseSpring.value = 0.9;
        spawnReleaseSparks(false);
      }
    },
    hitTestInteractive(clientX, clientY) {
      if (isCompact || !active || !outerFirefliesGroup.visible) return false;
      const rect = host.canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      pointerNdc.set(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -(((clientY - rect.top) / rect.height) * 2 - 1),
      );
      raycaster.setFromCamera(pointerNdc, host.camera);
      for (const ff of fireflies) {
        if (ff.state !== "outside" || !ff.outerGroup.visible) continue;
        if (raycaster.ray.distanceToPoint(ff.worldPos) < 0.28) return true;
      }
      return false;
    },
    onClick(_clickCount, now) {
      if (isCompact) return false;
      catchNextFireflies(now);
      return true;
    },
    onPointerEnter() {
      groveBounceSpring.velocity += 4.5;
      if (!isCompact) lanternPulseSpring.target = 0.28;
    },
    onPointerLeave() {
      lanternPulseSpring.target = 0;
      shakeEnergy = 0;
    },
    onDrag(mx, my) {
      groveBounceSpring.velocity += mx * 0.08;
      if (isCompact) return;
      // Swirl caught fireflies inside the glass jar; shaking fast pops the lantern open to release them!
      const mag = Math.hypot(mx, my);
      if (countCaptured() > 0) {
        innerSlosh += mx * 0.022;
        shakeEnergy += mag;
        if (shakeEnergy > 240) {
          releaseAllFireflies(performance.now());
        }
      }
    },
    onFrame(frame) {
      const { now, t, dt, lookX, lookY, isHovered, compact, surroundings } = frame;
      isCompact = compact;
      lastSurroundings = surroundings;

      const forestScale = Math.max(0, stepSpring(propsSpring, 190, 14, dt));
      const groveBounce = stepSpring(groveBounceSpring, 118, 7.6, dt);
      const pulse = Math.max(0, stepSpring(lanternPulseSpring, 72, 5.4, dt));
      innerSlosh *= Math.exp(-3.2 * dt);
      shakeEnergy *= Math.exp(-3.0 * dt);

      const show = forestScale > 0.015;
      const showExt = show && surroundings > 0.001;
      const extScale = forestScale * surroundings;
      grove.visible = show;
      acornGroup.visible = show;
      outerFirefliesGroup.visible = showExt;
      innerChamberGroup.visible = showExt;
      sparksGroup.visible = showExt;

      if (show) {
        grove.scale.set(
          forestScale * (1 + groveBounce * 0.03),
          forestScale * (1 - groveBounce * 0.025),
          forestScale,
        );
        grove.rotation.set(
          groveBaseRotX - groveBounce * 0.035,
          groveBaseRotY + Math.sin(t * 1.4) * 0.035,
          groveBaseRotZ + groveBounce * 0.07 + Math.sin(t * 1.75) * 0.035,
        );

        acornGroup.scale.setScalar(forestScale * (1 + (showExt ? pulse : 0) * 0.04));
        acornGroup.rotation.set(
          acornBaseRotX + Math.sin(t * 1.6) * 0.04,
          acornBaseRotY,
          acornBaseRotZ - groveBounce * 0.08 + Math.cos(t * 1.85) * 0.05,
        );
      }

      if (showExt) {
        if (pendingHappyAt > 0 && now >= pendingHappyAt) {
          pendingHappyAt = 0;
          if (host.getExpression() === "surprised") {
            host.setExpression("happy", 1250);
          }
        }

        const capturedFrac = countCaptured() / fireflies.length;
        chargeSpring.target = capturedFrac;
        const charge = Math.max(0, Math.min(1, stepSpring(chargeSpring, 65, 8.5, dt)));

        fireflyClock += dt * (1 + pulse * 1.4 + charge * 0.45);
        updateAllFireflies(extScale, fireflyClock, pulse, lookX, lookY, isHovered, dt);

        // As fireflies fill the crystal, it transforms into a warm glowing golden-emerald forest lantern!
        const auraOpacity = Math.min(0.92, (charge * 0.8 + pulse * 0.25) * extScale);
        lanternAura.visible = auraOpacity > 0.02;
        lanternAuraMat.opacity = auraOpacity;
        lanternAura.scale.setScalar((2.45 + charge * 1.15 + Math.sin(t * 3.4) * 0.1 * charge) * extScale);

        if (active) {
          const breathe = 0.5 + 0.5 * Math.sin(t * (2.1 + charge * 1.8));
          host.coreMaterial.color.copy(baseCoreColor).lerp(chargedCoreColor, charge * 0.92);
          host.coreMaterial.emissive.copy(baseCoreEmissive).lerp(chargedCoreEmissive, charge * 0.96);
          host.coreMaterial.emissiveIntensity =
            SPEC.coreEmissiveIntensity * (1 + 0.1 * breathe + charge * 2.4 + pulse * 0.65);
          host.eerieLight.intensity = 1.0 + 0.3 * breathe + charge * 3.2 + pulse * 1.8;
          host.eerieLight.color.copy(fireflyLightColor).lerp(fullLanternLightColor, Math.min(1, charge * 0.9 + pulse * 0.35));
        }

        // Step golden sparks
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
          s.vx *= Math.exp(-2.0 * dt);
          s.vy *= Math.exp(-1.1 * dt);
          s.x += (s.vx + Math.sin(t * 5.0 + s.seed) * 0.2) * dt;
          s.y += s.vy * dt;
          s.z += s.vz * dt;
          const twinkle = 0.72 + 0.28 * Math.sin(t * 18 + s.seed);
          m.position.set(s.x, s.y, s.z);
          m.scale.setScalar(s.baseScale * Math.sin(u * Math.PI) * twinkle * extScale);
        }
      } else {
        lanternAura.visible = false;
        pendingHappyAt = 0;
        shakeEnergy = 0;
        chargeSpring.value = 0;
        chargeSpring.velocity = 0;
        chargeSpring.target = 0;
        if (active) {
          const breathe = 0.5 + 0.5 * Math.sin(t * 2.1);
          host.coreMaterial.color.copy(baseCoreColor);
          host.coreMaterial.emissive.copy(baseCoreEmissive);
          host.coreMaterial.emissiveIntensity = SPEC.coreEmissiveIntensity * (1 + 0.1 * breathe);
          host.eerieLight.intensity = 1.0 + 0.3 * breathe;
          host.eerieLight.color.copy(fireflyLightColor);
        }
        for (const ff of fireflies) {
          ff.state = "outside";
          ff.innerGroup.visible = false;
          ff.outerGroup.visible = false;
        }
        for (let i = 0; i < sparkStates.length; i++) {
          sparkStates[i]!.active = false;
          sparkMeshes[i]!.visible = false;
        }
      }
    },
    snapToRest(_now, _activeExpression, surroundingsArg) {
      const surr = surroundingsArg ?? (isCompact ? 0 : 1);
      lastSurroundings = surr;
      const show = propsSpring.target > 0.02;
      const showExt = show && surr > 0.001;
      propsSpring.value = propsSpring.target;
      propsSpring.velocity = 0;
      grove.visible = show;
      acornGroup.visible = show;
      outerFirefliesGroup.visible = showExt;
      innerChamberGroup.visible = showExt;
      sparksGroup.visible = false;
      lanternAura.visible = false;
      if (!showExt) {
        chargeSpring.target = 0;
        chargeSpring.value = 0;
        chargeSpring.velocity = 0;
        for (const ff of fireflies) {
          ff.state = "outside";
          ff.innerGroup.visible = false;
          ff.outerGroup.visible = false;
        }
        for (let i = 0; i < sparkStates.length; i++) {
          sparkStates[i]!.active = false;
          sparkMeshes[i]!.visible = false;
        }
      }
      if (show) {
        grove.scale.setScalar(propsSpring.value);
        acornGroup.scale.setScalar(propsSpring.value);
      }
      if (showExt) {
        updateAllFireflies(propsSpring.value * surr, fireflyClock, 0, 0, 0, false, 0);
      }
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}

export const forestTheme: MascotThemeDefinition = {
  spec: SPEC,
  createPlugin: createForestPlugin,
};
