# Android settings: a gear in the bottom bar, a hub and section pages

Owner requests for the Play build 1.0.2 (2026-12-02): settings are hard to find (Tasks → ⋯ → the last item of a menu
that scrolls), and the settings screen looks unfinished (one page about five screens tall, the 16 theme tiles alone a
screen and a half, a lone Language group on top, a hint under almost every row).

## Goals

- Settings one tap away from anywhere in the phone layout.
- A settings screen that reads as finished: short pages, clear sections, the current value on each row, the same
  structure as the web's Settings dialog (one section at a time), every theme's tokens.

Non-goals: new settings, changes to what a setting does, the wide (tablet / landscape) layout beyond keeping a way in.
Anti-goals: a setting that stops being a command; losing the open page on the language switch (the activity is
re-created).

## Approaches (owner chose 1)

1. **Hub and section pages** (chosen): a short list of sections, each opening its own page. The web's structure, the
   platform's convention; one more tap to a switch.
2. One page, tidied: the theme grid behind a "Theme ›" row, shorter hints, icons on headers. Still a long page.

## The gear (proposed in the brainstorm; not objected to)

- The bottom bar becomes **Calendar · Tasks · Settings · New task**: four equal cells; New task stays at the right edge
  (muscle memory, and it turns into the trash while a task is carried, unchanged).
- Settings opens over the tab's area **with the bar staying visible**; the bar's pill slides to the gear, as between
  Calendar and Tasks. Tapping Calendar or Tasks closes settings (to the root) and shows that tab; Back steps back a page,
  then closes settings. The gear cell is not a drop zone for a carried task.
- **⋯ → Settings stays**: the wide layout has no bottom bar, and it is its only way in. It moves out of the menu's
  scrolling tail to stay visible (owner sees the order on the emulator).

## The hub (root page)

Title "Settings", no back arrow in the phone layout (the bar is there), a back arrow in the wide layout. One card of
rows, each an icon, the section's name, its value (muted) and a chevron:

| Row | Value shown |
|---|---|
| Appearance | the theme's name, or "Match system" |
| Calendar | — |
| Tasks | — |
| Reminders | "Off" while notifications are not allowed, else nothing |
| Lock screen and widgets | — |
| Account | the email |
| About | the version |

## The section pages

A top bar with a back arrow and the section's name; the groups of today's screen, regrouped after the web:

- **Appearance**: Theme mode and the theme grid; App icon; App language (moved from its own group); Photos in the task
  list (the web keeps "Sidebar covers" in Appearance).
- **Calendar**: Week starts on, Time format, Default duration, Highlight weekends, Hide night hours with From / To,
  Day progress.
- **Tasks**: Title case, Completion sound, Celebrations (the web's Tasks section); a "Show in the lists" group: Hide
  completed tasks, Hide completed subtasks, Hide notes.
- **Reminders**: the permission rows; Default reminders.
- **Lock screen and widgets**: unchanged rows.
- **Account**: unchanged (email, Sign out, Sign out everywhere, Delete account).
- **About**: Version, Privacy policy, Terms of service, Error journal.

Rows keep today's controls (switch, segmented, chip menu). Hints are shortened where the label already says it; a
page's first group has no title (the page's title names it); a later group is titled only when its rows share a
heading of their own (Tasks' "Show in the lists", Reminders' "Default reminders").

## State and navigation

- The open page is part of `ShellNavigation` and its `Saver`, so the language switch returns to Appearance.
- The hub and pages live in `:feature:account` (`Settings*.kt`); the bar and the overlay's placement in `:app`'s shell.
- The new strings in `values` and `values-ru`; the new icons are Feather glyphs added to `DopeIcons`.

## Left to the builder

The page transition (a short slide, `Dope.motion`, none when motion is off), row icons' exact glyphs, the order of the
⋯ menu's last items.

## Tests (after the owner approves the look)

`SettingsScreenTest` / `SettingsLayoutTest` follow the pages (each setting still reachable and still running its
command); a navigation test for the gear, Back through pages, a tab tap closing settings and the `Saver` keeping the
page; the device smoke suite's settings scenarios updated, `make android-smoke` before the build goes to a phone.
