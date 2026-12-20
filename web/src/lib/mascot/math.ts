import {
  BackSide,
  BoxGeometry,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  DataTexture,
  DataUtils,
  EquirectangularReflectionMapping,
  HalfFloatType,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  PMREMGenerator,
  RGBAFormat,
  Scene,
  SphereGeometry,
  TubeGeometry,
  Vector3,
  type WebGLRenderer,
} from "three";
import type { MascotLighting, MascotThemeSpec, Spring1D } from "./types";

export const PAD_RX = 0.94;
export const PAD_RY = 0.91;
export const PAD_RZ = 0.4;
export const PAD_P = 5.0; // XY squircle exponent (C∞ smooth iOS-style rounded square)
export const PAD_Q = 3.0; // Z pillow exponent (silky continuous dome, zero creases)
export const PAD_Y = -0.11;
export const RING_XS = [-0.47, 0, 0.47] as const;

export function stepSpring(s: Spring1D, stiffness: number, damping: number, dt: number): number {
  const force = (s.target - s.value) * stiffness;
  s.velocity = (s.velocity + force * dt) * Math.exp(-damping * dt);
  s.value += s.velocity * dt;
  return s.value;
}

/** Exact analytical front-surface Z on the C∞ superellipsoid at (x, y). */
export function superellipsoidZ(x: number, y: number, rx = PAD_RX, ry = PAD_RY, rz = PAD_RZ): number {
  const rXY = Math.pow(Math.pow(Math.abs(x) / rx, PAD_P) + Math.pow(Math.abs(y) / ry, PAD_P), 1 / PAD_P);
  const rem = Math.max(0, 1 - Math.pow(Math.min(1, rXY), PAD_Q));
  return rz * Math.pow(rem, 1 / PAD_Q);
}

/** Analytical outward surface normal on the superellipsoid at local `(x, yLocal, z)`. */
export function superellipsoidNormal(x: number, yLocal: number, z: number): Vector3 {
  const gx = Math.abs(x) / PAD_RX;
  const gy = Math.abs(yLocal) / PAD_RY;
  const gz = Math.abs(z) / PAD_RZ;
  const r = Math.pow(Math.pow(gx, PAD_P) + Math.pow(gy, PAD_P), 1 / PAD_P);
  const rFactor = r > 1e-6 ? Math.pow(r, PAD_Q - PAD_P) : 0;
  const nx = Math.sign(x) * ((rFactor * Math.pow(gx, PAD_P - 1)) / PAD_RX);
  const ny = Math.sign(yLocal) * ((rFactor * Math.pow(gy, PAD_P - 1)) / PAD_RY);
  const nz = Math.sign(z) * (Math.pow(gz, PAD_Q - 1) / PAD_RZ);
  const n = new Vector3(nx, ny, nz);
  return n.lengthSq() > 1e-8 ? n.normalize() : new Vector3(0, 0, 1);
}

/**
 * Build an optically smooth C∞ superellipsoid calendar pad (`(|x/a|^p + |y/b|^p)^(q/p) + |z/c|^q = 1`)
 * from an axis-aligned spherified cube grid, with exact analytical surface normals.
 */
export function createSmoothSquircleGeometry(rx: number, ry: number, rz: number, segXY = 48, segZ = 24): BufferGeometry {
  const geo = new BoxGeometry(2, 2, 2, segXY, segXY, segZ);
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  if (!pos || !norm) return geo;

  const eps = 1e-6;
  for (let i = 0; i < pos.count; i++) {
    const bx = pos.getX(i);
    const by = pos.getY(i);
    const bz = pos.getZ(i);
    const bLen = Math.hypot(bx, by, bz) || 1;
    const ux = bx / bLen;
    const uy = by / bLen;
    const uz = bz / bLen;

    const ax = Math.abs(ux) / rx;
    const ay = Math.abs(uy) / ry;
    const az = Math.abs(uz) / rz;

    const rXY = Math.pow(Math.pow(ax, PAD_P) + Math.pow(ay, PAD_P), 1 / PAD_P);
    const fVal = Math.pow(Math.pow(rXY, PAD_Q) + Math.pow(az, PAD_Q), 1 / PAD_Q);
    const scale = fVal > eps ? 1 / fVal : 1;

    const px = ux * scale;
    const py = uy * scale;
    const pz = uz * scale;
    pos.setXYZ(i, px, py, pz);

    const gxBase = Math.abs(px) / rx;
    const gyBase = Math.abs(py) / ry;
    const gzBase = Math.abs(pz) / rz;
    const r = Math.pow(Math.pow(gxBase, PAD_P) + Math.pow(gyBase, PAD_P), 1 / PAD_P);
    const rFactor = r > eps ? Math.pow(r, PAD_Q - PAD_P) : 0;

    const nx = Math.sign(px) * (rFactor * Math.pow(gxBase, PAD_P - 1)) / rx;
    const ny = Math.sign(py) * (rFactor * Math.pow(gyBase, PAD_P - 1)) / ry;
    const nz = Math.sign(pz) * Math.pow(gzBase, PAD_Q - 1) / rz;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    norm.setXYZ(i, nx / nLen, ny / nLen, nz / nLen);
  }

  return geo;
}

