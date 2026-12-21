import {
  CapsuleGeometry,
  CatmullRomCurve3,
  ExtrudeGeometry,
  Group,
  Mesh,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector3,
  type MeshBasicMaterial,
  type MeshPhysicalMaterial,
  type MeshStandardMaterial,
} from "three";
import { stepSpring } from "./math";
import type { Expression, MascotThemeSpec, Spring1D } from "./types";

function createSquintArc(): TubeGeometry {
  const pts = [
    new Vector3(-0.125, -0.04, 0),
    new Vector3(-0.06, 0.055, 0.01),
    new Vector3(0.0, 0.08, 0.014),
    new Vector3(0.06, 0.055, 0.01),
    new Vector3(0.125, -0.04, 0),
  ];
  return new TubeGeometry(new CatmullRomCurve3(pts), 24, 0.038, 14, false);
}

function createSpiralGeometry(): TubeGeometry {
  const pts: Vector3[] = [];
  const steps = 40;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const angle = t * Math.PI * 4.5;
    const r = 0.018 + t * 0.115;
    pts.push(new Vector3(Math.cos(angle) * r, Math.sin(angle) * r, 0));
  }
  return new TubeGeometry(new CatmullRomCurve3(pts), 44, 0.023, 12, false);
}

function createSmileGeometry(width: number, dip: number, radius: number): TubeGeometry {
  const pts = [
    new Vector3(-width, dip * 0.35, 0),
    new Vector3(-width * 0.45, -dip * 0.65, 0.01),
    new Vector3(0, -dip, 0.015),
    new Vector3(width * 0.45, -dip * 0.65, 0.01),
    new Vector3(width, dip * 0.35, 0),
  ];
  return new TubeGeometry(new CatmullRomCurve3(pts), 28, radius, 14, false);
}

function createGrinGeometry(): ExtrudeGeometry {
  const w = 0.21;
  const h = 0.16;
  const shape = new Shape();
  shape.moveTo(-w, 0.02);
  shape.quadraticCurveTo(0, 0.04, w, 0.02);
  shape.bezierCurveTo(w * 0.95, -h * 1.15, -w * 0.95, -h * 1.15, -w, 0.02);
  const geo = new ExtrudeGeometry(shape, {
    depth: 0.016,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 4,
    curveSegments: 20,
  });
  geo.center();
  return geo;
}

function createWavyMouthGeometry(): TubeGeometry {
  const pts: Vector3[] = [];
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = (t - 0.5) * 0.34;
    const y = Math.sin(t * Math.PI * 3) * 0.032;
    pts.push(new Vector3(x, y, 0));
  }
  return new TubeGeometry(new CatmullRomCurve3(pts), 24, 0.024, 12, false);
}

function createSparkleCatchlightGeometry(): ShapeGeometry {
  // Crisp 4-point star glint sized to replace the eye's round catchlight cleanly inside the obsidian pill.
  const outer = 0.062;
  const inner = 0.015;
  const s = new Shape();
  s.moveTo(0, outer);
  s.quadraticCurveTo(inner * 0.55, inner * 0.55, outer, 0);
  s.quadraticCurveTo(inner * 0.55, -inner * 0.55, 0, -outer);
  s.quadraticCurveTo(-inner * 0.55, -inner * 0.55, -outer, 0);
  s.quadraticCurveTo(-inner * 0.55, inner * 0.55, 0, outer);
  return new ShapeGeometry(s, 12);
}

export interface DefaultFaceController {
  readonly leftEyeGroup: Group;
  readonly rightEyeGroup: Group;
  readonly eyeSpacing: number;
  readonly eyeY: number;
  getSmileWeight(): number;
  getSquintWeight(): number;
  step(active: Expression, theme: MascotThemeSpec, blinkScaleY: number, t: number, dt: number): void;
  snap(active: Expression, theme: MascotThemeSpec): void;
  dispose(): void;
}

