// The mascot over the plans (owner 2026-12-21): the hero's live 3D mascot in the season's theme (`season.ts`: Christmas in
// December, Halloween in October; the theme the visitor picks under the hero once picked), small and silent. It watches
// the pointer like the hero's, and adores (its eyes catch the light, it leans in) while the pointer or the focus is on the Lifetime button, as the
// app's paywall does over its own purchase button. Built ahead like the AI block's (`orbit.ts`):
// once the page has loaded and stands still, or on the way when the visitor scrolls there first; its picture stays where
// there is no GPU (the plain mascot's with no script).

import type { MascotHandle } from "../lib/mascot/index";
import { seasonOf, today } from "./season";
import { whenStill } from "./still";

const seat = document.querySelector<HTMLElement>("[data-pay-mascot]");
const adore = document.querySelector<HTMLElement>("[data-pay-adore]");

if (seat && "IntersectionObserver" in window) {
  let mascot: MascotHandle | null = null;
  let theme = seasonOf(today());
  let adoring = false;

  // Its picture until it comes alive is the season's too, in the same frame as the 3D one (`public/landing/
  // mascot-season-*.webp`, rendered on `icon-stage.html` in compact mode), so nothing changes under the eye.
  seat.querySelector("source")?.remove();
  const picture = seat.querySelector("img");
  if (picture) picture.src = `/landing/mascot-season-${theme}.webp`;
  const mount = async () => {
    const m = await import("../lib/mascot/index");
    if (m.isSoftwareWebGL()) return;
    // The theme first, then the mascot, already in it: mounted while its theme still loads, it would come in plain and
    // change into the season's with the engine's turn, under the eye (the picture is the season's).
    await m.loadMascotTheme(theme);
    mascot = m.mountMascot3D(seat, theme, undefined, { compact: true, powerPreference: "low-power" });
    mascot?.setMusicAllowed(false);
    mascot?.setAdoring(adoring);
  };

  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    near.disconnect();
    whenStill(() => void mount().catch((e: unknown) => console.error("pricing: the mascot did not load, its picture stays", e)));
  };
  const near = new IntersectionObserver(([entry]) => entry?.isIntersecting && start(), { rootMargin: "150% 0px" });
  near.observe(seat);
  const idle = (then: () => void) => (window.requestIdleCallback ? window.requestIdleCallback(then, { timeout: 4000 }) : window.setTimeout(then, 1500));
  const ahead = () => window.setTimeout(() => idle(start), 1600);
  if (document.readyState === "complete") ahead();
  else window.addEventListener("load", ahead, { once: true });

  const setAdoring = (on: boolean) => {
    adoring = on;
    mascot?.setAdoring(on);
  };
  adore?.addEventListener("pointerenter", () => setAdoring(true));
  adore?.addEventListener("pointerleave", () => setAdoring(false));
  adore?.addEventListener("focus", () => setAdoring(true));
  adore?.addEventListener("blur", () => setAdoring(false));

  // The theme picked under the hero is the page's: its mascot stands here too.
  document.addEventListener("tp:take-demo", (e) => {
    theme = (e as CustomEvent<string | null>).detail ?? theme;
    mascot?.setTheme(theme);
  });
}
