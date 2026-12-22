# Themes — the planner in a look of the user's choosing

Owner-approved 2026-11-21 (brainstorm in chat). A project: the full design. Plan of the first step:
[docs/plans/2026-11-21-themes-foundation.md](../plans/2026-11-21-themes-foundation.md).

## Intent

The owner wants users to make the planner their own: "pink ones for girls, mint, bookish and so on". A theme
is a full change of the interface's look — colours, the font, the feel — not an accent colour. **Quality over
quantity:** themes are added one at a time, and each is perfected on two ports (old / new) until the owner
approves it, before the next one starts.

The owner picked all 14 candidates from the preview page: **Default Light, Default Dark, Paper, Blossom,
Mint, Lavender, Bullet Journal, Nordic, Midnight, Espresso, Forest, Synthwave, OLED, Terminal.** The page
is kept in [docs/design/themes/preview.html](../design/themes/preview.html): its `THEMES` array holds each
candidate's first-draft values (page, panel, card, text, lines, highlight, radii, shadow, font, five list hues
as surface / ink pairs). They are a starting point, not the final values.

## Goals

- **Scope A (owner):** a theme sets colours (every colour token, the list colours included), the interface
  font, radii, shadows and motion, plus a few texture tokens where a theme needs them. Sizes, spacing and
  layout never change.
- **Model 2 (owner):** each theme is one look, light or dark. Default is the one pair: Default Light and
  Default Dark. Two modes:
  - **Single theme** — one theme, always.
  - **Match system** — one theme for light mode and one for dark mode; the operating system picks which.
- **A theme button in the top bar, next to the gear (owner)**, opens a window with every theme (owner chose
  "A"): hovering or arrowing onto a theme tries it on the whole app at once; a click or `Enter` chooses it;
  `Esc` puts the chosen one back.
- The choice is synced to every device of the user and applied before the first frame on every start.
- Every theme passes the contrast checks `ui/tokens.test.ts` runs for light and dark today.
- Default Light and Default Dark look exactly as today.

## Non-goals

- No theme editor and no user-made colours (`user-themes-planned` stays a later idea).
- No per-device choice: the theme follows the account (Match system already adapts per device).
- No switching by the time of day (Match system follows the OS).
- The landing page and the auth screens' static HTML keep following the system (the signed-in app's
  sign-in screen may show the device's last theme; see Boot).
- No per-theme layout, sizes, icons, sounds, illustrations or logo.
- Default's font stays Geist, latin only (Cyrillic falls back to the system font, as today).

## Anti-goals

- **A flash of another theme on start** — the worst case being a white frame before a dark theme.
- **A theme that hurts reading:** text under the contrast minimums, or list colours that become hard to tell
  apart. The owner reviews a week by the colours of done tasks: a list's colour must keep its meaning (red
  stays a red) and done tasks keep their colour in every theme.
- **14 half-done themes:** a theme lands only after the owner's approve; nothing ships "for now".
- **A theme by special case:** no component checks a theme's name (`[data-theme="x"] .card` in a component is
  forbidden). Everything a theme changes is a token.
- Choosing or trying on a theme waiting on anything but a local code chunk.

## Constraints

- CSP `default-src 'self'` (deploy/Caddyfile): fonts are self-hosted (`@fontsource` packages); an inline
  script needs a hash in the policy.
- The shell budget is 171 KB gz with about 0.7 KB of headroom (ADR 0031). The button, the boot step, the
  catalog and the commands must fit, or an ADR raises the budget; the owner decides, as before.
- Invariants: every setting is a command (⌘K); a preference change is no undo step (ADR 0011); `proto/` is
  additive; every data change is a mutation.
- `tokens.css` keeps Better Design's vocabulary; `ui/contrast.ts` reads themes from CSS.
- Interface text in English.

## Approaches

