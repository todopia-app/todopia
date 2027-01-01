import { WINDOW } from "./app-window";
import { FIRST, PLACES, type PlaceId } from "./places";
import { stillAddress } from "./still-app";

// The device of the first screen: a picture of Today, and once the page has loaded and stands idle the app itself over it, playing a
// day (`src/app/demo/day`, on the stage of todopia's own demo). It comes only while the device is in view and the tab on screen, and goes
// when they are not; it plays never for less motion, saved data, a slow line or a small memory: there the picture stays, and in another
// place than the first, whose picture has no words, the app stands still. After a minute without a touch no new day begins. A press takes it: the scene stops, and the app is the visitor's until the device leaves the screen or Esc.

/** With this much of it seen it plays, or with this much of the screen full of it: a low window never shows the half of a wide device. */
const SEEN = 0.45;
const FILLS = 0.22;
const STEPS = Array.from({ length: 21 }, (_, i) => i / 20);
const REST_AFTER_MS = 60_000;
const ZOOM_MS = 1000;
/** A device's memory in GB (`navigator.deviceMemory`) and a line (`effectiveType`) that are spared. */
const SMALL_GB = 2;
const SLOW = new Set(["slow-2g", "2g", "3g"]);
const INPUTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchmove", "scroll"] as const;

/** A close look at a point of the app, `k` times larger, with `w` of its pixels around it in view. */
interface Zoom {
  x: number;
  y: number;
  k: number;
  w: number;
}
interface Said {
  scene?: string;
  /** The app is there; its scene waits for the light of the morning. */
  built?: true;
  ready?: true;
  done?: true;
  /** It stands still, in this place. */
  dressed?: string;
  zoom?: Zoom | null;
}
interface Device extends Navigator {
  readonly connection?: { readonly saveData?: boolean; readonly effectiveType?: string };
  readonly deviceMemory?: number;
}

export interface FirstScreen {
  /** The page stands in another place. */
  dress(id: PlaceId): void;
}

const isPhone = matchMedia("(max-width: 767px)");
const isStill = matchMedia("(prefers-reduced-motion: reduce)");

function isSpared(): boolean {
  const { connection, deviceMemory = 8 } = navigator as Device;
  return connection?.saveData === true || SLOW.has(connection?.effectiveType ?? "") || deviceMemory <= SMALL_GB;
}

