// The assistants about the mascot (owner 2026-12-20), under the AI block: their logos, bare and large, float in a loose cloud about a
// live 3D mascot, each bobbing on its own, and each is a link to its own steps on /ai. They stand in their places from the
// start (owner 2026-12-20: coming out of the mascot once seen, with its leap, it read as a slow load) and move while any of it
// shows. A pointer in the cloud slows them, one on a logo (or the focus) stills them. Without this script the logos
// are the plain row of the markup; with reduced motion they stand still. The mascot is the hero's engine, built ahead in
// an idle moment after the page has loaded (it sleeps out of sight); its picture stays where there is no GPU.

import type { MascotHandle } from "../lib/mascot/index";
import { CLOUD, spot } from "./orbit-place";
import { whenStill } from "./still";

/** One beat of a logo's bob, ms. */
const BEAT_MS = 5100;

const root = document.querySelector<HTMLElement>("[data-orbit]");
const seat = root?.querySelector<HTMLElement>("[data-orbit-mascot]");

if (root && seat && "IntersectionObserver" in window) {
  const marks = [...root.querySelectorAll<HTMLElement>("li")];
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  const light = window.matchMedia("(prefers-color-scheme: light)");
  root.classList.add("flies");

  let rx = 0;
  let ry = 0;
  /** Radians of the logos' slow beat. */
  let beat = 0;
  let speed = 1;
  let visible = false;
  let frame = 0;
  let last = 0;

  const draw = () => {
    marks.forEach((mark, i) => {
      const p = spot(i, beat, rx, ry);
      mark.style.transform = `translate(-50%, -50%) translate(${p.x.toFixed(2)}px, ${p.y.toFixed(2)}px)`;
    });
  };
  const wanted = () => (root.querySelector("a:hover, a:focus-visible") ? 0 : root.matches(":hover") ? 0.35 : 1);
  const step = (now: number) => {
    const dt = last ? Math.min(now - last, 64) : 0;
    last = now;
    speed += (wanted() - speed) * (1 - Math.exp(-dt / 160));
    beat = (beat + ((dt / BEAT_MS) * speed * 2 * Math.PI)) % (2 * Math.PI * 1000);
    draw();
    frame = visible && !calm.matches ? requestAnimationFrame(step) : 0;
  };
  const go = () => {
    if (frame || !visible) return;
    last = 0;
    if (calm.matches) draw();
    else frame = requestAnimationFrame(step);
  };

  new ResizeObserver(() => {
    const box = root.getBoundingClientRect();
    rx = Math.min(CLOUD.x, box.width / 2 - 40);
    ry = Math.min(CLOUD.y, box.height / 2 - 40);
    draw();
  }).observe(root);

  let mascot: MascotHandle | null = null;
  let theme: string | null = null;
  new IntersectionObserver(
    (entries) => {
      visible = entries.at(-1)!.isIntersecting;
      go();
    },
    { rootMargin: "120px 0px" },
  ).observe(root);
  calm.addEventListener("change", go);

  const mount = async () => {
    const m = await import("../lib/mascot/index");
    if (m.isSoftwareWebGL()) return;
    mascot = m.mountMascot3D(seat, theme ?? (light.matches ? "light" : "dark"), undefined, { compact: true, powerPreference: "low-power" });
    mascot?.setMusicAllowed(false);
  };
  // Built ahead (owner 2026-12-20: built when it came near, it showed its picture and then jumped): once the page has loaded
  // and stands still in an idle moment, while the visitor reads the top; it sleeps out of sight, and is drawn when it comes.
  // A visitor who scrolls there first gets it on the way.
  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    near.disconnect();
    whenStill(() => void mount().catch((e: unknown) => console.error("orbit: the mascot did not load, its picture stays", e)));
  };
  const near = new IntersectionObserver(([entry]) => entry?.isIntersecting && start(), { rootMargin: "150% 0px" });
  near.observe(root);
  const idle = (then: () => void) => (window.requestIdleCallback ? window.requestIdleCallback(then, { timeout: 4000 }) : window.setTimeout(then, 1500));
  const ahead = () => window.setTimeout(() => idle(start), 1200);
  if (document.readyState === "complete") ahead();
  else window.addEventListener("load", ahead, { once: true });

  light.addEventListener("change", () => theme ?? mascot?.setTheme(light.matches ? "light" : "dark"));
  // The theme picked under the hero is the page's: its mascot stands here too.
  document.addEventListener("tp:take-demo", (e) => {
    theme = (e as CustomEvent<string | null>).detail ?? theme;
    if (theme) mascot?.setTheme(theme);
  });
}
