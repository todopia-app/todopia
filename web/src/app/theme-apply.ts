import { resolveTheme, themeById } from "../lib/ui/themes/catalog";
import { readThemeMirror } from "./theme-mirror";

// Putting a theme on screen (themes spec, Applying): its sheet first, then `<html data-theme>`, so no frame is
// half-styled. The boot and the app share it.

let latest = 0;

/**
 * Loads theme `id`'s sheet (none for the defaults), then sets `data-theme` and drops the boot script's inline
 * background. A call overtaken by a newer one does nothing (fast try-on: the last tile wins). A failed load
 * leaves the current theme, rejects nothing, and the next call tries again. True when it set the theme.
 */
export async function applyTheme(id: string, root: HTMLElement = document.documentElement): Promise<boolean> {
  const call = ++latest;
  const info = themeById(id);
  if (info?.load) {
    try {
      await info.load();
    } catch (e) {
      console.warn(`theme ${id}: its sheet did not load`, e);
      return false;
    }
  }
  if (call !== latest) return false;
  root.dataset.theme = id;
  root.style.background = "";
  return true;
}

/**
 * Before `mount`: the mirrored theme, its sheet awaited (a local asset, as the Temporal polyfill). A sheet that
 * fails to load falls back to the Default of the OS's scheme, so the app always mounts.
 */
export async function bootTheme(o: { storage: Storage | undefined; systemDark: boolean; root?: HTMLElement }): Promise<void> {
  const root = o.root ?? document.documentElement;
  const theme = resolveTheme(readThemeMirror(o.storage), o.systemDark);
  if (!(await applyTheme(theme.id, root))) await applyTheme(resolveTheme({ theme: "", light: "", dark: "" }, o.systemDark).id, root);
}
