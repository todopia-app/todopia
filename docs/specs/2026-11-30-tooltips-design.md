# Tooltips — design

- **Status:** done on `polish/tooltips` (2026-11-30; design and the stand owner-approved). As built: `data-tip-key`
  carries the raw registry shortcut and the chunk formats it with a formatter `app` passes at install (the shell had
  no room for the helpers); a disclosure's `aria-expanded` alone keeps its tooltip (only `aria-haspopup` hides it); the Theme and Calendars
  windows (lazy) mark their button `aria-haspopup="dialog"` + `aria-expanded` while they show; any key hides a tooltip;
  the view switch shows its keys as `D W M`. The "builder's calls" below predate these.
- **Builds on:** the top bar controls polish (2026-11-30, `polish/topbar-controls`): the gear opens Settings, ⌘K is its
  own key button, Calendars sits in the view switch's pill, the sidebar toggle at the right edge, `withKey` tooltips
  such as "Settings (G S)".

## Why

Icon-only buttons explain themselves only through the browser's `title` tooltip: it shows after about a second, in the
operating system's look, foreign next to a themed UI. A planner that teaches its keys should say what a button does at
once and show its key, in the app's own look.

## Goals

- One tooltip of our own on every icon-only button of the top bar and the calendar toolbar (and every `IconButton`
  in the app, since they share the component), and on the toolbar's text buttons that carry a hint (the month "Go to
  date", the view switch, the header toggle), so two kinds of tooltip never sit side by side.
- Fast: about 400 ms on hover; at once when the pointer moves on to another button within 500 ms of the last tooltip;
  on keyboard focus.
- The label and, when the command has one, its key as a chip, as the palette draws keys (`formatShortcut`, the key
  from `commands.keyFor(id)`): `Settings  G S`.

## Non-goals

- Truncation titles that show a clipped text in full (a trash row's name, the motto's line) stay native: they are not
  hints.
- The selection bar's disabled-reason titles, the editor's priority flag, the tag field's add button, the sidebar
  resizer's hint and `Segmented` options are not part of this change (a follow-up if the owner wants them): a disabled
  button gets no pointer events in Chromium, so those need their own handling.
- No tooltip on touch (`pointer: coarse`), none on rich content (no links or buttons inside a tooltip).

## Anti-goals

- A tooltip that lingers over a menu or window its button just opened, or one left behind after `Esc`.
- Any growth of the app shell beyond a few dozen bytes (184 of 185 KB gz, ADR 0053).

## Look (owner: "as a menu")

The menu's surface: `--popover` / `--popover-foreground`, a 1 px `--border`, `--radius-menu`, a lighter shadow than a
menu's (`--shadow-md`), the interface text size (`--text-15`), padding `--space-1` / `--space-2`. The key chip as the
palette's `kbd.hint`. A short fade in (none with `prefers-reduced-motion`). Below the button, centred, 6 px away;
flipped above and shifted inside the viewport when there is no room (Floating UI, `anchorFloating(…, "bottom")`).

## Behaviour

- Shown: the pointer (a mouse or pen, not touch) rests 400 ms on an element with `data-tip`; at once if a tooltip was
  shown in the last 500 ms; on focus while the input mode is keyboard (`data-input="keyboard"`), never after a click.
- Hidden: the pointer leaves, a press on the element, `Esc` (not swallowed: whatever else `Esc` closes still closes),
  blur, scroll, the window losing focus, the element leaving the page. Not shown while the element has
  `aria-expanded="true"` (its menu or window is open). After a press it is not shown again until the pointer leaves.
- Accessibility: `aria-label` stays the accessible name; the tooltip repeats it visually and is `aria-hidden`.

## Approaches

1. **Delegation from a lazy chunk (chosen, the builder's call).** Elements opt in with `data-tip="Settings"` and
   `data-tip-key="G S"` (the key formatted by the caller: `ui` sits below `widgets` and `commands`). One module
   `ui/tooltip.ts`, its own lazy chunk preloaded at idle like Floating UI, installs document listeners
   (`pointerover`, `pointerout`, `pointerdown`, `focusin`, `focusout`, `keydown`, `scroll`) and owns one tooltip
   element. The shell only calls its loader. Until the chunk lands (the first idle moment) no tooltip shows; the
   accessible name is there from the start.
2. **A `Tooltip` component around each button.** Clear in the markup, but every button carries its own state and
   listeners, the component sits in the shell's bundle, and the buttons outside `IconButton` need wrapping one by one.
3. **A Svelte attachment (`{@attach tooltip(...)}`).** Per-element like 2 with less markup, but the attachment's code
   and one listener set per button land in the shell.

## The builder's calls

- `IconButton` gets an optional `shortcut` (a formatted key); its `label` goes to `aria-label` and `data-tip`, `title`
  goes away. Callers pass `withKey`'s key (Shell's helper becomes a key formatter) where a command has one.
- The chunk's budget: a new `.size-limit.json` entry "tooltip", under 1.5 KB gz; the shell budget unchanged.
- Tests: a browser test of the module (hover delay, the warm switch, focus by keyboard only, `Esc`, a press,
  `aria-expanded`, touch ignored) and an e2e check that a top bar button shows its tooltip with its key.
