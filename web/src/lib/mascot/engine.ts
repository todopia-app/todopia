import {
  ACESFilmicToneMapping,
  AmbientLight,
  CircleGeometry,
  Color,
  DirectionalLight,
  Euler,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PointLight,
  Quaternion,
  Raycaster,
  Scene,
  SRGBColorSpace,
  TorusGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  type TubeGeometry,
} from "three";
import { compileBeside } from "./compile";
import { createDefaultFace } from "./face";
import {
  createRingGeometry,
  createSmoothSquircleGeometry,
  createStudioEnvironment,
  PAD_RX,
  PAD_RY,
  PAD_RZ,
  PAD_Y,
  RING_XS,
  stepSpring,
  superellipsoidZ,
} from "./math";
import {
  getLoadedMascotTheme,
  isMascotThemeLoaded,
  loadMascotTheme,
  resolveDefaultMascotTheme,
} from "./themes";
import { setMascotSoundAllowed } from "./audio";
import { isIdle } from "./idle";
import { isSurroundingsSettled, stepSurroundings } from "./surroundings";
import type {
  Expression,
  FrameEffects,
  MascotHost,
  MascotLighting,
  MascotMountOptions,
  MascotThemeDefinition,
  MascotThemePlugin,
  MascotThemeSpec,
  SeatedMascotHandle,
  Spring1D,
} from "./types";

/** Let go within this of its last turn, a dragged mascot swings on (ms). */
const SWING_MS = 60;
/** From this speed (rad/s) it spins freely; it is also what makes it dizzy. */
const FREE_SPIN = 9.5;
const BASE_FOV_DEG = 29;
const BASE_TAN_HALF_FOV = Math.tan(((BASE_FOV_DEG / 2) * Math.PI) / 180);

function deriveSoftGroundColor(theme: MascotThemeSpec, out = new Color()): Color {
  return out.setHex(theme.envDomeColor).lerp(new Color(theme.attenuationColor), 0.35);
}

interface MascotLightRig {
  readonly clearcoatRoughness: number;
  applyTheme(theme: MascotThemeSpec, snap: boolean): void;
  stepColors(colorLerp: number): void;
  stepEnvRotation(scene: Scene, t: number): void;
  configureMeshes(padMesh: Mesh, coreMesh: Mesh, ringMeshes: readonly Mesh[]): void;
}

function createMascotLightRig(
  scene: Scene,
  renderer: WebGLRenderer,
  initialTheme: MascotThemeSpec,
  lighting: MascotLighting,
): MascotLightRig {
  const targetRimColor = new Color(initialTheme.rimColor);
  const targetBounceColor = new Color(initialTheme.bounceColor);
  const targetAccentColor = new Color(initialTheme.sparkleColor);

  if (lighting === "soft") {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;

    const targetSkyColor = new Color(initialTheme.ambientColor);
    const targetGroundColor = deriveSoftGroundColor(initialTheme);

    const hemiLight = new HemisphereLight(
      initialTheme.ambientColor,
      deriveSoftGroundColor(initialTheme),
      initialTheme.ambientIntensity * 1.15,
    );
    const keyLight = new DirectionalLight(0xffffff, initialTheme.keyIntensity * 0.85);
    keyLight.position.set(-4.8, 7.6, 2.2);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(512, 512);
    keyLight.shadow.camera.left = -1.75;
    keyLight.shadow.camera.right = 1.75;
    keyLight.shadow.camera.top = 1.85;
    keyLight.shadow.camera.bottom = -1.65;
    keyLight.shadow.camera.near = 1.5;
    keyLight.shadow.camera.far = 14;
    keyLight.shadow.bias = -0.0008;
    keyLight.shadow.normalBias = 0.025;
    keyLight.shadow.radius = 4.5;

    const rimLight = new DirectionalLight(initialTheme.rimColor, initialTheme.rimIntensity);
    rimLight.position.set(5.0, 2.0, -3.2);

    const counterRimLight = new DirectionalLight(initialTheme.sparkleColor, initialTheme.sparkleIntensity * 0.35);
    counterRimLight.position.set(-4.4, -0.8, -3.2);

    const bounceLight = new PointLight(initialTheme.bounceColor, initialTheme.bounceIntensity * 0.55, 14, 1.5);
    bounceLight.position.set(0.2, -5.8, -0.4);

    scene.add(hemiLight, keyLight, rimLight, counterRimLight, bounceLight);

    return {
      clearcoatRoughness: 0.025,
      applyTheme(theme, snap) {
        targetSkyColor.setHex(theme.ambientColor);
        deriveSoftGroundColor(theme, targetGroundColor);
        targetRimColor.setHex(theme.rimColor);
        targetBounceColor.setHex(theme.bounceColor);
        targetAccentColor.setHex(theme.sparkleColor);

        hemiLight.intensity = theme.ambientIntensity * 1.15;
        keyLight.intensity = theme.keyIntensity * 0.85;
        rimLight.intensity = theme.rimIntensity;
        counterRimLight.intensity = theme.sparkleIntensity * 0.35;
        bounceLight.intensity = theme.bounceIntensity * 0.55;

        if (snap) {
          hemiLight.color.copy(targetSkyColor);
          hemiLight.groundColor.copy(targetGroundColor);
          rimLight.color.copy(targetRimColor);
          counterRimLight.color.copy(targetAccentColor);
          bounceLight.color.copy(targetBounceColor);
        }
      },
      stepColors(colorLerp) {
        hemiLight.color.lerp(targetSkyColor, colorLerp);
        hemiLight.groundColor.lerp(targetGroundColor, colorLerp);
        rimLight.color.lerp(targetRimColor, colorLerp);
        counterRimLight.color.lerp(targetAccentColor, colorLerp);
        bounceLight.color.lerp(targetBounceColor, colorLerp);
      },
      stepEnvRotation(targetScene, t) {
        targetScene.environmentRotation.y = Math.sin(t * 0.45) * 0.14;
        targetScene.environmentRotation.x = Math.cos(t * 0.35) * 0.05;
      },
      configureMeshes(padMesh, coreMesh, ringMeshes) {
        padMesh.receiveShadow = true;
        coreMesh.receiveShadow = true;
        for (const ringMesh of ringMeshes) {
          ringMesh.castShadow = true;
        }
      },
    };
  }

  // `"classic"` default studio lights
  const targetAmbientColor = new Color(initialTheme.ambientColor);
  const ambient = new AmbientLight(initialTheme.ambientColor, initialTheme.ambientIntensity);
  const keyLight = new DirectionalLight(0xffffff, initialTheme.keyIntensity);
  keyLight.position.set(-3.4, 5.0, 5.2);
  const rimLight = new DirectionalLight(initialTheme.rimColor, initialTheme.rimIntensity);
  rimLight.position.set(4.5, 2.6, -3.5);
  const bounceLight = new PointLight(initialTheme.bounceColor, initialTheme.bounceIntensity, 12);
  bounceLight.position.set(0.2, -3.2, 2.8);
  const sparkleLight = new PointLight(initialTheme.sparkleColor, initialTheme.sparkleIntensity, 10);
  sparkleLight.position.set(-3.8, 2.2, 3.2);
  scene.add(ambient, keyLight, rimLight, bounceLight, sparkleLight);

  return {
    clearcoatRoughness: 0.02,
    applyTheme(theme, snap) {
      targetAmbientColor.setHex(theme.ambientColor);
      targetRimColor.setHex(theme.rimColor);
      targetBounceColor.setHex(theme.bounceColor);
      targetAccentColor.setHex(theme.sparkleColor);

      ambient.intensity = theme.ambientIntensity;
      keyLight.intensity = theme.keyIntensity;
      rimLight.intensity = theme.rimIntensity;
      bounceLight.intensity = theme.bounceIntensity;
      sparkleLight.intensity = theme.sparkleIntensity;

      if (snap) {
        ambient.color.copy(targetAmbientColor);
        rimLight.color.copy(targetRimColor);
        bounceLight.color.copy(targetBounceColor);
        sparkleLight.color.copy(targetAccentColor);
      }
    },
    stepColors(colorLerp) {
      ambient.color.lerp(targetAmbientColor, colorLerp);
      rimLight.color.lerp(targetRimColor, colorLerp);
      bounceLight.color.lerp(targetBounceColor, colorLerp);
      sparkleLight.color.lerp(targetAccentColor, colorLerp);
    },
    stepEnvRotation(targetScene, t) {
      targetScene.environmentRotation.y = Math.sin(t * 0.5) * 0.24;
      targetScene.environmentRotation.x = Math.cos(t * 0.38) * 0.08;
    },
    configureMeshes() {
      // Classic lighting renders without shadow maps.
    },
  };
}

