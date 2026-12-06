import { CoverSource, type List, type Task, type TaskCover } from "../core/pb/todopia/sync/v1/entities_pb";

// A task's cover on the client (task cover spec §6.3, R6): the renditions of its photo, the inline
// custom properties the cards, bars and rows paint from (`--cover-img`, `--cover-color`, `--cover-x`,
// `--cover-y`; the look itself is CSS, spec §4) and the focal point's clamp (the credit links are in
// `cover-credit.ts`, which only lazy chunks read). Pure:
// no store, no DOM. The photo is decorative on every surface this builds a style for.

/** The surface a rendition is for: cards, bars and rows share the 480 px one (A10). */
export type CoverSize = "card" | "editor" | "tile";

/** The widths of the renditions, px (A10): one per cover for cards, bars and rows; larger for the editor's strip, smaller for the picker's tiles. */
export const RENDITION_WIDTH: Record<CoverSize, number> = { card: 480, editor: 1080, tile: 200 };

/**
 * `raw` (a photo's `urls.raw`) at `width` px: its own query (`ixid`, ...) is kept, `w`, `q=60` and
 * `auto=format` are set (an existing `w`, `q` or `auto` is replaced).
 */
export function unsplashRendition(raw: string, width: number): string {
  const at = raw.indexOf("?");
  const base = at < 0 ? raw : raw.slice(0, at);
  const kept = (at < 0 ? [] : raw.slice(at + 1).split("&")).filter((p) => p !== "" && !/^(w|q|auto)=/.test(p));
  return `${base}?${[...kept, `w=${width}`, "q=60", "auto=format"].join("&")}`;
}

/** The cover's image for a surface; undefined where there is none to show (an upload, until M5d). */
export function coverUrl(cover: TaskCover, size: Exclude<CoverSize, "tile">): string | undefined {
  return cover.source === CoverSource.UNSPLASH ? unsplashRendition(cover.ref, RENDITION_WIDTH[size]) : undefined;
}

/** A focal-point coordinate as a whole percent, 0..100 (a missing or broken one is the centre). */
export function clampFocus(n: number): number {
  return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : 50;
}

/**
 * The inline style a covered card, bar or row carries (`style={coverStyle(task.cover)}`), or the
 * editor's strip (`size` "editor", its 1080 px rendition); undefined without a cover. The URL is a quoted CSS string with `"`, `\` and line breaks escaped, and the colour
 * is only ever `#rgb[a]` / `#rrggbb[aa]`: a hostile value cannot end its declaration (the server already
 * refuses such refs, the client does not rely on it).
 */
export function coverStyle(cover: TaskCover | undefined, size: Exclude<CoverSize, "tile"> = "card"): string | undefined {
  if (cover === undefined) return undefined;
  const url = coverUrl(cover, size);
  const img = url === undefined ? "none" : `url("${url.replace(/["\\]/g, "\\$&").replace(/[\n\r\f]/g, "\\a ")}")`;
  const color = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(cover.color) ? cover.color : "transparent";
  return `--cover-img:${img};--cover-color:${color};--cover-x:${clampFocus(cover.focusX)}%;--cover-y:${clampFocus(cover.focusY)}%`;
}

/** Whether two covers are the same (every field, all scalars; none equals none): `task.setCover` is a no-op for an equal one. */
export function coversEqual(a: TaskCover | undefined, b: TaskCover | undefined): boolean {
  return a === undefined || b === undefined ? a === b : (Object.keys(a) as (keyof TaskCover)[]).every((k) => a[k] === b[k]);
}

/** The task's own photo or upload; a `NONE` cover (it hides its list's) and no cover are both undefined. */
export function ownCover(task: Task): TaskCover | undefined {
  const c = task.cover;
  return c !== undefined && (c.source === CoverSource.UNSPLASH || c.source === CoverSource.UPLOAD) ? c : undefined;
}

/** The cover a task shows (list covers spec §4.3): its own, else none when it hides its list's (`NONE`), else its list's. */
export function shownCover(task: Task, list: List | undefined): TaskCover | undefined {
  const own = ownCover(task);
  if (own !== undefined) return own;
  return task.cover?.source === CoverSource.NONE ? undefined : list?.cover;
}

/** The cover of the task's list (a helper for commands that move or copy a task between covers). */
export function listCoverOf(task: Task, lists: { get(id: string): List | undefined }): TaskCover | undefined {
  return lists.get(task.listId)?.cover;
}
