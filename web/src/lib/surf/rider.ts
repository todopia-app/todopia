// The rider: todopia's own mascot, the pad, rings, face, glass and studio light of `src/lib/mascot`, with legs. Its glass
// needs what is behind it drawn first, so it is drawn alone into a small picture of its own and set into the sea by depth;
// the ocean is drawn once.
import * as THREE from "three";
import { createDefaultFace } from "../mascot/face";
import { createRingGeometry, createSmoothSquircleGeometry, createStudioEnvironment, PAD_RX, PAD_RY, PAD_RZ, PAD_Y, RING_XS, superellipsoidZ } from "../mascot/math";
import { resolveDefaultMascotTheme } from "../mascot/themes";
import type { Expression } from "../mascot/types";
import { Limb, makeBoard, type Pose, Spring } from "./parts";
import { SUN } from "./sky";

/** The landing's mascot is 1.9 wide; this one stands on a board of 2.4 m. */
const SIZE = 0.52;

/** `dark`: the mascot of the dark scheme, or of the light one. */
export function makeRider(r: THREE.WebGLRenderer, dark: boolean) {
  const { spec } = resolveDefaultMascotTheme(dark);
  const own = new THREE.Scene();
  let env: ReturnType<typeof createStudioEnvironment> | null = null;
  // The studio stands around the camera, so it looks as it does on the landing from wherever it is seen.
  const studio = new THREE.Group();
  const key = new THREE.DirectionalLight(0xffffff, spec.keyIntensity);
  key.position.set(-3.4, 5, 5.2);
  const rim = new THREE.DirectionalLight(spec.rimColor, spec.rimIntensity);
  rim.position.set(4.5, 2.6, -3.5);
  const bounce = new THREE.PointLight(spec.bounceColor, spec.bounceIntensity * SIZE * SIZE, 12);
  bounce.position.set(0.2, -3.2, 2.8).multiplyScalar(SIZE);
  const sparkle = new THREE.PointLight(spec.sparkleColor, spec.sparkleIntensity * SIZE * SIZE, 10);
  sparkle.position.set(-3.8, 2.2, 3.2).multiplyScalar(SIZE);
  studio.add(new THREE.AmbientLight(spec.ambientColor, spec.ambientIntensity), key, key.target, rim, rim.target, bounce, sparkle);
  const sun = new THREE.DirectionalLight(0xffd9a4, 1.6);
  sun.position.copy(SUN).multiplyScalar(100);
  own.add(studio, sun, sun.target);

  // ---- the materials of `src/lib/mascot/engine.ts` ----
  const glassLike = { ior: 1.52, roughness: 0.035, clearcoat: 1, clearcoatRoughness: 0.02, iridescence: 1 };
  const glass = new THREE.MeshPhysicalMaterial({
    ...glassLike, color: spec.glassColor, attenuationColor: new THREE.Color(spec.attenuationColor), attenuationDistance: spec.attenuationDistance * SIZE, transmission: 0.84, thickness: 2, metalness: 0.1,
    iridescenceIOR: 1.4, iridescenceThicknessMinimum: spec.iridescenceThickness[0], iridescenceThicknessMaximum: spec.iridescenceThickness[1], envMapIntensity: spec.envMapIntensity,
  });
  const ringGlass = new THREE.MeshPhysicalMaterial({
    ...glassLike, color: spec.ringColor, attenuationColor: new THREE.Color(spec.ringAttenuationColor), attenuationDistance: 0.68 * SIZE, transmission: 0.68, thickness: 0.9, ior: 1.48, metalness: 0.12,
    iridescenceIOR: 1.42, iridescenceThicknessMinimum: 180, iridescenceThicknessMaximum: 620, envMapIntensity: spec.ringEnvMapIntensity,
  });
  // A leg is as thick as a ring, not as the pad, and is modelled at its real size.
  const legGlass = glass.clone();
  legGlass.thickness = 1;
  legGlass.envMapIntensity = spec.envMapIntensity * 0.55;
  // So thin, a mirror-sharp studio would only stripe it.
  legGlass.roughness = 0.24;
  legGlass.clearcoatRoughness = 0.12;
  legGlass.clearcoat = 0.6;
  const core = new THREE.MeshStandardMaterial({ color: spec.coreColor, emissive: spec.coreEmissive, emissiveIntensity: spec.coreEmissiveIntensity, roughness: 0.2, metalness: 0.22 });
  const ink = new THREE.MeshPhysicalMaterial({ color: 0x040b08, roughness: 0.24, clearcoat: 0.35, clearcoatRoughness: 0.14, envMapIntensity: 0.25, transparent: true });
  const cavity = new THREE.MeshStandardMaterial({ color: 0x050e0b, roughness: 0.85, envMapIntensity: 0.08, transparent: true });
  const light = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true });

  // ---- the body, as the engine builds it ----
  const body = new THREE.Group();
  const model = new THREE.Group();
  model.scale.setScalar(SIZE);
  model.position.y = (PAD_RY - PAD_Y) * SIZE;
  body.add(model);
  const add = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, to: THREE.Object3D = model) => {
    const o = new THREE.Mesh(g, m);
    o.position.set(x, y, z);
    to.add(o);
    return o;
  };
  add(createSmoothSquircleGeometry(PAD_RX, PAD_RY, PAD_RZ, 56, 28), glass, 0, PAD_Y);
  add(createSmoothSquircleGeometry(PAD_RX * 0.78, PAD_RY * 0.78, PAD_RZ * 0.62, 32, 16), core, 0, PAD_Y);
  const hole = new THREE.CircleGeometry(0.122, 28);
  const holeRim = new THREE.TorusGeometry(0.121, 0.024, 14, 28);
  for (const x of RING_XS) {
    add(createRingGeometry(x), ringGlass);
    const z = superellipsoidZ(x, 0.56 - PAD_Y) - 0.008;
    add(hole, ink, x, 0.56, z).rotation.x = -0.22;
    add(holeRim, ink, x, 0.56, z - 0.005).rotation.x = -0.22;
    add(hole, ink, x, 0.56, -z).rotation.set(0.22, Math.PI, 0);
    add(holeRim, ink, x, 0.56, -(z - 0.005)).rotation.x = 0.22;
  }
  const faceAt = new THREE.Group();
  faceAt.position.set(0, PAD_Y, superellipsoidZ(0, 0.04) + 0.012);
  model.add(faceAt);
  const face = createDefaultFace(faceAt, ink, cavity, light, spec);
  face.snap("neutral", spec);

  // ---- the legs: the same glass around the same core ----
  const legs = [0, 1].map(() => [new Limb(legGlass, 0.36, 0.115, 0.095), new Limb(core, 0.36, 0.088, 0.07)] as const);
  const shoe = new THREE.CapsuleGeometry(0.108, 0.12, 14, 28).rotateX(Math.PI / 2);
  const inner = new THREE.CapsuleGeometry(0.08, 0.12, 10, 20).rotateX(Math.PI / 2);
  const feet = [0, 1].map(() => {
    const f = new THREE.Group();
    f.scale.set(1.08, 0.78, 1);
    add(shoe, legGlass, 0, 0, 0, f);
    add(inner, core, 0, 0, 0, f);
    return f;
  });
  const stand = new THREE.Group();
  stand.matrixAutoUpdate = false;
  stand.add(body, ...legs.flat().map((l) => l.mesh), ...feet);
  own.add(stand);

  // ---- in the game's world: the board, and the place where it stands ----
  const root = new THREE.Group();
  const board = makeBoard();
  const person = new THREE.Group();
  root.add(board.group, person);

  // ---- its picture, set into the sea ----
  const to = new THREE.WebGLRenderTarget(448, 448, { type: THREE.HalfFloatType, samples: 4 });
  to.depthTexture = new THREE.DepthTexture(448, 448, THREE.FloatType);
  const quad = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0),
    new THREE.ShaderMaterial({
      uniforms: { uT: { value: to.texture }, uZ: { value: to.depthTexture }, uBox: { value: new THREE.Vector4() }, uPx: { value: 1 / 448 } },
      vertexShader: "uniform vec4 uBox; varying vec2 vUv; void main() { vUv = position.xy; gl_Position = vec4(uBox.xy + position.xy * uBox.zw, 0.0, 1.0); }",
      fragmentShader: /* glsl */ `
varying vec2 vUv; uniform sampler2D uT, uZ; uniform float uPx;
// The landing's tone: ACES filmic at 1.2, as three.js has it.
vec3 aces(vec3 c) {
  c *= 1.2 / 0.6;
  c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
  return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c, 0.0, 1.0);
}
/** The light that the camera's grade turns into this colour (grade in lens.ts, backwards): the mascot keeps its own. */
vec3 ungrade(vec3 want) {
  vec3 q = want; for (int i = 0; i < 5; i++) q -= (mix(q, q * q * (3.0 - 2.0 * q), 0.42) - want) / (0.58 + 2.52 * q * (1.0 - q));
  q = pow(clamp(q, 0.0, 1.0), vec3(2.2)); vec3 hi = 0.42 - 0.72 * log(max(1.0 - (q - 0.42) / 0.58, 0.02)); q = mix(q, hi, step(0.42, q)) / 1.04;
  float y = dot(q, vec3(0.2126, 0.7152, 0.0722)); vec3 c = q;
  for (int i = 0; i < 5; i++) { c = q / (mix(0.72, 1.06, smoothstep(0.0, 0.34, y)) * mix(vec3(0.93, 1.0, 1.06), vec3(1.06, 1.0, 0.92), smoothstep(0.03, 0.7, y))); y = dot(c, vec3(0.2126, 0.7152, 0.0722)); }
  return max(mix(vec3(y), c, 1.0 / 1.3), 0.0);
}
void main() {
  vec4 c = texture2D(uT, vUv); if (c.a < 0.004) discard;
  float z = 1.0; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) z = min(z, texture2D(uZ, vUv + vec2(x, y) * uPx).r);
  gl_FragDepth = z; gl_FragColor = vec4(ungrade(pow(aces(c.rgb), vec3(1.0 / 2.2))), c.a);
}`,
      transparent: true, toneMapped: false,
      // Over the sea; alpha 0 tells the camera's motion blur to leave it alone.
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.ZeroFactor,
    }),
  );
  quad.frustumCulled = false;
  quad.renderOrder = 10;
  const eye = new THREE.PerspectiveCamera();
  const at = new THREE.Vector3();

  const s = {
    hip: new Spring(0.3, 190, 15), roll: new Spring(0, 90, 10), twist: new Spring(0.7, 90, 12), pitch: new Spring(0, 100, 11), side: new Spring(0, 110, 13), squash: new Spring(1, 300, 12),
    look: new Spring(0, 90, 13), up: new Spring(0, 90, 13),
  };
  const [a, b, pole] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let last = 0.3;
  let landed = 0;
  let flew = false;
  return {
    root,
    board: board.group,
    person,
    quad,
    /** What `compiled` needs of it. */
    own: [own, eye] as [THREE.Scene, THREE.Camera],
    /** The studio its glass mirrors. */
    bake() {
      env = createStudioEnvironment(r, spec, "classic", 256);
      own.environment = env.texture;
      r.setRenderTarget(null);
    },
    /** Its picture's side in dots. */
    size(side: number) {
      to.setSize(side, side);
      quad.material.uniforms.uPx!.value = 1 / side;
    },
    pose(p: Pose, dt: number) {
      const { t, air, grab, lean, lost } = p;
      core.emissiveIntensity = spec.coreEmissiveIntensity * (1 + p.glow * 0.35);
      const bob = Math.sin(t * 7.3) * 0.012 + Math.sin(t * 11.1) * 0.007;
      const hip = s.hip.to(0.35 - p.crouch * 0.15 - grab * 0.05 + bob * (1 - air), dt);
      // No arms: it keeps its balance with the whole body.
      const roll = s.roll.to(-lean * 0.34 + Math.sin(t * 3.1) * 0.03 * (1 - air), dt);
      const twist = s.twist.to(0.68 - lean * 0.45 + grab * (p.hold === 1 ? 0.4 : p.hold === 2 ? -0.4 : 0), dt);
      const pitch = s.pitch.to(p.crouch * 0.12 + grab * 0.26 + Math.sin(t * 2.3) * 0.02, dt);
      const side = s.side.to(-lean * 0.09, dt);
      const quick = (hip - last) / Math.max(dt, 0.004);
      last = hip;
      const sq = s.squash.to(1 - p.crouch * 0.08 + Math.max(-0.22, Math.min(0.16, quick * 0.1)), dt);
      body.position.set(side, hip, 0.02);
      body.rotation.set(0, 0, 0);
      body.rotateZ(roll);
      body.rotateY(twist);
      body.rotateX(pitch);
      body.scale.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq));
      body.updateMatrix();

      if (flew && air < 0.5) landed = t;
      flew = air > 0.5;
      const mood: Expression = lost > 0 ? "dizzy" : flew ? "happy" : t - landed < 1.1 && landed > 0 ? "wink" : Math.abs(lean) > 0.35 ? "smile" : "neutral";
      const wink = t % 3.9;
      face.step(mood, spec, wink < 0.13 ? 0.12 + Math.abs(wink - 0.065) * 13 : 1, t, dt);
      // The face slides over the pad to where it looks, as on the landing.
      faceAt.position.x = s.look.to(Math.max(-1, Math.min(1, lean * 1.4)) * 0.075, dt);
      faceAt.position.y = PAD_Y + s.up.to(air ? -0.05 : 0.02, dt);

      for (const i of [0, 1] as const) {
        const w = i ? 1 : -1;
        a.set(w * 0.22, 0.09, 0).applyMatrix4(body.matrix);
        b.set(i ? -0.01 : 0.02, 0.085, i ? -0.25 : 0.29);
        if (lost > 0) b.set(a.x + w * 0.08, a.y - 0.24, a.z + Math.sin(t * 15 + i * 3) * 0.16);
        pole.set(w * 0.3, 0, 0.9).applyQuaternion(body.quaternion).normalize();
        for (const l of legs[i]!) l.set(a, b, pole);
        const toe = i ? 0.95 : 1.25;
        feet[i]!.position.copy(b).addScaledVector(pole.set(Math.sin(toe), 0, Math.cos(toe)), 0.035);
        feet[i]!.rotation.y = toe;
      }
    },
    /** Draws it as `camera` sees it; `quad` then stands in the world for it. */
    draw(camera: THREE.PerspectiveCamera, w: number, h: number) {
      person.updateWorldMatrix(true, false);
      stand.matrix.copy(person.matrixWorld);
      stand.matrixWorldNeedsUpdate = true;
      at.set(0, 0.62, 0).applyMatrix4(person.matrixWorld);
      studio.position.copy(at);
      const yaw = Math.atan2(camera.matrixWorld.elements[8]!, camera.matrixWorld.elements[10]!);
      studio.rotation.y = own.environmentRotation.y = yaw;
      const away = at.distanceTo(camera.position);
      const v = at.applyMatrix4(camera.matrixWorldInverse);
      quad.visible = v.z < -1.2;
      if (!quad.visible) return;
      const px = Math.min(h, ((1.15 / away) * 1.12 * h) / Math.tan((camera.fov * Math.PI) / 360));
      v.applyMatrix4(camera.projectionMatrix);
      const [x0, y0] = [(v.x * 0.5 + 0.5) * w - px / 2, (0.5 - v.y * 0.5) * h - px / 2];
      eye.copy(camera, false);
      eye.setViewOffset(w, h, x0, y0, px, px);
      eye.updateMatrixWorld();
      (quad.material.uniforms.uBox!.value as THREE.Vector4).set((x0 / w) * 2 - 1, 1 - ((y0 + px) / h) * 2, (px / w) * 2, (px / h) * 2);
      r.setRenderTarget(to);
      r.setClearColor(0, 0);
      r.clear();
      r.render(own, eye);
      r.setRenderTarget(null);
    },
    dispose() {
      own.traverse((o) => o instanceof THREE.Mesh && o.geometry.dispose());
      for (const m of [glass, ringGlass, legGlass, core, ink, cavity, light, quad.material]) m.dispose();
      face.dispose();
      env?.dispose();
      quad.geometry.dispose();
      to.depthTexture?.dispose();
      to.dispose();
      board.dispose();
    },
  };
}
