import type { Snapshot } from "../../../lib/core/pb/todopia/sync/v1/sync_pb";
import type { AttachmentsEnv } from "../../../lib/model/attachments.svelte";
import type { SyncEngine } from "../../../lib/sync";
import { conduct } from "./conduct";
import photos from "./photos.json";
import { PICTURE_URL, SCENES, type Scene } from "./scenes";
import { named, Stopped } from "./stage";

// The scenes of the landing's Features (owner 2026-12-19): `/app/demo#scene=<id>` is the live demo with a seed of its own,
// which plays one feature in the real app and gives itself to the visitor on a press. The landing frames it and talks to it
// (`src/landing/features.ts`): it hears `ready`, `look` (where a phone's camera goes), `zoom` (what it brings close), `step` (which part of its caption it shows), `closing` (its end: the next one may load) and `done`; it says `play` and `stop`.

export interface DemoScene {
  /** The calendar's left day, from today. */
  from: number;
  /** The calendar alone, this many days wide. */
  days: number | undefined;
  /** Beside it, the lists at their narrowest. */
  lists: boolean;
  /** `pages`: the scene shows another page of the app, the settings. */
  shell: { offers: readonly string[]; attachments: AttachmentsEnv; pages?: boolean };
  seed(snapshot: Snapshot): void;
  /** The app is mounted: answers for the server, sets the view and waits for `play`. */
  begin(engine: SyncEngine): void;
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
async function answer(url: URL, scene: Scene, playing: boolean): Promise<Response> {
  if (url.pathname === "/api/covers/unsplash/search") return json({ photos: url.searchParams.get("q") ? photos.pizza : photos.first, total_pages: 1 });
  if (url.pathname === "/api/covers/unsplash/use") return new Response(null, { status: 204 });
  if (url.pathname === "/api/weather/forecast" && scene.weather) return json(scene.weather());
  // An import is the scene's own only: a file of the visitor's is never answered as if it were read.
  const imported = playing ? await scene.imports?.(url.pathname) : undefined;
  if (imported) return json(imported);
  return new Response(null, { status: 503 });
}

/** The covers of the cards and rows and the top bar's mascot are there, or 1.5 s went by: the landing puts the app over its own picture, which has them. */
async function covers(): Promise<void> {
  const urls = [...document.querySelectorAll<HTMLElement>('[style*="--cover-img"]')].map((e) => /url\("(.+)"\)/.exec(e.style.getPropertyValue("--cover-img"))?.[1]);
  const all = [...new Set([...urls, document.querySelector<HTMLImageElement>("[data-mascot-logo]")?.src])].map((src) => src && Object.assign(new Image(), { src }).decode());
  await Promise.race([Promise.allSettled(all), new Promise((ok) => setTimeout(ok, 1500))]);
}

export function openScene(id: string): DemoScene | undefined {
  const scene: Scene | undefined = Object.hasOwn(SCENES, id) ? SCENES[id as keyof typeof SCENES] : undefined;
  if (!scene) return undefined;
  const stop = new AbortController();
  const network = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    return url.origin === location.origin && url.pathname.startsWith("/api/") ? answer(url, scene, !stop.signal.aborted) : network(input, init);
  };

  return {
    from: scene.from,
    days: scene.days,
    lists: scene.lists ?? false,
    shell: { offers: scene.offers ?? [], attachments: pictures, pages: scene.imports !== undefined },
    seed: (snapshot) => scene.seed?.(snapshot),
    begin(engine) {
      // One request after another: a new one waits for the last to be taken back.
      let asked = Promise.resolve();
      const ask = (to: string | null) => {
        show.begun();
        asked = asked
          .then(() => hands!)
          .then(async (h) => {
            await h.undo();
            if (to) await h.ask(to, (did) => show.tell({ asked: to, did }));
          })
          .then(() => show.tell({ asked: to, done: true }))
          .catch((err: unknown) => {
            if (!(err instanceof Stopped)) throw err;
          });
      };
      const show = conduct(id, stop, {
        still: scene.hands !== undefined,
        play: scene.play && ((stage, mod) => scene.play!(stage, mod, engine)),
        // A scene opens on the lists on a phone; one of the calendar alone, on the calendar.
        ready: async (stage) => {
          if (scene.days && matchMedia("(max-width: 767px)").matches) (await stage.see(() => named("button, [role=tab], [role=radio]", "Calendar"))).click();
          await stage.see(() => document.querySelector('[aria-label="Calendar"]'));
          await scene.ready?.(stage);
          await covers();
        },
        heard: (data) => {
          if (hands && typeof data === "object" && data !== null && "ask" in data) ask(data.ask as string | null);
        },
      });
      const hands = scene.hands?.(show.stage, engine);
    },
  };
}
