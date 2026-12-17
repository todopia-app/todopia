# App Mascot Compact Mode & Visual Polish — Design

Status: draft for owner approval (2026-12-17). Builds on [2026-11-30-app-mascot-design.md](2026-11-30-app-mascot-design.md).

## Intent and why

In the app's top-left corner (~28 px inside a 46 px stage), the 3D mascot currently renders the exact same scene as the 320 px landing hero. At 28 px, ambient floating particles (OLED subpixel cubes, Midnight stars, Christmas snowflakes, Forest fireflies, Halloween ghosts, Olive oil drops, Espresso coffee beans, Sakura petals, Mint bubbles, Paper ink droplets) and detached levitating side-props (Espresso brass pitcher, Olive glass cruet, Sakura furin chime, Lavender candle & butterflies, Ann cosmetic tools & large wings, Nordic outer dial halo) collapse into visual noise around the header logo.

Hiding those exterior elements while the mascot sits in the top bar and smoothly blooming them in when the user long-presses into the 320 px big mode improves both states:
- **In the top bar**, every theme reads as a clean, crisp, jewel-like silhouette with its signature on-body character.
- **In the big mode**, lifting the mascot becomes a tactile reveal where each theme's full world and mini-games come alive.

In addition, two dark themes — **Christmas** and **Midnight** — currently render too dark against their dark app headers, especially under the default `soft` lighting. Christmas's near-black pine glass swallows the mascot's black eyes (leaving only catchlights visible, which looks eerie), and Midnight blends into its navy top bar. Lifting both themes' crystal/core luminance restores crisp contrast and warmth without altering the global `soft` lighting rig.

## Goals

1. **Clean compact silhouette across all 14 themes** in the app's top bar: keep iconic body-mounted accents, hide all floating/ambient particles, detached side-props, and Ann's large wings while compact.
2. **Smooth reveal and tuck-away choreography:** exterior elements bloom in smoothly while the mascot lifts into big mode and fold away cleanly before it lands back in the bar (snapping immediately under `prefers-reduced-motion`).
3. **Clean compact interactions:** clicking or dragging the small mascot in the bar still hops, spins, changes facial expressions, and plays short sounds (when unmuted), without spawning exterior particles, projectiles, or decals into the top bar, and without invisible exterior prop hit targets.
4. **Christmas & Midnight color polish:** tune both themes' glass, attenuation, core emissive, and environment dome values so they look luminous, friendly, and readable against their dark headers in both `soft` and `classic` lighting.
5. **Landing and performance preserved:** the landing hero stays full by default; zero bytes added to the app shell; hidden particle simulations are skipped while compact, reducing CPU/GPU work in the bar.

## Non-goals

- Changing the landing hero's default compact/full behavior (landing remains full by default; it naturally benefits from Christmas & Midnight's improved crystal colors).
- Adding new settings, commands, protobuf fields, or UI controls.
- Redesigning the 3D geometry of the base mascot, faces, or existing props.
- Changing Android or iOS clients (web mascot only).

## Anti-goals (a failure even if it works)

- Any single-frame flash of floating particles or side-props on initial mount, theme switch, resize, or context restore while compact.
- Invisible exterior props intercepting hover/click (`hitTestInteractive`) or keeping the animation loop awake past `idleStopMs` while compact.
- Leftover transient effects or painted surface decals (snow splats, constellations, wax stamps, oil rivulets, surface blossoms, makeup layers) clinging to the mascot after closing big mode.
- Changing the global `soft` lighting rig in a way that washes out OLED/Neon, Light, Paper, Sakura, Halloween, or Ann.
- Regressing app shell size or calendar drag/idle performance budgets.

## Constraints

- **Layering:** `web/src/lib/mascot/` stays layer 2 (imports only `three` and `core`); `web/src/app/AppMascot.svelte` stays layer 7.
- **Landing-first defaults:** every app-specific behavior is an opt-in option or handle method (`compact` defaults to `false`).
- **Hot-loop hygiene:** zero per-frame heap allocations in `onFrame`.
- **Lifecycle:** works with `idleStopMs`, `prefers-reduced-motion`, WebGL context restore (`onContextRestored`), lighting remounts, and switching themes while compact or open.

## Approaches considered

### Approach A — Engine-driven `surroundings` weight (`0 → 1`) in `FrameInput` + `setCompact` (chosen)

