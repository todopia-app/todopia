// The Features tabs (owner 2026-12-19): the stage is the real app, live. Each tab frames the demo playing one scene
// (`/app/demo#scene=<id>`, `src/app/demo/scenes`), so it looks and behaves as the app does today. The tabs go on by
// themselves once the stage is on the screen, and hold while the pointer is on it or it is out of sight; a tab the visitor
// picks stays and plays again, and takes the stage as a press takes the hero's demo: the page glides to the tabs and the
// whole app under them, and the bezel lights up, until Esc, a press elsewhere or the stage off the screen. No scroll is taken over: a cover over the frame lets the wheel and a swipe pass, and a press
// on it stops the scene and gives the app to the visitor, until the pointer leaves the stage (on touch, until it is off the
// screen). With reduced motion nothing plays; the app stands ready to be tried.

import { room, toReveal } from "./reveal";

/** The tabs in their order, and about how long each scene plays (the line under its tab; the scene itself says when it is over). */
const SCENES = { shortcuts: 13_400, covers: 10_600, plan: 15_700, goals: 12_200, weather: 9600, tasks: 17_700, google: 11_600 };
type SceneId = keyof typeof SCENES;
const ORDER = Object.keys(SCENES) as SceneId[];
const isScene = (id: string | undefined): id is SceneId => id !== undefined && Object.hasOwn(SCENES, id);

/** The app's window in the stage: scaled to the stage's width, never below what can be read (a phone follows the pointer). */
const APP = { width: 1200, height: 750 };
const MIN_SCALE = 0.62;
/** A finished scene is looked at for this long; the next one loads meanwhile. */
const REST_MS = 1700;
/** The keys that scroll a page, by how much of its height: the app in the stage never keeps them from the page. */
const SCROLLS: Readonly<Record<string, number>> = { ArrowDown: 0.1, ArrowUp: -0.1, PageDown: 0.9, PageUp: -0.9, " ": 0.9 };

/** A close look at a point of the app, `k` times larger; `w` px of the app around it stay in view on any stage. */
interface Zoom {
  x: number;
  y: number;
  k: number;
  w: number;
  /** Where a phone looks instead of `x`. */
  phone?: number;
}
const ZOOM_MS = 900;

/** What a scene says (`src/app/demo/scenes/index.ts`). */
interface Said {
  scene?: string;
  ready?: true;
  done?: true;
  look?: number;
  zoom?: Zoom | null;
  key?: string;
}

const root = document.querySelector<HTMLElement>("[data-features]");
const stage = root?.querySelector<HTMLElement>("[data-stage]");

