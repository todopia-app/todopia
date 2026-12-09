# TPDesign

The design system of the iOS client: the sixteen themes as data, how a theme is chosen and handed to SwiftUI and UIKit,
fonts, motion, the Feather icons, and the small controls every screen is made of. A port of
`apps/android/ui/src/main/kotlin/com/todopia/ui` (`theme/`, `icons/` and the primitives); the web's tokens are the source
of the values (`web/src/lib/ui/tokens.css`, `themes/*.css`).

- **Layer:** 2 (`apps/ios/AGENTS.md`). Also linked by the widget extension (TPWidgetsUI → TPDesign).
- **May import:** Foundation, CoreGraphics, CoreText, QuartzCore, SwiftUI, UIKit, os. **Nothing else, no other target** (the target
  has no dependencies and `Package.swift` keeps it so: the widgets link it without the store or the sync engine).
- **Must not import:** TPCore, TPShared, TPModel, TPPlatform, any feature. A colour for a *list* arrives as a hue key
  (`ListHue(key:)`) from the caller; this module knows no task, list or setting.

## Layout

```
Theme/   RGBA · DopeColors (ListHue, HuePalette, Priority) · DopeShapes · DopeMotion · DopeTypography · ThemeFonts ·
         ThemeID (catalog, ThemeTokens, ThemeChoice, resolveTheme) · ThemeData (the 16 themes, ported data) · DopeTheme
         (Dope, the environment value, the UIKit trait)
Icons/   SVGPath (the path parser) · DopeIcon (the 44 icons, path data) · IconRendering (CGPath cache, IconShape, Icon,
         UIImage)
Fonts/   the themes' fonts: the web's own `@fontsource` woff2 files (latin and cyrillic per family) and `Licenses/`
         (each family's SIL OFL 1.1 text), a `.copy` resource of the target (ADR 0048)
Components/  Checkbox (+ CheckboxMotion, CheckboxArt: the box at rest into a CGContext, for text that draws its own) · NoteMark · ProgressRing · Chip (Ghost, Highlight, HueDot) · DopeDivider ·
         IconButton · Press (PressFeedbackStyle) · Snackbar (state, host, card; the action chip is `snackbar.action` for UI tests) · Metrics
```

## Invariants

