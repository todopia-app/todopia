// The live demo under the hero (owner 2026-12-19: one window, in place of an idle demo and a Features block below): the
// real app, which first shows what it can do and then is the visitor's. Each tab frames the demo playing one scene
// (`/app/demo#scene=<id>`, `src/app/demo/scenes`). The tabs go on by themselves while a quarter of the window is on the screen,
// a pointer resting on it or not, one after another with no pause. A tab the visitor picks plays at once, and the show goes on from it: the page glides to the
// tabs and the whole window, and its bezel lights up, until Esc, a press elsewhere or the window off the screen. A press in the
// app stops the scene and works at once; from then on it is an ordinary demo (`demo-frame.ts`), until a tab is picked. So does
// a theme's swatch, and the scenes after it play in that theme. With reduced motion nothing plays; the app stands ready.

import { demoHands } from "./demo-frame";
import { toReveal } from "./reveal";
import { themeToShow } from "./season";
import { settleOn } from "./settle";
import { whenStill } from "./still";

/** How long each scene plays, a moment over: the light that fills its tab, whose end brings the next one. */
const SCENES = { plan: 12_200, goals: 10_100, shortcuts: 9850, covers: 8550, weather: 7750, tasks: 10_500, google: 8750, ticktick: 9000, todoist: 9000 };
type SceneId = keyof typeof SCENES;
const isScene = (id: string | undefined): id is SceneId => id !== undefined && Object.hasOwn(SCENES, id);

/** The app's window in the stage: scaled to the stage's width, never below what can be read (a phone follows the pointer). */
const APP = { width: 1200, height: 750 };
const MIN_SCALE = 0.62;
/** With this much of the window seen the scenes play: the first screen of a laptop shows a little more. */
const SEEN = 0.25;
/** This many presses in the demo, and the visitor likes it: Start free lights up, once a visit. */
const LIKES = 3;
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
  /** Its end has begun: nothing moves but the pointer leaving. */
  closing?: true;
  done?: true;
  look?: number;
  zoom?: Zoom | null;
  key?: string;
  step?: number;
  /** The visitor's own pointer over the app, in its pixels. */
  hand?: [x: number, y: number];
}

const root = document.querySelector<HTMLElement>("[data-features]");
const stage = root?.querySelector<HTMLElement>("[data-stage]");