1. **One CSS sheet per theme, loaded as a lazy chunk — chosen.** Default Light and Default Dark stay in
   `tokens.css` (the shell). Each other theme is its own small sheet with its token values and its font,
   fetched only when it is used. Fits the existing `data-theme` seam and the CSS-based contrast tests.
2. All themes in `tokens.css` — simplest, but about 7–10 KB gz over the shell budget.
3. Themes as JS objects applied with `style.setProperty` — rewrites the token format and the contrast
   tooling, and fonts still need CSS.

Storage: **synced user settings with a device mirror — chosen** (a preference like the completion sound,
ADR 0011; the mirror exists only for the boot). Device-only `localStorage` was the alternative: no proto
change, but a new device starts on Default and the owner's other preferences all follow the account.

## Design

### Theme ids and the catalog

- Ids: `light`, `dark` (Default Light / Default Dark), then `paper`, `blossom`, `mint`, `lavender`,
  `bullet-journal`, `nordic`, `midnight`, `espresso`, `forest`, `synthwave`, `oled`, `terminal` as each lands.
- A catalog in `ui/themes/` (layer 2): per theme its id, title, scheme (`light | dark`), the few colours its
  picker tile is drawn from, its page background (for the boot, below) and a loader for its sheet (`light`
  and `dark` have none). The catalog is the one list the picker, the commands and the tests read.
- The catalog grows one entry per theme as each theme is approved; the foundation step ships only `light`
  and `dark`.

### A theme's sheet

- `:root[data-theme="<id>"] { … }` with `color-scheme`, every token the light block of `tokens.css`
  defines (colours, `--pop-*` list colours, `--brand`, `--brand-line`, `--ring`, `--selection-ring`,
  `--cover-dim`, `--scrim`, shadows, radii, motion, `--font-sans`; `--font-mono` where it differs), and the
  theme's `@font-face` rules: latin and cyrillic subsets with `unicode-range`, `font-display: swap`.
- `tokens.css`'s dark media block applies only when `<html>` has no `data-theme`, so an explicit
  `data-theme` always wins over the OS (the explicit light pick under a dark OS reads the `:root` values).
- **Shape tokens** (Paper round 2, owner: "rounded-full на закругления из темы", today's date and the progress rings
  as squares): `--radius-control` is the controls' corner (buttons, chips, inputs, rows, menu and palette rows,
  segmented controls, switches and their knobs, today's date mark in the calendar and the date panel, the progress
  rings, drawn as a rounded square with half that corner); Loam's pill in `tokens.css`, a theme may square it.
  `--radius-full` is no longer derived from it and stays round in every theme: a list's dot, the avatar, the now
  line's dot, grip dots. `--cover-mount` (`0` | `1`): the editor's cover strip edge to edge at the top (`0`) or
  mounted inside the editor's padding with `--radius-sm` corners all round, a print on the page (`1`, Paper).
- **Card and checkbox tokens** (Blossom's round): `--radius-check` (a checkbox's corner, round in Blossom), `--card-edge`
  (the calendar cards' and bars' list-colour edge, 3px; 0 in Blossom, whose cards carry the colour by the surface alone)
  and `--card-shadow` (under cards and bars; empty by default). `--tracking-figures` (Midnight's round): the date
  numbers' tracking for a font with wide tabular figures (measured: the gap between digits, advance minus ink,
  kept near Geist's 0.11 em; Midnight's Onest takes −0.06 em, Mint's Manrope −0.04 em).
- **Ring cap** (Christmas's round, made an image in Halloween's): `--ring-cap` (`none` | an image 14 x 5 px) is drawn
  over every progress ring's 12 o'clock, so a theme turns its rings into objects: Christmas's baubles (a gold cap and
  hook), Halloween's pumpkins (a stem and a leaf). `--ring-check` / `--ring-done` mark a closed ring: the check (`1` /
  `none`) or a theme's image instead (Halloween: the pumpkin lights up with a carved face, the owner's pick of five).