1. **A theme is data.** Components read tokens through `Dope` (`@Environment(\.dope)`, `traitCollection.dope`), never a
   literal colour or size a theme could own. `ThemeData.swift` is a mechanical port of Android's generated
   `ThemeData.kt` (itself generated from the web's CSS: *the web wins*); `KotlinParityTests` reads the Kotlin file and
   fails while any colour, radius, shadow, title weight, font family, icon or type size differs. Change a value in the
   CSS, regenerate Android's file, port it here.
2. **Ids are synced values.** `ThemeID.rawValue` is `user_settings.theme / theme_light / theme_dark` (`[a-z0-9-]{1,32}`,
   the web's catalog order). Sakura's id stays `blossom`. Never rename or reorder a case without the web.
3. **Colours are pure sRGB values** (`RGBA`, Float channels, `0xAARRGGBB` literals like the Kotlin sources), `Sendable`,
   usable off the main actor (a widget's timeline provider). `color`, `uiColor` and `cgColor` hand them to SwiftUI,
   UIKit and Core Graphics.
4. **Isolation.** The package defaults to MainActor; every pure value type and function here is `nonisolated`
   (`RGBA`, the themes, typography, motion tokens, the SVG parser, the icon paths, the geometry of the controls). Views
   and the UIKit image renderer stay on the main actor.
5. **Done tasks keep their colour; a won't-do card takes the theme's won't-do tint** (`DopeColors.wontDoTint`, the
   neutral surface, Neon's neutral card; `DopeShapes.wontDoOpacity`): the owner reads the week by the colours of what was done.
6. **Cheap to render.** A control is a few `Shape`s in a small view tree: no `GeometryReader`, no `AnyView`;
   sizes come from parameters, the theme from the environment; icon paths are parsed once and cached; the checkbox's
   moment is one animated clock (`CheckboxMotion`, pure curves), not three animations.
7. **Reduce Motion snaps.** `DopeMotion(reduceMotion:)` returns `nil` animations and zero durations (Android's "remove
   animations"); a control then draws its end state. The checkbox still holds its checked look for the moment's length
   so a repeating series' occurrence is seen to complete.
8. **Strings are keys of the app's catalog.** The package's only resources are the fonts (`Fonts/`): "Note" and "Won't do" (VoiceOver names) are
   `Text("…")` keys resolved in the main bundle, English without a catalog entry. A task title or list name is always
   passed `verbatim`.

## The calendar's fill and inks (Neon, themes round 14)

Ported from Android's generated data (the web's `tokens.css` defaults): `HuePalette.card` (`--pop-<hue>-card`) fills the
calendar's cards, bars and ghost and the widgets' cards, `surface` the chips, tags and rows; `cardText`, `cardTextMuted`,
`cardCheck(Foreground)`, `cardRing`, `cardSelection`, the optional `cardAccent` (a bar's time; nil: the list's ink),
`wontDoTint` (stored, no longer the neutral surface by rule) and `coverInks` (the optional `--cover-*` inks; nil: the
photo's white). A covered card's look: `DopeShapes.coverLit` (no scrim) and `coverVignette` (an ellipse at the top-left
corner, `CoverVignette.Stop`s). `ThemeTokens.onCard` (`overCard()`) is a checkbox on a card (a checked box in
`cardCheck`); `onPhoto` takes a theme's cover inks. Every theme but Neon resolves all of them to its old values
(`ThemeCatalogTests.everyThemeButNeonFillsItsCardsWithItsSurfacesUnderItsOwnInks`); `KotlinParityTests` binds them to
the Kotlin. The data was ported by a script from `ThemeData.kt` (the same values; OLED's hues came with it, stale here and
on Android since the web's `b0334e82`).

## Theme resolution

`resolveTheme(ThemeChoice(theme:light:dark:), systemDark:)` (the web's `resolveTheme`): a non-empty single `theme` wins
(an unknown id is the Default of the system's scheme); otherwise the pick of the system's scheme (empty or unknown is that
slot's Default). Overloads take `UIUserInterfaceStyle` and `ColorScheme`. The shell resolves, then provides:

- SwiftUI: `.dopeTheme(id)` (sets `\.themeID` and the foreground colour); a root also adds
  `.preferredColorScheme(id.scheme.colorScheme)`.
- UIKit: `traitOverrides.themeID = id` on the window or root controller; read `traitCollection.dope`; `UIColor.dope(\.token)`
  is a dynamic colour that follows the trait. `ThemeTrait` is bridged to the environment (`UITraitBridgedEnvironmentKey`),
  so a `UIHostingController` below an override sees the same theme in `\.themeID` (tested).

## Fonts: the web's own files (ADR 0048)

Each theme draws in its web family from the same woff2 files the web's theme CSS loads (`web/src/lib/ui/fonts.css` for
Default Light / Dark, `web/src/lib/ui/themes/<id>.css` for the others): `ThemeID.font` names the family (`googleName`, the
CSS's `--font-sans` without " Variable"), its weights and its files (`ThemeFont.Faces`: one variable file per subset, or
static files per weight). Core Text reads woff2 directly (`CTFontManagerCreateFontDescriptorsFromData`); nothing is
converted. The latin files are also registered with the font manager for the process (`ThemeFonts.register`): UIKit
and SwiftUI hand a font to the screen by its PostScript name, and a font that lives only in memory draws there as
Helvetica (as it comes back from a keyed archive), although every in-process measurement says otherwise. The cyrillic
file cannot be registered (it shares the latin file's names, iOS refuses the second, error 305) and does not need to be:
it reaches the screen as the cascade of the font made in process.

| Theme (id) | Family | Files |
|---|---|---|
| Default Light, Default Dark (`light`, `dark`) | Inter | variable |
| Paper (`paper`) | Literata | variable |
| Sakura (`blossom`) | Rubik | variable |
| Mint (`mint`) | Nunito Sans | variable |
| Lavender (`lavender`) | Lora | variable |
| Nordic (`nordic`) | IBM Plex Sans | variable |
| Ann (`ann`) | Shantell Sans | variable |
| Espresso (`espresso`) | Source Serif 4 | variable |
| Christmas (`christmas`) | Merriweather | variable |
| Halloween (`halloween`) | Philosopher | static 400, 700 |
| Olive (`olive`) | Fira Sans | static 400, 500, 600, 700 |
| Forest (`forest`) | Alegreya Sans | static 400, 500, 700 |
| OLED (`oled`) | Geist | variable |
| Neon (`neon`) | Geist | variable |
| Midnight (`midnight`) | Commissioner | variable |

- **One font, two files.** `ThemeFonts.font(_:weight:size:tabular:)` makes the latin face with the cyrillic face as its
  cascade list (`kCTFontCascadeListAttribute`), the web's two `unicode-range` faces: Russian text draws in the family.
  A variable family's CSS weight is its `wght` axis value (550 is 550); a static family takes the file CSS font matching
  picks (`ThemeFont.matchWeight`: a 550 title in Alegreya Sans draws the 700, as the browser does). `CTFont.uiFont`
  hands the font to UIKit (toll-free bridged); SwiftUI takes `Font(ctFont)`. `DopeTextStyle` carries the family
  (`family`) and keeps `design` as the stand-in; the calendar's `CalendarStyle(theme:)` and the widgets' `WidgetStyle.font`
  use the same call.
- **Loaded once per process, off the critical path.** A file is read on first use and cached (a lock guards the caches;
  decoding happens outside it); a font is made once per family, weight, size and figures. `ThemeFonts.prepare(_:)` reads
  a family ahead (idempotent): the app's `ThemeState` prepares the light and dark picks of the mirrored choice on a
  detached task at launch and on every choice change. A family costs about 2–4 ms to read on the simulator. The widget
  extension, which links this target through TPWidgetsUI, has its own copy of the bundle and reads its theme's family
  on first draw.
- **Fallback.** A file that cannot be read is a broken build: a fault in the log, an assertion in debug, and the
  system design of `ThemeFont.design` (New York for the serif families, SF Rounded for Rubik and Shantell Sans, SF Pro
  otherwise) in release.
- **A theme's family must not be one the system catalogs.** For a primary font Core Text knows by name it uses its own
  fallback instead of the cascade list: Espresso's PT Serif (a ParaType family Apple catalogs) drew its Cyrillic in Times
  New Roman, and its OFL Reserved Font Name forbids a renamed copy, so Espresso moved to Source Serif 4 on every client
  (2026-11-28, ADR 0048). `ThemeFontTests` asserts every theme's Cyrillic comes from its own cyrillic file.
- **Licences.** `Fonts/Licenses/<stem>.txt` is each package's OFL text (copyright line and licence), shipped with the
  files. Updating a font: copy the new files from `web/node_modules/@fontsource(-variable)/<stem>/files/` and its
  `LICENSE`; `ThemeFontTests` fails while the bundle and the web's CSS name different files.

## Type

`DopeTypography(theme:)` is the web's scale: one interface size (15, `body` / `bodyMedium` / `cardTitle`), 12 for a card's
time range and the weekday, 13 for hour labels, 16 for a text input (never smaller: iOS zooms into a smaller field), 18 for
a title, 20 for a day number; line heights as the web's (1.45 on the body). Points are Android's sp, one to one.
`cardTitle` carries the theme's `titleWeight`; for the system stand-in a CSS weight maps to the system scale rounding
halves up (a 550 draws as 600).

Sizes scale with Dynamic Type on a curve per style (`DopeTextCategory`): in SwiftUI `.dopeText(\.body)` (a `ScaledMetric`
plus the line spacing that gives the style's line height and the tracking in em); in UIKit `style.uiFont(scaledFor:
traitCollection)` and `attributes(pointSize:)` (fixed line height, kerning). A fixed-height surface (a calendar card)
chooses `uiFont(pointSize:)` instead and decides its own cap.

## Icons

The 44 icons of `DopeIcons.kt` as SVG path data by the same Feather names (`DopeIcon.featherName`). `SVGPath.parse`
handles `M L H V C S Q T A Z`, absolute and relative, implicit repeats, numbers written together (`1-1`, `.5.5`) and arc
flags without separators; arcs are converted to cubic curves (the SVG implementation notes' endpoint-to-centre algorithm,
at most a quarter turn per curve). Each icon is one cached `CGPath` in the 24 x 24 box; `IconShape` scales it into a
rect and `Icon` strokes it (Feather's 2 units scaled with the size, round caps and joins). UIKit gets
`DopeIcon.image(pointSize:scale:)`: a template image, rendered once per size and scale.

## Non-obvious

- **Compose's `LocalContentColor` is SwiftUI's foreground style.** `Icon`, `Text` and chips take the surrounding
  `foregroundStyle`; `.dopeTheme` sets the theme's foreground; a control that has an ink of its own (`IconButton`'s muted
  tint, a chip's ghost ink) sets it.
- **A 9999 control radius is a pill.** `RoundedRectangle` clamps it to half the side; for UIKit use
  `DopeShapes.clamped(_:side:)`.
- **Each theme's completion moment and voice** (`Theme/ThemeVoice.swift`, the Kotlin's `ThemeVoice.kt`): `ThemeID.moment`
  (the web's `--moment`) and `ThemeID.voice` (`ThemeInfo.voice`), bound to the web's CSS and catalog by `ThemeVoiceTests`;
  `completionVoice(chosen:)` is the web's rule (the theme's voice replaces Bubble / Glass, Off stays off). The checkbox
  keeps its rays and spring (340 ms) for the Defaults; a themed moment draws the check only (Christmas's snowball delays
  the check draw to 175 ms and presses the box inward at 185 ms over 540 ms) and hands its moment to the scene's
  `MomentWindow` (a passthrough window above the app, installed by the shell per scene; a one-shot probe view finds the
  box in its window). `Moment/MomentRun.swift` ports `MomentRun.kt` to Core Graphics (keyframes, CSS easings via
  `UnitCurve`, a pool of 8, frames only while one plays, hidden otherwise, nothing under Reduce Motion).
  `Sound/CompletionSynth.swift` renders every voice offline (the Kotlin's synth: seeded noise, static and swept biquads,
  triangles, Karplus-Strong, the FFT hall); TPComponents' `CompletionSound` plays them. Haptics are not ported.
- **Not ported on purpose:** `Scrollbar.kt` (iOS draws its own indicator), `Menu.kt`, `Sheet.kt`, `DopeTextField.kt`,
  `Previews.kt`, `RememberLatest.kt` (Compose plumbing, or the later sheet and menu rounds).
- **The ring starts at the top-left corner's end** (the top edge after the corner) for a square theme and at 12 o'clock for
  a circle, as the Kotlin and the web's ring do.
- **Tests are the Kotlin ones plus the iOS-specific**: catalog, ids, tokens, resolution, contrast (the web's pairs over
  the tokens these themes carry; Ann's highlight is the one known failure, listed with its measured ratio, as in
  `web/src/lib/ui/tokens.test.ts`), the parser on hand-checked paths including arcs, every icon inside the box, the
  checkbox moment's curves, snackbar state on a manual clock, views rendered to bitmaps (they differ when their states
  do), the UIKit trait bridged into SwiftUI, the theme fonts (`ThemeFontTests`: each theme's files and family read from
  the web's CSS, every file read by Core Text, body and titles in the family, Cyrillic from the cyrillic file, weights
  on the `wght` axis or the matched static file, Dynamic Type keeping the face, idempotent loading).