/** Build a smooth binder ring looping cleanly from front punch-hole over the top edge to back hole. */
export function createRingGeometry(x: number, lowDetail = false): TubeGeometry {
  const holeZ = superellipsoidZ(x, 0.56 - PAD_Y) - 0.06;
  const pts = [
    new Vector3(x, 0.53, holeZ),
    new Vector3(x, 0.85, holeZ + 0.03),
    new Vector3(x, 1.08, 0.14),
    new Vector3(x, 1.14, 0.0),
    new Vector3(x, 1.08, -0.14),
    new Vector3(x, 0.85, -(holeZ + 0.03)),
    new Vector3(x, 0.53, -holeZ),
  ];
  const curve = new CatmullRomCurve3(pts, false, "catmullrom", 0.35);
  return new TubeGeometry(curve, lowDetail ? 22 : 44, 0.078, lowDetail ? 10 : 20, false);
}

interface SphericalStudioLight {
  /** Normalized 3D direction vector from origin toward the light on the studio dome. */
  dir: [number, number, number];
  /** Orthonormal tangent horizontal axis on the sphere. */
  right: [number, number, number];
  /** Orthonormal tangent vertical axis on the sphere. */
  up: [number, number, number];
  /** Half-width in tangent space (controls soft angular spread). */
  sigmaT: number;
  /** Half-height in tangent space. */
  sigmaB: number;
  /** Falloff sharpness exponent (higher = tighter, lower = creamier spread). */
  power: number;
  /** Linear HDR RGB radiance added by this studio softbox. */
  r: number;
  g: number;
  b: number;
}

function makeStudioLight(
  dx: number,
  dy: number,
  dz: number,
  sigmaT: number,
  sigmaB: number,
  power: number,
  color: Color,
  intensity: number,
): SphericalStudioLight {
  const len = Math.hypot(dx, dy, dz) || 1;
  const lx = dx / len;
  const ly = dy / len;
  const lz = dz / len;

  // Build stable orthonormal tangent frame (right, up) perpendicular to dir
  const refX = 0;
  const refY = Math.abs(ly) > 0.92 ? 0 : 1;
  const refZ = Math.abs(ly) > 0.92 ? 1 : 0;
  let rx = refY * lz - refZ * ly;
  let ry = refZ * lx - refX * lz;
  let rz = refX * ly - refY * lx;
  const rLen = Math.hypot(rx, ry, rz) || 1;
  rx /= rLen;
  ry /= rLen;
  rz /= rLen;

  const ux = ly * rz - lz * ry;
  const uy = lz * rx - lx * rz;
  const uz = lx * ry - ly * rx;

  return {
    dir: [lx, ly, lz],
    right: [rx, ry, rz],
    up: [ux, uy, uz],
    sigmaT,
    sigmaB,
    power,
    r: color.r * intensity,
    g: color.g * intensity,
    b: color.b * intensity,
  };
}

/**
 * Analytical HDR spherical studio environment map baked via PMREM for `"soft"` lighting.
 * Continuous spherical Gaussian diffusers replace flat studio cards, removing crooked rectangular
 * reflections while preserving the mascot's blown-glass color and contrast.
 */