export function mountMascot3D(
  container: HTMLElement,
  initialThemeId: string | null = null,
  onReady?: () => void,
  options?: MascotMountOptions,
): SeatedMascotHandle | null {
  const lighting: MascotLighting = options?.lighting === "soft" ? "soft" : "classic";
  const seat = options?.seat;
  const lowDetail = options?.lowDetail ?? false;
  let renderer: WebGLRenderer;
  try {
    renderer = seat?.renderer ?? new WebGLRenderer({
      antialias: true,
      alpha: true,
      // The landing's hero wants the fast GPU; the app's small mascot asks for the low-power one (review I6: a dual-GPU
      // Mac would keep its discrete GPU awake for a planner open all day).
      powerPreference: options?.powerPreference ?? "high-performance",
    });
  } catch {
    return null;
  }

  const canvas = seat ? document.createElement("canvas") : renderer.domElement;
  canvas.className = "hero-mascot-canvas";
  canvas.setAttribute("aria-hidden", "true");

  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const camera = new PerspectiveCamera(BASE_FOV_DEG, 1, 0.1, 40);
  camera.position.set(0, 0.06, 6.05);
  camera.lookAt(0, 0.01, 0);

  /** False until the shaders are compiled (`begin`): nothing is drawn before, which would hold the page for them. */
  let compiled = false;
  /** The WebGL context is lost: the canvas is blank, whatever is drawn, until it is restored. */
  let contextLost = false;
  const draw = () => {
    if (!compiled) return;
    if (seat) seat.draw(scene, camera, canvas);
    else renderer.render(scene, camera);
  };
  const requestFrame = (callback: FrameRequestCallback) => (seat ? seat.request(callback) : requestAnimationFrame(callback));

  const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
  const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  let isDark = darkQuery.matches;
  let reducedMotion = motionQuery.matches;
  let activeThemeId: string | null = initialThemeId;
  const initialLoaded = getLoadedMascotTheme(activeThemeId, isDark);
  let currentDef: MascotThemeDefinition = initialLoaded ?? resolveDefaultMascotTheme(isDark);
  let currentTheme: MascotThemeSpec = currentDef.spec;
  container.dataset.mascotTheme = currentTheme.id;
  container.dataset.mascotLighting = lighting;

  let envRT = createStudioEnvironment(renderer, currentTheme, lighting, lowDetail ? 128 : 256);
  scene.environment = envRT.texture;

  // Studio lights (morph smoothly between themes)
  const lightRig = createMascotLightRig(scene, renderer, currentTheme, lighting);
  const eerieLight = new PointLight(0xb2ff59, currentTheme.customCoreGlow ? 1.8 : 0, 5.5);
  eerieLight.position.set(0, -0.05, 1.0);
  // Subtle emerald under-glow mimicking light reflected off the primary CTA button below the mascot.
  const underGlowLight = new PointLight(0x10e89b, 0, 7.5);
  underGlowLight.position.set(0, -2.4, 2.2);
  scene.add(eerieLight, underGlowLight);

  // Core blown-glass / crystal materials
  const glassMaterial = new MeshPhysicalMaterial({
    color: new Color(currentTheme.glassColor),
    attenuationColor: new Color(currentTheme.attenuationColor),
    attenuationDistance: currentTheme.attenuationDistance,
    transmission: 0.84,
    thickness: 2.0,
    ior: 1.52,
    roughness: 0.035,
    metalness: 0.1,
    clearcoat: 1.0,
    clearcoatRoughness: lightRig.clearcoatRoughness,
    iridescence: 1.0,
    iridescenceIOR: 1.4,
    iridescenceThicknessMinimum: currentTheme.iridescenceThickness[0],
    iridescenceThicknessMaximum: currentTheme.iridescenceThickness[1],
    envMapIntensity: currentTheme.envMapIntensity,
  });

  const ringGlassMaterial = new MeshPhysicalMaterial({
    color: new Color(currentTheme.ringColor),
    attenuationColor: new Color(currentTheme.ringAttenuationColor),
    attenuationDistance: 0.68,
    transmission: 0.68,
    thickness: 0.9,
    ior: 1.48,
    roughness: 0.035,
    metalness: 0.12,
    clearcoat: 1.0,
    clearcoatRoughness: lightRig.clearcoatRoughness,
    iridescence: 1.0,
    iridescenceIOR: 1.42,
    iridescenceThicknessMinimum: 180,
    iridescenceThicknessMaximum: 620,
    envMapIntensity: currentTheme.ringEnvMapIntensity,
  });

  const coreMaterial = new MeshStandardMaterial({
    color: new Color(currentTheme.coreColor),
    emissive: new Color(currentTheme.coreEmissive),
    emissiveIntensity: currentTheme.coreEmissiveIntensity,
    roughness: 0.2,
    metalness: 0.22,
  });

  // `transparent: true, opacity: 1, depthWrite: true` keeps facial features out of Three.js's opaque
  // transmission pass so they never cast refracted ghost shadows inside the crystal body.
  const inkMaterial = new MeshPhysicalMaterial({
    color: new Color(0x040b08),
    roughness: 0.24,
    metalness: 0.0,
    clearcoat: 0.35,
    clearcoatRoughness: 0.14,
    envMapIntensity: 0.25,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });

  const mouthCavityMaterial = new MeshStandardMaterial({
    color: new Color(0x050e0b),
    roughness: 0.85,
    metalness: 0.0,
    envMapIntensity: 0.08,
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });

  const catchlightMaterial = new MeshBasicMaterial({
    color: new Color(0xffffff),
    transparent: true,
    opacity: 1,
    depthWrite: true,
  });

  // Root hierarchy: mascotRoot (float/hop/lunge/squash) -> spinPivot (3D rotation)
  const mascotRoot = new Group();
  const spinPivot = new Group();
  mascotRoot.add(spinPivot);
  scene.add(mascotRoot);

  // 1. Crystal calendar pad & inner jewel core
  const padGeo = createSmoothSquircleGeometry(PAD_RX, PAD_RY, PAD_RZ, lowDetail ? 24 : 56, lowDetail ? 12 : 28);
  const padMesh = new Mesh(padGeo, glassMaterial);
  padMesh.position.y = PAD_Y;
  spinPivot.add(padMesh);

  const coreGeo = createSmoothSquircleGeometry(PAD_RX * 0.78, PAD_RY * 0.78, PAD_RZ * 0.62, lowDetail ? 14 : 32, lowDetail ? 8 : 16);
  const coreMesh = new Mesh(coreGeo, coreMaterial);
  coreMesh.position.y = PAD_Y;
  spinPivot.add(coreMesh);

  // 2. Three glossy binder rings & front/back punch holes
  const holeGeo = new CircleGeometry(0.122, 28);
  const holeRimGeo = new TorusGeometry(0.121, 0.024, 14, 28);
  const ringGeos: TubeGeometry[] = [];
  const ringMeshes: Mesh[] = [];
  const bodyHitTargets: Mesh[] = [padMesh];
  for (const rx of RING_XS) {
    const rGeo = createRingGeometry(rx, lowDetail);
    ringGeos.push(rGeo);
    const ringMesh = new Mesh(rGeo, ringGlassMaterial);
    ringMeshes.push(ringMesh);
    bodyHitTargets.push(ringMesh);
    spinPivot.add(ringMesh);

    const holeY = 0.56;
    const hz = superellipsoidZ(rx, holeY - PAD_Y) - 0.008;

    const holeFront = new Mesh(holeGeo, inkMaterial);
    holeFront.position.set(rx, holeY, hz);
    holeFront.rotation.x = -0.22;
    const rimFront = new Mesh(holeRimGeo, inkMaterial);
    rimFront.position.set(rx, holeY, hz - 0.005);
    rimFront.rotation.x = -0.22;
    spinPivot.add(holeFront, rimFront);

    const holeBack = new Mesh(holeGeo, inkMaterial);
    holeBack.position.set(rx, holeY, -hz);
    holeBack.rotation.set(0.22, Math.PI, 0);
    const rimBack = new Mesh(holeRimGeo, inkMaterial);
    rimBack.position.set(rx, holeY, -(hz - 0.005));
    rimBack.rotation.x = 0.22;
    spinPivot.add(holeBack, rimBack);
  }
  lightRig.configureMeshes(padMesh, coreMesh, ringMeshes);

  // Neon's rings: lit tubes under a clear coat, made when a theme first asks for them.
  let ringLightMaterials: MeshPhysicalMaterial[] | null = null;
  function dressRings(theme: MascotThemeSpec) {
    const lights = theme.ringLights;
    if (!lights) {
      for (const ringMesh of ringMeshes) ringMesh.material = ringGlassMaterial;
      return;
    }
    ringLightMaterials ??= ringMeshes.map(
      // No tone mapping: it would wash a full-strength cyan or green out to white.
      () =>
        new MeshPhysicalMaterial({
          emissiveIntensity: 0.82,
          roughness: 0.4,
          clearcoat: 0.6,
          clearcoatRoughness: 0.1,
          envMapIntensity: 0.12,
          toneMapped: false,
        }),
    );
    ringLightMaterials.forEach((material, i) => {
      material.color.setHex(lights[i]!).multiplyScalar(0.04);
      material.emissive.setHex(lights[i]!);
      ringMeshes[i]!.material = material;
    });
  }
  dressRings(currentTheme);

  // 3. Default expressive 3D face group
  const faceZ = superellipsoidZ(0, 0.04) + 0.012;
  const faceGroup = new Group();
  faceGroup.position.set(0, PAD_Y, faceZ);
  spinPivot.add(faceGroup);

  const defaultFace = createDefaultFace(faceGroup, inkMaterial, mouthCavityMaterial, catchlightMaterial, currentTheme);

  type PointerTarget = "none" | "mascot" | "prop";

  const hitRaycaster = new Raycaster();
  const hitNdc = new Vector2();
  let compact = options?.compact ?? false;
  let surroundings = compact ? 0 : 1;

  // Interaction & shared physics state
  let expression: Expression = "neutral";
  let expressionUntil = 0;
  let clickCount = 0;
  let lastClickTime = 0;
  let nextBlinkAt = performance.now() + 2600 + Math.random() * 2600;
  let blinkPhase = 0;
  let isHovered = false;
  let hoverTarget: PointerTarget = "none";
  let isDragging = false;
  let pendingPropClick = false;
  let activePointerId: number | null = null;
  let dragMoved = false;
  /** When the drag last turned it: held still after that, it has no swing left to let go with. */
  let turnedAt = 0;
  let pointerDownX = 0;
  let pointerDownY = 0;
  let prevDragX = 0;
  let prevDragY = 0;
  let dragVelocityTotal = 0;
  let lookX = 0;
  let lookY = 0;

  const currentQuat = new Quaternion();
  const targetEuler = new Euler(0, 0, 0, "YXZ");
  const targetQuat = new Quaternion();
  const spinVel = new Vector3(0, 0, 0);

  /** The leaps of a celebration still to come. */
  let joyHops: { at: number; hop: number; spin: number }[] = [];
  const hopSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const lungeSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const adoreWeightSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  let adoring = false;
  const squashSpring: Spring1D = { value: 1, velocity: 0, target: 1 };
  const faceXSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const faceYSpring: Spring1D = { value: 0, velocity: 0, target: 0 };

  const host: MascotHost = {
    scene,
    mascotRoot,
    spinPivot,
    faceGroup,
    leftEyeGroup: defaultFace.leftEyeGroup,
    rightEyeGroup: defaultFace.rightEyeGroup,
    eyeSpacing: defaultFace.eyeSpacing,
    eyeY: defaultFace.eyeY,
    padMesh,
    camera,
    canvas,
    inkMaterial,
    mouthCavityMaterial,
    coreMaterial,
    eerieLight,
    hopSpring,
    lungeSpring,
    squashSpring,
    spinVel,
    getExpression: () => expression,
    setExpression(expr, durationMs) {
      expression = expr;
      expressionUntil = performance.now() + durationMs;
    },
    resetClickCount() {
      clickCount = 0;
    },
    isCompact: () => compact,
  };

  // Lazy per-theme plugins: instantiated only when a theme is first visited
  const plugins = new Map<string, MascotThemePlugin>();
  let activePlugin: MascotThemePlugin | null = null;
  // Background music on (the landing's hero) or off (the app's small mascot, a seated one); a plugin created later gets the current value.
  let musicAllowed = !seat;

  function ensurePlugin(def: MascotThemeDefinition, initiallyActive: boolean): MascotThemePlugin | null {
    if (!def.createPlugin) return null;
    let plugin = plugins.get(def.spec.id);
    if (!plugin) {
      plugin = def.createPlugin(host, initiallyActive);
      plugins.set(def.spec.id, plugin);
      if (!musicAllowed) plugin.onMusicAllowedChange?.(false);
    }
    return plugin;
  }

  activePlugin = ensurePlugin(currentDef, true);

  // Smooth theme color interpolation targets
  const targetGlassColor = new Color(currentTheme.glassColor);
  const targetAttenColor = new Color(currentTheme.attenuationColor);
  const targetRingColor = new Color(currentTheme.ringColor);
  const targetRingAttenColor = new Color(currentTheme.ringAttenuationColor);
  const targetCoreColor = new Color(currentTheme.coreColor);
  const targetCoreEmissive = new Color(currentTheme.coreEmissive);

  function applyThemeVisuals(def: MascotThemeDefinition, immediate: boolean) {
    const theme = def.spec;
    currentDef = def;
    currentTheme = theme;
    container.dataset.mascotTheme = theme.id;

    const prevEnv = envRT;
    envRT = createStudioEnvironment(renderer, theme, lighting, lowDetail ? 128 : 256);
    scene.environment = envRT.texture;
    prevEnv.dispose();

    targetGlassColor.setHex(theme.glassColor);
    targetAttenColor.setHex(theme.attenuationColor);
    targetRingColor.setHex(theme.ringColor);
    targetRingAttenColor.setHex(theme.ringAttenuationColor);
    targetCoreColor.setHex(theme.coreColor);
    targetCoreEmissive.setHex(theme.coreEmissive);

    glassMaterial.attenuationDistance = theme.attenuationDistance;
    glassMaterial.envMapIntensity = theme.envMapIntensity;
    glassMaterial.iridescenceThicknessMinimum = theme.iridescenceThickness[0];
    glassMaterial.iridescenceThicknessMaximum = theme.iridescenceThickness[1];
    ringGlassMaterial.envMapIntensity = theme.ringEnvMapIntensity;
    dressRings(theme);

    const snap = immediate || reducedMotion;
    lightRig.applyTheme(theme, snap);

    const nextPlugin = ensurePlugin(def, snap);
    activePlugin = nextPlugin;
    for (const [id, plugin] of plugins) {
      plugin.setActive(id === theme.id, snap);
    }

    if (snap) {
      glassMaterial.color.copy(targetGlassColor);
      glassMaterial.attenuationColor.copy(targetAttenColor);
      ringGlassMaterial.color.copy(targetRingColor);
      ringGlassMaterial.attenuationColor.copy(targetRingAttenColor);
      coreMaterial.color.copy(targetCoreColor);
      coreMaterial.emissive.copy(targetCoreEmissive);
      coreMaterial.emissiveIntensity = theme.coreEmissiveIntensity;
      eerieLight.intensity = theme.customCoreGlow ? 1.8 : 0;
    }
  }

  function hitTestMascotBody(clientX: number, clientY: number): boolean {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    hitNdc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -(((clientY - rect.top) / rect.height) * 2 - 1),
    );
    scene.updateMatrixWorld(true);
    hitRaycaster.setFromCamera(hitNdc, camera);
    return hitRaycaster.intersectObjects(bodyHitTargets, false).length > 0;
  }

  function classifyPointerTarget(clientX: number, clientY: number): PointerTarget {
    if (!compact && surroundings >= 0.5 && activePlugin?.hitTestInteractive?.(clientX, clientY)) {
      return "prop";
    }
    if (hitTestMascotBody(clientX, clientY)) {
      return "mascot";
    }
    return "none";
  }

  function setHoverTarget(next: PointerTarget) {
    if (hoverTarget === next) return;
    hoverTarget = next;
    container.classList.toggle("is-over-mascot", next === "mascot");
    container.classList.toggle("is-over-prop", next === "prop");
  }

  function resolveActiveExpression(now: number): Expression {
    const hoveringMascot = hoverTarget === "mascot";
    if (expression !== "neutral" && now > expressionUntil && !hoveringMascot && !isDragging) {
      expression = "neutral";
    }
    if (expression !== "neutral") return expression;
    if (adoring) return "adore";
    return hoveringMascot ? "smile" : "neutral";
  }

  function triggerPropClick(now: number, clientX: number, clientY: number) {
    clickCount = now - lastClickTime < 1500 ? clickCount + 1 : 1;
    lastClickTime = now;
    activePlugin?.onClick?.(clickCount, now, clientX, clientY);
    ensureRunning();
  }

  function triggerPlayfulHop(now: number, clientX?: number, clientY?: number) {
    clickCount = now - lastClickTime < 1500 ? clickCount + 1 : 1;
    lastClickTime = now;

    if (!activePlugin?.onClick?.(clickCount, now, clientX, clientY)) {
      hopSpring.velocity = 4.4;
      squashSpring.value = 0.84;
      squashSpring.velocity = 6.8;

      if (clickCount >= 4) {
        expression = "dizzy";
        expressionUntil = now + 2100;
        spinVel.y = (Math.random() > 0.5 ? 1 : -1) * 14.5;
        spinVel.z = (Math.random() - 0.5) * 3.5;
        clickCount = 0;
      } else if (clickCount % 2 === 1) {
        expression = "happy";
        expressionUntil = now + 1350;
        spinVel.y = 11.4;
        spinVel.x = -1.6;
      } else {
        expression = "wink";
        expressionUntil = now + 1300;
        spinVel.y = -11.4;
        spinVel.z = 1.8;
      }
    }
    ensureRunning();
  }

  function triggerTransformSpin(now: number) {
    hopSpring.velocity = 4.6;
    squashSpring.value = 0.85;
    squashSpring.velocity = 6.2;
    spinVel.y = 12.2;
    activePlugin?.onActivateSpin?.(now);
    expression = "happy";
    expressionUntil = now + 1400;
  }

  let themeRequestSeq = 0;

  function commitTheme(next: MascotThemeDefinition) {
    const changed = next.spec.id !== currentTheme.id;
    // When the mascot is currently offscreen (e.g. while scrolling up from the swatches), snap
    // visuals immediately and pre-render one frame so shaders compile before it enters the viewport.
    applyThemeVisuals(next, pausedByVisibility);

    const now = performance.now();
    if (changed) {
      if (pausedByVisibility) {
        pendingTransformSpin = true;
        renderSingleFrame();
      } else {
        triggerTransformSpin(now);
      }
    } else {
      nudge();
    }
    if (reducedMotion) renderSingleFrame();
    else ensureRunning();
  }

  function setTheme(themeId: string | null) {
    activeThemeId = themeId;
    wake();
    const seq = ++themeRequestSeq;
    const loaded = getLoadedMascotTheme(themeId, isDark);
    if (loaded) {
      commitTheme(loaded);
      return;
    }
    if (!themeId) return;
    void loadMascotTheme(themeId)
      .then((def) => {
        if (disposed || seq !== themeRequestSeq || !def) return;
        commitTheme(def);
      })
      .catch(() => {
        // Keep the current theme if the lazy chunk fails to fetch.
      });
  }

  function preloadTheme(themeId: string | null) {
    if (!themeId || isMascotThemeLoaded(themeId)) return;
    void loadMascotTheme(themeId).catch(() => {
      // Ignore speculative prefetch errors; clicking the swatch retries.
    });
  }

  // App mascot (spec, Performance): the loop stops after `idleStopMs` still and settled (the landing passes none),
  // and pauses while a press elsewhere runs a gesture; any activity wakes it.
  const idleStopMs = options?.idleStopMs;
  let lastActivity = performance.now();
  let paused = false;

  function wake() {
    lastActivity = performance.now();
    ensureRunning();
  }

  function isSettled(): boolean {
    const still = (s: Spring1D) => Math.abs(s.velocity) < 0.01 && Math.abs(s.value - s.target) < 0.001;
    return (
      still(hopSpring) &&
      still(lungeSpring) &&
      still(adoreWeightSpring) &&
      still(squashSpring) &&
      still(faceXSpring) &&
      still(faceYSpring) &&
      spinVel.lengthSq() < 1e-4 &&
      isSurroundingsSettled(surroundings, compact) &&
      expression === "neutral" &&
      !adoring &&
      blinkPhase === 0 && // never asleep with its eyes shut
      !(seat && isHovered) &&
      !isDragging
    );
  }

  function nudge() {
    const now = performance.now();
    hopSpring.velocity = 2.6;
    squashSpring.velocity = 3.8;
    activePlugin?.onNudge?.();
    spinVel.y += (Math.random() > 0.5 ? 1 : -1) * 3.6;
    expression = "happy";
    expressionUntil = now + 950;
    wake();
  }

  const onPointerEnter = (e: PointerEvent) => {
    isHovered = true;
    setHoverTarget(classifyPointerTarget(e.clientX, e.clientY));
    activePlugin?.onPointerEnter?.();
    if (reducedMotion) renderSingleFrame();
  };

  const onPointerLeave = () => {
    isHovered = false;
    setHoverTarget("none");
    for (const plugin of plugins.values()) {
      plugin.onPointerLeave?.();
    }
    if (reducedMotion) renderSingleFrame();
  };

  /** Looks at a press anywhere (a phone's tap has no pointermove), even while paused; wakes the loop unless paused. */
  const onWindowPointerLook = (e: PointerEvent) => {
    const rect = container.getBoundingClientRect();
    lookX = Math.max(-1, Math.min(1, (e.clientX - (rect.left + rect.width / 2)) / Math.max(window.innerWidth * 0.45, 280)));
    lookY = Math.max(-1, Math.min(1, (e.clientY - (rect.top + rect.height / 2)) / Math.max(window.innerHeight * 0.45, 240)));
    if (!paused) wake();
  };

  const onWindowPointerMove = (e: PointerEvent) => {
    if (paused) return;
    wake();
    const rect = container.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = (e.clientX - cx) / Math.max(window.innerWidth * 0.45, 280);
    const dy = (e.clientY - cy) / Math.max(window.innerHeight * 0.45, 240);
    lookX = Math.max(-1, Math.min(1, dx));
    lookY = Math.max(-1, Math.min(1, dy));

    if (!isDragging) {
      const inside =
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom;
      if (inside) {
        setHoverTarget(classifyPointerTarget(e.clientX, e.clientY));
      } else {
        setHoverTarget("none");
        if (isHovered) onPointerLeave();
      }
    }

    // A mouse that moves with no button down was let go where the page did not hear it (another window, a menu).
    if (activePointerId !== null && e.pointerType === "mouse" && !(e.buttons & 1)) onPointerUp(e);

    if (isDragging) {
      const mx = e.clientX - prevDragX;
      const my = e.clientY - prevDragY;
      prevDragX = e.clientX;
      prevDragY = e.clientY;

      if (!dragMoved && Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY) > 5) {
        dragMoved = true;
      }
      if (dragMoved) {
        const rotYDelta = mx * 0.015;
        const rotXDelta = my * 0.015;
        const qY = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), rotYDelta);
        const qX = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), rotXDelta);
        currentQuat.premultiply(qY).premultiply(qX).normalize();

        spinVel.y = rotYDelta * 48;
        spinVel.x = rotXDelta * 48;
        turnedAt = performance.now();
        dragVelocityTotal += Math.hypot(mx, my);
        activePlugin?.onDrag?.(mx, my);

        if (dragVelocityTotal > 180) {
          expression = "surprised";
          expressionUntil = performance.now() + 800;
        }
      }
    }
    if (reducedMotion) renderSingleFrame();
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    wake();
    const target = classifyPointerTarget(e.clientX, e.clientY);
    setHoverTarget(target);

    if (target === "none") {
      return;
    }

    pointerDownX = e.clientX;
    pointerDownY = e.clientY;
    activePointerId = e.pointerId;

    if (target === "prop") {
      pendingPropClick = true;
      container.setPointerCapture(e.pointerId);
      ensureRunning();
      return;
    }

    isDragging = true;
    dragMoved = false;
    dragVelocityTotal = 0;
    prevDragX = e.clientX;
    prevDragY = e.clientY;
    squashSpring.target = 0.91;
    container.setPointerCapture(e.pointerId);
    container.classList.add("is-grabbing");
    ensureRunning();
  };

  const onPointerUp = (e: PointerEvent) => {
    if (activePointerId !== null && e.pointerId !== activePointerId) return;
    const cancelled = e.type !== "pointerup";

    if (pendingPropClick) {
      pendingPropClick = false;
      activePointerId = null;
      if (container.hasPointerCapture(e.pointerId)) {
        container.releasePointerCapture(e.pointerId);
      }

      const moved = Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY);
      if (!cancelled && moved <= 8) {
        const now = performance.now();
        if (activePlugin?.hitTestInteractive?.(e.clientX, e.clientY)) {
          triggerPropClick(now, e.clientX, e.clientY);
        } else if (activePlugin?.hitTestInteractive?.(pointerDownX, pointerDownY)) {
          triggerPropClick(now, pointerDownX, pointerDownY);
        }
      }

      const rect = container.getBoundingClientRect();
      const stillInside =
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom;
      if (!stillInside) {
        setHoverTarget("none");
        if (isHovered) onPointerLeave();
      } else {
        setHoverTarget(classifyPointerTarget(e.clientX, e.clientY));
      }
      if (reducedMotion) renderSingleFrame();
      return;
    }

    if (!isDragging) return;
    isDragging = false;
    activePointerId = null;
    squashSpring.target = 1;
    container.classList.remove("is-grabbing");
    if (container.hasPointerCapture(e.pointerId)) {
      container.releasePointerCapture(e.pointerId);
    }

    const rect = container.getBoundingClientRect();
    const stillInside =
      e.clientX >= rect.left &&
      e.clientX <= rect.right &&
      e.clientY >= rect.top &&
      e.clientY <= rect.bottom;
    if (!stillInside) {
      setHoverTarget("none");
      if (isHovered) onPointerLeave();
    } else {
      setHoverTarget(classifyPointerTarget(e.clientX, e.clientY));
    }

    const now = performance.now();
    if (now - turnedAt > SWING_MS) spinVel.set(0, 0, 0);
    if (!cancelled && !dragMoved) {
      triggerPlayfulHop(now, e.clientX, e.clientY);
    } else if (!cancelled && Math.hypot(spinVel.x, spinVel.y) > FREE_SPIN) {
      expression = "dizzy";
      expressionUntil = now + 1800;
    } else {
      expression = "smile";
      expressionUntil = now + 900;
    }
    if (reducedMotion) renderSingleFrame();
  };

  /** Drops the press under way as if it never came: its release finds nothing to play. */
  function cancelPress() {
    if (activePointerId !== null && container.hasPointerCapture(activePointerId)) {
      container.releasePointerCapture(activePointerId);
    }
    if (isDragging) {
      isDragging = false;
      squashSpring.target = 1;
      container.classList.remove("is-grabbing");
    }
    pendingPropClick = false;
    activePointerId = null;
    ensureRunning();
  }

  const onKeyDown = (e: KeyboardEvent) => {
    wake();
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      triggerPlayfulHop(performance.now());
      if (reducedMotion) renderSingleFrame();
    }
  };

  const onWindowBlur = () => {
    if (isHovered) onPointerLeave();
  };

  /** The capture is gone before the release (the window lost the mouse): let go. After a release there is nothing to do. */
  const onCaptureLost = (e: PointerEvent) => {
    if (activePointerId !== null) onPointerUp(e);
  };

  const onDarkChange = (e: MediaQueryListEvent) => {
    isDark = e.matches;
    if (activeThemeId !== null) return;
    applyThemeVisuals(resolveDefaultMascotTheme(isDark), true);
    renderSingleFrame();
  };

  const onMotionChange = (e: MediaQueryListEvent) => {
    reducedMotion = e.matches;
    if (reducedMotion) {
      stopLoop();
      renderSingleFrame();
    } else if (!pausedByVisibility && !document.hidden) {
      startLoop();
    }
  };

  // The height the mascot is framed for, when the container is larger than its frame (the app's big mascot takes
  // clicks on its whole canvas); null frames it for the container.
  let fitHeight: number | null = options?.fitHeight ?? null;

  function updateSize() {
    // Layout sizes, not rects: a CSS transform on the container (the app's mascot grows by one) must not shrink the
    // drawing buffer.
    const width = Math.max(1, Math.round(canvas.clientWidth || container.clientWidth));
    const height = Math.max(1, Math.round(canvas.clientHeight || container.clientHeight));
    const refHeight = Math.max(1, fitHeight ?? (container.clientHeight || height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (seat) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    } else {
      renderer.setPixelRatio(dpr);
      renderer.setSize(width, height, false);
    }
    camera.aspect = width / height;
    camera.fov = (Math.atan(BASE_TAN_HALF_FOV * (height / refHeight)) * 360) / Math.PI;
    camera.updateProjectionMatrix();
  }

  const resizeObserver = new ResizeObserver(() => {
    updateSize();
    // A resize clears the canvas: draw the current pose now (the observer runs before paint), not at the next tick.
    if (reducedMotion) renderSingleFrame();
    else if (!disposed) draw();
  });
  resizeObserver.observe(container);

  let rafId = 0;
  /** A seated mascot sleeps and wakes often: its own clock runs only while drawn, so it goes on from its pose. */
  let seatClock = Math.random() * 30;
  /** How long a seated mascot has been drawn, s. */
  let seatDrawn = 0;
  /** A seated mascot is shown (`is-ready`) once drawn this long: a theme's lights are at their values only after its first
   *  frames (before them a spark between the eyes), so it takes over from its picture (`scripts/theme-stills.mjs`) unseen. */
  const SEAT_SETTLE_S = 0.4;
  /** Then its sway comes in over this long. */
  const SEAT_SWAY_IN_S = 0.9;
  let ready = false;
  /** The idle sway comes in over this long, s. */
  const SWAY_IN_S = 2.2;
  /** The idle sway's clock starts at the first frame, so that frame is the pose at rest: the landing's picture of it
   *  (`public/landing/mascot-*.webp`) gives way to it with no jump, whenever the page mounts it. */
  let born = performance.now();
  let lastTime = performance.now();
  let pausedByVisibility = false;
  let heroInViewport = true;
  let lastNotifiedVisible = true;
  let pendingTransformSpin = false;
  let disposed = false;

  const notifyPluginsVisibility = () => {
    const visible = heroInViewport && !document.hidden;
    if (visible === lastNotifiedVisible) return;
    lastNotifiedVisible = visible;
    for (const plugin of plugins.values()) {
      plugin.onVisibilityChange?.(visible);
    }
  };

  // Exact viewport observer (no render buffer) so theme melodies/audio fade out the moment the hero scrolls offscreen.
  const viewportObserver = new IntersectionObserver(
    (entries) => {
      const entry = entries[0];
      if (!entry) return;
      heroInViewport = entry.isIntersecting;
      notifyPluginsVisibility();
    },
    { rootMargin: "0px", threshold: 0 },
  );
  viewportObserver.observe(container);

  const intersectionObserver = new IntersectionObserver(
    (entries) => {
      const entry = entries[0];
      if (!entry) return;
      pausedByVisibility = !entry.isIntersecting;
      if (pausedByVisibility) {
        stopLoop();
      } else if (!reducedMotion && !document.hidden) {
        if (pendingTransformSpin) {
          pendingTransformSpin = false;
          triggerTransformSpin(performance.now());
        }
        startLoop();
      }
    },
    { rootMargin: "200px" },
  );
  intersectionObserver.observe(container);

  const onDocumentVisibility = () => {
    notifyPluginsVisibility();
    if (document.hidden) {
      stopLoop();
    } else if (!pausedByVisibility && !reducedMotion) {
      startLoop();
    }
  };

  const onContextLost = (e: Event) => {
    e.preventDefault();
    contextLost = true;
    stopLoop();
    options?.onContextLost?.();
  };

  const onContextRestored = () => {
    contextLost = false;
    // The caller re-mounts (the environment's render target is empty after a loss); the landing restarts the loop.
    if (options?.onContextRestored) {
      options.onContextRestored();
      return;
    }
    // Lost before it had drawn: the wait for its shaders went with the old context.
    if (!compiled) {
      begin();
      return;
    }
    if (!ready) requestAnimationFrame(showReady);
    if (!pausedByVisibility && !document.hidden && !reducedMotion) {
      startLoop();
    } else {
      renderSingleFrame();
    }
  };

  function renderSingleFrame() {
    if (disposed) return;
    if (reducedMotion) surroundings = compact ? 0 : 1;
    const now = performance.now();
    const activeExpr = resolveActiveExpression(now);
    defaultFace.snap(activeExpr, currentTheme);
    const snapAdore = activeExpr === "adore" ? 1 : 0;
    underGlowLight.intensity = snapAdore * 3.4;
    if (!currentTheme.customCoreGlow) {
      coreMaterial.emissiveIntensity = currentTheme.coreEmissiveIntensity + snapAdore * 0.36;
    }
    for (const plugin of plugins.values()) {
      plugin.snapToRest?.(now, activeExpr, surroundings);
    }
    spinPivot.quaternion.copy(currentQuat);
    draw();
  }

  const frameEffects: FrameEffects = { rootOffsetX: 0, shambleTilt: 0, deadTilt: 0 };

  function stepFrame(now: number) {
    if (disposed) return;
    const rawDt = Math.min(0.25, Math.max(0.001, (now - lastTime) / 1000));
    const dt = Math.min(0.05, rawDt);
    lastTime = now;
    seatClock += dt;
    seatDrawn += dt;
    const t = seat ? seatClock : (now - born) * 0.001;

    // Smoothly morph theme colors
    const colorLerp = 1 - Math.exp(-9.0 * dt);
    glassMaterial.color.lerp(targetGlassColor, colorLerp);
    glassMaterial.attenuationColor.lerp(targetAttenColor, colorLerp);
    ringGlassMaterial.color.lerp(targetRingColor, colorLerp);
    ringGlassMaterial.attenuationColor.lerp(targetRingAttenColor, colorLerp);
    coreMaterial.color.lerp(targetCoreColor, colorLerp);
    coreMaterial.emissive.lerp(targetCoreEmissive, colorLerp);
    lightRig.stepColors(colorLerp);

    const adoreW = reducedMotion ? (adoring ? 1 : 0) : Math.max(0, stepSpring(adoreWeightSpring, 95, 16, dt));

    if (!currentTheme.customCoreGlow) {
      const targetEmissive = currentTheme.coreEmissiveIntensity + adoreW * 0.36;
      coreMaterial.emissiveIntensity += (targetEmissive - coreMaterial.emissiveIntensity) * colorLerp;
      eerieLight.intensity *= Math.exp(-8 * dt);
    }
    underGlowLight.intensity = adoreW * 3.4;

    // Silky studio environment shimmer + gentle sheen sweep when adoring
    lightRig.stepEnvRotation(scene, t);
    scene.environmentRotation.y += adoreW * 0.34;

    // Natural blink every few seconds
    if (now >= nextBlinkAt && blinkPhase === 0) {
      blinkPhase = 0.001;
    }
    let blinkScaleY = 1;
    if (blinkPhase > 0) {
      blinkPhase += dt * 7.8;
      if (blinkPhase >= 1) {
        blinkPhase = 0;
        nextBlinkAt = now + 2600 + Math.random() * 3400;
      } else {
        blinkScaleY = 1 - Math.sin(blinkPhase * Math.PI) * 0.88;
      }
    }

    const activeExpression = resolveActiveExpression(now);
    defaultFace.step(activeExpression, currentTheme, blinkScaleY, t, dt);

    // Run instantiated theme plugins & collect additive motion effects
    frameEffects.rootOffsetX = 0;
    frameEffects.shambleTilt = Math.sin(t * 1.45) * 0.048;
    frameEffects.deadTilt = 0;

    surroundings = stepSurroundings(surroundings, compact, dt, reducedMotion);

    const frameInput = {
      now,
      t,
      dt,
      rawDt,
      lookX,
      lookY,
      isHovered,
      isDragging,
      blinkScaleY,
      smileWeight: defaultFace.getSmileWeight(),
      squintWeight: defaultFace.getSquintWeight(),
      activeExpression,
      reducedMotion,
      compact,
      surroundings,
    };
    for (const plugin of plugins.values()) {
      plugin.onFrame(frameInput, frameEffects);
    }

    const joy = joyHops[0];
    if (joy && now >= joy.at) {
      joyHops.shift();
      hopSpring.velocity = joy.hop;
      squashSpring.value = 0.8;
      squashSpring.velocity = 7;
      if (joy.spin) spinVel.set(-1.2, joy.spin, 0);
    }
    // Buoyant float, hop, lunge & volume-preserving squash-stretch
    // The sway and the turn to the pointer come in over its first seconds (owner 2026-12-20: at full at once, the hero's
    // mascot rose off its picture as it came alive).
    const into = Math.min(1, seat ? Math.max(0, seatDrawn - SEAT_SETTLE_S) / SEAT_SWAY_IN_S : t / SWAY_IN_S);
    const sway = into * into * (3 - 2 * into);
    const floatY = Math.sin(t * currentTheme.floatSpeed) * currentTheme.floatAmp * sway;
    const hopY = stepSpring(hopSpring, 150, 11.5, dt);
    const lungeZ = stepSpring(lungeSpring, 100, 15, dt);
    const adoreTilt = reducedMotion ? 0 : adoreW * 0.095;
    const sy = stepSpring(squashSpring, 210, 13.5, dt);
    const sxz = 1 / Math.sqrt(Math.max(0.65, sy));

    mascotRoot.position.x = frameEffects.rootOffsetX;
    mascotRoot.position.y = floatY + Math.max(-0.08, hopY * 0.14) - frameEffects.deadTilt * 0.12;
    mascotRoot.position.z = Math.max(-0.36, lungeZ * 0.14);
    mascotRoot.scale.set(sxz, sy, sxz);

    // Orientation, inertia & return-to-rest slerp
    const isCustomIdle = Boolean(currentTheme.customCoreGlow);
    const idleRotX = Math.cos(t * 1.1) * (isCustomIdle ? 0.065 : 0.045) * sway;
    const idleRotY = Math.sin(t * 0.9) * (isCustomIdle ? 0.12 : 0.08) * sway;
    const dizzyWobble = activeExpression === "dizzy" ? Math.sin(t * 16) * 0.16 : 0;
    const hoverTiltBoost = isHovered ? 1.35 : 0.9;
    const playDeadRoll = -frameEffects.deadTilt * 0.62;

    targetEuler.set(
      idleRotX + lookY * sway * 0.24 * hoverTiltBoost + frameEffects.deadTilt * 0.18 + (reducedMotion ? 0 : adoreW * 0.085),
      idleRotY + lookX * sway * 0.34 * hoverTiltBoost,
      frameEffects.shambleTilt * (seat ? sway : 1) + dizzyWobble + adoreTilt + playDeadRoll - lookX * sway * 0.06,
      "YXZ",
    );
    targetQuat.setFromEuler(targetEuler);

    if (!isDragging) {
      const speed = spinVel.length();
      if (speed > 0.02) {
        const dqY = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), spinVel.y * dt);
        const dqX = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), spinVel.x * dt);
        const dqZ = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), spinVel.z * dt);
        currentQuat.premultiply(dqY).premultiply(dqX).premultiply(dqZ).normalize();
        spinVel.multiplyScalar(Math.exp(-3.4 * dt));
      } else {
        spinVel.set(0, 0, 0);
      }
      // The slower it spins, the harder it is drawn upright: let go, it starts home at once.
      const home = currentTheme.returnStrength ?? 6.2;
      const returnStrength = home + (1.2 - home) * Math.min(1, speed / FREE_SPIN);
      currentQuat.slerp(targetQuat, 1 - Math.exp(-returnStrength * dt));
    }
    spinPivot.quaternion.copy(currentQuat);

    // Subtle eye/face parallax tracking cursor
    faceXSpring.target = lookX * sway * 0.075;
    faceYSpring.target = -lookY * sway * 0.055;
    faceGroup.position.x = stepSpring(faceXSpring, 120, 14, dt);
    faceGroup.position.y = PAD_Y + stepSpring(faceYSpring, 120, 14, dt);

    draw();

    const settling = seat !== undefined && seatDrawn < SEAT_SETTLE_S;
    if (seat && !settling) showReady();
    const idle = !settling && isIdle({ now: performance.now(), lastActivity, settled: isSettled(), idleStopMs });
    if (!pausedByVisibility && !document.hidden && !reducedMotion && !paused && !idle) {
      rafId = requestFrame(stepFrame);
    } else {
      rafId = 0;
    }
  }

  function showReady() {
    if (disposed || ready || contextLost) return;
    ready = true;
    container.classList.add("is-ready");
    onReady?.();
  }

  function startLoop() {
    if (disposed || !compiled || rafId !== 0) return;
    lastTime = performance.now();
    rafId = requestFrame(stepFrame);
  }

  function stopLoop() {
    if (rafId !== 0) {
      if (seat) seat.cancel();
      else cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function ensureRunning() {
    if (!reducedMotion && !pausedByVisibility && !document.hidden && !paused) {
      startLoop();
    }
  }

  container.appendChild(canvas);
  updateSize();

  if (!seat) {
    window.addEventListener("pointermove", onWindowPointerMove, { passive: true });
    window.addEventListener("pointerdown", onWindowPointerLook, { passive: true, capture: true });
    window.addEventListener("pointerup", onWindowPointerLook, { passive: true, capture: true });
    window.addEventListener("blur", onWindowBlur);
    container.addEventListener("pointerenter", onPointerEnter);
    container.addEventListener("pointerleave", onPointerLeave);
    container.addEventListener("pointerdown", onPointerDown);
    container.addEventListener("pointerup", onPointerUp);
    container.addEventListener("pointercancel", onPointerUp);
    container.addEventListener("lostpointercapture", onCaptureLost);
    container.addEventListener("keydown", onKeyDown);
  }
  darkQuery.addEventListener("change", onDarkChange);
  motionQuery.addEventListener("change", onMotionChange);
  document.addEventListener("visibilitychange", onDocumentVisibility);
  canvas.addEventListener("webglcontextlost", onContextLost);
  canvas.addEventListener("webglcontextrestored", onContextRestored);

  function begin() {
    if (disposed || compiled || contextLost) return;
    compiled = true;
    born = performance.now();
    renderSingleFrame();
    if (!seat || reducedMotion) requestAnimationFrame(showReady);
    ensureRunning();
  }
  // A crowd's shared stage has compiled them for its first one.
  if (seat) begin();
  else void compileBeside(renderer, scene, camera).then(begin, begin);

  if (!initialLoaded && initialThemeId) {
    setTheme(initialThemeId);
  }

  return {
    look(x: number, y: number) {
      lookX = x;
      lookY = y;
      wake();
    },
    setHovered(next: boolean) {
      if (next === isHovered) return;
      isHovered = next;
      setHoverTarget(next ? "mascot" : "none");
      if (next && !reducedMotion) {
        hopSpring.velocity = 2.4;
        squashSpring.velocity = 3;
      }
      if (reducedMotion) renderSingleFrame();
      else wake();
    },
    hop() {
      hopSpring.velocity = 4.4;
      squashSpring.value = 0.84;
      squashSpring.velocity = 6.8;
      expression = "happy";
      expressionUntil = performance.now() + 1350;
      wake();
    },
    blink() {
      if (blinkPhase === 0) blinkPhase = 0.001;
      wake();
    },
    celebrate() {
      const now = performance.now();
      expression = "happy";
      expressionUntil = now + 4400;
      joyHops = [
        { at: now + 60, hop: 30, spin: 12.6 },
        { at: now + 1150, hop: 24, spin: 0 },
        { at: now + 1750, hop: 14, spin: 0 },
      ];
      wake();
    },
    setTheme,
    preloadTheme,
    nudge,
    setSoundAllowed(allowed: boolean) {
      setMascotSoundAllowed(allowed);
    },
    cancelPress,
    setCompact(next: boolean) {
      if (next === compact) return;
      compact = next;
      if (next && hoverTarget === "prop") setHoverTarget("none");
      for (const plugin of plugins.values()) {
        plugin.onCompactChange?.(next);
      }
      if (reducedMotion) {
        surroundings = next ? 0 : 1;
        renderSingleFrame();
      } else {
        wake();
      }
    },
    setAdoring(next: boolean) {
      if (next === adoring) return;
      adoring = next;
      adoreWeightSpring.target = next ? 1 : 0;
      lungeSpring.target = next && !reducedMotion ? 1.05 : 0;
      if (next && joyHops.length === 0) {
        expression = "neutral";
      }
      if (reducedMotion) renderSingleFrame();
      else wake();
    },
    setPaused(next: boolean) {
      paused = next;
      if (next) stopLoop();
      else wake();
    },
    setFitHeight(px: number | null) {
      fitHeight = px;
      updateSize();
      if (reducedMotion) renderSingleFrame();
    },
    hush() {
      // As if the mascot left the screen and came back: every theme fades its music out (~0.4 s) and stays ready.
      if (!lastNotifiedVisible) return;
      for (const plugin of plugins.values()) plugin.onVisibilityChange?.(false);
      for (const plugin of plugins.values()) plugin.onVisibilityChange?.(true);
    },
    setMusicAllowed(allowed: boolean) {
      // Forwarded even when unchanged: a repeat allow from a user gesture lets a theme resume its audio context.
      musicAllowed = allowed;
      for (const plugin of plugins.values()) plugin.onMusicAllowedChange?.(allowed);
    },
    dispose() {
      disposed = true;
      stopLoop();
      container.classList.remove("is-over-mascot", "is-over-prop", "is-grabbing");
      resizeObserver.disconnect();
      viewportObserver.disconnect();
      intersectionObserver.disconnect();
      window.removeEventListener("pointermove", onWindowPointerMove);
      window.removeEventListener("pointerdown", onWindowPointerLook, { capture: true });
      window.removeEventListener("pointerup", onWindowPointerLook, { capture: true });
      window.removeEventListener("blur", onWindowBlur);
      container.removeEventListener("pointerenter", onPointerEnter);
      container.removeEventListener("pointerleave", onPointerLeave);
      container.removeEventListener("pointerdown", onPointerDown);
      container.removeEventListener("pointerup", onPointerUp);
      container.removeEventListener("pointercancel", onPointerUp);
      container.removeEventListener("lostpointercapture", onCaptureLost);
      container.removeEventListener("keydown", onKeyDown);
      darkQuery.removeEventListener("change", onDarkChange);
      motionQuery.removeEventListener("change", onMotionChange);
      document.removeEventListener("visibilitychange", onDocumentVisibility);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);

      padGeo.dispose();
      coreGeo.dispose();
      holeGeo.dispose();
      holeRimGeo.dispose();
      for (const g of ringGeos) g.dispose();
      defaultFace.dispose();
      for (const plugin of plugins.values()) plugin.dispose();
      plugins.clear();

      glassMaterial.dispose();
      ringGlassMaterial.dispose();
      ringLightMaterials?.forEach((material) => material.dispose());
      coreMaterial.dispose();
      inkMaterial.dispose();
      mouthCavityMaterial.dispose();
      catchlightMaterial.dispose();
      envRT.dispose();
      if (!seat) renderer.dispose();
      canvas.remove();
    },
  };
}
