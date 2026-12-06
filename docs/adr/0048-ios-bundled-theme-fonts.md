# ADR 0048 — iOS themes draw in the web's own fonts, bundled

- **Status:** Accepted by the owner's request, 2026-11-28 ("the font in the web version's themes does not match the
  font in the iOS app": the owner wants the iOS themes in the web's families). Amends
  [ADR 0047](0047-ios-client.md) (its consequence "Theme fonts map to the system designs") and §7.4 of the
  [iOS spec](../specs/2026-11-27-ios-design.md) (an agent decision).
- **Context:** branch `ios/fix-fonts`.

## Context

Every web theme has its family (Inter for Default Light / Dark, Literata for Paper, Rubik for Sakura, …), self-hosted
from `@fontsource` as two woff2 files per face — latin and cyrillic — in `web/src/lib/ui/fonts.css` and
`web/src/lib/ui/themes/*.css`. The iOS client drew three system designs instead (SF Pro, New York, SF Rounded), because
the spec assumed bundling would cost megabytes and iOS has no downloadable Google Fonts. The owner tests on a phone and
writes in Russian; the themes looked different from the web's.

## Decision

1. **Bundle the web's own files.** TPDesign's resources (`Fonts/`, a `.copy` resource) hold exactly the woff2 files the
   theme CSS loads: eleven variable families (latin and cyrillic, one file each) and three static ones (Philosopher,
   Fira Sans, Alegreya Sans: a file per subset and weight the web uses). 40 files, 1.2 MB (42 with PT Serif's four static
   files until 2026-11-28, see Consequences). Core Text reads woff2
   directly (`CTFontManagerCreateFontDescriptorsFromData`); nothing is converted, so a font update is a copy of the
   package's files. `ThemeFontTests` reads the web's CSS and fails while the two lists differ.
2. **One font, two files.** A theme font is the latin face with the cyrillic face as its cascade list — the web's two
   `unicode-range` faces. A variable family's CSS weight is its `wght` value; a static family takes the file CSS
   font matching would pick.
3. **Registered latin files.** UIKit and SwiftUI pass a font to the screen by its PostScript name: a font made only in
   memory drew as Helvetica in the running app while every in-process measurement was right. The latin files are
   registered for the process (`CTFontManagerRegisterFontsForURL`, `.process`); the cyrillic file shares the latin
   file's names, iOS refuses to register it (error 305), and it reaches the screen as the cascade of the font made in
   process.
4. **Loaded once, off the critical path.** A family is read on first use (about 2–4 ms on the simulator) and cached;
   the app's `ThemeState` reads the light and dark picks of the mirrored choice on a detached task at launch and on
   every choice change. The widget extension has its own copy of the resource bundle and reads its theme's family on
   first draw.
5. **The system design stays as a stand-in** for a file that cannot be read (a broken build: a fault and a debug
   assertion).
6. **Licences ship with the fonts**: `Fonts/Licenses/<stem>.txt`, each package's SIL OFL 1.1 text.

## Consequences

- The app grows by about 2.7 MB uncompressed (1.4 MB of fonts and licences in the app, the same again in the widget
  extension, which links TPDesign through TPWidgetsUI and gets its own copy of the bundle). The woff2 files are already
  compressed, so the download grows by about as much; spec §11.1's download budget (≤ 8 MB) is to be measured with the
  next release build.
- **A theme's family must not be one the system catalogs.** Core Text knows PT Serif by name (a ParaType family Apple
  catalogs) and for such a primary font uses its own fallback instead of the cascade list (checked on macOS and the iOS
  simulator: even another family's cyrillic file in the cascade is ignored), so Espresso's Cyrillic drew in Times New
  Roman. PT Serif's OFL Reserved Font Name forbids a renamed copy. **Amended 2026-11-28 (owner):** Espresso moved to
  Source Serif 4 (Adobe, SIL OFL 1.1: Cyrillic, a variable `wght` build on fontsource and Google Fonts, not an iOS system
  family) on every client — web, Android and iOS — so the theme looks the same everywhere. `ThemeFontTests` now asserts
  every theme's Cyrillic, Espresso's included, draws from its own cyrillic file.
- A user-installed font with the same PostScript name as a latin file (a font profile) would take that name on screen;
  the registration logs it.
- Widgets render in the extension; the in-process renders (`WidgetRenderTests`) show the families, the home screen
  itself was not checked when this was written.

## Amendment (2026-11-28): widgets keep the system stand-ins

On the owner's iPhone (iOS 26.6) the home-screen widgets drawn in the bundled families stayed on their grey
placeholder: the timeline was delivered with real data and the extension built its views, but the system renders a
widget in its own process, which cannot resolve a font the extension created from data. The widgets therefore draw in
each family's system stand-in (`WidgetStyle.font`); the app keeps the bundled families. `make check-ios` refuses a
`ThemeFonts` call in TPWidgetsUI. Declaring the files in the extension's `UIAppFonts` could bring the families to the
widgets later, but the Latin and Cyrillic files share a name, so only one could be declared per family.