The engine owns a `compact` flag (default `false`) and a smooth `surroundings` weight (`0` when compact, `1` when full), exposed to every plugin on `FrameInput` plus `host.isCompact()` for zero-flash initialization. Each of the 13 theme plugins drives its exterior groups' visibility and scale/opacity from `frame.surroundings`, skips hidden particle simulations at `0`, and suppresses exterior spawns and prop hit-tests while compact. Christmas and Midnight are tuned individually via their `MascotThemeSpec`.

- **Why chosen:** gives a smooth, choreographed bloom-in / fold-away synchronized with the lift/close flight; preserves world-space physics and raycast coordinates without distorting transforms; reduces CPU/GPU cost while compact; adds 0 bytes to the app shell; keeps the landing untouched.
- **Tradeoff:** requires touching all 13 theme plugin files, following one uniform pattern.

### Approach B — Shared exterior `Group` containers on `MascotHost` with a hard toggle (rejected)

Add shared exterior container groups on `MascotHost` (`scene`, `mascotRoot`, `spinPivot`) and toggle/scale them centrally in the engine.

- **Why rejected:** scaling world-space containers around the origin pulls floating props and particles awkwardly and breaks world-space raycast/physics coordinates; most themes already mutate `.visible` per-frame inside `onFrame`; still requires editing all 13 theme files to reassign groups and guard `onClick` / `hitTestInteractive`, while producing a worse (abrupt or distorted) transition.

## Design

### 1. Engine & app contract

- **`web/src/lib/mascot/types.ts`:**
  - `MascotMountOptions`: add `compact?: boolean` (default `false`).
  - `MascotHandle`: add `setCompact(compact: boolean): void`.
  - `MascotHost`: add `isCompact(): boolean` so plugins initialize exterior groups hidden on construction when mounted compact (preventing any first-frame flash).
  - `FrameInput`: add `compact: boolean` and `surroundings: number` (`0..1`).
  - `MascotThemePlugin`:
    - Optional `onCompactChange?(compact: boolean): void` for plugins that want to reset transient mini-game state (e.g. pending bursts, pour timers, makeup tools) immediately when entering compact mode.
    - `snapToRest?(now: number, activeExpression: Expression, surroundings?: number): void` so `renderSingleFrame()` (used on initial mount and under `prefers-reduced-motion`) renders the exact compact or full state.
- **`web/src/lib/mascot/engine.ts`:**
  - Initialize `let compact = options?.compact ?? false;` and `let surroundings = compact ? 0 : 1;`.
  - `setCompact(next: boolean)`: if unchanged, no-op; otherwise update `compact = next`, notify plugins via `onCompactChange?.(next)`, snap `surroundings` immediately if `reducedMotion`, render a single frame if `reducedMotion`, else `wake()`.
  - Each frame in `stepFrame`: smoothly approach `target = compact ? 0 : 1`:
    - Opening (`0 → 1`): smooth exponential approach targeting ~95% reveal within ~300 ms (matching the 420 ms lift so elements bloom in gracefully as the mascot grows).
    - Closing (`1 → 0`): faster exponential decay targeting completion within ~200 ms so exterior elements vanish cleanly before the 380 ms glide-home settles in the 28 px slot.
    - Snap to exact `0` or `1` once `Math.abs(target - surroundings) < 0.002`.
  - `isSettled()`: also requires `surroundings === (compact ? 0 : 1)` so `idleStopMs` never stops the loop mid-transition.
  - Pass `compact` and `surroundings` in `frameInput`, and `surroundings` to `snapToRest`.
  - When `ensurePlugin` creates a plugin lazily (e.g. on theme switch while compact), the plugin reads `host.isCompact()` so exterior groups start hidden with zero flash.
- **`web/src/app/AppMascot.svelte`:**
  - Pass `compact: !open` in `mountMascot3D` options (starts `true` in the bar; preserves state across lighting change or WebGL context restore).
  - Add `$effect(() => handle?.setCompact(!open));` so opening big mode triggers the reveal on the exact frame the lift animation begins (`open = true`), and closing triggers the tuck-away as soon as the glide home begins (`open = false`).
- **`web/src/app/MascotPreview.svelte` (Settings → Appearance):**
  - Pass `compact: true` in `mountMascot3D` options so the 80×80 px Settings showcase matches the clean top-bar silhouette, never clips exterior particles/props at the 104×104 px stage boundary, and always spins cleanly on drag.

### 2. Per-theme compact vs. big inventory

For every non-default theme, exterior groups are multiplied by `surroundings` (scale and/or opacity) and set `.visible = false` with their simulation loops skipped when `surroundings <= 0.001`.

