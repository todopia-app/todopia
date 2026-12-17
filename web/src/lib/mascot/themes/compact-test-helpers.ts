import {
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PointLight,
  Scene,
  Vector3,
} from "three";
import { createDefaultFace } from "../face";
import { createSmoothSquircleGeometry, PAD_RX, PAD_RY, PAD_RZ, PAD_Y, superellipsoidZ } from "../math";
import { DEFAULT_DARK_SPEC } from "./default";
import type { Expression, FrameEffects, FrameInput, MascotHost, Spring1D } from "../types";

type Listener = (e: unknown) => void;

const windowListeners = new Map<string, Set<Listener>>();

function makeListenerTarget() {
  const listeners = new Map<string, Set<Listener>>();
  return {
    addEventListener: (type: string, fn: Listener) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener: (type: string, fn: Listener) => {
      listeners.get(type)?.delete(fn);
    },
    dispatch: (type: string, event: unknown) => {
      for (const fn of listeners.get(type) ?? []) fn(event);
    },
  };
}

export function installCanvasStub(): void {
  const noop = () => {};
  if (typeof globalThis.window === "undefined") {
    (globalThis as { window?: unknown }).window = {
      addEventListener: (type: string, fn: Listener) => {
        let set = windowListeners.get(type);
        if (!set) {
          set = new Set();
          windowListeners.set(type, set);
        }
        set.add(fn);
      },
      removeEventListener: (type: string, fn: Listener) => {
        windowListeners.get(type)?.delete(fn);
      },
    };
  }
  if (typeof globalThis.document !== "undefined") return;
  const grad = { addColorStop: noop };
  const ctx2d = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "round",
    lineJoin: "round",
    globalAlpha: 1,
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    createRadialGradient: () => grad,
    createLinearGradient: () => grad,
    fillRect: noop,
    clearRect: noop,
    strokeRect: noop,
    beginPath: noop,
    closePath: noop,
    clip: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: noop,
    arc: noop,
    ellipse: noop,
    roundRect: noop,
    fill: noop,
    stroke: noop,
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    fillText: noop,
    strokeText: noop,
    setLineDash: noop,
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
  };
  (globalThis as { document?: unknown }).document = {
    hidden: false,
    addEventListener: noop,
    removeEventListener: noop,
    createElement: (tag: string) => {
      if (tag === "canvas") {
        return {
          width: 128,
          height: 128,
          getContext: () => ctx2d,
          getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 320, right: 320, bottom: 320 }),
        };
      }
      return {};
    },
  };
}

export interface MockHostBundle {
  host: MascotHost;
  setCompact: (next: boolean) => void;
  setExpressionState: (expr: Expression) => void;
  getClickResetCount: () => number;
  dispatchPointerMove: (clientX: number, clientY: number) => void;
  cleanup: () => void;
}

export function createMockHost(initialCompact: boolean): MockHostBundle {
  installCanvasStub();

  const scene = new Scene();
  const mascotRoot = new Group();
  const spinPivot = new Group();
  const faceGroup = new Group();
  faceGroup.position.set(0, PAD_Y, superellipsoidZ(0, 0.04) + 0.012);

  const padGeo = createSmoothSquircleGeometry(PAD_RX, PAD_RY, PAD_RZ, 16, 12);
  const glassMaterial = new MeshPhysicalMaterial({ color: 0xffffff });
  const padMesh = new Mesh(padGeo, glassMaterial);
  padMesh.position.y = PAD_Y;

  const inkMaterial = new MeshPhysicalMaterial({ color: 0x040b08, transparent: true, opacity: 1 });
  const mouthCavityMaterial = new MeshStandardMaterial({ color: 0x050e0b, transparent: true, opacity: 1 });
  const coreMaterial = new MeshStandardMaterial({ color: 0x206040, emissive: 0x104020, emissiveIntensity: 0.5 });
  const catchlightMaterial = new MeshBasicMaterial({ color: 0xffffff });
  const defaultFace = createDefaultFace(faceGroup, inkMaterial, mouthCavityMaterial, catchlightMaterial, DEFAULT_DARK_SPEC);

  spinPivot.add(padMesh, faceGroup);
  mascotRoot.add(spinPivot);
  scene.add(mascotRoot);

  const camera = new PerspectiveCamera(29, 1, 0.1, 40);
  camera.position.set(0, 0.06, 6.05);
  camera.lookAt(0, 0.01, 0);
  camera.updateMatrixWorld(true);

  const canvasRect = { left: 0, top: 0, width: 320, height: 320, right: 320, bottom: 320 };
  const parentTarget = Object.assign(makeListenerTarget(), {
    getBoundingClientRect: () => canvasRect,
  });
  const canvas = {
    parentElement: parentTarget,
    getBoundingClientRect: () => canvasRect,
    addEventListener: () => {},
    removeEventListener: () => {},
  } as unknown as HTMLCanvasElement;

  const eerieLight = new PointLight(0xffffff, 1, 5.5);
  const hopSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const lungeSpring: Spring1D = { value: 0, velocity: 0, target: 0 };
  const squashSpring: Spring1D = { value: 1, velocity: 0, target: 1 };
  const spinVel = new Vector3();

  let compact = initialCompact;
  let expression: Expression = "neutral";
  let clickResets = 0;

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
    setExpression: (expr) => {
      expression = expr;
    },
    resetClickCount: () => {
      clickResets++;
    },
    isCompact: () => compact,
  };

  return {
    host,
    setCompact: (next) => {
      compact = next;
    },
    setExpressionState: (expr) => {
      expression = expr;
    },
    getClickResetCount: () => clickResets,
    dispatchPointerMove: (clientX, clientY) => {
      const event = { clientX, clientY, buttons: 0 };
      parentTarget.dispatch("pointermove", event);
      for (const fn of windowListeners.get("pointermove") ?? []) fn(event);
    },
    cleanup: () => {
      padGeo.dispose();
      glassMaterial.dispose();
      inkMaterial.dispose();
      mouthCavityMaterial.dispose();
      coreMaterial.dispose();
      catchlightMaterial.dispose();
      defaultFace.dispose();
    },
  };
}

export function createFrameInput(overrides: Partial<FrameInput> = {}): FrameInput {
  return {
    now: 1000,
    t: 1,
    dt: 1 / 60,
    rawDt: 1 / 60,
    lookX: 0,
    lookY: 0,
    isHovered: false,
    isDragging: false,
    blinkScaleY: 1,
    smileWeight: 0,
    squintWeight: 0,
    activeExpression: "neutral",
    reducedMotion: false,
    compact: false,
    surroundings: 1,
    ...overrides,
  };
}

export function createFrameEffects(): FrameEffects {
  return { rootOffsetX: 0, shambleTilt: 0, deadTilt: 0 };
}