if (root && stage) {
  const tabs = [...root.querySelectorAll<HTMLButtonElement>("[role=tab]")];
  const captions = [...root.querySelectorAll<HTMLElement>("[data-caption]")];
  const tablist = root.querySelector<HTMLElement>("[role=tablist]")!;
  const cover = stage.querySelector<HTMLButtonElement>(".fx-cover")!;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  const dark = window.matchMedia("(prefers-color-scheme: dark)");

  let current: SceneId = ORDER[0]!;
  let auto = true;
  let visible = false;
  let over = false;
  let taken = false;
  /** The frame on the stage, and the one that loads behind it. */
  let shown: HTMLIFrameElement | undefined;
  let coming: HTMLIFrameElement | undefined;
  let ready = false;
  let rested = true;
  let timer = 0;
  /** Where the visitor's focus was when the scene took it (a field in the app needs it to be typed in). */
  let home: Element | null = null;

  const tell = (frame: HTMLIFrameElement | undefined, what: "play" | "stop") => frame?.contentWindow?.postMessage(what, location.origin);
  const theme = () => document.documentElement.dataset.theme ?? (dark.matches ? "dark" : "light");

  // The camera. A stage narrower than the app glides to where the scene looks; any stage comes close where the scene says
  // (owner 2026-12-19, after Screen Studio). The zoom is one CSS transition of the frame's transform, so the compositor runs
  // it and the browser draws the app at the larger size: it stays sharp.
  let scale = 1;
  let goal = 0;
  let pan = 0;
  let gliding = 0;
  let zoomed: Zoom | null = null;
  const fit = () => {
    scale = Math.max(MIN_SCALE, stage.clientWidth / APP.width);
    pan = goal;
    place();
  };
  /** Puts the app so that what the camera looks at is in the middle of the stage, as far as the app's edges allow. */
  const place = () => {
    if (!shown) return;
    const [w, h] = [stage.clientWidth, stage.clientHeight];
    const k = zoomed ? Math.max(1, Math.min(zoomed.k, w / (zoomed.w * scale))) : 1;
    const s = scale * k;
    const at = (middle: number, view: number, whole: number) => Math.max(0, Math.min(whole * s - view, middle * s - view / 2));
    const left = at((APP.width * scale - w > 1 ? zoomed?.phone : undefined) ?? zoomed?.x ?? pan, w, APP.width);
    const top = zoomed ? at(zoomed.y, h, APP.height) : 0;
    shown.style.transform = `translate(${-left}px, ${-top}px) scale(${s})`;
    // The scene's keys keep their size and their place on the stage.
    const keys = shown.contentDocument?.documentElement.style;
    keys?.setProperty("--scene-middle", `${(left + w / 2) / s}px`);
    keys?.setProperty("--scene-bottom", `${APP.height - (top + h) / s}px`);
    keys?.setProperty("--scene-scale", String(1 / k));
  };
  /** How long the next placing takes, for the frame and for the pointer and keys in it. */
  const ease = (ms: number) => {
    shown?.style.setProperty("--zoom-ms", `${ms}ms`);
    shown?.contentDocument?.documentElement.style.setProperty("--scene-zoom-ms", `${ms}ms`);
  };
  const zoom = (to: Zoom | null) => {
    if (!shown || (!to && !zoomed)) return;
    cancelAnimationFrame(gliding);
    gliding = 0;
    zoomed = to;
    pan = goal;
    ease(ZOOM_MS);
    place();
  };
  const glide = () => {
    pan += (goal - pan) * 0.14;
    place();
    gliding = Math.abs(goal - pan) > 0.5 ? requestAnimationFrame(glide) : 0;
  };
  const look = (x: number) => {
    goal = x;
    if (zoomed) return;
    ease(0);
    if (!gliding && APP.width * scale - stage.clientWidth > 1) gliding = requestAnimationFrame(glide);
  };

  /** Loads the current scene behind the one on the stage. */
  const load = () => {
    clearTimeout(timer);
    coming?.remove();
    ready = false;
    const frame = document.createElement("iframe");
    frame.title = "todopia, live";
    frame.tabIndex = -1;
    frame.src = `/app/demo#scene=${current}&theme=${theme()}`;
    coming = frame;
    stage.prepend(frame);
  };

  /** Puts the loaded scene on the stage and plays it, once it is looked at. */
  const go = () => {
    if (!coming || !ready || !rested || !visible || taken) return;
    const [next, last] = [coming, shown];
    shown = next;
    coming = undefined;
    root.classList.remove("playing");
    next.classList.add("on");
    last?.classList.remove("on");
    if (last) setTimeout(() => last.remove(), 320);
    zoomed = null;
    fit();
    if (calm.matches) return;
    root.style.setProperty("--scene-ms", `${SCENES[current]}ms`);
    home = document.activeElement;
    setTimeout(() => {
      if (shown !== next || taken) return;
      root.classList.add("playing");
      tell(next, "play");
    }, 320);
  };

  const select = (id: SceneId) => {
    current = id;
    for (const tab of tabs) {
      const on = tab.dataset.scene === id;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
      // Only the tabs' own row moves (a phone's does not hold them all), never the page.
      if (on && tablist.scrollWidth > tablist.clientWidth) {
        tablist.scrollTo({ left: tab.offsetLeft - (tablist.clientWidth - tab.offsetWidth) / 2, behavior: calm.matches ? "auto" : "smooth" });
      }
    }
    for (const caption of captions) caption.hidden = caption.dataset.caption !== id;
  };

  const bezel = stage.parentElement!;
  const light = (on: boolean) => bezel.classList.toggle("lit", on);
  /** The stage comes whole into view, with the tabs above it where they fit. */
  const focus = () => {
    light(true);
    const b = bezel.getBoundingClientRect();
    const t = tablist.getBoundingClientRect().top;
    const by = toReveal(b.bottom - t <= room() ? t : b.top, b.bottom);
    if (by) window.scrollBy({ top: by, behavior: calm.matches ? "instant" : "smooth" });
  };

  const pick = (id: SceneId) => {
    auto = false;
    root.classList.remove("auto", "playing");
    give(false);
    select(id);
    rested = true;
    tell(shown, "stop");
    load();
    focus();
  };

  /** A scene is over: the next one (the same for a picked tab) loads while this one's end is looked at. */
  const ended = () => {
    timer = window.setTimeout(() => {
      if (taken) return;
      if (over || !visible) return void (held = true);
      advance();
    }, REST_MS);
  };
  let held = false;
  const advance = () => {
    held = false;
    root.classList.remove("playing");
    if (auto) select(ORDER[(ORDER.indexOf(current) + 1) % ORDER.length]!);
    load();
  };

  /** Gives the app to the visitor, or takes it back under the cover. */
  const give = (to: boolean) => {
    taken = to;
    stage.classList.toggle("taken", to);
    if (to) zoom(null);
  };
  cover.addEventListener("click", () => {
    auto = false;
    held = false;
    clearTimeout(timer);
    root.classList.remove("auto", "playing");
    tell(shown, "stop");
    give(true);
    focus();
    shown?.focus({ preventScroll: true });
  });

  window.addEventListener("message", (e: MessageEvent<Said>) => {
    if (e.origin !== location.origin || typeof e.data !== "object" || e.data === null || !e.data.scene) return;
    if (e.source === coming?.contentWindow && e.data.ready) {
      ready = true;
      go();
    } else if (e.source === shown?.contentWindow) {
      if (e.data.look !== undefined) look(e.data.look);
      if (e.data.zoom !== undefined) zoom(e.data.zoom);
      if (e.data.done) ended();
      if (e.data.key) keyed(e.data.key);
    }
  });
  /** A key the visitor pressed while the scene held the focus: it is the page's. */
  const keyed = (key: string) => {
    shown?.blur();
    if (key === "Escape") light(false);
    const at = home instanceof HTMLElement && home !== shown && home !== document.body ? home : undefined;
    at?.focus({ preventScroll: true });
    if (at && tablist.contains(at)) at.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    const by = SCROLLS[key];
    if (by) window.scrollBy({ top: by * window.innerHeight, behavior: calm.matches ? "instant" : "smooth" });
  };

  for (const tab of tabs) tab.addEventListener("click", () => isScene(tab.dataset.scene) && pick(tab.dataset.scene));
  tablist.addEventListener("keydown", (e) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const id = ORDER[(ORDER.indexOf(current) + step + ORDER.length) % ORDER.length]!;
    pick(id);
    tabs.find((t) => t.dataset.scene === id)?.focus();
  });

  window.addEventListener("pointerdown", (e) => e.target instanceof Node && !root.contains(e.target) && light(false));
  window.addEventListener("keydown", (e) => e.key === "Escape" && light(false));
  stage.addEventListener("pointerenter", (e) => (over = e.pointerType === "mouse"));
  stage.addEventListener("pointerleave", (e) => {
    over = false;
    if (e.pointerType === "mouse") give(false);
    if (held) advance();
  });
  dark.addEventListener("change", () => {
    const w = shown?.contentWindow;
    if (w) w.location.hash = `scene=${current}&theme=${theme()}`;
  });
  new ResizeObserver(fit).observe(stage);
  fit();

  select(current);
  root.classList.toggle("auto", !calm.matches);
  // The app loads when the stage is a screen away, and plays when half of it is seen.
  const near = new IntersectionObserver(
    ([entry]) => {
      if (!entry?.isIntersecting) return;
      near.disconnect();
      if (!shown && !coming) load();
    },
    { rootMargin: "100% 0px" },
  );
  near.observe(stage);
  new IntersectionObserver(
    ([entry]) => {
      visible = !!entry && entry.intersectionRatio >= 0.5;
      if (!entry?.isIntersecting) {
        give(false);
        light(false);
      }
      if (!visible) return;
      go();
      if (held && !over) advance();
    },
    { threshold: [0, 0.5] },
  ).observe(stage);
}
