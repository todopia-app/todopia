# OLED Landing Mascot — Short Design

## Intent & Why

Give the landing page's 3D mascot a distinctive **OLED** (`#theme=oled`) appearance and deeply tactile, replayable interactivity that makes visitors want to keep clicking, hovering, and spinning it — matching the craft bar set by the Christmas and Forest mascot plugins while celebrating OLED's visual identity from `web/src/lib/ui/themes/oled.css` (true `#000` black, crisp `#fff` highlights, zero drop shadows, 4-step cyan/magenta RGB glitch, and digital signal colors).

## Goals, Non-Goals & Anti-Goals

- **Goals:**
  - Unmistakable OLED silhouette that reads cleanly on both **light** and **dark** landing-page backgrounds (pure obsidian-black glass body, crisp white rim lighting, razor-thin luminous perimeter hairline, silver-white binder rings).
  - Replace the default dark-ink face (`replacesDefaultFace: true`) with a **glowing 3D micro-LED pixel-matrix face** embedded under the glass, supporting all expressions (`neutral`, `smile`, `happy`, `wink`, `surprised`, `dizzy`, `playdead`/reboot) plus blink and cursor parallax.
  - Multi-layered "can't stop playing" fidget loop covering hover, click, rapid-click combos, drag/spin, and idle power-save.
  - Self-contained plugin in `web/src/landing/mascot/themes/oled.ts`, registered in `web/src/landing/mascot/themes/index.ts`, with zero edits to `engine.ts` and zero impact on the app shell bundle budget.
- **Non-Goals:**
  - No audio/Web Audio playback on the landing page (consistent with all other landing mascots).
  - No DOM overlays or HUD counters outside the WebGL canvas.
  - No edits to `oled.css` or the app itself.
- **Anti-Goals:**
  - Looking like an unreadable black blob on dark mode or a muddy grey rectangle on light mode.
  - Visual clutter inside the `184×184` hero slot when idle (at rest it stays sleek, minimal, and true black).
  - Unbounded allocations or GC churn during rapid clicking/dragging (all particle/pixel pools pre-allocated; `InstancedMesh` used for the pixel matrix).

## Constraints

- Plugs into `MascotThemeDefinition` / `MascotThemePlugin` in `web/src/landing/mascot/types.ts` with no changes to `engine.ts`.
- Uses `three` primitives already loaded by the lazy `landing-mascot` chunk; no new dependencies.
- Respects `prefers-reduced-motion`: snaps cleanly to rest state and degrades animations gracefully.
- Cleans up all geometries, materials, `InstancedMesh` buffers, and DOM listeners in `dispose()`.
- English only in code, comments, identifiers, docs, and commits.

## Approaches Considered

1. **Living OLED Display — Pixel Matrix + 3D RGB Glitch + Overclock (Chosen):**
   Obsidian glass body wrapped in a dormant 3D grid of OLED micro-pixels (`InstancedMesh`), luminous 3D pixel-matrix face, cursor-tracking hover wake, click ripple + persistent neon pixel painting, 4-step cyan/magenta 3D ghost-shell RGB glitch, combo escalation into an Overclock hyper-glitch + pixel reboot, spin-scatter subpixels, and a 5 s idle OLED scanline sleep sweep. *Why chosen:* Directly embodies OLED magic (self-lit pixels emerging from `#000`), stays ultra-clean at rest, and rewards every gesture with layered tactile feedback.
2. **Cracked Holographic Monolith (Rejected):**
   Outer black armor shatters into floating shards on click, revealing an RGB core. *Trade-off:* One-note stunt that feels more like a sci-fi robot than todopia's minimalist calendar pad.
3. **OLED Pixel Pinball (Rejected):**
   Clicks spawn ricocheting neon photons bouncing between bumpers and binder rings. *Trade-off:* Gets noisy quickly inside the `184×184` hero slot and misses the "true-black pixels waking up" identity.

## Design

