# surf/

**What it is:** The sign-in screens' game (ADR 0092): the mascot surfs a sea drawn in WebGL 2 with three.js. `startSurf(el,
hooks)` (`game.ts`) → `{ restart, dispose }`; the words around it are `features/auth/Surf.svelte`.
**Layer:** surf/ — rank 3 in `scripts/layers.mjs` (`LAYERS`), above `mascot`.
**May import:** `three`, core, `mascot` (its shapes, face, glass, light and default themes). **Must not import:** any other
layer.
**Invariants:**
- Never in the shell or on the way to the form: only `splash.ts` (the app and the screens) and `gate.ts` (the screens) are
  imported statically, and neither imports three.js. The game is the lazy `surf` chunk, three.js the mascot's `mascot-core`.
- The page answers while it loads: the ripples' sums run in a worker (`ripples-worker.ts`), shaders compile asynchronously,
  the sky is drawn in tiles, and each step waits for the GPU to finish the one before (`gpu.ts` `finished`).
- It fits the machine: `quality.ts` picks a level by a timed frame (`firstDraw`), then takes levels and pixels away while
  frames come late (`makeGovernor`); with nothing left it calls `ready(false)` and the page shows its picture.
- Nobody plays: it rides by itself at half the frames, and nothing counts. Another window has the focus: nothing is drawn.
- It never takes keys from a field: keys count only when the event comes from no input, button or link.
- The rider is the app's own mascot with legs (the owner chose it over one with arms, 2026-12-22). It wears the
  scheme's colours (`isDark`), and so does the picture before it (`poster-dark.webp`, `poster-light.webp`).
- The waves are the same formulas twice, in numbers (`swell`, `breaking`, `curtain`: what the rider meets) and in GLSL
  (`SWELL`: what is seen). Change both.
- The board planes (`hull.ts`): it follows the big waves exactly and the long wind waves softly, never the chop, and the
  shader lays the water under it at the board's own height (`uBoard`), so it neither rattles nor goes under. Physics reads
  `billow` (big waves only); a take-off comes from a big wave, not from a ripple.
- Every crest it goes out over throws it (`leaves`), at least a little: held to the water it would be snapped down over the
  top. It loses the speed of the climb over a moment (`soar`), sinks in softly as it lands, and nothing about its pose jumps.
**The splash:** `app/index.html`'s second inline script paints a thumbnail on the sign-in paths before anything is loaded;
`public/app/surf/splash.js` shows the picture with its water moving; the first ride begins at that very frame (`MOMENT`), in
slow motion. After a change to how that moment looks, run `node scripts/surf-poster.mjs <dev server>` (a real GPU) and put
the script's new sha256 into both Caddyfiles (`src/app/theme-boot.test.ts` says which).
**Files:** `game.ts` (the ride, the camera, loading) · `hull.ts` (the board on the water) ·
`swell.ts` `rocks.ts` `trick.ts` (what the rider meets and earns) ·
`sea.ts` `ripples.ts` `spectrum.ts` `wake.ts` (the water) · `whitewater.ts` (foam) · `spray.ts` (thrown water: mist, torn
sheets, single drops that fall) · `sky.ts` · `lens.ts` (blur, glow, drops on the glass) · `rider.ts` (the mascot) · `parts.ts`
(its legs, springs and board) · `quality.ts` · `gate.ts` · `splash.ts`.
**Non-obvious facts:** No backticks in a shader's comments (template strings). Metal's timer queries and frames counted
without a cap mislead: time many frames in a row and wait for the GPU. `still` and `flow`, the picture's tools, exist on a
dev server only.
