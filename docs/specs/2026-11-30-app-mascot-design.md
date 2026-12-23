# The mascot in the app — design

Status: draft for the owner's approval (2026-11-30). Spike: branch `spike/app-mascot`, worktree
`../todopia-app-mascot` (`web/src/app/AppMascot.svelte` and four small edits to the landing's engine), seen by the
owner on `localhost:5302`.

## Intent and why

Micro-gamification (owner, 2026-11-29): the logo in the top bar's left corner becomes the landing's living 3D
mascot, each theme's own. It follows the pointer and can be played with "when you're bored or while you think
about the plan". It must never cost the app its speed: it loads in the background, and it can be turned off.

The owner chose the behaviour on the spike, round by round:

- **Small in the bar** (variant 2): a ~28 px mascot in the logo's place. Its eyes follow the pointer anywhere in
  the window; a click makes it hop, a drag spins it (the landing's own physics and each theme's reactions).
- **A long press opens the big mode** (owner's own idea, over "grows on hover"): held still for 0.45 s it lifts out
  of the bar into a big mascot to play with.
- **The big mode floats** ("float", picked over a centred stage that dims and blurs the whole app): no frame or
  card. The mascot is ~320 px, hangs below and right of the logo over the calendar, with a soft glow behind it in
  the theme's highlight, and the app lightly dimmed (30 %).
- **Smooth, without flicker**: the lift and the return are one GPU transform each. Lifting out has a small spring
  (it pops); going home has no overshoot (an overshoot threw it past its place and out of the window) and settles
  softly into the logo's spot.

## Goals

1. The theme's mascot in the top bar, the theme switch changing it (Neon shows OLED's, as on the landing).
2. Play in the bar and in the big mode exactly as on the spike (below, Behaviour).
3. No cost to the app's start: nothing of the mascot in the shell beyond a tiny component; three.js and the theme
   load at idle after the first paint; a picture of the 3D mascot in its place and size stands until the canvas is
   ready (owner 2026-12-23; the logo did, and the change from one to the other jumped).
4. No cost while working: the mascot stops drawing when nothing moves, and never competes with a calendar or
   sidebar gesture (budgets below).
5. Three synced settings, all commands: **Mascot** (on / off), **Mascot sounds** (on / off) and **Mascot
   lighting** (Classic / Soft); and a command to play, "Play with mascot", with keyboard play.
6. One mascot module shared by the landing and the app, so a theme round improves both.
7. The landing's demo shows the mascot too, and a theme swatch takes the visitor straight to the demo.

## Non-goals

- Android and iOS (the mascot is web code; the native clients keep their logo). Seam: both settings sync, and the
  native clients ignore them until a native mascot round.
- New mascot themes, faces or props: the landing's are used as they are. Forest's mascot (`landing/forest-mascot`)
  and Halloween's sound (`landing/halloween-mascot-sound`) arrive in the app when their branches reach `main`.
- Any reward logic (points, streaks, reactions to completed tasks). The mascot is a toy, not a score.

## Anti-goals (a failure even if it works)

- A slower cold or warm start, a dropped frame in a calendar drag, or the fan spinning up on an idle planner.
- The mascot catching clicks meant for the date selector or the calendar while it is small.
- Music that lingers after play, or sound the user did not start.
- A mascot that fails loudly: no WebGL, a context loss or a failed chunk leave the logo, quietly (reported at the
  seam, never swallowed).

## Behaviour

### Small (in the bar)

- A 28 px slot in the logo's place, 4 px from the window's edge and 12 px before the date selector (room for the
  props and spins that overhang). The stage that takes the mascot's clicks is 46 px around it; the canvas
  overhangs by 40 % on every side without taking clicks.
- Eyes follow the pointer across the window; a click hops; a drag spins (the engine's existing physics).
- A press that moves more than 6 px is a spin, never a long press.

### Big (a long press)

- A press held still on the small mascot for **0.45 s** lifts it: the stage is laid out once at the big size and
  drawn small by a transform (the same picture), then the transform animates to none (420 ms,
  `cubic-bezier(0.2, 0.9, 0.25, 1.15)`, a small spring). Its frame is 320 px, at (logo + 64 px, logo + 72 px).
- The big stage takes clicks over the **whole canvas** (the frame and its 40 % overhang, ~576 px), so props and
  Halloween's ghosts beyond the frame can be played with; the camera stays framed for 320 px.
- Behind it: a radial glow in `--primary`, and a scrim over the app at 30 % of `--background`.
- **The play zone** keeps it open: everything from the window's top-left corner (the logo, its way home) to 0.9 ×
  320 px past the mascot's centre to the right and down, and a circle of 320 px around the centre. The pointer
  leaving the zone for **0.6 s**, a press outside it, or `Esc` closes it; a press inside it is play.
- **Going home**: the transform animates back to the small picture (380 ms, `cubic-bezier(0.32, 0.72, 0, 1)`, no
  overshoot); at its end the layout swaps back to small. Layout swaps happen with transitions off (a swap that
  animated threw the mascot back), and a timeout ends the close should the transition's end never come.
- Over the mascot and its props the pointer is the theme's own hand (`--cursor-hand`), grabbing included; no
  system `grab` / `grabbing` cursors (they would undo a theme's pointer).
- Reduced motion (`prefers-reduced-motion`): the engine draws single frames (as on the landing); the big mode opens
  and closes without the flight.

### Touch and narrow screens (owner, 2026-11-30: the same, fitted to the screen)

- The mascot shows on phones and touch screens too, in the logo's place (the narrow bar has the Pane switch, not
  the date selector, after it).
- A tap hops, a drag spins, a long press (0.45 s, held within 6 px) opens the big mode. The press is the mascot's
  own: `touch-action: none`, no text selection, the context menu suppressed on the stage, so the browser's press
  menu never shows and the calendar's hold-and-lift (ADR 0012) is untouched (it starts on the calendar, not here).
- The big frame fits the window: its side is `min(320 px, window width − 2 × 24 px, window height × 0.5)`, its
  left edge never closer than 24 px to either side; the canvas around it may run off screen.
- Nothing "leaves" on touch: a tap outside the zone or `Esc` closes it; the pointer-leave rule is for a mouse.
- Eyes follow the last touch (there is no hover).
- The drag budget is also measured on WebKit (the `browser-webkit` / `auth-webkit` projects) with the mascot on.

### Keyboard and `⌘K` (owner, 2026-11-30: a command)

- A command **`mascot.play`**, "Play with mascot" (keywords: mascot, play, toy, fun, buddy, bored), shown while
  Mascot is on: it opens the big mode (it loads the chunk first if needed) and focuses the mascot.
- The small mascot is one Tab stop in the top bar (`role="button"`, "Play with mascot"); on it `Enter` / `Space`
  hop it, a held `Enter` (0.45 s) opens the big mode. In the big mode `Enter` / `Space` hop it, `Esc` closes it
  and gives the focus back to where it came from. Focus looks follow `data-input` as elsewhere.
- The command's definition costs shell bytes (measured, see Performance).

### Sound

- Short sounds (a click, a throw, a zap) play in both sizes, but **only once the user has pressed the mascot**: in
  the bar every theme's hover sounds (most themes chime on pointer enter) stay silent — the mascot's sound output
  is muted while small and unpressed, unmuted on a press, muted again when the pointer leaves it. Passing the
  pointer over the corner never makes a sound. In the big mode hover sounds play (the user lifted it). Background music — today only Christmas's melody —
  plays **only in the big mode**: it starts when the mascot lifts (and again on the long press's release, a user
  gesture that may resume a suspended audio context) and fades out in ~0.4 s when it closes.
- In the bar the theme's music also ends ~0.4 s after the pointer leaves the mascot (the landing lets it linger
  ~7 s), and at the release of a spin that ended off it.
- **Mascot sounds: off** silences all of it. It is separate from the completion sound (Bubble / Glass / Off).

## Settings

Two `user_settings` booleans, named as `celebrations_off` is so the proto default reads "on":

| | proto `UserSettings` | column (migration: the next free number) | default |
|---|---|---|---|
| Mascot | `bool mascot_off = 28` | `mascot_off boolean NOT NULL DEFAULT false` | on |
| Mascot sounds | `bool mascot_sounds_off = 29` | `mascot_sounds_off boolean NOT NULL DEFAULT false` | on |
| Mascot lighting | `MascotLighting mascot_lighting = 30` (`UNSPECIFIED` reads as `SOFT`, `CLASSIC = 1`, `SOFT = 2`; the server refuses `UNSPECIFIED` in an update, as `CursorSize`) | as `cursor_size`'s column | Soft (owner 2026-11-30; migration 00036) |

- Commands `settings.mascot` and `settings.mascotSounds` as `settings.celebrations` is: titles "Mascot: on / off",
  "Mascot sounds: on / off", variants `{on: true}` / `{on: false}`, one masked UPDATE, `undo: false` (ADR 0011).
  Keywords: mascot, character, buddy, toy, play, fun, 3D (and sound, audio, music, mute for the sounds).
- `settings.mascotLighting` as `settings.cursorSize`: "Mascot lighting: Classic / Soft", variants in that order
  (keywords: light, lighting, soft, shadow, studio, 3D).
- Settings → Appearance: under the theme, the switches "Mascot" and "Mascot sounds" and a two-way "Mascot
  lighting" (Classic / Soft); the last two disabled while the mascot is off.
- Lighting (owner, 2026-11-30): **Classic** is the landing's panel studio; **Soft** is the spherical HDRI studio
  with soft ring shadows (`MascotMountOptions.lighting`, committed on `main` in `2f75184f`). A change applies to the
  running mascot (a handle method `setLighting`, or a re-mount if the engine cannot swap its environment cheaply —
  the builder's call, measured); both lightings pass the budgets below.
- The server validates nothing more than the type (booleans); the native clients read and keep the fields.
- **Mascot off** renders the plain logo and never imports the mascot's chunk; turning it on loads it at once;
  turning it off disposes the engine (its WebGL context, audio, listeners).
- The demo (`/app/demo`, local engine) shows the mascot too (owner, 2026-11-30), with the defaults (on, sounds
  on, Soft); it has no settings row to change them. Below, The landing.

## The landing (owner, 2026-11-30)

- **A theme swatch goes to the demo, not the hero.** Today a swatch (and a "Make it yours" tile) changes the
  hero's mascot and scrolls the page back up to it (`mascot.ts` `scrollToTop`). Now it scrolls the page so the
  framed demo is fully in view and **takes the demo with the keyboard focus**, exactly as a sideways wheel takes
  it (`demo-frame.ts`: the frame glides into view, `frame.focus`, the calendar has the wheel until the pointer
  leaves or `Esc`). The demo shows the theme and its mascot. The hero's mascot still takes the theme (off screen
  it is paused, as today). `demo-frame.ts` gains the one entry point (a function or an event the swatch script
  dispatches); `mascot.ts` drops the scroll.
- Reduced motion: the scroll is instant, as `scrollToTop` is today.
- Two mascots on one page: the hero's pauses off screen (its observers); the demo's pauses while its frame is out
  of the landing's viewport (the demo observes its own frame element in the parent document, same origin) and
  stops when idle (below). They share the chunk through the HTTP cache.
- The landing's pictures and clips recorded from the demo (`scripts/landing-media.mjs`) show the old top bar: they
  are re-recorded after the feature lands (in the foreground, as that script requires).

## Performance and stability

Budgets (foundation spec §12.1, measured on the production runtime, ADR 0009) all still pass with the mascot on:

- **Shell JS**: the shell keeps the static logo and only a dynamic import: `AppMascot.svelte` itself is a lazy
  chunk loaded at idle (ADR 0046 left ~1 KB of room, and external calendars spent most of it). The two settings
  commands and the two proto fields are the only shell growth; measured per step (`pnpm size`), with shell cuts
  first and a raise by an ADR only with the measured figure. three.js, the engine and the default
  themes stay the lazy `mascot` chunk (~158 KB gz today), each other theme its own chunk (5–18 KB gz).
- **Warm start ≤ 500 ms**: the chunk is imported after the first paint at idle (`requestIdleCallback`, timeout
  3 s) — the warm-start measurement must not include it.
- **Drag / zoom 60 fps with 500 tasks**: measured with the mascot on. While a press outside the mascot is held (a
  calendar or sidebar gesture), the mascot's loop pauses (no render, no look tracking) and resumes on release.
- **Idle**: the engine's loop stops when no pointer has moved and no spring, prop or particle has moved for ~2 s
  (the idle bob stops with it), and wakes on the next pointer move, theme change or play. A hidden tab already
  stops it (`visibilitychange`).
- **Memory**: one WebGL context, created only when the mascot is on; the big mode resizes the canvas once (46 px
  frame ↔ ~576 px), never per frame; a resize renders the current pose at once (a cleared canvas showed a blank
  frame, a flicker).
- **Failures**: no WebGL, a failed chunk import or a lost context keep the logo and report the error through the
  app's error seam (`console.error` with the cause today; never an empty `catch`). A restored context re-mounts.

## Code

### Where it lives

- The mascot moves from `web/src/landing/mascot/` to **`web/src/lib/mascot/`**, a layer-2 module (beside `ui`): it
  imports only `three` and `core`, never the store, commands or features. Its `AGENTS.md` and the dependency-cruiser
  layering table gain it; `src/landing/mascot.ts` (the hero's loader) imports it from there.
- The app's component, **`web/src/app/AppMascot.svelte`** (layer 7: it reads the settings row and the theme), is a
  lazy chunk: the shell renders the logo and imports the component at idle when Mascot is on; the component then
  imports `lib/mascot`.
- **Lighting**: the user's Mascot lighting setting (Soft by default, owner 2026-11-30); both measured.
- The landing keeps its look: the engine's defaults are the landing's, and every app-specific behaviour is an
  option or a handle method.

### Engine changes (from the spike, kept)

1. Sizes from layout (`clientWidth` / `clientHeight`), not `getBoundingClientRect`: a transform on the container
   must not shrink the drawing buffer.
2. A resize renders the current pose at once (before paint).
3. A frame height option (the spike's `data-mascot-fit`, made a typed `MascotMountOptions.fitHeight` or a handle
   method): the container may be the whole canvas while the mascot is framed for less.
4. `handle.hush()`: every theme's music fades out (~0.4 s) and stays ready.
5. `handle.setMusicAllowed(allowed)` and `MascotThemePlugin.onMusicAllowedChange?`: Christmas's melody stays off
   while forbidden, starts at once when allowed again; a plugin created later gets the current value.
6. New for this design: `handle.setMuted(muted)` (Mascot sounds off) — every theme's sound module silences its
   master gain; `handle.setPaused(paused)` (a gesture elsewhere); the idle stop above.

### Tests

- Pure logic (unit): the play zone, the long-press / spin threshold, the small ↔ big boxes and the shrink transform
  (moved out of the component into a small pure module), the music permission in `christmas-sound.ts`, muting in
  every sound module, the idle-stop rule.
- Commands: `settings.mascot` / `settings.mascotSounds` titles, variants, masked UPDATE, `undo: false`
  (`defs.test.ts`); the settings row's defaults.
- Server: the migration and the two fields through apply / bootstrap (integration, as `celebrations_off`).
- Browser (`*.browser.test.ts`): the logo stands until ready; Mascot off never imports the chunk; a long press
  opens, a press outside / `Esc` / leaving the zone closes, and the layout ends small; a moved press never opens.
- Touch (WebKit): a long press opens a fitted big mode, a tap outside closes it, no context menu.
- Keyboard: `⌘K` "Play with mascot" opens and focuses it, `Esc` closes and returns the focus; Tab reaches the small
  mascot, `Enter` hops it.
- Landing (e2e): a swatch click brings the framed demo fully into view with the focus in it and the demo in the
  theme; the hero's mascot takes the theme.
- e2e: Settings → Appearance switches and `⌘K` "Mascot: off" hide the mascot and survive a reload.
- Budgets: `make check`'s shell size and the drag benchmark with the mascot on.

## Approaches considered

1. **Small, a long press lifts a floating big mode — chosen** (owner, on the spike): play in place, more play on
   demand; the big mode floats without a frame so props and ghosts are never clipped.
2. Grows on hover into a 220 px card: rejected — a card clipped the props, covered the month label, and hover
   opened it by accident.
3. Always small, play only in the bar: rejected — too little room to play.
4. A centred stage over a dimmed, blurred app: the owner preferred the floating one (the planner stays in view).

Owner's answers to the builder check (2026-11-30): the demo shows the mascot, a swatch goes to the demo, Soft
lighting is a setting; phones get the same mascot with a big mode fitted to the
screen (not desktop only); playing is a command, "Play with mascot", with keyboard play (not pointer only).

## Calls made here (the owner may overrule)

- Both settings default **on**; Mascot sounds is independent of the completion sound.
- Reduced motion keeps the engine's still 3D frame rather than the flat logo.
- Hover sounds silent in the bar until a press; the theme's hand cursor over the mascot.
- Idle stop after ~2 s still; pause during a press elsewhere.
- Web only for now.

## Before implementation

- The landing engine's lighting work was committed on `main` (`2f75184f`, owner 2026-11-30); the move to
  `lib/mascot` starts from it.
- `landing/halloween-mascot-sound` is not merged into `main`; Halloween stays silent in the app until it is.