function createSphericalStudioEnvironment(renderer: WebGLRenderer, theme: MascotThemeSpec) {
  const width = 256;
  const height = 128;
  const data = new Uint16Array(width * height * 4);

  const domeCol = new Color(theme.envDomeColor);
  const ambientCol = new Color(theme.ambientColor);
  const rimCol = new Color(theme.rimColor);
  const bounceCol = new Color(theme.bounceColor);
  const keyCol = new Color(theme.envPanels[0]?.color ?? 0xffffff);
  const fillCol = new Color(theme.envPanels[1]?.color ?? theme.ambientColor);

  const baseKeyEnergy = theme.envPanels[0]?.intensity ?? 5.0;
  const energyScale = Math.max(0.7, Math.min(1.35, baseKeyEnergy / 5.2));

  const zenithR = domeCol.r * 1.6 + ambientCol.r * 0.08;
  const zenithG = domeCol.g * 1.6 + ambientCol.g * 0.08;
  const zenithB = domeCol.b * 1.6 + ambientCol.b * 0.08;
  const nadirR = domeCol.r * 0.75 + bounceCol.r * 0.04;
  const nadirG = domeCol.g * 0.75 + bounceCol.g * 0.04;
  const nadirB = domeCol.b * 0.75 + bounceCol.b * 0.04;

  const lights: SphericalStudioLight[] = [
    makeStudioLight(-0.46, 0.76, 0.46, 0.54, 0.36, 2.0, keyCol, 4.5 * energyScale),
    makeStudioLight(0.14, 0.9, 0.38, 0.68, 0.3, 1.8, fillCol, 1.85 * energyScale),
    makeStudioLight(0.92, 0.24, -0.3, 0.26, 0.66, 2.2, rimCol, 3.15 * energyScale),
    makeStudioLight(0.14, -0.88, 0.45, 0.74, 0.34, 1.9, bounceCol, 2.45 * energyScale),
    makeStudioLight(-0.94, -0.14, -0.32, 0.28, 0.58, 2.1, rimCol.clone().lerp(bounceCol, 0.45), 1.65 * energyScale),
    makeStudioLight(-0.08, 0.56, -0.82, 0.68, 0.42, 1.9, keyCol, 3.2 * energyScale),
  ];

  const oneHalf = DataUtils.toHalfFloat(1.0);
  const twoPi = Math.PI * 2;
  const pi = Math.PI;

  for (let iy = 0; iy < height; iy++) {
    const v = (iy + 0.5) / height;
    const theta = (v - 0.5) * pi;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    const yMix = (sinT + 1) * 0.5;
    const smoothY = yMix * yMix * (3 - 2 * yMix);

    const baseR = nadirR + (zenithR - nadirR) * smoothY;
    const baseG = nadirG + (zenithG - nadirG) * smoothY;
    const baseB = nadirB + (zenithB - nadirB) * smoothY;

    for (let ix = 0; ix < width; ix++) {
      const u = (ix + 0.5) / width;
      const phi = (u - 0.5) * twoPi;
      const dx = cosT * Math.cos(phi);
      const dy = sinT;
      const dz = cosT * Math.sin(phi);

      let r = baseR;
      let g = baseG;
      let b = baseB;

      for (let k = 0; k < lights.length; k++) {
        const L = lights[k]!;
        const dot = dx * L.dir[0] + dy * L.dir[1] + dz * L.dir[2];
        if (dot <= 0) continue;

        const dt = (dx * L.right[0] + dy * L.right[1] + dz * L.right[2]) / L.sigmaT;
        const db = (dx * L.up[0] + dy * L.up[1] + dz * L.up[2]) / L.sigmaB;
        const distSq = dt * dt + db * db;
        const falloff = Math.exp(-Math.pow(distSq, L.power * 0.5)) * (dot * dot * (3 - 2 * dot));
        r += L.r * falloff;
        g += L.g * falloff;
        b += L.b * falloff;
      }

      const idx = (iy * width + ix) * 4;
      data[idx] = DataUtils.toHalfFloat(r);
      data[idx + 1] = DataUtils.toHalfFloat(g);
      data[idx + 2] = DataUtils.toHalfFloat(b);
      data[idx + 3] = oneHalf;
    }
  }

  const equirect = new DataTexture(data, width, height, RGBAFormat, HalfFloatType);
  equirect.mapping = EquirectangularReflectionMapping;
  equirect.minFilter = LinearFilter;
  equirect.magFilter = LinearFilter;
  equirect.needsUpdate = true;

  const pmrem = new PMREMGenerator(renderer);
  const envRT = pmrem.fromEquirectangular(equirect);
  pmrem.dispose();
  equirect.dispose();
  return envRT;
}

/** Procedural studio environment map baked via PMREM for a theme spec (`"classic"` or `"soft"`). */
export function createStudioEnvironment(
  renderer: WebGLRenderer,
  theme: MascotThemeSpec,
  lighting: MascotLighting = "classic",
  size = 256,
) {
  if (lighting === "soft") {
    return createSphericalStudioEnvironment(renderer, theme);
  }

  const pmrem = new PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new Scene();

  const domeGeo = new SphereGeometry(20, 32, 24);
  const domeMat = new MeshBasicMaterial({
    color: theme.envDomeColor,
    side: BackSide,
  });
  envScene.add(new Mesh(domeGeo, domeMat));

  const disposables: Array<{ dispose(): void }> = [domeGeo, domeMat];

  for (const p of theme.envPanels) {
    const geo = new SphereGeometry(1, 20, 16);
    const col = new Color(p.color).multiplyScalar(p.intensity);
    const mat = new MeshBasicMaterial({ color: col });
    const mesh = new Mesh(geo, mat);
    mesh.position.set(p.pos[0], p.pos[1], p.pos[2]);
    mesh.scale.set(p.scale[0], p.scale[1], p.scale[2]);
    mesh.lookAt(0, 0, 0);
    envScene.add(mesh);
    disposables.push(geo, mat);
  }

  const envRT = pmrem.fromScene(envScene, 0.025, 0.1, 100, { size });
  pmrem.dispose();
  for (const d of disposables) d.dispose();
  return envRT;
}