- **A theme's voice** (Christmas's round, owner: "so the user is immersed and delighted"): `ThemeInfo.voice` names a
  completion sound of the theme's own (`bells`); while the theme is shown it replaces the chosen sound for completions
  and the day-closed fanfare; Off stays off, and the setting itself is untouched. Christmas's bells are the owner's recording of sleigh bells (two
  clips in `web/src/lib/ui/sounds/`, fetched when the theme is shown); the synthesized attempts were rejected ("not the
  right sound"). Forest first had `birds`, a soft bird's trill cut from the owner's forest recording (synthesized forest
  sounds were rejected: "should be more realistic, like from a forest"); when its moment became fireflies the owner asked
  for a matching sound and picked `hum`, a firefly's warm glow (synthesized), and the recording was removed. **Every theme gets its own pointer, voice and
  completion moment (owner, 2026-11-22, starting with Forest)**: a round offers drafts of each, the owner picks. Paper's
  `drop` is synthesized (an ink drop landing on paper), paired with its blot.
- **Moments** (Christmas's round as Sparks, made general in Paper's): `--moment` names a theme's completion moment
  (`rays`, the Checkbox's own, by default). Any other is drawn by the lazy `ui/moments.ts` chunk (preloaded at idle) in
  a layer over the page, within the same 540 ms, instead of the rays and the spring: `snow` (Christmas, with
  `--spark-flake`), `blot` (Paper: an ink blot in `--brand` spreads from under the box, its drops landing with the drop's
  sound), `sparkle` (Ann: six four-point stars in a light tint of `--brand` twinkle around the box), `petals` (Blossom: a gust carries sakura petals past the box), `leaves` (Mint: four mint leaves spin out and drift), `glow` (Lavender: a calm glow of `--brand` wells up around the box and fades in place), `compass` (Nordic: a compass dial turns around the box and settles north up with a damped swing), `latte` (Espresso: a milk-foam heart is poured under the box and fades), `fill` (Olive: the box fills with golden oil like a little jar, sloshes once and settles), `meteor` (Midnight: a shooting star streaks past above the box), `ghost` (Halloween: a little ghost rises swaying to the theremin), `fireflies` (Forest: fireflies drift up blinking), `glitch` (OLED: cyan and magenta copies of the box jump out and snap back). Every theme but Default Light / Dark now has its own moment. **Every theme gets its own pointer, voice and moment (owner, 2026-11-22).**
- **Cursors** (Christmas's round, owner): `--cursor-arrow` / `--cursor-hand` (the system's `auto` / `pointer` by default) are
  the pointer's arrow and hand, read by every `cursor: default` / `pointer`; a theme may draw them (inline SVG data URIs,
  drawn on a 32 grid and shown at 26 px (owner: "a little smaller"), the click point at the tip). `--cursor-copy` (owner, 2026-12-22) is the arrow with a small plus, shown while a ⌥-drag copies.
  Text, resize, grab and not-allowed stay the system's in every theme. **Small and precise**
  (owner, 2026-11-22: "a dot hits a small checkbox far more easily than big, bulky cursors"): every theme's arrow is a slim
  tailless one (`M5 3v20l5-4.6 9.6-.4z`, the click at its tip) and its hand a small shape about 12–14 px across on the grid
  whose centre clicks (a dot, a snowflake, a small owl…); the theme's character is in the colour and that one detail, not
  the size.
- **Cursor size** (owner, 2026-11-22: "the user picks what suits them"): a synced preference `user_settings.cursor_size`
  (proto `CursorSize` field 24, migration 00027), Small 20 px / Medium 26 px (the default, what the sheets draw) / Big
  32 px, in Settings → Appearance ("Cursor size", for themes with their own pointer) and `⌘K` ("Cursor size: …"). The
  app resizes the shown theme's pointer by an inline override on the root (`ui/cursor-size.ts`), so the sheets keep one
  drawing each; the system's cursors (the defaults) are left alone. Not undoable (ADR 0011).
