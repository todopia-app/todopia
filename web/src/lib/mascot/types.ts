import type {
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PointLight,
  Scene,
  Vector3,
  WebGLRenderer,
} from "three";

export type Expression = "neutral" | "smile" | "happy" | "wink" | "surprised" | "dizzy" | "playdead" | "adore";

export type MascotLighting = "classic" | "soft";

export interface MascotMountOptions {
  /** Lighting rig preset: `"classic"` (default panel studio) or `"soft"` (spherical Gaussian HDRI + soft ring shadows). */
  lighting?: MascotLighting;
  /** Compact silhouette mode for small app surfaces (top bar, Settings preview); default `false` (landing hero). */
  compact?: boolean;
  /** The height (px) the mascot is framed for when the container is larger than its frame; default the container's. */
  fitHeight?: number;
  /** Stop drawing after this long (ms) still and settled; any activity wakes it. Undefined never stops (the landing). */
  idleStopMs?: number;
  /** The WebGL power preference (default "high-performance", the landing's; the app passes "low-power"). */
  powerPreference?: WebGLPowerPreference;
  /** One of many on a shared WebGL context (`stage.ts`, the landing's theme row): the mascot draws through the seat into
   *  its own 2D canvas, takes its frames from it, listens to no input itself (the caller moves it: `look`, `setHovered`,
   *  …) and plays no music. */
  seat?: MascotSeat;
  /** Fewer polygons and a smaller environment map, for a mascot about 80 px tall; default `false`. */
  lowDetail?: boolean;
  /** Called when the WebGL context is lost (the caller shows its fallback). */
  onContextLost?: () => void;
  /** Called when the context is restored; with it set, the caller re-mounts instead of the engine restarting. */
  onContextRestored?: () => void;
}

/** A mascot's place on a shared stage (`stage.ts`). */
export interface MascotSeat {
  readonly renderer: WebGLRenderer;
  /** Renders the scene on the shared context and copies it into `canvas`. */
  draw(scene: Scene, camera: PerspectiveCamera, canvas: HTMLCanvasElement): void;
  /** Asks for the next frame (given in turns); returns a non-zero id. */
  request(callback: FrameRequestCallback): number;
  cancel(): void;
}

export interface MascotHandle {
  dispose(): void;
  setTheme(themeId: string | null): void;
  preloadTheme(themeId: string | null): void;
  nudge(): void;
  /** Changes the framing height (see `MascotMountOptions.fitHeight`); null frames the mascot for its container. */
  setFitHeight(px: number | null): void;
  /** Fades every theme's music out quickly (~0.4 s), as when the mascot leaves the screen; the next play starts it. */
  hush(): void;
  /** Allows or forbids background music (default allowed); short sounds always play. */
  setMusicAllowed(allowed: boolean): void;
  /** Opens or closes the sound gate of every theme (Mascot sounds; the app's small mascot before a press). */
  setSoundAllowed(allowed: boolean): void;
  /** Pauses the loop and the look tracking (a gesture elsewhere); false resumes. */
  setPaused(paused: boolean): void;
  /** Joy over something reached (a goal's milestone): it leaps with a full turn, laughing, and bounces twice more; about
   *  four seconds, silent. */
  celebrate(): void;
  /** Ends the current press without its release's play (no hop, no prop click, no sound): the app's long press that
   *  opens the big mode is not a click. */
  cancelPress(): void;
  /** Toggles compact mode (hiding exterior particles/side-props) with a smooth surroundings transition. */
  setCompact(compact: boolean): void;
  /** Subtle attentive glow, sparkle eye catchlights, and gentle lean (e.g. while hovering the paywall's primary purchase button). */
  setAdoring(adoring: boolean): void;
}

/** What a seated mascot's caller moves it with, in place of its own listeners. */
export interface SeatedMascotHandle extends MascotHandle {
  /** Turns the head and eyes: −1 … 1 on each axis, 0 straight ahead. */
  look(x: number, y: number): void;
  /** Under the pointer or focused: a small hop, a smile, and the loop stays awake until it ends. */
  setHovered(hovered: boolean): void;
  /** A happy hop, silent (a press). */
  hop(): void;
  blink(): void;
}

export interface Spring1D {
  value: number;
  velocity: number;
  target: number;
}

export interface EnvPanelSpec {
  pos: [number, number, number];
  scale: [number, number, number];
  color: number;
  intensity: number;
}

