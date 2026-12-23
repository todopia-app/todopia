// The tour's camera (onboarding spec §3), as the landing's (`landing/features.ts` `place`): the app plays at its own 1200 × 750 and is
// scaled to the stage; a stage narrower than that follows what the scene looks at, and any stage comes close where the scene says.

export const APP = { width: 1200, height: 750 };
/** Below this the app's text cannot be read: a phone shows a part of it instead. */
export const MIN_SCALE = 0.62;

/** A close look at a point of the app, `k` times larger; `w` px of the app around it stay in view on any stage. */
export interface Zoom {
  x: number;
  y: number;
  k: number;
  w: number;
  /** Where a phone looks instead of `x`. */
  phone?: number;
}

export interface View {
  left: number;
  top: number;
  /** The app's scale on the stage, the zoom in it. */
  scale: number;
  /** The zoom alone. */
  k: number;
}

/** Where the app stands on a stage of `width` × `height` px, looking at `pan` (px of the app) or close at `zoom`: never past its edges. */
export function viewOf(width: number, height: number, pan: number, zoom: Zoom | null): View {
  const fit = Math.max(MIN_SCALE, width / APP.width);
  const k = zoom ? Math.max(1, Math.min(zoom.k, width / (zoom.w * fit))) : 1;
  const scale = fit * k;
  const at = (middle: number, view: number, whole: number) => Math.max(0, Math.min(whole * scale - view, middle * scale - view / 2));
  const part = APP.width * fit - width > 1;
  return { left: at((part ? zoom?.phone : undefined) ?? zoom?.x ?? pan, width, APP.width), top: zoom ? at(zoom.y, height, APP.height) : 0, scale, k };
}
