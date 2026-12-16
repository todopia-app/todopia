# App icons per theme — design

Date: 2026-11-29. Owner's request (chat): "my own icons for each theme on web, Android and iOS; Plastic by default, and in
the settings one can choose the realistic one or the default (no theme, green) icon. The icons must look perfect in every
case." The art is the owner's: `icons-plastic/<theme>-plastic.png` and `icons-real/<theme>-real.png`, 14 each. The owner
chose (chat, 2026-11-29): **the icon follows the chosen theme; under Match system it is the light pick's icon** (it does
not flip twice a day, and iOS asks the user only when they change the theme or the style themselves) and **the style is a
synced setting**, like Cursor size. Then the owner left with "choose the best options without me": decisions not taken by
the owner are marked **[agent]**.

## 1. Why and what

Every theme already has its own look, pointer, voice and completion moment; the app's icon on the home screen, in the
launcher and in the browser tab is the one place that still wears Default. The icon is the theme's face outside the app.

- **Styles:** Plastic (the default), Realistic, Standard (the green brand mark, the same for every theme).
- **Which icon:** Standard → the brand mark. Plastic / Realistic → the icon of the *chosen* theme: the Single theme, or,
  under Match system, the light-mode pick (`theme_light`, `""` = Default Light).
  Amended (owner 2026-11-30): the web's browser tab is the exception — under Match system its favicon is the theme on
  screen (the dark pick on a dark OS), since a tab's icon can follow the scheme; the home-screen icons keep the light pick.
- **Where:** the browser tab's favicon and the "Add to Home Screen" icon (web); the launcher icon (Android, a device
  choice that is Standard until the user picks a style there, §5); the home-screen icon (iOS).

Goals: every icon crisp and full in every mask (iOS squircle, Android circle / squircle / rounded square, a 16 px tab); one
setting on every device; a new theme gets its icon by dropping two masters in and running one script.

Non-goals: dark / tinted iOS 18 variants of each icon (the art has one appearance) **[agent]**; changing an installed
PWA's icon (an installed icon is fixed by the browser at install time; amended 2026-12-16, ADR 0079: the web app now has a
manifest per app icon, and the page links the one of the icon it wears, so Chrome offers the installed app that icon); the landing's favicon
(the landing is the brand: Standard); the push notification's icon and the top bar's logo (the service worker reads no
settings; the logo is the brand) **[agent]**.

Anti-goals: an iOS alert the user did not cause by their own change; a launcher icon that vanishes while the user is in
the app; an icon that is blurry, cropped through the eyes or framed by a stray border.

## 2. The art and the masters

The owner's PNGs are ~1370 × 1481 with a transparent ground: a rounded page with three rings above it. `default` serves
Default Light and Default Dark, `sakura` the theme `blossom`, `neon-and-oled` both OLED and Neon (named `neon` here).

