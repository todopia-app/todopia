import { isApplePlatform } from "../../../lib/commands/keymap";
import { createStage, Stopped, type Stage } from "./stage";

// What every scene shares between its stage and the page that frames it (`src/landing/features.ts`, `src/landing-chill/first-screen.ts`):
// the page says `play` and `stop`, the scene says `ready`, `look`, `zoom`, `step`, `closing` and `done`. A press of the visitor's
// own stops the scene: the app is theirs.

export interface Conduct {
  /** Plays the scene. `mod`: the key on the visitor's keyboard. */
  play?: (s: Stage, mod: string) => Promise<void>;
  /** Before it is shown; then the page hears `ready`. */
  ready: (s: Stage) => Promise<unknown>;
  /** The scene begins anew after its end, once the page has covered it: `ready` runs again. */
  again?: boolean;
  /** A touch screen's: a thumb in place of the pointer. */
  touch?: boolean;
  /** The scene never types: the focus stays where the visitor has it. */
  still?: boolean;
  /** Whatever else the page says. */
  heard?: (data: unknown) => void;
}

export interface Conducted {
  stage: Stage;
  tell(message: object): void;
  /** From now on the visitor's pointer and keys pass over the app until a press takes it. */
  begun(): void;
}

/** How long the page takes to cover a scene that begins anew. */
const COVERED_MS = 950;

export function conduct(id: string, stop: AbortController, o: Conduct): Conducted {
  const apple = isApplePlatform();
  const tell = (message: object) => parent.postMessage({ scene: id, ...message }, location.origin);
  const stage = createStage({ signal: stop.signal, apple, onlook: (x) => tell({ look: x }), onzoom: (zoom) => tell({ zoom }), onstep: (step) => tell({ step }), onclosing: () => tell({ closing: true }), still: o.still, touch: o.touch });
  let playing = false;
  const quiet = (err: unknown) => {
    if (!(err instanceof Stopped)) throw err;
  };
  const open = () =>
    o
      .ready(stage)
      .then(() => tell({ ready: true }))
      .catch(quiet);

  // `stage.css`: what the app looks like only while it is the scene's.
  document.documentElement.dataset.scene = id;
  stop.signal.addEventListener("abort", () => {
    stage.strike();
    delete document.documentElement.dataset.scene;
  });
  window.addEventListener("message", (e) => {
    if (e.origin !== location.origin || e.source !== parent) return;
    if (e.data === "stop") stop.abort();
    o.heard?.(e.data);
    if (e.data !== "play" || playing || !o.play) return;
    playing = true;
    o.play(stage, apple ? "⌘" : "Ctrl")
      .catch((err: unknown) => {
        if (err instanceof Stopped) throw err;
        console.error(err);
      })
      .then(() => tell({ done: true }))
      .then(async () => {
        if (!o.again) return;
        await stage.wait(COVERED_MS);
        playing = false;
        await open();
      })
      .catch(quiet);
  });
  // A key of the visitor's own while the scene has the focus is the page's.
  const key = (e: KeyboardEvent) => {
    if (!e.isTrusted || !playing || stop.signal.aborted) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    tell({ key: e.key });
  };
  window.addEventListener("keydown", key, { capture: true });
  // Nobody asked a scene for a sound (the browser would allow it after a click on a tab): there is no Web Audio until a
  // press takes the app, and the app is silent without it.
  const { AudioContext } = window;
  Object.assign(window, { AudioContext: undefined });
  stop.signal.addEventListener("abort", () => Object.assign(window, { AudioContext }));
  // The landing writes "Click to try" beside the visitor's pointer.
  window.addEventListener("mousemove", (e) => e.isTrusted && !stop.signal.aborted && tell({ hand: [e.clientX, e.clientY] }), { capture: true });
  // The visitor's pointer passes over a scene without a trace; a press takes the app, and works.
  for (const type of ["pointermove", "pointerover", "pointerout", "pointerenter", "pointerleave", "mousemove", "mouseover", "mouseout", "mouseenter", "mouseleave"]) {
    window.addEventListener(type, (e) => e.isTrusted && playing && !stop.signal.aborted && e.stopImmediatePropagation(), { capture: true });
  }
  // A press of the visitor's own: the app is theirs.
  window.addEventListener("pointerdown", (e) => e.isTrusted && stop.abort(), { capture: true });
  void open();
  return { stage, tell, begun: () => void (playing = true) };
}
