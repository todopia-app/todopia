import type {
  EnvPanelSpec,
  MascotHost,
  MascotThemeDefinition,
  MascotThemePlugin,
  MascotThemeSpec,
} from "../types";
import { createDefaultMascotSound } from "./default-sound";

const DEFAULT_LIGHT_PANELS: EnvPanelSpec[] = [
  { pos: [-5.2, 6.4, 5.8], scale: [8.2, 2.8, 0.2], color: 0xffffff, intensity: 5.0 },
  { pos: [7.6, 2.0, 4.0], scale: [2.6, 8.0, 0.2], color: 0xf0fffb, intensity: 4.4 },
  { pos: [-8.5, -2.0, 3.2], scale: [3.6, 7.0, 0.2], color: 0x4dfae6, intensity: 3.8 },
  { pos: [4.2, 8.4, -1.5], scale: [6.8, 2.8, 0.2], color: 0xe2d4ff, intensity: 3.8 },
  { pos: [0.2, -8.2, 4.5], scale: [9.0, 2.8, 0.2], color: 0x3ef5ae, intensity: 3.6 },
  { pos: [-1.5, 3.8, -8.6], scale: [8.8, 3.6, 0.2], color: 0xffffff, intensity: 4.5 },
  { pos: [7.2, -5.0, -3.2], scale: [4.4, 3.0, 0.2], color: 0xd8fff2, intensity: 2.8 },
];

const DEFAULT_DARK_PANELS: EnvPanelSpec[] = [
  { pos: [-5.2, 6.4, 5.8], scale: [8.2, 2.8, 0.2], color: 0xffffff, intensity: 5.6 },
  { pos: [7.6, 2.0, 4.0], scale: [2.6, 8.0, 0.2], color: 0xf0fffb, intensity: 4.8 },
  { pos: [-8.5, -2.0, 3.2], scale: [3.6, 7.0, 0.2], color: 0x4dfae6, intensity: 3.8 },
  { pos: [4.2, 8.4, -1.5], scale: [6.8, 2.8, 0.2], color: 0xe2d4ff, intensity: 3.8 },
  { pos: [0.2, -8.2, 4.5], scale: [9.0, 2.8, 0.2], color: 0x3ef5ae, intensity: 3.6 },
  { pos: [-1.5, 3.8, -8.6], scale: [8.8, 3.6, 0.2], color: 0xffffff, intensity: 4.5 },
  { pos: [7.2, -5.0, -3.2], scale: [4.4, 3.0, 0.2], color: 0xd8fff2, intensity: 2.8 },
];

export const DEFAULT_LIGHT_SPEC: MascotThemeSpec = {
  id: "light",
  glassColor: 0x58f2ba,
  attenuationColor: 0x068258,
  attenuationDistance: 0.78,
  ringColor: 0x8afad6,
  ringAttenuationColor: 0x0a9668,
  coreColor: 0x1fc48b,
  coreEmissive: 0x148c62,
  coreEmissiveIntensity: 0.55,
  envDomeColor: 0x061f17,
  envMapIntensity: 2.15,
  ringEnvMapIntensity: 2.25,
  ambientColor: 0xd2fff0,
  ambientIntensity: 0.45,
  keyIntensity: 2.2,
  rimColor: 0x64ffda,
  rimIntensity: 2.6,
  bounceColor: 0x10e89b,
  bounceIntensity: 3.0,
  sparkleColor: 0xd8c4ff,
  sparkleIntensity: 2.1,
  iridescenceThickness: [160, 580],
  envPanels: DEFAULT_LIGHT_PANELS,
  floatSpeed: 2.1,
  floatAmp: 0.065,
};

export const DEFAULT_DARK_SPEC: MascotThemeSpec = {
  ...DEFAULT_LIGHT_SPEC,
  id: "dark",
  glassColor: 0x42f0b0,
  ringColor: 0x76fad0,
  coreColor: 0x0ea874,
  coreEmissive: 0x096647,
  coreEmissiveIntensity: 0.82,
  envDomeColor: 0x03110d,
  envMapIntensity: 2.45,
  ringEnvMapIntensity: 2.55,
  ambientIntensity: 0.25,
  keyIntensity: 2.5,
  envPanels: DEFAULT_DARK_PANELS,
};

function createDefaultPlugin(id: string, _host: MascotHost, initiallyActive: boolean): MascotThemePlugin {
  const sound = createDefaultMascotSound(initiallyActive);
  let wasDragging = false;

  return {
    id,
    setActive(nextActive) {
      sound.setActive(nextActive);
      if (!nextActive) {
        wasDragging = false;
      }
    },
    onClick(clickCount) {
      sound.playHopClick(clickCount);
      // Return false so the engine runs its native playful hop, wink, and 4-click dizzy spin.
      return false;
    },
    onDrag(mx, my) {
      const speed = Math.hypot(mx, my);
      if (speed > 3.5) {
        sound.playDragSpin(speed, performance.now());
      }
    },
    onVisibilityChange(visible) {
      sound.setViewportVisible(visible);
    },
    onFrame(frame) {
      // Trigger the dizzy spin cue when a fast drag-fling releases into the dizzy state.
      if (wasDragging && !frame.isDragging && frame.activeExpression === "dizzy") {
        sound.playDizzySpin();
      }
      wasDragging = frame.isDragging;
    },
    dispose() {
      sound.dispose();
    },
  };
}

export const defaultLightTheme: MascotThemeDefinition = {
  spec: DEFAULT_LIGHT_SPEC,
  createPlugin: (host, initiallyActive) => createDefaultPlugin(DEFAULT_LIGHT_SPEC.id, host, initiallyActive),
};
export const defaultDarkTheme: MascotThemeDefinition = {
  spec: DEFAULT_DARK_SPEC,
  createPlugin: (host, initiallyActive) => createDefaultPlugin(DEFAULT_DARK_SPEC.id, host, initiallyActive),
};
