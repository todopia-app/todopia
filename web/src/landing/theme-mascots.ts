// The themes under the demo as live 3D mascots (owner 2026-12-19): each dot gives way to its theme's mascot, the ones
// near the pointer look at it, the one under it hops and smiles; always the minimal mascot of the app's top bar (`compact`:
// no petals, ghosts or stars). All share one WebGL context (`lib/mascot/stage.ts`) and sleep
// while nothing moves. The dots stay on a narrow window, a slow or metered network, without a GPU, or if
// anything fails. A click is the swatch's own (`swatches.ts`, `mascot.ts`).
// A phone's Themes section (`.theme-grid`, owner 2026-12-23) is dressed the same way over pictures of the same mascots, which
// stay wherever the dots would, and under reduced motion.

import type { MascotSeat, SeatedMascotHandle } from "../lib/mascot/index";
import { attention } from "./attention";

interface Actor {
  link: HTMLAnchorElement;
  slot: HTMLElement;
  seat: MascotSeat & { hovered: boolean };
  mascot: SeatedMascotHandle;
  hovered: boolean;
  looking: boolean;
}

const BLINK_EVERY_MS = 2600;

/** Seats the mascots in `swatches`, the row under the demo or a phone's grid (`phone`); the other one is not shown, so it never comes near. */
function dress(swatches: HTMLElement, phone: boolean) {
  const actors: Actor[] = [];
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  let pointer: { x: number; y: number } | null = null;
  let frame = 0;

  const hover = (actor: Actor, on: boolean) => {
    if (actor.hovered === on) return;
    actor.hovered = on;
    actor.seat.hovered = on;
    actor.mascot.setHovered(on);
  };

  const update = () => {
    frame = 0;
    const boxes = actors.map((a) => a.slot.getBoundingClientRect());
    actors.forEach((actor, i) => {
      const box = boxes[i]!;
      const to = pointer
        ? attention(pointer.x - (box.left + box.width / 2), pointer.y - (box.top + box.height / 2))
        : { x: 0, y: 0, hovered: false };
      hover(actor, to.hovered || actor.link.matches(":focus-visible"));
      const looking = to.x !== 0 || to.y !== 0;
      if (looking || actor.looking) actor.mascot.look(to.x, to.y);
      actor.looking = looking;
    });
  };
  const changed = () => {
    if (frame === 0 && actors.length > 0 && !calm.matches) frame = requestAnimationFrame(update);
  };

  const listen = () => {
    const gone = () => {
      pointer = null;
      changed();
    };
    window.addEventListener(
      "pointermove",
      (e) => {
        if (e.pointerType === "touch") return;
        pointer = { x: e.clientX, y: e.clientY };
        changed();
      },
      { passive: true },
    );
    window.addEventListener("scroll", changed, { passive: true });
    document.documentElement.addEventListener("pointerleave", gone);
    // Over the demo the pointer belongs to its own window: no more moves come here.
    document.querySelector(".demo")?.addEventListener("pointerenter", gone);
    swatches.addEventListener("focusin", changed);
    swatches.addEventListener("focusout", changed);

    // Asleep, one of them blinks now and then.
    let onScreen = false;
    new IntersectionObserver(([entry]) => (onScreen = entry?.isIntersecting ?? false)).observe(swatches);
    window.setInterval(() => {
      if (!onScreen || document.hidden || calm.matches) return;
      actors[Math.floor(Math.random() * actors.length)]?.mascot.blink();
    }, BLINK_EVERY_MS);
  };

  const build = async () => {
    const mod = await import("../lib/mascot/index");
    // The scheduler's own rule is the wide row's; a grid near the screen is there to be seen.
    const worth = phone ? !calm.matches && mod.shouldBackgroundPreloadThemes({ ...mod.readPreloadEnv(), swatchesVisible: true }) : mod.shouldBackgroundPreloadThemes();
    if (!worth || mod.isSoftwareWebGL()) return;
    const stage = mod.createMascotStage(() => {
      // The GPU dropped the context: back to the dots or the pictures.
      for (const { slot } of actors) slot.remove();
      actors.length = 0;
    });
    if (!stage) return;
    for (const link of swatches.querySelectorAll<HTMLAnchorElement>(".sw, .theme-tile")) {
      const themeId = new URLSearchParams(link.hash.slice(1)).get("theme");
      if (!themeId) continue;
      try {
        await mod.loadMascotTheme(themeId);
      } catch {
        continue; // its chunk did not load: this theme keeps its dot or picture
      }
      const slot = document.createElement("span");
      slot.className = "sw-mascot";
      link.prepend(slot);
      const seat = stage.seat();
      const mascot = mod.mountMascot3D(slot, themeId, undefined, {
        seat,
        lowDetail: true,
        compact: true,
        fitHeight: slot.clientHeight,
        idleStopMs: 500,
      });
      if (!mascot) {
        slot.remove();
        continue;
      }
      link.draggable = false;
      link.addEventListener("click", () => {
        if (!calm.matches) mascot.hop();
      });
      actors.push({ link, slot, seat, mascot, hovered: false, looking: false });
      // One a frame or so: building them never holds the page.
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    listen();
  };

  const near = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      near.disconnect();
      build().catch(() => {
        // The 3D chunk did not load: the dots or the pictures stay.
      });
    },
    { rootMargin: "700px" },
  );
  near.observe(swatches);
}

if ("IntersectionObserver" in window) {
  const row = document.querySelector<HTMLElement>(".swatches");
  const grid = document.querySelector<HTMLElement>(".theme-grid");
  if (row) dress(row, false);
  if (grid) dress(grid, true);
}
