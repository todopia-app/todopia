import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Raycaster,
  Shape,
  TorusGeometry,
  Vector2,
} from "three";
import { PAD_Y, stepSpring } from "../math";
import type {
  EnvPanelSpec,
  MascotHost,
  MascotThemeDefinition,
  MascotThemePlugin,
  MascotThemeSpec,
  Spring1D,
} from "../types";
import { createNordicMascotSound } from "./nordic-sound";

const NORDIC_PANELS: EnvPanelSpec[] = [
  { pos: [-5.2, 6.4, 5.8], scale: [8.4, 2.8, 0.2], color: 0xf7faff, intensity: 5.2 },
  { pos: [7.6, 2.0, 4.0], scale: [2.6, 8.0, 0.2], color: 0xdbe6f5, intensity: 4.6 },
  { pos: [-8.5, -2.0, 3.2], scale: [3.6, 7.0, 0.2], color: 0xb6c7de, intensity: 4.0 },
  { pos: [4.2, 8.4, -1.5], scale: [6.8, 2.8, 0.2], color: 0xeef4fc, intensity: 4.4 },
  { pos: [0.2, -8.2, 4.5], scale: [9.0, 2.8, 0.2], color: 0xa4b6cf, intensity: 3.6 },
  { pos: [-1.5, 3.8, -8.6], scale: [8.8, 3.6, 0.2], color: 0xffffff, intensity: 4.8 },
  { pos: [7.2, -5.0, -3.2], scale: [4.4, 3.0, 0.2], color: 0xc2d1e6, intensity: 3.1 },
];

const SPEC: MascotThemeSpec = {
  id: "nordic",
  glassColor: 0xe6edf5,
  attenuationColor: 0x8ea1ba,
  attenuationDistance: 1.0,
  ringColor: 0x454e59,
  ringAttenuationColor: 0x1b2028,
  coreColor: 0xd9e3ef,
  coreEmissive: 0xa2b3c9,
  coreEmissiveIntensity: 0.56,
  envDomeColor: 0x141b24,
  envMapIntensity: 2.15,
  ringEnvMapIntensity: 1.9,
  ambientColor: 0xf2f7ff,
  ambientIntensity: 0.54,
  keyIntensity: 2.35,
  rimColor: 0xd6e6ff,
  rimIntensity: 2.8,
  bounceColor: 0xaec2dc,
  bounceIntensity: 2.7,
  sparkleColor: 0xffffff,
  sparkleIntensity: 2.3,
  iridescenceThickness: [140, 420],
  envPanels: NORDIC_PANELS,
  floatSpeed: 1.7,
  floatAmp: 0.048,
  useSereneHappy: true,
};

