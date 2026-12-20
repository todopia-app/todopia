import type { MascotHandle, MascotLighting } from "../lib/mascot/index";
import { whenStill } from "./still";

const el = document.querySelector<HTMLElement>("[data-hero-mascot]");
// The landing stays Classic (owner 2026-11-30): Soft is the app's top-bar default, not the hero's.
const lighting: MascotLighting = el?.dataset.mascotLighting === "soft" ? "soft" : "classic";

function themeFromHref(href: string | null): string | null {
  if (!href) return null;
  const match = /#theme=([a-z0-9-]+)/i.exec(href);
  return match?.[1] ?? null;
}

const narrowViewportQuery = window.matchMedia("(max-width: 900px)");
const lightSchemeQuery = window.matchMedia("(prefers-color-scheme: light)");

if (el) {
  let started = false;
  let scheduledFrame = 0;
  let handle: MascotHandle | null = null;
  let observer: IntersectionObserver | null = null;
  let userPicked = false;
  let pendingTheme: string | null = lightSchemeQuery.matches ? "light" : "dark";
  let preloadController: AbortController | null = null;
  let preloadStarted = false;
  let startBackgroundPreload: (() => void) | null = null;

  const cancelScheduledLoad = () => {
    if (scheduledFrame !== 0) {
      cancelAnimationFrame(scheduledFrame);
      scheduledFrame = 0;
    }
  };

  const load = () => {
    if (started) return;
    started = true;
    cancelScheduledLoad();
    observer?.disconnect();
    observer = null;
    el.removeEventListener("pointerenter", load);
    el.removeEventListener("pointerdown", load);
    el.removeEventListener("focus", load);

    void import("../lib/mascot/index")
      .then((mod) => {
        const triggerBackgroundPreload = () => {
          if (preloadStarted || !mod.shouldBackgroundPreloadThemes()) return;
          preloadStarted = true;
          preloadController = new AbortController();
          void mod.preloadThemesInBackground({
            themeIds: mod.LAZY_MASCOT_THEME_IDS,
            isLoaded: mod.isMascotThemeLoaded,
            loadTheme: mod.loadMascotTheme,
            signal: preloadController.signal,
          });
        };

        startBackgroundPreload = triggerBackgroundPreload;
        handle = mod.mountMascot3D(el, pendingTheme, triggerBackgroundPreload, { lighting });
      })
      .catch(() => {
        // Keep the static logo fallback if the 3D chunk or WebGL fails to load.
      });
  };

  // Start the default 3D mascot right after the first paint so it never waits on the framed demo's `window.load`.
  const scheduleImmediateLoad = () => {
    if (started || scheduledFrame !== 0) return;
    scheduledFrame = requestAnimationFrame(() => {
      scheduledFrame = 0;
      load();
    });
  };

  // Load immediately if the visitor interacts early; otherwise load as soon as visible after first paint.
  el.addEventListener("pointerenter", load, { once: true, passive: true });
  el.addEventListener("pointerdown", load, { once: true, passive: true });
  el.addEventListener("focus", load, { once: true });

  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer?.disconnect();
        observer = null;
        scheduleImmediateLoad();
      }
    },
    { rootMargin: "120px" },
  );
  observer.observe(el);

  // If a narrow desktop window is widened past 900px where swatches appear, allow background preload to start.
  const onViewportWidthChange = () => {
    if (!narrowViewportQuery.matches) {
      startBackgroundPreload?.();
    }
  };
  narrowViewportQuery.addEventListener("change", onViewportWidthChange);

  const onSchemeChange = () => {
    if (userPicked) return;
    const themeId = lightSchemeQuery.matches ? "light" : "dark";
    pendingTheme = themeId;
    if (!handle) return;
    requestAnimationFrame(() => {
      if (!userPicked && pendingTheme === themeId) {
        handle?.setTheme(themeId);
      }
    });
  };
  lightSchemeQuery.addEventListener("change", onSchemeChange);

  const swatches = document.querySelector<HTMLElement>(".swatches");

  const prefetchSwatchFromEvent = (event: Event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const link = target.closest<HTMLAnchorElement>(".sw");
    if (!link) return;
    const themeId = themeFromHref(link.getAttribute("href"));
    if (themeId) {
      handle?.preloadTheme(themeId);
    }
  };

  // Warm the hovered/focused theme chunk immediately before the visitor clicks.
  swatches?.addEventListener("pointerover", prefetchSwatchFromEvent, { passive: true });
  swatches?.addEventListener("focusin", prefetchSwatchFromEvent);

  /** Calls off the change that waits for the page to stand still. */
  let callOff = () => {};

  // A theme swatch's click takes the framed demo (`swatches.ts`, owner 2026-11-30); the hero's mascot takes the theme too,
  // once the page has glided to the demo.
  swatches?.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const link = target.closest<HTMLAnchorElement>(".sw");
    if (!link) return;
    const themeId = themeFromHref(link.getAttribute("href"));
    userPicked = true;
    pendingTheme = themeId;
    if (!handle) {
      load();
      return;
    }
    if (themeId) {
      handle.preloadTheme(themeId);
    }
    callOff();
    const change = () => {
      if (pendingTheme === themeId) {
        handle?.setTheme(themeId);
      }
    };
    const { top, bottom } = el.getBoundingClientRect();
    if (bottom > 0 && top < window.innerHeight) requestAnimationFrame(change);
    else callOff = whenStill(change);
  });

  window.addEventListener("pagehide", () => {
    cancelScheduledLoad();
    callOff();
    narrowViewportQuery.removeEventListener("change", onViewportWidthChange);
    lightSchemeQuery.removeEventListener("change", onSchemeChange);
    preloadController?.abort();
    preloadController = null;
    handle?.dispose();
    handle = null;
  });
}
