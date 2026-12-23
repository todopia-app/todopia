export { mountMascot3D } from "./engine";
export { createMascotStage, type MascotStage } from "./stage";
export { isSoftwareWebGL } from "./webgl";
export { preloadThemesInBackground, readPreloadEnv, shouldBackgroundPreloadThemes } from "./theme-scheduler";
export { isMascotThemeLoaded, LAZY_MASCOT_THEME_IDS, loadMascotTheme } from "./themes";
export type { MascotHandle, MascotLighting, MascotMountOptions, MascotSeat, SeatedMascotHandle } from "./types";
