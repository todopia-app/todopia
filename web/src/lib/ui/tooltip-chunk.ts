// The tooltip (`tooltip.ts`, `assets/tooltip-[hash].js`) is a lazy chunk, imported only here: `app` preloads it when
// idle (`loadTooltips`), which installs it once. Until then no tooltip shows; every element's `aria-label` names it.

/** Loads the tooltip's chunk and installs it once, keys shown through `format` (a failed import is retried by the next call). */
export const loadTooltips = (format: (shortcut: string) => string): Promise<void> => import("./tooltip").then((m) => m.installOnce(format));
