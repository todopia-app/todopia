// The life pages (ADR 0096, 0097): Today, goals, journal, books, money, wish board, notes, weekly reset, awards and the
// life areas. One lazy chunk with the session; every page, scene, look and language is a chunk of its own.
import { PAGES } from "./pages";
import { loadLook, loadScene } from "./look.svelte";
import type { LifePage as PageId } from "../../life/pages";

export { default as LifePage } from "./LifePage.svelte";
export { default as LifeOverlays } from "./LifeOverlays.svelte";
export { startLife, type LifeSession } from "./session.svelte";

/** Everything a page needs to be drawn whole: its code, the theme's dress and, for Today, its scene (without which it is drawn all the same). */
export async function preparePage(page: PageId, theme: string): Promise<void> {
  await Promise.all([PAGES[page].load(), loadLook(theme), page === "today" ? loadScene(theme).catch(() => {}) : undefined]);
}