The masters live in `docs/design/brand/app-icons/{plastic,real}/<icon>.webp` **[agent]**: each trimmed to its opaque
bounds and scaled to 1200 px high (the largest output, iOS's 1024 px, needs the page ~1050 px wide), WebP quality 95, so
the repository carries ~5 MB, not 70 MB. `scripts/app-icons/generate.py` (Python 3 + Pillow, run by hand when a master
changes, its outputs committed, like the brand assets) makes every platform's files from them; the Standard icon is made
from the brand master `docs/design/brand/logo.webp`.

**Framing (the owner's 2026-11-28 rule for the Android icon, now every phone icon) [agent]:** the page is 74 of 108 units
wide, centred; the background is the page's own edge colour (the median of two bands inside its left and right edges),
so the page fills the launcher's mask, its rounded corners and the rings' tops run past it, and no frame shows. iOS gets the
same picture cropped to the visible 72 of 108 (iOS draws its own squircle). A favicon is the whole object (rings included)
on a transparent square.

## 3. Which icon: one pure function and a shared corpus

`appIconName(style, theme, themeLight)`:

```
style == STANDARD                 → "standard"
t = theme != "" ? theme : (themeLight != "" ? themeLight : "light")
icon = {light, dark → default; blossom → sakura; oled, neon → neon; <catalog id> → itself; unknown → default}
→ "<plastic|real>-<icon>"
```

`theme_dark` never matters. The 29 names are `standard` and `{plastic,real}-{default, paper, sakura, mint, lavender, nordic,
ann, espresso, christmas, halloween, olive, forest, neon, midnight}`. The cases live in
`proto/testdata/app-icons/cases.json`; the web, Android and iOS each test their port against it (test for test, as the
recurrence corpus).

## 4. The setting

`enum AppIcon {APP_ICON_UNSPECIFIED = 0; APP_ICON_PLASTIC = 1; APP_ICON_REALISTIC = 2; APP_ICON_STANDARD = 3}` and
`UserSettings.app_icon = 27` (UNSPECIFIED reads as PLASTIC; the server refuses 0 in an update: `app_icon must be 1-3`).
Migration 00034: `user_settings.app_icon smallint NOT NULL DEFAULT 1 CHECK (BETWEEN 1 AND 3)`. No protocol bump: an older
client ignores the field and never writes it (its masks do not name it).

The web and iOS: `settings.appIcon {style}` — "App icon: Plastic / Realistic / Standard", one masked UPDATE, not undoable (a
preference, ADR 0011), in `⌘K`; Settings → Appearance gets an "App icon" row of three tiles that show the chosen theme's
icon in each style **[agent]**. Android shows the same row over its device choice instead (§5).

## 5. Per platform

**Web.** `web/public/app-icons/<name>-64.png` (the favicon, transparent) and `<name>-180.png` (the touch icon, opaque, the
iOS framing). `ui/theme-icon.ts` (a lazy chunk; not `app-icon`, a name the shell budget's `app-*.js` glob would count) sets the `rel=icon` and `rel=apple-touch-icon` links of the app's document whenever the
setting or the theme choice changes (Shell, as cursor size); Safari reads the touch icon when the user adds the page, so
the current one is what lands. `index.html` keeps the static Plastic Default links for the first paint.

**Android.** Android has no API that changes an app's icon. The one mechanism is a set of `activity-alias` launcher
entries, enabled one at a time, and what a launcher does with a home-screen icon whose alias goes away is not specified:
some keep it, some move it, many remove it (the owner's HyperOS phone removes it, 2026-11-29). The design therefore
relies only on what Android guarantees and assumes the home-screen icon may vanish on any launcher (owner, 2026-11-29:
"one reliable, extensible solution that works on every Android; the most convenient and predictable experience"):

- **A device choice, Standard by default.** The launcher icon's style lives on the device (`SharedPreferences`, not
  synced; the synced `app_icon` serves the web and iOS, and Android neither shows nor applies it), so a fresh install
  shows the brand mark and the icon on a phone changes only by an action on that phone. Plastic / Realistic follow the
  chosen theme exactly as elsewhere (`appIconName`, §3).
- **The files.** `mipmap-<density>/ic_launcher_<name>_foreground.webp` per name and density, `mipmap-anydpi/
  ic_launcher_<name>.xml` (an adaptive icon: the edge colour as `@color/ic_launcher_<name>_background`, the foreground,
  the shared monochrome layer — every icon has the same silhouette, so Android 13+'s themed icons work for each).
  Twenty-nine `activity-alias` entries target `MainActivity`; each carries the launcher intent filter and its icon;
  `standard` is enabled in the manifest, the rest disabled; `MainActivity` itself has no launcher filter.
- **Changing the style asks first.** A tile in Settings → Appearance that would change the launcher entry opens one
  question, the same on every launcher: "Change the app icon? Some launchers remove Todopia from the home screen when its
  icon changes — now and whenever the theme changes it. If it disappears, add it back from All apps." Cancel changes
  nothing; a choice that keeps the same launcher entry asks nothing. What a launcher does is its own: the stock Pixel
  launcher (Android 17, checked 2026-11-29) keeps the home-screen icon and moves it to the new entry; HyperOS removes it.
- **No pinned shortcut [owner, 2026-11-29].** A pinned home-screen shortcut (`requestPinShortcut`, updated in place by
  `updateShortcuts`) was built and checked live: on the Pixel launcher, which keeps the app icon, it became a second
  Todopia icon on another page, badged with the app's Standard icon in its corner. An app cannot tell which kind of
  launcher it runs on, so the shortcut was removed and the question's last sentence is the one remedy.
- **Applying.** When the wanted alias differs from the enabled one, enable it and disable the others with
  `DONT_KILL_APP` — only when the app goes to the background (`ProcessLifecycleOwner` `ON_STOP`), since some launchers
  drop and redraw the icon or close the task on a component change. A failure is reported (`app.icon`), never swallowed,
  and tried again at the next `ON_STOP`. Anything that names `MainActivity` (the capture shortcuts, intents, widgets'
  pending intents) keeps working: the activity is unchanged.

**iOS.** The primary `AppIcon` becomes `plastic-default` (what a new user sees before the first launch); the other 28 are
alternate app-icon sets in the same catalog (`AppIcon-<name>`: the Home Screen's sizes only, opaque PNG, §6), and
`AppIconPreviews/AppIconPreview-<name>` image sets (56 pt, JPEG) feed the Settings tiles;
included by the build setting `ASSETCATALOG_COMPILER_INCLUDE_ALL_APPICON_ASSETS` (or listed in
`ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES`). Applying: when the app is active and the wanted name differs from
`UIApplication.alternateIconName` (nil = primary), call `setAlternateIconName`; iOS shows its own "You have changed the
icon" alert, so it runs only on a change (the user's own, here or on another device). A failure is reported, never
swallowed, and tried again on the next activation.

## 6. Budgets

Web: measured +0.54 KB gz in the shell (the descriptor, the preference, the command) and +0.3 KB in the settings chunk
(the tiles); ADR 0049 raises the budgets to 183 KB and 12.5 KB after moving the applier into a lazy chunk. Android (≤ 6 MB): the release APK with every density grew from ≈ 2.97 MB to 4.04 MB; with density splits a phone
downloads +0.29 MB (xxhdpi) to +0.41 MB (xxxhdpi). iOS (≤ 8 MB thinned until ADR 0050, now ≤ 10.5 MB): the alternate sets hold only the Home Screen's
sizes (60 pt @2x / @3x, 76 pt @2x, 83.5 pt @2x; a 1024 px alternate stays in every device's thinned catalog, +35 MB) and
the Settings previews are JPEG; the thinned `Assets.car` on an @3x iPhone grew from 0.62 MB to 2.75 MB. The app was
estimated at ~7.6 MB before (a zip of a device build), so it is now ~9.7 MB; the owner raised the budget to 10.5 MB (ADR 0050) rather than lower the
Realistic icons' quality.

## 7. Tests

- The corpus: web (vitest), Android (JVM), iOS (`swift test`).
- Server: `planner/settings` bounds, the codec's mask and round trip, the engine's update integration test.
- Web: the command (title, offers, one masked UPDATE, not undoable), `ui/theme-icon` sets both links, the Appearance row
  (browser test).
- Android: the alias chooser (wanted alias, nothing to do when it is already enabled), the device choice (Standard by
  default, kept across restarts), when a tile asks (the launcher entry changes or not), a Robolectric check that the manifest declares one
  alias per name with only `standard` enabled. Live: the device smoke suite, then a style change and a theme change on
  the emulator's stock launcher and on the owner's phone (two launchers that differ).
- iOS: the icon chooser and a check that the asset catalog holds an icon set for every name.

## 8. Left to the builder

The tile design inside Appearance (sizes, the selected mark), as long as it uses the theme's tokens; the exact module /
file split in each client, following its layering table.