export interface MascotThemeSpec {
  id: string;
  glassColor: number;
  attenuationColor: number;
  attenuationDistance: number;
  ringColor: number;
  ringAttenuationColor: number;
  /** Lit rings, each its own colour left to right (Neon), in place of the glass ones. */
  ringLights?: readonly [number, number, number];
  coreColor: number;
  coreEmissive: number;
  coreEmissiveIntensity: number;
  envDomeColor: number;
  envMapIntensity: number;
  ringEnvMapIntensity: number;
  ambientColor: number;
  ambientIntensity: number;
  keyIntensity: number;
  rimColor: number;
  rimIntensity: number;
  bounceColor: number;
  bounceIntensity: number;
  sparkleColor: number;
  sparkleIntensity: number;
  iridescenceThickness: [number, number];
  envPanels: EnvPanelSpec[];
  floatSpeed: number;
  floatAmp: number;
  /** True when the theme replaces the default pill eyes & mouth completely (e.g. Halloween Zombie). */
  replacesDefaultFace?: boolean;
  /** True when `happy` uses serene `^ ^` eyes + gentle smile instead of an open `:D` grin. */
  useSereneHappy?: boolean;
  /** True when the theme provides its own `happy` eyes (e.g. Ann's heart-eyes). */
  suppressDefaultHappyEyes?: boolean;
  /** True when the theme modulates core emissive & eerie bio-light directly in its plugin. */
  customCoreGlow?: boolean;
  /** Return-to-rest rotation slerp strength (defaults to 6.2). */
  returnStrength?: number;
}

export interface MascotHost {
  readonly scene: Scene;
  readonly mascotRoot: Group;
  readonly spinPivot: Group;
  readonly faceGroup: Group;
  readonly leftEyeGroup: Group;
  readonly rightEyeGroup: Group;
  readonly eyeSpacing: number;
  readonly eyeY: number;
  readonly padMesh: Mesh;
  readonly camera: PerspectiveCamera;
  readonly canvas: HTMLCanvasElement;
  readonly inkMaterial: MeshPhysicalMaterial;
  readonly mouthCavityMaterial: MeshStandardMaterial;
  readonly coreMaterial: MeshPhysicalMaterial | MeshStandardMaterial;
  readonly eerieLight: PointLight;
  readonly hopSpring: Spring1D;
  readonly lungeSpring: Spring1D;
  readonly squashSpring: Spring1D;
  readonly spinVel: Vector3;
  getExpression(): Expression;
  setExpression(expr: Expression, durationMs: number): void;
  resetClickCount(): void;
  isCompact(): boolean;
}

export interface FrameInput {
  now: number;
  t: number;
  dt: number;
  rawDt: number;
  lookX: number;
  lookY: number;
  isHovered: boolean;
  isDragging: boolean;
  blinkScaleY: number;
  smileWeight: number;
  squintWeight: number;
  activeExpression: Expression;
  reducedMotion: boolean;
  compact: boolean;
  surroundings: number;
}

export interface FrameEffects {
  rootOffsetX: number;
  shambleTilt: number;
  deadTilt: number;
}

export interface MascotThemePlugin {
  readonly id: string;
  setActive(active: boolean, immediate: boolean): void;
  onActivateSpin?(now: number): void;
  onNudge?(): void;
  /** Return true if this plugin handled the click; otherwise the engine runs the default playful hop. */
  onClick?(clickCount: number, now: number, clientX?: number, clientY?: number): boolean;
  /**
   * Return true when the pointer hits an interactive exterior prop belonging to this theme.
   * Lets the engine show a pointer cursor and activate props without grabbing/kicking the mascot on empty canvas clicks.
   */
  hitTestInteractive?(clientX: number, clientY: number): boolean;
  onPointerEnter?(): void;
  onPointerLeave?(): void;
  onDrag?(mx: number, my: number): void;
  /**
   * Called whenever the hero mascot enters or leaves the visible viewport (or the tab hides/shows).
   * Themes with ambient audio or melodies should fade out / stop when `visible` becomes `false`.
   */
  onVisibilityChange?(visible: boolean): void;
  /** Background music allowed or not (the app's small mascot keeps only the short sounds); themes without music ignore it. */
  onMusicAllowedChange?(allowed: boolean): void;
  onFrame(frame: FrameInput, out: FrameEffects): void;
  onCompactChange?(compact: boolean): void;
  snapToRest?(now: number, activeExpression: Expression, surroundings?: number): void;
  dispose(): void;
}

export interface MascotThemeDefinition {
  readonly spec: MascotThemeSpec;
  readonly createPlugin?: (host: MascotHost, initiallyActive: boolean) => MascotThemePlugin;
}
