// The theme tiles of Settings → Appearance as live 3D mascots (owner 2026-12-22), as the landing's theme row: each picture
// (`theme-stills/`) gives way to its theme's mascot in the same pose. All share one WebGL context
// (`mascot/stage.ts`) and sleep while nothing moves. The pictures stay on a narrow window, with Data Saver on, under reduced
// motion, without a GPU, or if anything fails. A tile's click, hover and focus stay the picker's own.

import type { MascotSeat, SeatedMascotHandle } from "../mascot/index";

type Engine = Pick<
  typeof import("../mascot/index"),
  "createMascotStage" | "isSoftwareWebGL" | "loadMascotTheme" | "mountMascot3D"
>;

interface Actor {
  tile: HTMLElement;
  slot: HTMLElement;
  seat: MascotSeat & { hovered: boolean };
  mascot: SeatedMascotHandle;
  hovered: boolean;
}

const BLINK_EVERY_MS = 2600;
/** Beyond this many px a mascot looks straight ahead. */
const REACH = 200;

/** Room and leave for a dozen small models. Not the landing's network guess (`3g` comes and goes on any line): the engine
 *  is here for the top bar already. */
const allowed = () =>
  !window.matchMedia("(max-width: 900px)").matches && !(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;

const unit = (v: number) => Math.max(-1, Math.min(1, v));

/** Puts a mascot into the `.swatch` of every `[data-theme-tile]` in `grid`; returns what takes them all out again. */
export function dressTiles(grid: HTMLElement, load: () => Promise<Engine> = () => import("../mascot/index")): () => void {
  const actors: Actor[] = [];
  const off = new AbortController();
  const { signal } = off;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  let undress = () => {};
  let pointer: { x: number; y: number } | null = null;
  let frame = 0;

  const update = () => {
    frame = 0;
    const boxes = actors.map((a) => a.slot.getBoundingClientRect());
    actors.forEach((a, i) => {
      const hovered = a.tile.matches(":hover, :focus-visible");
      if (hovered !== a.hovered) {
        a.hovered = a.seat.hovered = hovered;
        a.mascot.setHovered(hovered);
      }
      const box = boxes[i]!;
      const dx = pointer ? pointer.x - box.left - box.width / 2 : 0;
      const dy = pointer ? pointer.y - box.top - box.height / 2 : 0;
      const pull = pointer ? unit(Math.max(0, 1 - Math.hypot(dx, dy) / REACH) * 2) : 0;
      a.mascot.look(unit(dx / 120) * pull, unit(dy / 120) * pull);
    });
  };
  const changed = () => {
    if (frame === 0 && actors.length > 0 && !calm.matches) frame = requestAnimationFrame(update);
  };
  const point = (to: typeof pointer) => {
    pointer = to;
    changed();
  };

  const build = async () => {
    if (!allowed() || calm.matches) return;
    const m = await load();
    if (signal.aborted || m.isSoftwareWebGL()) return;
    const stage = m.createMascotStage(() => off.abort()); // the GPU dropped the context: back to the pictures
    if (!stage) return;
    undress = () => {
      for (const { mascot, slot } of actors) {
        mascot.dispose();
        slot.remove();
      }
      actors.length = 0;
      stage.dispose();
    };
    for (const tile of grid.querySelectorAll<HTMLElement>("[data-theme-tile]")) {
      const id = tile.dataset.themeTile!;
      const loaded = await m.loadMascotTheme(id).then(
        () => true,
        () => false, // its chunk did not load: this theme keeps its picture
      );
      if (signal.aborted) return;
      if (!loaded) continue;
      const slot = document.createElement("span");
      slot.className = "theme-actor";
      tile.querySelector(".swatch")!.append(slot);
      const seat = stage.seat();
      const mascot = m.mountMascot3D(slot, id, undefined, { seat, lowDetail: true, compact: true, fitHeight: slot.clientHeight, idleStopMs: 500 });
      if (!mascot) {
        slot.remove();
        continue;
      }
      tile.addEventListener("click", () => !calm.matches && mascot.hop(), { signal });
      actors.push({ tile, slot, seat, mascot, hovered: false });
      // One a frame or so: building them never holds the window.
      await new Promise((resolve) => setTimeout(resolve, 30));
      if (signal.aborted) return;
    }
  };

  signal.addEventListener("abort", () => {
    cancelAnimationFrame(frame);
    undress();
  });
  grid.addEventListener("pointermove", (e) => e.pointerType !== "touch" && point({ x: e.clientX, y: e.clientY }), { signal, passive: true });
  grid.addEventListener("pointerleave", () => point(null), { signal });
  grid.addEventListener("focusin", changed, { signal });
  grid.addEventListener("focusout", changed, { signal });
  // Asleep, one of them blinks now and then.
  const blink = setInterval(() => {
    if (!document.hidden && !calm.matches) actors[Math.floor(Math.random() * actors.length)]?.mascot.blink();
  }, BLINK_EVERY_MS);
  signal.addEventListener("abort", () => clearInterval(blink));

  build().catch((e: unknown) => {
    off.abort();
    console.error("theme mascots: could not start", e); // the pictures stay
  });
  return () => off.abort();
}
