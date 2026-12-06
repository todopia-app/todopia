# :ui

**What:** The design system: the tokens of every theme as Kotlin data, type, motion, Feather icons, the primitives
(checkbox, note mark, progress ring, chips, icon button, text field, sheet, menu, snackbar, divider, press feedback),
haptics, the themes' completion moments and the completion voices. Compose foundation only; no Material.

**Layer:** 2 (apps/android/layering.gradle.kts).
**May import:** :core, Compose (foundation, ui, animation, ui-text-google-fonts), androidx.core, androidx.activity-compose
(`BackHandler` in `Sheet`).
**Must not import:** :sync, :auth, :model and above; Material.

## Packages

- `com.todopia.ui.theme`: `ThemeId` (the 16 themes in the web's order; Neon, round 14, after OLED), `ThemeMoment` / `Voice` with `ThemeId.moment`
  and `ThemeId.voice` (`ThemeVoice.kt`), `ThemeChoice` + `resolveTheme`, `DopeColors`
  / `ListHues` / `HuePalette` / `ListHue`, `DopeShapes`, `DopeTypography`, `DopeMotion`, `DopeTheme`, the `Dope` accessors
  (`Dope.colors`, `.shapes`, `.type`, `.motion`, `.theme`, `.contentColor`). `ThemeData.kt` is generated.
- `com.todopia.ui`: the primitives and `Text`, `Icon`, `pressable` / `pressFeedback` / `tapTarget`, `Haptics`.
- `com.todopia.ui.icons`: `DopeIcons` (generated Feather vectors).
- `com.todopia.ui.sound`: `CompletionSynth` (pure PCM synth of every synthesized voice and its fanfare),
  `CompletionStreak` (pure), `completionVoice`, the `CompletionPlayer` port and `CompletionSound` (AudioTrack, SoundPool).
- `com.todopia.ui.moment`: `MomentLayer` (the moments over a screen), `MomentSink` / `LocalMomentSink` (the port a
  checkbox hands its moment to), `MomentHost`, `MomentRun` (each theme's moment drawn), `MOMENT_MS`.
- `res/raw`: Christmas's sleigh bells, the web's two clips as they are (`sleigh_bells_ching.mp3` 8 KB,
  `sleigh_bells_jingle.mp3` 19 KB; MP3 plays on every API level, Ogg Opus only from 29).

## Invariants

- **Components read tokens only** (`Dope.colors`, `Dope.shapes`, `Dope.type`, `Dope.motion`): no component hard-codes a colour,
  a corner or a duration, so a new theme is data. A theme sets tokens, never sizes, spacing or layout.
- **`DopeColors.onPhoto`** (made once per theme's colours): the colours of a control on a cover photo, the web's `.cover`
  overrides (a light box and border, a white check fill with a dark check, a ring's light track and white fill; a theme's
  `coverInks` replace the box, border and check: Neon's dark box); the calendar provides them around a covered card's
  checkbox and ring. **`DopeColors.onCard`**: a checkbox on a calendar card without a cover, a checked box in `cardCheck`
  with a `cardCheckForeground` check (the web's `.card` `--primary` override); the theme's own colours (the same object)
  in every theme but Neon.
- **The calendar's fill and inks are tokens of their own** (Neon, 2026-11-28, the web's `tokens.css` defaults): a hue's
  `HuePalette.card` (`--pop-<hue>-card`) fills the calendar's cards, bars and ghost and the widgets' cards, bars and week
  chips, `surface` the chips, tags and rows; `cardText`, `cardTextMuted`, `cardCheck(Foreground)`, `cardRing`,
  `cardSelection`, the optional `cardAccent` (a bar's time; null: the list's ink) and `wontDoTint` (generated, no longer
  the neutral surface by rule). A covered card's look: `DopeShapes.coverLit` (no dark scrim), `coverVignette` (a soft
  shade from the top-left, an ellipse drawn by a unit radial brush scaled to it) and `DopeColors.coverInks` (the optional
  `--cover-*` inks; null: the photo's white). Every theme but Neon resolves them to its old values
  (`ThemeTokensTest.everyThemeButNeonFillsItsCardsWithItsSurfacesUnderItsOwnInks`). `--cover-ring` is not carried: a
  phone's card has no keyboard ring.
- **Touch targets are at least 44 dp** (`TouchTarget`): a smaller face (the 32 dp chip, the 36 dp icon button, the 18 dp
  checkbox) sits in a 44 dp hit area.
- **State that changes per frame is read in the draw or layout phase**, not in composition (press fill, sheet drag,
  checkbox moment): a press, a drag or the moment recomposes nothing.
- **Everything animated honours "remove animations"**: `Dope.motion.enabled` (the system's animator duration scale) is false
  and every spec is a snap; the checkbox's moment and the theme's moment are skipped.
- **A moment composes nothing per frame and allocates nothing per frame**: `MomentLayer` is one canvas in its own
  `graphicsLayer` whose draw reads one frame-time state; frames run only while a moment plays (a conflated wake channel
  and a `withFrameNanos` loop); runs come from a fixed pool of 8 (a burst reuses the oldest); paths are parsed once,
  strokes and keyframe arrays are constants, brushes and corner paths are made when a moment starts. It has no pointer
  input, so it never takes a touch.
- Semantics are by structure: roles, `toggleable` state, `progressBarRangeInfo`, `contentDescription`. A priority colours
  the checkbox's border and nothing else.
- The synced theme values are the web's: `user_settings.theme / theme_light / theme_dark` (`""` = Match system, `""` pick =
  Default); Sakura keeps the id `blossom`.

## Non-obvious facts

- **`Modifier.lazyListScrollbar`** (owner 2026-11-24, the Tasks list): a fast-scroll thumb drawn over the list's
  container, shown while it moves and 1.2 s after; a touch on the shown thumb is taken in `PointerEventPass.Initial`
  (before the rows), any other touch is the rows' (their ⋯ at the edge stay reachable). `HighlightChip`: a chip filled
  with `brand` (Today off screen). The snackbar's action sits 10 dp from the card's end, as above and below its face. A `DopeTextField` with a
  `trailing` button has no end inset of its own: the button's touch target is it, so its glyph sits as far in as the text.
- The snackbar's action is a filled `Chip` in medium weight, so it reads as a button, not as more of the message.

- `rememberLatest(value)` is `rememberUpdatedState` by identity: use it for a callback a `pointerInput` or an effect
  keeps — a reference to a local function (`::update`) equals every other reference to it, so `rememberUpdatedState`
  kept the first composition's (the Tasks drag lifted the wrong row; the repeat form's custom fields).

- `DopeTextField`'s placeholder sits on the first line of a multi-line field (`TopStart`), where the cursor is; a
  single-line field centres it.
- `Sheet` settles a fling once: a fling the pre-fling took (the sheet between detents) is not settled again by the
  post-fling, which would pick the detent nearest the release point.

- **`ThemeTokens.titleWeight`** is the web's `--weight-title` (generated): `DopeTypography.cardTitle` (a calendar card's and
  bar's title, their draft and ghost) is drawn in it, and `ThemeFonts` adds it to the theme's font weights (a 550 matched
  against 500 and 600 would draw the 600).
- **`theme/ThemeData.kt` and `icons/DopeIcons.kt` are generated** by `tools/gen-themes.mjs` (from `web/src/lib/ui/tokens.css`
  and `themes/*.css`: the CSS wins) and `tools/gen-icons.mjs` (from the `feather-icons` package's `dist/icons`; pass its
  path; the few icons Feather lacks, the formatting bar's strikethrough, numbered list, quote, indent and outdent, are
  Lucide's shapes (ISC) inline in the script's `EXTRA`, as are the web's mirrored `sidebar` and `sidebar-open` (the wide
  layout's panel button; the builder only strokes, so "open"'s filled pane is two strokes beside the divider)). Run them from the repository root, then `./gradlew :ui:ktlintFormat`. A token that is `var(--x)` is resolved in the
  theme (`--pop-blue-card: var(--pop-blue-surface)` is each theme's own surface); an optional token with no default in
  `tokens.css` (`--card-accent`, `--cover-*`, `--cover-vignette`) is `null` where a sheet leaves it out; the vignette is
  read only as `radial-gradient(ellipse <w>% <h> at 0 0, <colour> <stop>%, …)` (the script throws on another form). OKLCH becomes sRGB with the CSS Color 4
  gamut mapping: four Default Light values and one Olive value differ by at most 6 of 255 from a plain clip; everything else is identical.
  `ThemeTokensTest.theCatalogMatchesTheWebsCatalog` reads the web catalog and fails when ids, titles, schemes or order drift.
- Radii are dp (the web's px); a "pill" theme's control radius is 9999 dp (Compose clamps a corner to half the side).
  `radiusMenu` is derived like the web's `--radius-menu`.
- **Fonts are downloadable Google Fonts**, one request per weight (`ThemeFonts`); the system sans or serif stands in until a
  font arrives and where Google Play services are missing. Static families list their weights (`ThemeFont.weights`:
  Philosopher 400 / 700, Alegreya Sans 400 / 500 / 700; Espresso is Source Serif 4 since 2026-11-28, PT Serif before, ADR 0048).
  `ThemeTokensTest.everyThemesFontIsTheWebs` fails when a family drifts from the web's `--font-sans`. The provider certificates are `res/values/font_certs.xml`
  (`dope_font_certs`): `ui-text-google-fonts` ships the same arrays but marks them private. `preloadThemeFont(context,
  theme)` (blocking; off the main thread: the app calls it from `MainActivity.onCreate` on a thread of its own) fetches
  every weight into Compose's process-wide font cache, so the first composition measures text in the theme's font
  instead of the fallback first (a swap re-measures and redraws every text after the start).
- **A theme's completion moment** (`ThemeId.moment`, the web's `--moment`; `ThemeVoiceTest` reads every sheet and the
  catalog and fails on drift): Default Light / Dark keep the checkbox's rays and spring; every other theme's moment
  replaces both (the box still fills and draws its check) and is drawn by `MomentRun`, a port of `moments.css` keyframe by
  keyframe (each property's keyframes eased per interval as CSS does, `backwards` delays, the same paths, offsets, colours
  from the theme's tokens and the moments' own constants: Christmas's white flake, Olive's gold oil, Forest's firefly
  light, OLED's cyan and magenta). Like the web's layer, a moment lives `MOMENT_MS` (540 ms, the web's `COMPLETE_MS`, so a
  last flake or petal still moving then is cut as on the web), longer than the checkbox's own 340 ms. The checkbox hands
  it to `LocalMomentSink` at its centre in window coordinates (`onPlaced` keeps the box's coordinates); without a layer
  above (previews, the widget preview) it draws it in its own node. Approximations: CSS box-shadow glows (the meteor's
  head, the fireflies) are radial gradients; Nordic's bold "N" is three strokes; an SVG group's opacity (Olive's jar under
  its oil) is applied per shape.
- Not here: a theme's pointer (the web's cursors; a phone has none). Rings have no cap or carved face (Christmas, Halloween).
- `Checkbox` is controlled (a refused change snaps back) and plays the moment on the rising edge of `checked` of a mounted box
  (never one that mounts checked) and of `celebrate`; a won't-do cross never plays it. 340 ms in all. The check draws each
  stroke up to its share of the whole length (`segmentShare`, in the check's own 24 units): until 2026-11-23 the drawn
  length was in units and the strokes' in pixels, so at any density above ~1 the short stroke never drew.
- `Checkbox` is cheap to mount (a calendar composes dozens at once): one remembered `CheckboxMotion` per box, the fill and
  border colours animated on a change as `animateColorAsState` would (Oklab `lerp` of a float), the moment's check, spring
  and burst as float states read in the draw (the spring scales the drawing: no layer of its own), and animations launched
  from a `SideEffect` only when an input changes: a box that mounts and rests starts no coroutine. The interaction source
  is the toggle's own (null: none is allocated without an indication).
- `Sheet`'s content is padded by the IME, the navigation bars and the display cutout's horizontal sides (in landscape the
  camera's side; the sheet spans the window's width).
- `Sheet` is an overlay that fills its parent (place it at a screen's root), not a window: its top edge is one float read in
  layout and draw, the content gets a height equal to the visible part, a nested scroll connection hands overscroll to the
  sheet, and `BackHandler` (the platform's predictive back animation applies) dismisses it. Half and full detents; full stops
  below the status bar. The keyboard raises it to full.
- `DopeTextField` is the state-based `BasicTextField(TextFieldState)` (the `String` overload is deprecated); `password = true`
  uses `BasicSecureTextField`. `inputTransformation` rewrites what the user types (the description's list helper), never
  the state's own `edit`s.
- **Completion voices** (`completionVoice`: Off is silent, else the shown theme's own voice, else the user's Bubble /
  Glass, as the web's `cueSound`). `CompletionSynth` renders every synthesized voice of `web/src/lib/ui/sound.ts` into
  44.1 kHz mono PCM as Web Audio would: sines with exponential glides, linear attacks and exponential decays,
  band-limited squares (Stutter), the theremin's swoop and vibrato (Ghost), white noise through the spec's biquad
  band-pass / low-pass (Drop, Breeze, Compass, Spoon, Meteor, Bowl), Karplus-Strong plucks into a 1.2 s noise hall
  convolved by FFT and normalised as Chromium's `ConvolverNode` (Koto), at the master gain 0.24, noise seeded (a render is
  deterministic), trimmed after its last audible sample; and each voice's day-closed fanfare (the arpeggio 1 · 1.26 ·
  1.5 · 2, Ghost's minor, the web's gaps, 120 ms in). `CompletionSound` renders a voice once per pitch step (the next
  step ahead after each play) and its fanfare once into static `AudioTrack`s (the 8 most recent kept), on one background
  thread; Bells plays the two clips through a `SoundPool` (the streak lifts it `r^0.35`, the jingle is its fanfare),
  silent until decoded; `prepare` readies the shown theme's voice. A sound later than 150 ms after its completion is
  dropped (the web's `LATE_MS`). **Stream:** `USAGE_GAME` (media), so the volume keys pressed in the app set it; it
  stays silent while the ringer is on vibrate or silent (`AudioManager.ringerMode`). Until 2026-11-23 it used
  `USAGE_ASSISTANCE_SONIFICATION`, which the system routes to the system / ring stream (muted on vibrate and not the
  stream the in-app volume keys move): the likely reason the owner heard nothing.
- **Failures (reliability spec §B):** `CompletionSound` runs its work through `submit` on a plain single-thread executor
  (not a scheduled one, whose futures would swallow a fatal error; the Bells fanfare's 120 ms lead is a main-thread
  `postDelayed`): a task that throws is reported (`sound`) and the player is `silenced` for good. `MomentHost` guards a
  moment's set-up and each run's draw: one that throws is reported (`moment`) and the layer is `disabled` (the checkbox
  still checks). `CompletionSoundFailureTest`.
- Compose test rules are the `junit4.v2` ones (the old ones are deprecated, warnings are errors).

## Ports

| Kotlin | Web source |
|---|---|
| `theme/ThemeId.kt`, `ThemeData.kt` | `web/src/lib/ui/themes/catalog.ts`, `tokens.css`, `themes/*.css` |
| `Checkbox`, `NoteMark`, `ProgressRing` | `ui/Checkbox.svelte`, `NoteMark.svelte`, `ProgressRing.svelte` |
| `IconButton`, `DopeTextField`, `Menu`, `Snackbar` | `ui/IconButton.svelte`, `TextInput.svelte`, `Menu.svelte`, `ToastHost.svelte` |
| `theme/DopeMotion.kt` | `ui/motion.ts`, the `--transition-duration-*` and `--ease-out` tokens |
| `sound/*`, `res/raw/sleigh_bells_*` | `ui/sound.ts` (every voice, the fanfare), `ui/streak.ts`, `ui/sounds/` |
| `moment/*`, `theme/ThemeVoice.kt` | `ui/moments.ts`, `ui/moments.css`, the `--moment` tokens, `themes/catalog.ts` `voice` |
| `icons/DopeIcons.kt` | `ui/icons.ts`, `widgets/task-editor-icons.ts` (Feather), a few Lucide shapes in Feather's style |

- User-visible words of `:ui` (the won't-do state, the sheet's dismiss scrim, the note mark's name) are string resources
  (`ui_*` in `values/` and `values-ru/`), not constants; tests read them through `R.string`.