if (root && stage) {
  const tabs = [...root.querySelectorAll<HTMLButtonElement>("[role=tab]")];
  const captions = [...root.querySelectorAll<HTMLElement>("[data-caption]")];
  const tablist = root.querySelector<HTMLElement>("[role=tablist]")!;
  const box = stage.parentElement!;
  const phone = window.matchMedia("(max-width: 767px)");
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  const dark = window.matchMedia("(prefers-color-scheme: dark)");

  /** The page's scenes, as its tabs stand: all of them on the landing, a comparison's own few (`scripts/compare/window.mjs`). */
  const ORDER = tabs.map((t) => t.dataset.scene).filter(isScene);

  let current: SceneId = ORDER[0]!;
  let visible = false;
  /** The app is the visitor's: no scene plays until a tab is picked. */
  let taken = false;
  /** The theme the visitor chose under the demo. */
  let chosen: string | undefined;
  /** The frame on the stage, and the one that loads behind it. */
  let shown: HTMLIFrameElement | undefined;
  let coming: HTMLIFrameElement | undefined;
  let ready = false;
  let rested = true;
  /** Where the visitor's focus was when the scene took it (a field in the app needs it to be typed in). */
  let home: Element | null = null;

  const tell = (frame: HTMLIFrameElement | undefined, what: "play" | "stop") => frame?.contentWindow?.postMessage(what, location.origin);
  const theme = () => chosen ?? document.documentElement.dataset.theme ?? (dark.matches ? "dark" : "light");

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
    let left = at((APP.width * scale - w > 1 ? zoomed?.phone : undefined) ?? zoomed?.x ?? pan, w, APP.width);
    let top = zoomed ? at(zoomed.y, h, APP.height) : 0;
    // The calendar's edges on whole device pixels: inside one, the cards that scroll under its sticky rows and hours show
    // there as a thin line.
    const edge = shown.contentDocument?.querySelector('[aria-label="Calendar"] .ribbon')?.getBoundingClientRect();
    if (edge) {
      const on = stage.getBoundingClientRect();
      const over = (v: number) => v - Math.round(v * devicePixelRatio) / devicePixelRatio;
      left += over(on.left + stage.clientLeft - left + edge.left * s);
      top += over(on.top + stage.clientTop - top + edge.top * s);
    }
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

  /** Loads the scene `id` behind the one on the stage. */
  const load = (id: SceneId) => {
    coming?.remove();
    ready = false;
    const frame = document.createElement("iframe");
    frame.title = "todopia demo: drag, stretch and tick tasks";
    frame.src = `/app/demo#scene=${id}&theme=${theme()}&to=${themeToShow(theme())}`;
    frame.dataset.scene = id;
    coming = frame;
    stage.prepend(frame);
  };

  /** Puts the loaded scene on the stage (the first one at once: the window is never empty). */
  const go = () => {
    if (!coming || !ready || !rested || taken) return;
    if (shown && !visible) return;
    const [next, last] = [coming, shown];
    shown = next;
    coming = undefined;
    rested = false;
    root.classList.remove("playing");
    if (isScene(next.dataset.scene)) select(next.dataset.scene);
    next.classList.add("on");
    last?.classList.remove("on");
    // The picture that stood in for the app goes as a frame does: once the app has faded in over it.
    const before = last ?? stage.querySelector(".demo-poster");
    setTimeout(() => before?.remove(), 320);
    zoomed = null;
    fit();
    // The swatches' links (`target="demo"`) open in the window on the stage.
    if (last?.contentWindow) last.contentWindow.name = "";
    last?.removeAttribute("name");
    next.name = next.contentWindow!.name = "demo";
    hands.listen(next);
    waiting = true;
    setTimeout(play, 100);
  };
  /** The scene on the stage has not played yet. */
  let waiting = false;
  const play = () => {
    if (!waiting || !visible || taken || calm.matches) return;
    waiting = false;
    past = { scene: false, line: false };
    root.style.setProperty("--scene-ms", `${SCENES[current]}ms`);
    home = document.activeElement;
    root.classList.add("playing");
    tell(shown, "play");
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
    caption(id);
  };
  /** Shows what the window does: the scene's caption with the `step` it is at lit, or that the app is the visitor's. */
  const caption = (id: SceneId | "yours", step = 0) => {
    for (const c of captions) {
      c.hidden = c.dataset.caption !== id;
      if (!c.hidden && id !== "yours") [...c.children].forEach((part, i) => part.classList.toggle("now", i === step));
    }
  };

  const light = (on: boolean) => box.classList.toggle("lit", on);
  /** The window comes whole into view, with its tabs and caption where they fit. */
  const focus = () => {
    light(true);
    const b = box.getBoundingClientRect();
    const top = tablist.getBoundingClientRect().top;
    const bottom = captions[0]!.parentElement!.getBoundingClientRect().bottom;
    const by = bottom - top <= window.innerHeight ? toReveal(top, bottom) : toReveal(b.top, b.bottom);
    if (!by) return;
    if (calm.matches) window.scrollBy({ top: by, behavior: "instant" });
    else settle.go(by);
  };
  /** The scene stops where it is; the app goes on as an ordinary demo. */
  const take = () => {
    taken = true;
    held = false;
    coming?.remove();
    coming = undefined;
    root.classList.remove("auto", "playing");
    root.classList.add("taken");
    point();
    tell(shown, "stop");
    caption("yours");
  };
  // "Click to try" beside the visitor's pointer while a scene plays under it (owner 2026-12-20): it looks like a video.
  const note = document.createElement("div");
  note.className = "demo-hand";
  note.ariaHidden = "true";
  note.append(Object.assign(document.createElement("span"), { textContent: "Click to try" }));
  document.body.append(note);
  /** Puts the note beside the pointer at `hand` in the app; with none it goes. */
  const point = (hand?: [x: number, y: number]) => {
    note.classList.toggle("on", !!hand);
    if (!hand || !shown) return;
    const r = shown.getBoundingClientRect();
    const x = r.left + (hand[0] * r.width) / APP.width + 16;
    note.style.transform = `translate(${Math.min(x, window.innerWidth - note.offsetWidth - 8)}px, ${r.top + (hand[1] * r.height) / APP.height + 20}px)`;
  };
  stage.addEventListener("pointerleave", () => point());
  box.querySelector(".demo-try")?.addEventListener("click", () => {
    take();
    zoom(null);
    shown?.focus({ preventScroll: true });
    focus();
  });
  let acts = 0;
  const hands = demoHands(box, {
    taken: take,
    reveal: () => {
      // Not before the press ends: the app would move under it.
      zoom(null);
      focus();
    },
    wheel: (e) => settle.wheel(e),
    pressed: () => settle.stop(),
    acted: () => {
      if (!taken || ++acts !== LIKES) return;
      // A beat later: not over what the press itself did.
      setTimeout(() => root.querySelector("[data-caption=yours] .button")?.classList.add("glow"), 700);
    },
  });
  /** The tabs, the window and its caption: where the page settles when the visitor scrolls to them. */
  const settle = settleOn(
    () => ({ top: tablist.getBoundingClientRect().top, bottom: captions[0]!.parentElement!.getBoundingClientRect().bottom }),
    () => calm.matches,
  );

  const pick = (id: SceneId) => {
    taken = false;
    root.classList.remove("playing", "taken");
    root.classList.toggle("auto", !calm.matches);
    hands.engage(false);
    select(id);
    rested = true;
    held = false;
    tell(shown, "stop");
    load(id);
    focus();
  };

  /** The scene after this one, a picked one too (owner 2026-12-20: its tab fills as any). */
  const following = () => ORDER[(ORDER.indexOf(current) + 1) % ORDER.length]!;
  /** What of the scene on the stage is over: the scene, and the light filling its tab. Both, and the next one is there at once. */
  let past = { scene: false, line: false };
  const ended = () => {
    if (taken || !past.scene || !past.line) return;
    if (!visible) held = true;
    else advance();
  };
  tablist.addEventListener("animationend", () => {
    past.line = true;
    ended();
  });
  /** The next scene waits for the window to be seen again. */
  let held = false;
  const advance = () => {
    held = false;
    rested = true;
    if (!coming) load(following());
    else go();
  };

  let callOff = () => {};
  // A theme's swatch (`swatches.ts`): its link changes the theme of the window on the stage, whole and in view. The keyboard is
  // the app's; the wheel stays the page's until a press in the app, for the pointer only came to stand over it.
  document.addEventListener("tp:take-demo", (e) => {
    chosen = (e as CustomEvent<string | null>).detail ?? chosen;
    take();
    zoom(null);
    shown?.focus({ preventScroll: true });
    // The app's own mascot changes once the page has come to rest (`AppMascot`).
    const frame = shown;
    if (frame) {
      callOff();
      frame.dataset.moving = "";
      callOff = whenStill(() => delete frame.dataset.moving);
    }
    focus();
  });

  window.addEventListener("message", (e: MessageEvent<Said>) => {
    if (e.origin !== location.origin || typeof e.data !== "object" || e.data === null || !e.data.scene) return;
    if (e.source === coming?.contentWindow && e.data.ready) {
      ready = true;
      go();
    } else if (e.source === shown?.contentWindow) {
      if (e.data.look !== undefined) look(e.data.look);
      if (e.data.zoom !== undefined) zoom(e.data.zoom);
      if (e.data.closing && !coming && !taken) load(following());
      if (e.data.done) {
        past.scene = true;
        ended();
      }
      if (e.data.key) keyed(e.data.key);
      if (e.data.step !== undefined) caption(current, e.data.step);
      if (e.data.hand && !taken) point(e.data.hand);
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
  dark.addEventListener("change", () => {
    const w = shown?.contentWindow;
    if (w && !chosen) w.location.hash = `scene=${current}&theme=${theme()}`;
  });
  new ResizeObserver(fit).observe(stage);
  fit();

  // The top bar leaves the screen to the demo and comes back, narrower, once the visitor has read past it (owner 2026-12-19).
  const bar = document.querySelector(".top");
  new IntersectionObserver((entries) => bar?.classList.toggle("back", !entries.at(-1)!.isIntersecting), {
    // All that is below the window counts as seen: only a demo above it is read past, a jump back to the top included.
    rootMargin: "0px 0px 1000000px 0px",
  }).observe(root);

  const apple = /^(mac|iphone|ipad)/i.test(navigator.platform);
  if (!apple) for (const k of root.querySelectorAll<HTMLElement>("[data-mod-key]")) k.textContent = `Ctrl ${k.dataset.modKey}`;

  select(current);
  root.classList.toggle("auto", !calm.matches);
  // The app loads with the page; a phone's waits until it is nearly seen and the page has loaded (a picture stands in). So does
  // one far down the page, a screen ahead (a head-to-head comparison's): most of its visitors came for what is above it.
  const first = () => {
    if (!shown && !coming) load(current);
  };
  const far = stage.getBoundingClientRect().top + window.scrollY > 2 * window.innerHeight;
  if (phone.matches || far) {
    const near = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        near.disconnect();
        if (document.readyState === "complete") first();
        else window.addEventListener("load", first, { once: true });
      },
      { rootMargin: phone.matches ? "0px" : "100% 0px" },
    );
    near.observe(stage);
  } else first();
  new IntersectionObserver(
    (entries) => {
      const entry = entries.at(-1);
      visible = !!entry && entry.intersectionRatio >= SEEN;
      if (!entry?.isIntersecting) light(false);
      if (!visible) return;
      go();
      play();
      if (held) advance();
    },
    { threshold: [0, SEEN] },
  ).observe(stage);
}