- **Corners follow fixed insets** (owner, after Blossom): spacing never changes, so a container whose content sits in
  a small fixed inset cannot take an arbitrarily round corner, or the content's ends run into the curve. A list of 2rem
  pill rows in a 4px inset (Menu, TimeField's list, the narrow SelectionBar) takes the derived `--radius-menu` (the
  rows' corner plus 8px, at most `--radius-lg`; no theme sets it); the picker's tile takes its theme's own card corner (half of `--radius-card`), whatever theme is on.
  A round checks this with the corner audit: every rounded element in a rounded painted container keeps, at the
  diagonal, about the inset it has along the edges.
- **Texture tokens:** a token is added when the theme that needs it is built (Bullet Journal's dot grid and
  outlined cards, Synthwave's glow), with a default in `tokens.css` that changes nothing. Their names are
  settled with that theme, not now.
- **List colours:** each theme retunes the whole `--pop-<hue>-{surface,ink,border}` set for its ground (the
  preview drew only five hues). A hue keeps its identity (a red list is red in every theme) and the hues stay
  distinct.
- **Fonts** (the preview's picks; all SIL OFL, self-hosted from `@fontsource` or `@fontsource-variable`
  packages, latin and cyrillic subsets; a theme whose package lacks cyrillic is raised with the owner in
  its round):

  | Theme | Font | Theme | Font |
  |---|---|---|---|
  | Default Light / Dark | Geist (as today) | Midnight | Onest |
  | Paper | Literata | Espresso | Literata |
  | Blossom | Nunito | Forest | Source Sans 3 |
  | Mint | Manrope | Synthwave | Exo 2 |
  | Lavender | Rubik | OLED | Geist |
  | Bullet Journal | Inter, Caveat for headings | Terminal | JetBrains Mono (as `--font-sans` too) |
  | Nordic | IBM Plex Sans | | |

  Bullet Journal's second font is a texture token of its round (`--font-display`, default
  `var(--font-sans)`).
- **Text metrics (my call):** a theme's font keeps the interface sizes (15 px text, the fixed row and lane
  heights) and may measure wider or taller than Geist; no metric overrides by default. Truncation, the cards'
  "fits its line or shows none" rule and the container queries already absorb it. Each round checks the
  real screens for clipped text; a font that clearly runs large or small gets `size-adjust` on its own
  `@font-face` in that theme's sheet, never a size token change.

### Data

- `UserSettings` gains (proto additive, `buf breaking` passes):
  - `string theme = 21` — the Single theme's id; `""` means **Match system**.
  - `string theme_light = 22`, `string theme_dark = 23` — Match system's picks; `""` means Default Light /
    Default Dark.
- All three empty is today's behaviour, so existing rows need nothing. Switching to Single keeps what is on
  screen (the resolved theme becomes `theme`); switching back to Match system keeps the earlier picks.
- Migration `00026`: three `text NOT NULL DEFAULT ''` columns, their mask paths `theme`, `theme_light`,
  `theme_dark`.
- The server validates each value as at most 32 characters of `[a-z0-9-]` and knows no catalog: adding a theme
  needs no server change. The client treats an unknown id as the default of its slot (a removed or
  not-yet-shipped theme falls back, never breaks). No protocol version bump (as settings fields 15–20).
- `model/settings`: `theme`, `themeLight`, `themeDark` in `Preferences`; builders return one mutation with
  the right mask paths; a pure `resolveTheme(prefs, systemDark) → id`.

### Applying

- The app (layer 7) owns it: it loads the resolved theme's sheet, then sets `<html data-theme>` (never the
  attribute before the sheet, so no half-styled frame); in Match system it follows
  `matchMedia("(prefers-color-scheme: dark)")` live.