export function createDefaultFace(
  faceGroup: Group,
  inkMaterial: MeshPhysicalMaterial,
  mouthCavityMaterial: MeshStandardMaterial,
  catchlightMaterial: MeshBasicMaterial,
  initialTheme: MascotThemeSpec,
): DefaultFaceController {
  const eyeSpacing = 0.23;
  const eyeY = 0.04;

  const eyeGeo = new CapsuleGeometry(0.105, 0.255, 14, 24);
  const catchGeo = new SphereGeometry(0.036, 14, 12);
  const microCatchGeo = new SphereGeometry(0.015, 10, 10);
  const sparkleCatchGeo = createSparkleCatchlightGeometry();

  interface PillEyeParts {
    group: Group;
    catchlight: Mesh;
    microGlint: Mesh;
    sparkle: Mesh;
  }

  function buildPillEye(side: -1 | 1): PillEyeParts {
    const group = new Group();
    group.position.set(side * eyeSpacing, eyeY, 0);
    const pill = new Mesh(eyeGeo, inkMaterial);
    pill.scale.set(1, 1, 0.45);
    const catchlight = new Mesh(catchGeo, catchlightMaterial);
    catchlight.position.set(0.036, 0.072, 0.042);
    catchlight.scale.set(1, 1, 0.45);
    const microGlint = new Mesh(microCatchGeo, catchlightMaterial);
    microGlint.position.set(-0.032, -0.078, 0.044);
    microGlint.scale.set(1, 1, 0.45);
    const sparkle = new Mesh(sparkleCatchGeo, catchlightMaterial);
    sparkle.position.set(0.034, 0.072, 0.052);
    sparkle.visible = false;
    group.add(pill, catchlight, microGlint, sparkle);
    return { group, catchlight, microGlint, sparkle };
  }

  const leftEye = buildPillEye(-1);
  const rightEye = buildPillEye(1);
  const leftEyeGroup = leftEye.group;
  const rightEyeGroup = rightEye.group;
  faceGroup.add(leftEyeGroup, rightEyeGroup);

  const squintGeo = createSquintArc();
  const leftSquint = new Mesh(squintGeo, inkMaterial);
  leftSquint.position.set(-eyeSpacing, eyeY + 0.02, 0.012);
  leftSquint.visible = false;
  const rightSquint = new Mesh(squintGeo, inkMaterial);
  rightSquint.position.set(eyeSpacing, eyeY + 0.02, 0.012);
  rightSquint.visible = false;
  faceGroup.add(leftSquint, rightSquint);

  const spiralGeo = createSpiralGeometry();
  const leftSpiral = new Mesh(spiralGeo, inkMaterial);
  leftSpiral.position.set(-eyeSpacing, eyeY + 0.01, 0.012);
  leftSpiral.visible = false;
  const rightSpiral = new Mesh(spiralGeo, inkMaterial);
  rightSpiral.position.set(eyeSpacing, eyeY + 0.01, 0.012);
  rightSpiral.visible = false;
  faceGroup.add(leftSpiral, rightSpiral);

  const smileGeo = createSmileGeometry(0.155, 0.062, 0.027);
  const smileMesh = new Mesh(smileGeo, inkMaterial);
  smileMesh.position.set(0, -0.3, 0.002);
  smileMesh.visible = false;

  const grinGeo = createGrinGeometry();
  const grinMesh = new Mesh(grinGeo, mouthCavityMaterial);
  grinMesh.position.set(0, -0.33, 0.002);
  grinMesh.visible = false;

  const oMouthGeo = new TorusGeometry(0.064, 0.024, 14, 24);
  const oMouthMesh = new Mesh(oMouthGeo, inkMaterial);
  oMouthMesh.position.set(0, -0.33, 0.002);
  oMouthMesh.visible = false;

  const wavyGeo = createWavyMouthGeometry();
  const wavyMesh = new Mesh(wavyGeo, inkMaterial);
  wavyMesh.position.set(0, -0.33, 0.002);
  wavyMesh.visible = false;

  faceGroup.add(smileMesh, grinMesh, oMouthMesh, wavyMesh);

  const hideDefaultInit = Boolean(initialTheme.replacesDefaultFace);
  const leftPillSpring: Spring1D = { value: hideDefaultInit ? 0 : 1, velocity: 0, target: hideDefaultInit ? 0 : 1 };
  const rightPillSpring: Spring1D = { value: hideDefaultInit ? 0 : 1, velocity: 0, target: hideDefaultInit ? 0 : 1 };
  const leftSquintSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const rightSquintSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const dizzySpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const smileSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const grinSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const oMouthSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const wavySpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const adoreSpring: Spring1D = { value: 0, velocity: 0, target: 0 };

  const allSprings = [
    leftPillSpring,
    rightPillSpring,
    leftSquintSpring,
    rightSquintSpring,
    dizzySpring,
    smileSpring,
    grinSpring,
    oMouthSpring,
    wavySpring,
    adoreSpring,
  ];

  function updateTargets(active: Expression, theme: MascotThemeSpec) {
    const replaced = Boolean(theme.replacesDefaultFace);
    const sereneHappy = Boolean(theme.useSereneHappy);
    const customHappyEyes = Boolean(theme.suppressDefaultHappyEyes);

    leftPillSpring.target =
      !replaced && (active === "neutral" || active === "smile" || active === "surprised" || active === "wink" || active === "adore")
        ? 1
        : 0;
    rightPillSpring.target =
      !replaced && (active === "neutral" || active === "smile" || active === "surprised" || active === "adore") ? 1 : 0;
    leftSquintSpring.target = !replaced && !customHappyEyes && active === "happy" ? 1 : 0;
    rightSquintSpring.target =
      (!replaced && !customHappyEyes && active === "happy") || (!replaced && active === "wink") ? 1 : 0;
    dizzySpring.target = active === "dizzy" ? 1 : 0;
    adoreSpring.target = !replaced && active === "adore" ? 1 : 0;
    smileSpring.target = !replaced
      ? active === "adore"
        ? 0.68
        : active === "smile" || active === "wink" || (sereneHappy && active === "happy")
          ? 1
          : 0
      : 0;
    grinSpring.target = !replaced && !sereneHappy && active === "happy" ? 1 : 0;
    oMouthSpring.target = active === "surprised" ? 1 : 0;
    wavySpring.target = active === "dizzy" ? 1 : 0;
  }

  function applyScales(blinkScaleY: number, t = 0) {
    const lp = Math.max(0, leftPillSpring.value);
    const rp = Math.max(0, rightPillSpring.value);
    const ls = Math.max(0, leftSquintSpring.value);
    const rs = Math.max(0, rightSquintSpring.value);
    const dz = Math.max(0, dizzySpring.value);
    const ad = Math.max(0, adoreSpring.value);
    const sm = Math.max(0, smileSpring.value);
    const gr = Math.max(0, grinSpring.value);
    const om = Math.max(0, oMouthSpring.value);
    const wv = Math.max(0, wavySpring.value);

    const smilePerk = 1 + sm * 0.045;
    const eyeLift = sm * 0.016;

    leftEyeGroup.visible = lp > 0.02;
    leftEyeGroup.scale.set(lp, lp * blinkScaleY * smilePerk, lp);
    leftEyeGroup.position.y = eyeY + eyeLift;

    rightEyeGroup.visible = rp > 0.02;
    rightEyeGroup.scale.set(rp, rp * blinkScaleY * smilePerk, rp);
    rightEyeGroup.position.y = eyeY + eyeLift;

    // Morph the round eye catchlight smoothly into a crisp 4-point white sparkle when adoring.
    const dotScale = Math.max(0.18, 1 - ad * 0.82);
    const microScale = 1 + ad * 0.18;
    const sparkleVisible = ad > 0.02;
    const sparkleShimmer = sparkleVisible ? 1 + Math.sin(t * 2.8) * 0.045 : 1;
    const sparkleScale = ad * sparkleShimmer;
    const sparkleRot = sparkleVisible ? Math.sin(t * 1.9) * 0.085 : 0;
    for (const eye of [leftEye, rightEye]) {
      eye.catchlight.scale.set(dotScale, dotScale, 0.45 * dotScale);
      eye.microGlint.scale.set(microScale, microScale, 0.45 * microScale);
      eye.sparkle.visible = sparkleVisible;
      eye.sparkle.scale.set(sparkleScale, sparkleScale, 1);
      eye.sparkle.rotation.z = sparkleRot;
    }

    leftSquint.visible = ls > 0.02;
    leftSquint.scale.set(ls, ls, ls);
    rightSquint.visible = rs > 0.02;
    rightSquint.scale.set(rs, rs, rs);

    leftSpiral.visible = dz > 0.02;
    leftSpiral.scale.set(dz, dz, dz);
    rightSpiral.visible = dz > 0.02;
    rightSpiral.scale.set(dz, dz, dz);

    smileMesh.visible = sm > 0.015;
    smileMesh.scale.set(0.2 + 0.8 * sm, sm, sm);
    smileMesh.position.y = -0.325 + sm * 0.025;

    grinMesh.visible = gr > 0.015;
    grinMesh.scale.set(0.3 + 0.7 * gr, gr, gr);
    grinMesh.position.y = -0.35 + gr * 0.02;

    oMouthMesh.visible = om > 0.015;
    oMouthMesh.scale.set(om, om, om);

    wavyMesh.visible = wv > 0.015;
    wavyMesh.scale.set(wv, wv, wv);
  }

  return {
    leftEyeGroup,
    rightEyeGroup,
    eyeSpacing,
    eyeY,
    getSmileWeight: () => Math.max(0, smileSpring.value),
    getSquintWeight: () => Math.max(0, leftSquintSpring.value),
    step(active, theme, blinkScaleY, t, dt) {
      updateTargets(active, theme);
      stepSpring(leftPillSpring, 260, 20, dt);
      stepSpring(rightPillSpring, 260, 20, dt);
      stepSpring(leftSquintSpring, 240, 18, dt);
      stepSpring(rightSquintSpring, 240, 18, dt);
      stepSpring(dizzySpring, 220, 18, dt);
      stepSpring(adoreSpring, 140, 18, dt);
      stepSpring(smileSpring, 140, 14.5, dt);
      stepSpring(grinSpring, 220, 16, dt);
      stepSpring(oMouthSpring, 220, 17, dt);
      stepSpring(wavySpring, 200, 17, dt);
      applyScales(blinkScaleY, t);
      if (dizzySpring.value > 0.02) {
        leftSpiral.rotation.z = t * 8.5;
        rightSpiral.rotation.z = -t * 8.5;
      }
    },
    snap(active, theme) {
      updateTargets(active, theme);
      for (const s of allSprings) {
        s.value = s.target;
        s.velocity = 0;
      }
      applyScales(1, 0);
    },
    dispose() {
      eyeGeo.dispose();
      catchGeo.dispose();
      microCatchGeo.dispose();
      sparkleCatchGeo.dispose();
      squintGeo.dispose();
      spiralGeo.dispose();
      smileGeo.dispose();
      grinGeo.dispose();
      oMouthGeo.dispose();
      wavyGeo.dispose();
    },
  };
}
