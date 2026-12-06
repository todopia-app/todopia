# ADR 0033 — Themes: one lazy sheet per theme, a synced choice, a boot mirror

- **Status:** Accepted (owner, 2026-11-21: the themes design approved, the foundation step approved on two ports).
  Fills the seam of [M2a §3.2](../specs/2026-11-13-m2a-design-system-design.md) ("the later manual switch") and
  lifts its non-goal "no manual theme switch yet".
- **Context:** [themes design](../specs/2026-11-21-themes-design.md), [plan](../plans/2026-11-21-themes-foundation.md).

## Context

M2a left `data-theme` on `<html>` as the seam of a manual switch: light on `:root`, dark by the OS unless
`data-theme="light"`, or by `data-theme="dark"`. The owner wants full themes (colours, font, radii, shadows, motion;
sizes and layout fixed), one look each, light or dark, with Default as the one pair, picked as one theme always
(Single theme) or one for light mode and one for dark (Match system). Fourteen themes are planned, added one at a time.
The shell had 40 B of headroom (ADR 0032 raised it to 174 KB for this feature), the CSP is `default-src 'self'`, and the
UI never waits on the network.

## Decision

1. **One CSS sheet per theme, loaded as a lazy chunk.** Default Light and Default Dark stay in `ui/tokens.css`. Every
   other theme is `:root[data-theme="<id>"] { … }` with every token of the light block, its `color-scheme` and its
   self-hosted font (`@fontsource`, latin and cyrillic subsets), fetched only when it is used. A theme sets tokens
   only: no component checks a theme's name.
2. **An explicit `data-theme` always wins over the OS.** The dark media block applies only while `<html>` has no
   `data-theme`; the app always sets one, the resolved theme's id (`light` reads `:root`).
3. **The catalog** (`ui/themes/catalog.ts`) is the one list: id, title, scheme, the boot background and the sheet's
   loader. The picker's tile colours live in `ui/themes/tiles.ts`, in the picker's lazy chunk. `tokens.test.ts` runs
   every required token and contrast pair over each catalog theme.
4. **The choice is synced:** `user_settings.theme` (the Single theme; `""` = Match system), `theme_light`,
   `theme_dark` (Match system's picks; `""` = Default), proto 21–23, migration 00026, no protocol bump. The server
   validates the shape only (1–32 of a-z, 0-9, -), so a new theme needs no server change; a client reads an unknown id
   as its slot's Default.
5. **The boot mirror.** The app writes `localStorage["tp.theme"]` (the resolved ids and each named theme's background)
   from the loaded row only. A classic inline script in `app/index.html`, first in `<head>`, sets `data-theme` and the
   page background from it before anything paints; it is allowed by its sha256 in the Caddyfile's `script-src`, and
   `theme-boot.test.ts` fails when the two drift apart. `main.ts` awaits the theme's sheet before `mount` (a failed
   load mounts in Default).
6. **Applying:** the theme on screen is a try-on, else the row's choice, else (row not loaded) the mirror's, resolved
   for the OS's scheme, which Match system follows live. `applyTheme` loads the sheet before setting the attribute;
   a call overtaken by a newer one does nothing.
7. **Choosing** is a command (invariant 2): `settings.theme`, `settings.themeMatchSystem`, `settings.themeLight` /
   `settings.themeDark` (a pick on a Single theme also switches to Match system), all `undo: false` (ADR 0011), and
   `theme.pick` ("Choose theme…"). The top bar's Theme button opens the theme window (a lazy chunk; `Overlay`
   `"themes"`); Settings → Appearance holds the same picker.

## Consequences

- Adding a theme is its sheet, its font, a catalog entry, its tile and its tests: about 60 B gz in the shell, nothing on
  the server. Each lands only after the owner's approve on two ports.
- The app has one inline script; changing it means changing its CSP hash (the test prints the new one).
- A theme removed from the catalog falls back to Default on every device, and the mirror never names an unknown id.
- The landing page keeps following the OS.