function createNordicPlugin(host: MascotHost, initiallyActive: boolean): MascotThemePlugin {
  const disposables: Array<{ dispose(): void }> = [];
  const sound = createNordicMascotSound(initiallyActive);
  let active = initiallyActive;
  const raycaster = new Raycaster();
  const pointerNdc = new Vector2();

  const graphiteMat = new MeshPhysicalMaterial({
    color: new Color(0x3a414b),
    emissive: new Color(0x181c22),
    emissiveIntensity: 0.2,
    roughness: 0.2,
    metalness: 0.82,
    clearcoat: 0.85,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.75,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const dialMat = new MeshPhysicalMaterial({
    color: new Color(0xf0f4f8),
    emissive: new Color(0xc7d2e0),
    emissiveIntensity: 0.25,
    roughness: 0.18,
    metalness: 0.05,
    clearcoat: 0.9,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.25,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const steelMat = new MeshPhysicalMaterial({
    color: new Color(0xcbd3de),
    roughness: 0.16,
    metalness: 0.88,
    clearcoat: 0.85,
    envMapIntensity: 1.85,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const crimsonMat = new MeshPhysicalMaterial({
    color: new Color(0xd1423a),
    emissive: new Color(0x7a1c17),
    emissiveIntensity: 0.34,
    roughness: 0.2,
    metalness: 0.12,
    clearcoat: 0.9,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.4,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });
  const haloRingMat = new MeshStandardMaterial({
    color: new Color(0x7b8899),
    emissive: new Color(0x4b5666),
    emissiveIntensity: 0.35,
    roughness: 0.28,
    metalness: 0.65,
    transparent: true,
    opacity: 0.82,
    depthWrite: true,
  });
  const haloNorthMat = new MeshStandardMaterial({
    color: new Color(0xd6453c),
    emissive: new Color(0x9e241d),
    emissiveIntensity: 0.45,
    roughness: 0.22,
    metalness: 0.15,
    transparent: true,
    opacity: 0.96,
    depthWrite: true,
  });
  disposables.push(graphiteMat, dialMat, steelMat, crimsonMat, haloRingMat, haloNorthMat);

  // 1. Machined Scandinavian pocket compass
  const compass = new Group();
  const bezelGeo = new TorusGeometry(0.27, 0.036, 16, 36);
  compass.add(new Mesh(bezelGeo, graphiteMat));
  const bailGeo = new TorusGeometry(0.064, 0.018, 12, 20);
  const bail = new Mesh(bailGeo, graphiteMat);
  bail.position.set(0, 0.33, 0);
  compass.add(bail);
  const dialGeo = new CylinderGeometry(0.258, 0.258, 0.038, 32);
  dialGeo.rotateX(Math.PI / 2);
  const dial = new Mesh(dialGeo, dialMat);
  dial.position.z = -0.004;
  compass.add(dial);

  const tickGeo = new BoxGeometry(0.022, 0.056, 0.012);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const tick = new Mesh(tickGeo, i === 0 ? crimsonMat : graphiteMat);
    tick.position.set(Math.sin(a) * 0.2, Math.cos(a) * 0.2, 0.02);
    tick.rotation.z = -a;
    compass.add(tick);
  }

  const needle = new Group();
  const halfShape = new Shape();
  halfShape.moveTo(0, 0.195);
  halfShape.lineTo(0.044, 0);
  halfShape.lineTo(-0.044, 0);
  halfShape.closePath();
  const halfGeo = new ExtrudeGeometry(halfShape, {
    depth: 0.012,
    bevelEnabled: true,
    bevelThickness: 0.006,
    bevelSize: 0.004,
    bevelSegments: 2,
  });
  halfGeo.translate(0, 0, -0.006);
  const northHalf = new Mesh(halfGeo, crimsonMat);
  const southHalf = new Mesh(halfGeo, graphiteMat);
  southHalf.rotation.z = Math.PI;
  const pinGeo = new CylinderGeometry(0.034, 0.034, 0.028, 16);
  pinGeo.rotateX(Math.PI / 2);
  const pin = new Mesh(pinGeo, steelMat);
  pin.position.z = 0.006;
  needle.add(northHalf, southHalf, pin);
  needle.position.z = 0.032;
  compass.add(needle);
  disposables.push(bezelGeo, bailGeo, dialGeo, tickGeo, halfGeo, pinGeo);

  const compassBaseRotX = -0.08;
  const compassBaseRotY = -0.22;
  const compassBaseRotZ = 0.14;
  compass.position.set(-0.98, PAD_Y + 0.68, 0.22);
  compass.rotation.set(compassBaseRotX, compassBaseRotY, compassBaseRotZ);
  compass.scale.setScalar(0.94);
  compass.visible = initiallyActive;
  host.spinPivot.add(compass);

  // 2. Architectural compass-dial halo behind the mascot
  const halo = new Group();
  const haloRadius = 1.44;
  const haloRingGeo = new TorusGeometry(haloRadius, 0.011, 10, 72);
  halo.add(new Mesh(haloRingGeo, haloRingMat));
  const majorTickGeo = new BoxGeometry(0.022, 0.12, 0.012);
  const minorTickGeo = new BoxGeometry(0.014, 0.068, 0.012);
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI * 2) / 12;
    const isCardinal = i % 3 === 0;
    const tick = new Mesh(isCardinal ? majorTickGeo : minorTickGeo, i === 0 ? haloNorthMat : haloRingMat);
    const r = haloRadius - (isCardinal ? 0.06 : 0.035);
    tick.position.set(Math.sin(a) * r, Math.cos(a) * r, 0);
    tick.rotation.z = -a;
    halo.add(tick);
  }
  const northShape = new Shape();
  northShape.moveTo(0, 0.11);
  northShape.lineTo(0.062, -0.03);
  northShape.lineTo(0, 0.005);
  northShape.lineTo(-0.062, -0.03);
  northShape.closePath();
  const northGeo = new ExtrudeGeometry(northShape, {
    depth: 0.014,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.004,
    bevelSegments: 2,
  });
  northGeo.translate(0, 0, -0.007);
  const northMark = new Mesh(northGeo, haloNorthMat);
  northMark.position.set(0, haloRadius + 0.095, 0.005);
  halo.add(northMark);
  disposables.push(haloRingGeo, majorTickGeo, minorTickGeo, northGeo);

  let isCompact = host.isCompact();
  let lastSurroundings = isCompact ? 0 : 1;

  halo.position.set(0, 0.04, -0.48);
  halo.visible = initiallyActive && !isCompact;
  host.mascotRoot.add(halo);

  const propsSpring: Spring1D = { value: initiallyActive ? 1 : 0, velocity: 0, target: initiallyActive ? 1 : 0 };
  const needleAngleSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const haloAngleSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  let wasDizzy = false;

  function hitTestCompass(clientX: number, clientY: number): boolean {
    if (!active || !compass.visible) return false;
    const rect = host.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    pointerNdc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -(((clientY - rect.top) / rect.height) * 2 - 1),
    );
    host.scene.updateMatrixWorld(true);
    raycaster.setFromCamera(pointerNdc, host.camera);
    return raycaster.intersectObject(compass, true).length > 0;
  }

  return {
    id: SPEC.id,
    setActive(nextActive, immediate) {
      active = nextActive;
      if (!nextActive) wasDizzy = false;
      sound.setActive(nextActive);
      propsSpring.target = nextActive ? 1 : 0;
      if (immediate) {
        propsSpring.value = propsSpring.target;
        propsSpring.velocity = 0;
        const show = propsSpring.value > 0.02;
        const showExt = show && !isCompact && lastSurroundings > 0.001;
        compass.visible = show;
        halo.visible = showExt;
        compass.scale.setScalar(propsSpring.value * 0.94);
        halo.scale.setScalar(propsSpring.value * lastSurroundings);
      }
    },
    onCompactChange(compact) {
      isCompact = compact;
    },
    onActivateSpin() {
      needleAngleSpring.velocity = -22;
      if (!isCompact) haloAngleSpring.velocity = 8.5;
    },
    hitTestInteractive(clientX, clientY) {
      if (isCompact) return false;
      return hitTestCompass(clientX, clientY);
    },
    onClick(clickCount, _now, clientX, clientY) {
      if (isCompact) return false;
      const dir = clickCount % 2 === 1 ? 1 : -1;

      if (clientX !== undefined && clientY !== undefined && hitTestCompass(clientX, clientY)) {
        wasDizzy = false;
        sound.stopDizzy();
        needleAngleSpring.velocity += -dir * 30;
        haloAngleSpring.velocity += dir * 6.5;
        host.hopSpring.velocity = 2.2;
        host.squashSpring.value = 0.92;
        host.squashSpring.velocity = 4.6;
        host.setExpression(dir > 0 ? "happy" : "wink", 1250);
        sound.playCompassTap(dir);
        return true;
      }

      host.hopSpring.velocity = 3.8;
      host.squashSpring.value = 0.88;
      host.squashSpring.velocity = 6.6;
      needleAngleSpring.velocity += -dir * 24;
      haloAngleSpring.velocity += dir * 9.0;

      if (clickCount >= 4) {
        host.setExpression("dizzy", 2100);
        host.spinVel.y = (Math.random() > 0.5 ? 1 : -1) * 14.0;
        host.spinVel.z = (Math.random() - 0.5) * 2.8;
        host.resetClickCount();
        wasDizzy = true;
        sound.playDizzySpin();
      } else if (clickCount % 2 === 1) {
        wasDizzy = false;
        sound.stopDizzy();
        host.setExpression("happy", 1500);
        host.spinVel.y = 10.4;
        host.spinVel.x = -1.2;
        sound.playBodyTap(clickCount);
      } else {
        wasDizzy = false;
        sound.stopDizzy();
        host.setExpression("wink", 1350);
        host.spinVel.y = -10.0;
        host.spinVel.z = 1.2;
        sound.playBodyTap(clickCount);
      }
      return true;
    },
    onDrag(mx, my) {
      const speed = Math.hypot(mx, my);
      if (speed <= 1.5) return;
      needleAngleSpring.velocity -= mx * 0.42;
      haloAngleSpring.velocity += mx * 0.14;
      sound.playBezelDrag(speed, performance.now());
    },
    onPointerEnter() {
      needleAngleSpring.velocity += 7.5;
      haloAngleSpring.velocity -= 2.4;
      sound.playHover(performance.now(), false);
    },
    onVisibilityChange(visible) {
      sound.setViewportVisible(visible);
    },
    onFrame(frame) {
      const { t, dt, lookX, lookY, isHovered, activeExpression, compact, surroundings } = frame;
      isCompact = compact;
      lastSurroundings = surroundings;

      const nordicScale = Math.max(0, stepSpring(propsSpring, 195, 14, dt));
      const show = nordicScale > 0.015;
      const showExt = show && surroundings > 0.001;
      compass.visible = show;
      halo.visible = showExt;
      if (show) {
        compass.scale.setScalar(nordicScale * 0.94);
        compass.rotation.set(
          compassBaseRotX,
          compassBaseRotY + Math.sin(t * 1.2) * 0.03,
          compassBaseRotZ + Math.sin(t * 1.45) * 0.03,
        );

        if (activeExpression === "dizzy") {
          if (!wasDizzy) {
            wasDizzy = true;
            sound.playDizzySpin();
          }
          needleAngleSpring.value += dt * 14;
          needleAngleSpring.velocity = 0;
        } else {
          if (wasDizzy) {
            wasDizzy = false;
            sound.stopDizzy();
          }
          needleAngleSpring.target = isHovered
            ? -Math.atan2(lookX, Math.max(0.25, -lookY + 0.65)) * 0.68
            : Math.sin(t * 0.95) * 0.07 - lookX * 0.34;
          stepSpring(needleAngleSpring, 68, 4.4, dt);
        }
        needle.rotation.z = needleAngleSpring.value;

        if (showExt) {
          haloAngleSpring.target = isHovered ? -lookX * 0.14 : Math.sin(t * 0.6) * 0.04;
          const haloAngle = stepSpring(haloAngleSpring, 85, 7.2, dt);
          halo.scale.setScalar(nordicScale * surroundings);
          halo.rotation.z = haloAngle;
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
      compass.visible = show;
      halo.visible = showExt;
      if (show) compass.scale.setScalar(propsSpring.value * 0.94);
      if (showExt) halo.scale.setScalar(propsSpring.value * surr);
    },
    dispose() {
      sound.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}

export const nordicTheme: MascotThemeDefinition = {
  spec: SPEC,
  createPlugin: createNordicPlugin,
};