### 1. Look & Materials
- **Body (`SPEC`):** Deep obsidian-black glossy glass (`glassColor: 0x090b10`, dark attenuation, high clearcoat/envMap contrast, crisp white/ice-cyan studio reflection panels), pure-white / polished-silver binder rings, dark-obsidian core with subtle inner white/cyan glow (`customCoreGlow: true`).
- **Luminous Hairline Bezel:** A sleek thin 3D white perimeter rim tracing the front squircle contour (emissive white with subtle breathing) so the black monolith stays razor-sharp against `#000` dark-mode backgrounds as well as white light-mode backgrounds.
- **3D Micro-LED Pixel Face (`replacesDefaultFace: true`):** Built from crisp glowing 3D micro-voxels on the front face plane, smoothly animating between states:
  - `neutral`: clean tall glowing white pixel pill eyes (with blink scaling) and minimal neutral expression.
  - `smile` (hover): bright eyes + subtle upward pixel smile arc.
  - `happy`: luminous `^ ^` pixel arcs (or star-sparkle flash on combo milestones) + crisp pixel grin.
  - `wink`: left pixel eye + right `>` pixel wink.
  - `surprised`: wide hollow `O` pixel eyes + `o` pixel mouth.
  - `dizzy` / Overclock reboot: spinning/flickering cyan/magenta `X X` / `@ @` glitch eyes that briefly flash an OLED reboot bar before snapping back to a cheerful smile.
- **Ambient Orbiters:** 8 minimal geometric micro-voxels (white, cyan, magenta) orbiting cleanly outside the silhouette on quiet tracks; they accelerate and flare during combos and spins.

### 2. Surface OLED Pixel Matrix (`InstancedMesh`)
- A pre-computed curved 3D grid of ~320–400 square micro-pixels hugging the front and curved bevels of the superellipsoid (`superellipsoidZ` / `superellipsoidNormal`), excluding the face cutout zone so facial expressions always read cleanly.
- At rest, every surface pixel is scaled to zero / unlit (`#000` OLED off).
- Each pixel tracks: persistent painted color & brightness, active ripple energy, hover proximity glow, and scanline sleep fade.

### 3. Multi-Layered Interactivity
- **Hover Spotlight (passive `pointermove` on `host.canvas.parentElement`):** Raycasts onto `host.padMesh` in real time to wake a crisp, soft-edged halo of pure-white micro-pixels directly beneath the cursor, tracking smoothly as the user sweeps across the glass.
- **Click — OLED Ripple Wave + Persistent Pixel Painting:**
  - Raycasts the exact click point on `host.padMesh`.
  - Launches an expanding 3D spherical shockwave across the pixel matrix (brief blazing white leading edge trailing into the click's neon color).
  - Paints a persistent glowing neon pixel cluster at the impact site, cycling through OLED's digital signal palette: Cyan (`#38e8ff`), Magenta (`#ff38c7`), Neon Green (`#3eff8b`), Signal Amber (`#ffd238`), Electric Violet (`#b266ff`), and Pure White (`#ffffff`).
  - Pops 3D voxel burst sparks outward from the click point.
- **3D RGB Chromatic Split Glitch + Combo Overclock:**
  - Every click triggers a crisp **4-step quantized RGB split**: two translucent additive 3D ghost shells matching the squircle body (Cyan `#00f0ff` and Magenta `#ff00c8`) snap outward to opposing X/Y offsets in 4 hard digital frames (~240 ms total) and snap back — mirroring the app's `glitch` completion moment in 3D.
  - Rapid clicks build an internal charge gauge (decays smoothly when idle):
    - Clicks 1–6: progressively stronger glitch offset, faster orbiter pulse, reactive happy/wink/star-eye flashes, and snappy directional recoil.
    - Click 7+ (**Overclock Hyper-Glitch**): triggers a dramatic 1.6 s RGB overdrive — big 4-step chromatic shell split, rapid stutter-spin, full-surface cascading rainbow pixel matrix wave, voxel burst explosion, and a cute glitch-reboot sequence (`X_X` → scanline boot → `^ ^`) before resetting the combo counter.
- **Drag / Spin — RGB Light-Trail & Pixel Scatter:**
  - Dragging rotates the mascot normally while waking streaks of glowing RGB pixels along the spun surface.
  - Fast flicks (`|mx| + |my|`) fling a burst of glowing subpixel voxels tangentially off the mascot into temporary orbiting trails that magnetically zip back into the body.
- **Idle Power-Save Scanline Sweep:**
  - 5 seconds after the pointer leaves (mirroring Christmas's snow melt and Forest's garden fade), a crisp glowing horizontal **OLED scanline bar** sweeps top-to-bottom across the curved glass, cleanly switching painted pixels off back to true `#000` black. Returning the pointer interrupts the sweep and revives remaining pixels.

## Left to the Builder

- Exact pixel-grid spacing/count, face voxel coordinates, emissive intensities, and spring constants tuned visually in Chromium on both light and dark color schemes so the mascot looks crisp at `184×184` and runs smoothly at 60 fps.
- Ensuring TypeScript check, lint, unit/e2e landing tests, and build pass cleanly without touching unrelated dirty files in the working tree.
