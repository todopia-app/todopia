import { mount } from "svelte";
import "./app.css";
import App from "./App.svelte";
import { loadEditor } from "./editor-chunk";
import { loadMoments } from "../lib/ui/moments-chunk";
import { loadListPicker } from "./list-picker-chunk";
import { preloadOnInput, preloadWhenIdle } from "./preload";
import { bootTheme } from "./theme-apply";
import { stylesReady } from "./styles-ready";
import { safeLocalStorage } from "./theme-mirror";
import { loadTaskEditor } from "./task-editor-chunk";

// Temporal ships in Chromium and Firefox; where it is missing (Safari) the polyfill loads first, as
// its own chunk that browsers with Temporal never fetch (spec M3a §7). The static imports above
// have run by now; `core/time` touches Temporal only inside functions, so none needed it yet.
if (!("Temporal" in globalThis)) await import("temporal-polyfill/global");

// The document's stylesheets before anything mounts: WebKit can run this module before they load (`styles-ready.ts`).
await stylesReady(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'));

// The live demo (ADR 0042): its own lazy chunk mounts the shell on a local engine; nothing below runs for it. The
// boot script left the device's theme alone on this path, so the demo starts in Default.
const demoTarget = location.pathname.replace(/\/+$/, "") === "/app/demo" ? document.getElementById("app") : null;
if (demoTarget) await import("./demo").then((m) => m.mountDemo(demoTarget));

// The device's theme before the first frame of the app (themes spec, Boot): the inline script of index.html has
// set `data-theme`; a theme with a sheet is awaited here (a local chunk; a failed load mounts in Default).
if (!demoTarget) {
  await bootTheme({ storage: safeLocalStorage(), systemDark: matchMedia("(prefers-color-scheme: dark)").matches });
  const target = document.getElementById("app");
  if (!target) throw new Error("#app element missing");
  // What loads ahead (below) waits for the first screen: before it, the plan is still being read from the device, and
  // parsing a megabyte of editor in that pause held the first frame back.
  await new Promise<void>((resolve) => mount(App, { target, props: { onscreen: resolve } }));
}

// The task editor and the list picker are lazy chunks (M5b R1): loaded once the page is idle, so the
// first open finds them (the editor's frame shows "Loading…" until then). The editor's own chunk comes
// first: it is what the frame waits for, and the description's TipTap (below) follows.
preloadWhenIdle(loadTaskEditor);
preloadWhenIdle(loadListPicker);
// A theme's completion moment (`ui/moments.ts`), through the Checkbox's own loader, so a themed completion finds it and
// plays it in the frame the box checks.
preloadWhenIdle(loadMoments);
// The description's lazy chunk (TipTap), loaded once the page is idle through the loader the task
// editor shares, so opening the editor never waits on the network and finds the module at once
// (spec M2c §6.5, §10.2). Its GFM table chunk follows when the page is idle again, so a description
// with a table (or "/table") finds it loaded (the polish amendment of spec §6.5), and then its
// attachments chunk, so a paste or a description with pictures finds the nodes (M5d A28). In the live demo, framed in the
// landing, it waits for the visitor's first input: whoever only watches never needs its 125 KB.
(demoTarget ? preloadOnInput : preloadWhenIdle)(() => loadEditor().then((m) => preloadWhenIdle(() => m.loadTables().then(() => preloadWhenIdle(m.loadAttachments)))));
// The visit's pageview (funnel analytics spec §5.3): a lazy chunk at idle, never on the way to the first frame.
preloadWhenIdle(() => import("./stats-chunk").then((m) => m.startStats()));
