import type { Snapshot } from "../../../lib/core/pb/todopia/sync/v1/sync_pb";
import { isApplePlatform } from "../../../lib/commands/keymap";
import type { AttachmentsEnv } from "../../../lib/model/attachments.svelte";
import photos from "./photos.json";
import { PICTURE_URL, SCENES } from "./scenes";
import { createStage, Stopped } from "./stage";

// The scenes of the landing's Features (owner 2026-12-19): `/app/demo#scene=<id>` is the live demo with a seed of its own,
// which plays one feature in the real app and gives itself to the visitor on a press. The landing frames it and talks to it
// (`src/landing/features.ts`): it hears `ready`, `look` (where a phone's camera goes), `zoom` (what it brings close), `step` (which part of its caption it shows), `closing` (its end: the next one may load) and `done`; it says `play` and `stop`.

export interface DemoScene {
  /** The calendar's left day, from today. */
  from: number;
  shell: { offers: readonly string[]; attachments: AttachmentsEnv };
  seed(snapshot: Snapshot): void;
  /** The app is mounted: answers for the server, sets the view and waits for `play`. */
  begin(): void;
}

/** No device storage in the demo: its one picture is named by its address, not kept. */
const pictures: AttachmentsEnv = {
  openBlobs: async () => ({
    put: async () => {},
    putOriginal: async () => {},
    get: async () => new Blob(["picture"]),
    drop: async () => {},
    local: async () => undefined,
    setLocal: async () => {},
    forget: async () => {},
    locals: async () => [],
    ids: async () => [],
    close: () => {},
  }),
  objectUrls: { create: () => PICTURE_URL, revoke: () => {} },
  locks: null,
  channel: () => undefined,
};

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

/** What the server would say: the demo sends it nothing. */
function answer(url: URL, weather: (() => unknown) | undefined): Response {
  if (url.pathname === "/api/covers/unsplash/search") return json({ photos: url.searchParams.get("q") ? photos.pizza : photos.first, total_pages: 1 });
  if (url.pathname === "/api/covers/unsplash/use") return new Response(null, { status: 204 });
  if (url.pathname === "/api/weather/forecast" && weather) return json(weather());
  return new Response(null, { status: 503 });
}

export function openScene(id: string): DemoScene | undefined {
  const scene = Object.hasOwn(SCENES, id) ? SCENES[id as keyof typeof SCENES] : undefined;
  if (!scene) return undefined;
  const network = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    return url.origin === location.origin && url.pathname.startsWith("/api/") ? answer(url, scene.weather) : network(input, init);
  };
  const tell = (message: object) => parent.postMessage({ scene: id, ...message }, location.origin);

  return {
    from: scene.from,
    shell: { offers: scene.offers ?? [], attachments: pictures },
    seed: (snapshot) => scene.seed?.(snapshot),
    begin() {
      const stop = new AbortController();
      const apple = isApplePlatform();
      const stage = createStage({ signal: stop.signal, apple, onlook: (x) => tell({ look: x }), onzoom: (zoom) => tell({ zoom }), onstep: (step) => tell({ step }), onclosing: () => tell({ closing: true }) });
      let playing = false;
      stop.signal.addEventListener("abort", () => stage.strike());
      window.addEventListener("message", (e) => {
        if (e.origin !== location.origin || e.source !== parent) return;
        if (e.data === "stop") stop.abort();
        if (e.data !== "play" || playing) return;
        playing = true;
        scene.play(stage, apple ? "⌘" : "Ctrl").then(
          () => tell({ done: true }),
          (err: unknown) => {
            if (err instanceof Stopped) return;
            console.error(err);
            tell({ done: true });
          },
        );
      });
      // A key of the visitor's own while the scene has the focus is the page's.
      const key = (e: KeyboardEvent) => {
        if (!e.isTrusted || !playing || stop.signal.aborted) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        tell({ key: e.key });
      };
      window.addEventListener("keydown", key, { capture: true });
      // Nobody asked a scene for a sound (the browser would allow it after a click on a tab): the app's own come with a press.
      for (const kind of [AudioScheduledSourceNode, AudioBufferSourceNode]) {
        const { start } = kind.prototype;
        kind.prototype.start = function (...when: []) {
          if (!playing || stop.signal.aborted) start.apply(this, when);
        };
      }
      // The visitor's pointer passes over a scene without a trace; a press takes the app, and works.
      for (const type of ["pointermove", "pointerover", "pointerout", "pointerenter", "pointerleave", "mousemove", "mouseover", "mouseout", "mouseenter", "mouseleave"]) {
        window.addEventListener(type, (e) => e.isTrusted && playing && !stop.signal.aborted && e.stopImmediatePropagation(), { capture: true });
      }
      // A press of the visitor's own: the app is theirs.
      window.addEventListener("pointerdown", (e) => e.isTrusted && stop.abort(), { capture: true });
      stage.see(() => document.querySelector('[aria-label="Calendar"]'))
        .then(() => scene.ready?.(stage))
        .then(() => tell({ ready: true }))
        .catch((err: unknown) => {
          if (!(err instanceof Stopped)) throw err;
        });
    },
  };
}