- **Boot (no flash).** A device mirror in `localStorage` (`tp.theme`) holds the three synced values and the
  page background of the themes they name; the app rewrites it whenever the synced values change. Two steps
  read it:
  1. A tiny inline script in `app/index.html`, before anything paints: resolves the id, sets `data-theme` and the
     page background (as built: `color-scheme` follows from `tokens.css`, render-blocking, per `data-theme`). Allowed by its `sha256` in the Caddyfile's CSP; a check in
     `make check` fails if the script and the hash drift apart.
  2. `main.ts`, before `mount`: if the theme has a sheet, awaits its chunk (a local asset, the same pattern as
     the Temporal polyfill), then mounts.
  Blocked storage or a broken mirror means Default (today's behaviour). The mirror is device state and is not
  cleared on sign-out: the next account's settings overwrite it.

### The theme window

```
                                  [◐] [⚙] [avatar]
                    ┌────────────────────────────────┐
                    │ ( Match system | Single theme ) │
                    │ Light                           │
                    │ [▣ Default] [▣ Paper] [▣ Mint]… │
                    │ Dark                            │
                    │ [▣ Default] [▣ Midnight] …      │
                    └────────────────────────────────┘
```

- **The button:** an icon button in the top bar's end group, left of the gear, with the label "Theme". On a
  narrow screen it is not shown (neither is the gear there); the theme is in Settings → Appearance and `⌘K`.
- **The window:** a popover under the button (`ui/Popover`), its content a lazy chunk. A segmented control
  across the top switches the mode (two equal halves, an edged track and a raised thumb); below it a grid of tiles,
  four a row, in two groups, ☀︎ Light and ☾ Dark, calm themes first and the seasonal ones last. Each tile is a sample
  of the theme in its own tokens: "Aa" in its font and text colour, today's mark (today's date in its highlight and
  control corner) and one card in a list colour with its edge and checkbox, in a tile with the theme's own corner;
  the theme's name below (owner's A/B round, 2026-11-30).
  - Single theme: one tile is marked as chosen (a ring outside the tile and a ✓ badge on its corner).
  - Match system: one tile is marked in each group — the light-mode pick and the dark-mode pick (☀︎ / ☾ badges); the
    group of the system's scheme reads "· on now". Choosing a light theme sets the light pick; choosing a dark one
    sets the dark pick. A pick for the scheme not on screen changes nothing visible, so a note under its group says
    "<Theme> turns on when your system switches to light / dark mode" with "Turn on now", which makes it the
    Single theme; the note goes when the mode or the system's scheme changes.
- **Trying on:** hovering a tile, or moving onto it with the arrow keys, applies that theme to the whole app
  at once without saving it. Leaving the grid shows the chosen theme again. A click, `Enter` or `Space`
  chooses the tile (one command; no undo step) and the window stays open for more comparing. `Esc` or a click
  outside puts the chosen theme back and closes the window.
- Opening the window preloads every theme's sheet so trying on is instant; a theme's font loads the first
  time that theme is tried on (`swap`: the text shows at once and the font replaces it).
- **Settings → Appearance:** a new section, first in the nav, holding the same picker inline (the only place
  on a narrow screen). One component serves both.

### Commands (invariant 2)

- `settings.theme` with a variant per catalog theme: "Theme: Paper" (Single theme).
- `settings.themeMatchSystem`: "Theme: Match system" (keeps the picks).
- `settings.themeLight` / `settings.themeDark` with a variant per theme of that scheme: "Light mode theme:
  Paper", "Dark mode theme: Midnight". Search-only rows (as the settings rows are) so the empty palette stays
  short. Run in Single theme mode, one also switches to Match system (one mutation: the pick and
  `theme = ""`), since a pick that changes nothing on screen would look broken (my call).
- `theme.pick`: "Choose theme…" opens the window on a wide screen, Settings → Appearance on a narrow one.
- All preference results are `undo: false` (ADR 0011).

### Tests