| Theme | Kept in compact (28 px top bar) | Hidden until big mode (`surroundings > 0`) |
|---|---|---|
| **Default Light / Dark** | Crystal pad, binder rings, face | *(none)* |
| **Halloween** | Zombie face (googly eyes, crooked mouth, tongue, blush), neck bolts, forehead stitches, internal X-ray skull | 5 roaming 3D parchment ghosts (`outerGhostsGroup`), `auraSprite`, `cursorSparkSprite`, `lightningGroup`, `fxGroup`, `shockGroup` |
| **Christmas** | Santa hat + holly sprig (`santaHat`), knitted winter scarf (`scarf`) | 12 snowflakes (`snowGroup`), flying snowballs (`snowballsGroup`), burst puffs (`burstGroup`), snow splats (`splatMesh`) |
| **OLED / Neon** | Luminous perimeter bezel (`bezelGroup`), OLED pixel-matrix face (`oledFace`) | 8 floating subpixel orbiters (`orbitersGroup`), click burst voxels (`burstGroup`), spin-scatter voxels (`scatterGroup`), shockwaves, surface pixel matrix (`pixelMesh`) and RGB split ghost shells (`ghostCyanGroup`, `ghostMagentaGroup`) |
| **Forest** | Mossy crown with mushrooms & ferns (`grove`), oak acorn (`acornGroup`), warm inner crystal glow | Outer floating fireflies (`outerFirefliesGroup`), caught interior fireflies (`innerChamberGroup`), `lanternAura`, `sparksGroup` |
| **Olive** | Olive bough (`boughAnchor`), baseline internal golden oil & micro-bubbles (`oilLiquidMesh`, `internalBubblesMesh`), face blush & eye sparkles | Levitating glass oil cruet (`cruetAnchor`) & pour stream (`pourStreamMesh`), 5 orbiting golden oil drops (`orbsGroup`), eaten belly olives (`bellyOlivesGroup`), `fxGroup`, `auraSprite`, `overflowRivuletsMesh`, gulp mouth animation |
| **Espresso** | Porcelain demitasse cup, saucer, spoon & latte art (`cup`), internal crema bubbles (`internalBubblesMesh`) | Levitating brass milk pitcher (`pitcher`) & pour stream (`pourStreamInstanced`), 5 orbiting coffee beans (`beansGroup`), curling steam wisps (`steamGroup`), `fxGroup`, `surfaceMarksGroup` |
| **Midnight** | Perched Midnight Owl (`owlGroup`), subtle nebula core glow | Ambient floating stars (`ambientStarsGroup`), shooting meteors (`meteorsGroup`), stardust sparks (`sparksGroup`), painted constellation stars/links/ripples (`starInstanced`, `linkInstanced`, `ripplesGroup`) |
| **Sakura (Blossom)** | Sculptural sakura bough with blossoms (`boughAnchor`), cheek blush & eye sparkles | Levitating glass furin wind chime (`furinAnchor`), 72-petal wind swarm (`windPetalMesh`), rose-gold pollen (`pollenGroup`), `auraSprite` & chime halo waves, surface-bloomed flowers (`surfaceBloomMesh`, `surfaceCenterMesh`) |
| **Lavender** | Provence lavender bouquet (`bouquet`), cheek blush | Levitating brass aroma candle, flame & incense (`candleGroup`, `incenseGroup`), butterflies, ambient petals & golden motes (`ambientGroup`), `sparksGroup`, singing-bowl halo & ripples (`haloGroup`, `ripplesGroup`), surface-bloomed florets |
| **Mint** | Mint sprig (`mintSprig`), frosted ice cube (`iceCubeGroup`), perched rim dew (`rimDewGroup`), internal fizz (`internalPearlMesh`) | Floating poppable bubbles (`bubblesGroup`), pop rings (`ringsGroup`), dew spray (`dewSprayMesh`), drifting mint leaves (`leavesGroup`) |
| **Paper** | Ruled paper texture (`ruledOverlay`), dog-ear corner (`dogEarGroup`), glasses (`glasses`), crimson bookmark (`bookmarkGroup`) | Fountain pen & nib cursor (`pen`, `nibCursor`), 5 orbiting ink drops (`inkDropsGroup`), paper airplanes (`airplanesGroup`), `particlesGroup`, ink marks & wax seals (`marksGroup`, `waxGroup`), page peel |
| **Ann** | Satin ribbon bow (`bow`), starter face lashes/blush | Floral angel wings (`wingsRoot`), 5 cosmetic tools (`toolsRoot`), orbiting diamond sparkles (`sparklesGroup`), `diamondGroup`, `powderGroup`, `trailGroup`, `ringGroup`, staged glam makeup layers |
| **Nordic** | Pocket compass (`compass`) | Architectural compass-dial halo behind mascot (`halo`) |