/** @param place where the page stands. */
export function startFirstScreen(device: HTMLElement, language: string, place: () => PlaceId): FirstScreen {
  const screen = device.querySelector<HTMLElement>(".lp-screen")!;
  const button = device.querySelector<HTMLButtonElement>(".lp-try")!;
  let frame: HTMLIFrameElement | undefined;
  let inSight = false;
  let taken = false;
  let hasLoaded = false;
  let zoomed: Zoom | null = null;
  let lastInput = performance.now();
  /** A new day waits for a touch. */
  let waiting = false;

  const tell = (message: unknown) => frame?.contentWindow?.postMessage(message, location.origin);
  const play = () => {
    waiting = false;
    frame?.classList.add("on");
    tell("play");
  };
  for (const input of INPUTS)
    addEventListener(
      input,
      () => {
        lastInput = performance.now();
        if (waiting) play();
      },
      { passive: true, capture: true },
    );

  /** Puts the frame so that what the camera looks at is in the middle, as far as the app's edges allow. */
  function aim(ms = 0) {
    if (!frame) return;
    const [width, height] = WINDOW[isPhone.matches ? "phone" : "wide"];
    const [w, h] = [screen.clientWidth, screen.clientHeight];
    const whole = w / width;
    const k = zoomed ? Math.max(1, Math.min(zoomed.k, width / zoomed.w)) : 1;
    const scale = whole * k;
    const at = (middle: number, view: number, size: number) => Math.max(0, Math.min(size * scale - view, middle * scale - view / 2));
    const [left, top] = zoomed ? [at(zoomed.x, w, width), at(zoomed.y, h, height)] : [0, 0];
    Object.assign(frame.style, { width: `${width}px`, height: `${height}px`, transform: `translate(${-left}px, ${-top}px) scale(${scale})` });
    frame.style.setProperty("--zoom-ms", `${ms}ms`);
    // The pointer grows less than the app does (`stage.css`).
    const inside = frame.contentDocument?.documentElement.style;
    inside?.setProperty("--scene-scale", String(1 / k));
    inside?.setProperty("--scene-zoom-ms", `${ms}ms`);
  }

  function leave() {
    frame?.remove();
    frame = undefined;
    zoomed = null;
    waiting = false;
    taken = false;
    device.classList.remove("taken");
  }
  function come(plays = true) {
    if (frame) return;
    frame = document.createElement("iframe");
    frame.title = button.textContent ?? "";
    // Nobody tabs into an app that plays by itself.
    frame.tabIndex = -1;
    frame.src = plays ? `/chill/day/#lang=${language}&theme=${place()}` : stillAddress(language, place());
    screen.append(frame);
    aim();
  }
  function update() {
    if (!inSight || document.visibilityState !== "visible") return leave();
    if (!hasLoaded) return;
    if (!isStill.matches && !isSpared()) come();
    else if (place() !== FIRST) come(false);
  }

  addEventListener("message", ({ origin, source, data }: MessageEvent<Said>) => {
    if (origin !== location.origin || !frame || source !== frame.contentWindow || typeof data !== "object" || data === null) return;
    if (data.dressed) frame.classList.add("on");
    if (data.built || data.dressed) {
      // Its window's own keys, heard here before the app answers them.
      frame.contentWindow!.addEventListener("keydown", handBack, { capture: true });
      // Taken while it loaded: there is no scene to wait for.
      if (taken) {
        frame.classList.add("on");
        tell("stop");
      }
    }
    if (data.ready && !taken) {
      if (performance.now() - lastInput < REST_AFTER_MS) play();
      else waiting = true;
    }
    if (taken) return;
    if (data.zoom !== undefined) {
      zoomed = data.zoom;
      aim(ZOOM_MS);
    }
    // The picture stands there while the app goes back to its morning.
    if (data.done) frame.classList.remove("on");
  });

  button.hidden = false;
  button.addEventListener("click", () => {
    come();
    taken = true;
    device.classList.add("taken");
    frame!.tabIndex = 0;
    zoomed = null;
    aim(ZOOM_MS);
    tell("stop");
    frame!.focus({ preventScroll: true });
  });
  /** Esc hands it back, unless it only closes something in the app. */
  const handBack = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !taken || frame?.contentDocument?.querySelector('[role="dialog"], [role="menu"]')) return;
    leave();
    update();
    button.focus({ preventScroll: true });
  };
  addEventListener("keydown", handBack);

  const begin = () => {
    hasLoaded = true;
    update();
  };
  const idle = () => ("requestIdleCallback" in window ? requestIdleCallback(begin, { timeout: 2500 }) : setTimeout(begin, 600));
  if (document.readyState === "complete") idle();
  else addEventListener("load", idle, { once: true });
  new IntersectionObserver(
    ([entry]) => {
      // Once it is taken, a corner of it in view keeps it.
      const { isIntersecting, intersectionRatio, intersectionRect } = entry!;
      inSight = isIntersecting && (taken || intersectionRatio >= SEEN || intersectionRect.height >= innerHeight * FILLS);
      update();
    },
    { threshold: STEPS },
  ).observe(screen);
  document.addEventListener("visibilitychange", update);
  new ResizeObserver(() => aim()).observe(screen);
  for (const query of [isPhone, isStill])
    query.addEventListener("change", () => {
      leave();
      update();
    });

  return { dress: (id) => tell({ theme: id, hour: PLACES.find((one) => one.id === id)!.hour }) };
}