- **Tokens, per catalog theme** (`ui/tokens.test.ts` generalised from light/dark to the catalog): every
  required token is defined; the existing text and non-text pairs pass; `--brand-line` and
  `--selection-ring` pass 3:1 on every `--pop-<hue>-surface`; each `--pop-<hue>-ink` passes on its surface;
  the catalog and the sheets agree (every id has a sheet with its selector, the scheme matches
  `color-scheme`, the boot background equals the sheet's `--background`).
- **Unit:** `resolveTheme`, the mirror's parse (garbage in, Default out), the settings builders.
- **Server:** validation unit tests; a sync integration test for the three fields.
- **Browser:** the picker — trying on changes `data-theme`, `Esc` restores, `Enter` saves and the window
  stays open, Match system's two marks.
- **e2e:** choose a theme → reload → `data-theme` is set before the app mounts; Match system follows an
  emulated colour scheme; the CSP hash check.
- **Budgets:** the shell after the foundation step (an ADR if it passes 171 KB); each theme sheet at most
  3 KB gz without its font, a `size-limit` entry.

### Delivery: one theme at a time

1. **Foundation:** the data, applying and boot, the button and the window, Settings → Appearance, the
   commands, with only Default Light and Default Dark in the catalog. The visible change: a manual choice of
   light, dark or Match system. Owner A/B on two ports → approve → lands. An ADR records the theme mechanism
   (it extends the foundation spec's M2a §3.2 seam).
2. **Each theme after that:** its sheet, font, catalog entry and tests; starting from the preview's draft
   values, tuned on the real screens (the calendar with cards, bars and covers, the sidebar, the task editor,
   the palette, settings, the trash, toasts) until the owner approves. One theme per round.
   Proposed order (the owner may reorder): Paper, Midnight, Blossom, Mint, Lavender, Nordic, Espresso,
   Forest, OLED, Terminal, then the two that need texture tokens, Bullet Journal and Synthwave.
   Done: **Paper** (2026-11-21, approved after three rounds; round 2 added the shape tokens above); **Midnight**
   (2026-11-21; its round added `--tracking-figures`, the date numbers' tracking for a font with wide tabular figures);
   **Blossom** (2026-11-21, approved in one round; Paper's highlight became black ink on 2026-11-22 (owner); renamed **Sakura** by the owner on 2026-11-22 with its sakura pointer, petals and koto, the title only: its id stays `blossom`; its round added `--radius-check`, `--card-edge` and `--card-shadow`);
   **Mint** (2026-11-21; its round derived `--radius-menu`, the corner rule above, after Blossom's menus); **Lavender** (2026-11-21; the owner picked Paper's Literata over Rubik);
   **Olive** (2026-11-21, the owner's own request beyond the 14: a sage dark theme from the owner's reference colour); **Ann** (2026-11-21, the owner's own pink in Olive's spirit; its today pill is white on `#F55DE0` below AA by the owner's choice); **Nordic** (2026-11-21, approved in one round); **Christmas** (2026-11-21, the owner's own: its round added the ring ornament, a theme's voice and the cursor tokens);
   **Halloween** (2026-11-21, the owner's own: its round made the ring's cap an image and added the closed ring's mark); **Espresso** (2026-11-21, Paper's night twin, approved in one round); **Forest** (2026-11-22, a pine-black night with a fern highlight; the first theme with its own pointer and voice by the owner's new rule: a wooden arrow and a bear's paw outlined in light wood, a bird's trill); **OLED** (2026-11-22, pure black with a white highlight, approved in one round with its neon pointer, an RGB glitch and a digital chime). A round checks
   every control's shape too (buttons, chips, inputs, menu rows, switches, today's date, the progress rings, the
   cover), and anything drawn over a photo, not only the colours.

## Left to the builder

- The button's icon and the tile drawing's details (shown to the owner in the A/B round).
- The grid's keyboard details beyond arrows, `Enter` / `Space`, `Esc` and Tab to the mode control.
- The mirror's exact format; how a sheet chunk is imported (a CSS import or a tiny module that imports it).
- Where in `make check` the CSP hash check runs.
