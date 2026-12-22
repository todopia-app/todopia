/**
 * The cursor preference (themes spec, Cursor): a theme's own pointer (`--cursor-arrow`, `--cursor-hand`, `--cursor-copy`)
 * shows small, medium or big, or `off` to use the OS system cursor on every theme. The sheets draw it at
 * the medium size; another size is an inline override on the root with the same SVG at that width and height
 * and its click point scaled.
 */
export type CursorSizeName = "off" | "small" | "medium" | "big";

/** Each active size's width and height (px); medium is what the sheets draw. */
export const CURSOR_PX: Readonly<Record<Exclude<CursorSizeName, "off">, number>> = { small: 20, medium: 26, big: 32 };

const BASE = CURSOR_PX.medium;
const SIZE = `width=%22${BASE}%22 height=%22${BASE}%22`;
const NAMES = ["--cursor-arrow", "--cursor-hand", "--cursor-copy"] as const;

/** A theme's pointer at `px`, or undefined for anything else (the system's cursors, an unknown shape). */
export function resizeCursor(value: string, px: number): string | undefined {
  const m = /^(url\(.*\))\s+([\d.]+)\s+([\d.]+)\s*,\s*([a-z-]+)$/s.exec(value.trim());
  if (!m || !m[1]!.includes(SIZE)) return undefined;
  const k = px / BASE;
  const url = m[1]!.replace(SIZE, `width=%22${px}%22 height=%22${px}%22`);
  return `${url} ${Math.round(Number(m[2]) * k)} ${Math.round(Number(m[3]) * k)}, ${m[4]}`;
}

/** Shows the shown theme's pointer at `size` on `root` (`off` restores the OS system cursors). */
export function applyCursorSize(root: HTMLElement, size: CursorSizeName): void {
  if (size === "off") {
    root.style.setProperty("--cursor-arrow", "auto");
    root.style.setProperty("--cursor-hand", "pointer");
    root.style.setProperty("--cursor-copy", "copy");
    return;
  }
  for (const name of NAMES) root.style.removeProperty(name);
  if (size === "medium") return;
  const style = getComputedStyle(root);
  for (const name of NAMES) {
    const v = resizeCursor(style.getPropertyValue(name), CURSOR_PX[size]);
    if (v) root.style.setProperty(name, v);
  }
}