#### Compact interaction & reset rules

- **`hitTestInteractive` (builder/design call):** In `engine.ts`, `classifyPointerTarget` skips `activePlugin.hitTestInteractive` while `compact` is `true` (or `surroundings < 0.5`). Clicking or dragging the compact mascot always classifies as `"mascot"` (body hit on `padMesh` + `ringMeshes`), so clicks always trigger the playful hop and drags always spin smoothly without on-body props blocking drag-to-spin or creating dead clicks.
- **`onClick`, `onDrag`, `onActivateSpin`, `onNudge` while compact:**
  - Never spawn exterior particles, projectiles, flying props, lightning, beams, or surface stamps.
  - `onClick` returns `false` so the engine runs its crisp default hop, spin, and facial expression cycle (playing a short theme click sound where the theme already has one cleanly separated, without triggering exterior visual FX).
  - Exception for `replacesDefaultFace` themes (Halloween, OLED): their custom face still reacts to the engine's expressions (`happy`, `wink`, `dizzy`, `surprised`, `smile`) cleanly on the body without spawning ghosts, lightning, or voxel bursts.
- **Transitioning `full → compact` (closing big mode) (builder/design call):**
  - All transient pools, painted surface decals, and mini-game progress (Christmas snowballs/splats, Midnight painted constellations, Paper marks/wax/airplanes, Sakura/Lavender surface blooms, Espresso marks, Olive rivulets/spilled & eaten belly olives/raised oil level back to baseline, Forest caught fireflies, OLED scatter/burst voxels, Ann staged makeup/tools) fade down with `surroundings` and reset cleanly once `surroundings === 0`, so every theme returns to a spotless bar state and skips mini-game simulation loops while compact.
- **`snapToRest`:** all 13 themes (including `christmas`, `forest`, and `nordic`, which currently omit `snapToRest`) implement `snapToRest` respecting `surroundings` so reduced-motion frames and initial mount frames are guaranteed clean.

### 3. Color & material polish — Christmas & Midnight

Both themes are tuned via their own `MascotThemeSpec` (no changes to `createMascotLightRig` or `createSphericalStudioEnvironment`, keeping all other themes untouched):

- **Christmas (`web/src/lib/mascot/themes/christmas.ts`):**
  - Lift the body from dark near-black pine (`glassColor: 0x2e8c5b`, `attenuationColor: 0x0a381f`, `coreColor: 0x1e6b42`, `coreEmissive: 0x155231`, `envDomeColor: 0x071a10`) into a brighter, richer festive holly emerald with higher glass translucency (`attenuationDistance` lifted) and warmer emerald core glow so the crystal clearly separates from the dark `#0d2318` header and the dark eyes read warmly and clearly in both `soft` and `classic` lighting.
- **Midnight (`web/src/lib/mascot/themes/midnight.ts`):**
  - Lift the body from deep muted navy (`glassColor: 0x2c4899`, `attenuationColor: 0x0b153d`, `coreColor: 0x253e87`, `coreEmissive: 0x2b4ead`, `envDomeColor: 0x060b21`) into a brighter moonlit sapphire-cobalt crystal with clearer inner luminance so it stands out cleanly against the Midnight header in `soft` lighting (while keeping headroom for constellation painting glow in big mode).

## What's left to the builder

- Exact exponential/spring timing constants for `surroundings` reveal (~280–340 ms) and hide (~180–220 ms), tuned visually alongside the 420 ms lift / 380 ms return.
- Exact hex color and intensity numbers for Christmas and Midnight, verified side-by-side in the real app under both `soft` and `classic` lighting (and checking Forest briefly to confirm its contrast is healthy after its outer fireflies are hidden).
- Clean factoring of shared compact helper logic (e.g. a small helper in `math.ts` or `types.ts` if useful) without overengineering.
- Updating `web/src/lib/mascot/AGENTS.md` and tests:
  - Unit tests for `surroundings` transition/snap/idle settling and compact guards.
  - Browser tests in `web/src/lib/mascot/engine.browser.test.ts` (compact default `false`, compact start at `0`, `setCompact` waking and settling, `reducedMotion` snap) and `web/src/app/AppMascot.browser.test.ts` (mounts with `compact: true`, calls `setCompact(false)` on lift and `setCompact(true)` on close, preserves across remounts).
  - Live visual check across all 14 themes in compact and big modes before completion.
