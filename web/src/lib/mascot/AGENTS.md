# mascot/

**What it is:** The 3D theme mascot (spec `docs/specs/2026-11-30-app-mascot-design.md`), shared by the landing's hero
(`src/landing/mascot.ts`) and the app's top bar (`src/app/AppMascot.svelte`): `mountMascot3D(container, themeId, onReady,
options)` → `MascotHandle` (`setTheme`, `preloadTheme`, `nudge`, `dispose`, …), the engine (`engine.ts`: three.js scene,
springs, pointer play, lighting `classic` | `soft`), the default face (`face.ts`), the shapes' math (`math.ts`), the
background theme preloader (`theme-scheduler.ts`) and one plugin per theme in `themes/` (look, props, reactions, and a
lazy Web Audio soundscape `themes/<id>-sound.ts`). Moved here from `src/landing/mascot/` (app mascot, Task 1).
**Layer:** mascot/ — rank 2 in `scripts/layers.mjs` (`LAYERS`), beside `sync`, `auth`, `ui`, `push`, `blob`, `imports`
and `calendars`.
**May import:** `three`, core.
**Must not import:** sync, auth, ui, push, blob, imports, calendars, model, commands, widgets, features, app, `src/sw/`.
**Invariants:**
- Never in the app shell: `vite.config.ts` puts this directory (except the lazy themes) and `three` into the
  `mascot-core` chunk (`.size-limit.json` "mascot"), every non-default theme into `mascot-theme-<id>`; both users
  import it with a dynamic `import()`.
- The landing's look and behaviour are the defaults: every app-specific behaviour is a mount option or a handle method.
- A theme never breaks the page: WebGL or Web Audio failures leave the caller's fallback (the logo) in place.
- App options (`MascotMountOptions`): `compact` (default `false`; when `true`, exterior particles and side-props start hidden and skip hit-testing/simulation until expanded), `fitHeight`, `idleStopMs` (the loop stops once still), `powerPreference`
  (default the landing's "high-performance"), `onContextLost` / `onContextRestored` (with the latter the caller
  re-mounts); handle methods `setCompact` (smoothly blooms `frame.surroundings` 0 ↔ 1; `host.isCompact()` exposes initial state to plugins), `setFitHeight`, `hush`, `setMusicAllowed`, `setSoundAllowed` (the gate in `audio.ts`),
  `setPaused`, `cancelPress` (drops the press under way: its release plays nothing — no hop, prop click or sound; the
  app's long press). A press anywhere (window, capture) turns the eyes to it, even while paused.
- `webgl.ts` `isSoftwareWebGL()`: a CPU rasterizer (SwiftShader, llvmpipe, …) — the app keeps its logo there (the
  mount is one 1.6 s task under SwiftShader); the landing does not ask.
**Non-obvious facts:**
- `themes/index.ts` maps the app's theme ids to plugins (`blossom` → Sakura, `neon` → OLED's mascot); an unknown id
  falls back to Default Light / Dark by the OS scheme.
