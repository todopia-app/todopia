# M2a — Design System (Loam) Design

- **Status:** implemented (M2a done). As-built deviations: [plan](../plans/2026-11-13-m2a-design-system.md#as-built-deviations).
- **Parent:** [foundation design](2026-11-11-foundation-design.md) §7 (web client), §12.1
  (budgets), §13 (M2). M2 is split into **M2a design system** (this) → M2b lists & sidebar → M2c
  task details. Builds on the M1c `ui` layer ([M1c spec](2026-11-13-m1c-commands-ui-design.md) §4.1).
- **Source of the look:** [Loam](https://better-design.com/design-systems/loam) from Better
  Design, unchanged, chosen by the owner. Reference export in
  [`docs/design/loam/`](../design/loam/README.md) (`tokens.css`, `tokens.dtcg.json`,
  `components.css`).

---

## 1. Intent

todopia gets its real look before M2b and M2c build the sidebar and the task editor, so new
screens are built once on the final design instead of being repainted later. The owner picked a
ready design system from Better Design: **Loam** — warm cream ground, crisp white cards, flat
near-black pill controls, one cool blue focus ring, Geist type, Feather icons, with real light
and dark themes. The brand accent stays Loam's near-black; the "dopamine" of the product comes
from the pastel colours (lists in M2b, calendar cards in M3) and from a rewarding moment when a
task is completed.

**Goals**

- `web/src/lib/ui/tokens.css` becomes Loam's token sheet; every component uses Loam's token
  names (approach A, §2).
- Light and dark themes from Loam, switched by the system setting, with a seam for a manual
  switch later.
- Every `ui` primitive restyled to Loam's material; behaviour and accessibility unchanged.
- Geist self-hosted; Feather icons as inline SVG.
- A short completion animation on a task checkbox (the "dopamine" moment).
- All M1c screens (auth, shell, Inbox, account menu, settings, dialogs, menus, toasts) pick up
  the look with no new screens.

**Non-goals**

- No new screens, features or commands. No sidebar nesting, no editor (M2b/M2c).
- No manual theme switch yet (needs `user_settings`, a later milestone): only the seam (§3.2). *(Lifted by
  [ADR 0033](../adr/0033-themes.md): themes, 2026-11-21.)*
- No React/shadcn kit, no `ds-*` classes loaded in the app.

**Anti-goals** (a failure even if it works)

- Text that fails WCAG AA contrast in either theme.
- Any request to a third-party host at start-up (fonts, icons) — the CSP is `default-src 'self'`
  and the UI never waits on the network.
- A looser, slower-feeling app: Loam is "generous"; todopia stays compact (§3.4).
- Behaviour regressions in focus handling, keyboard paths or e2e flows.

## 2. Approaches (decided)

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | Adopt Loam's token names as the only vocabulary; rewrite `tokens.css` as Loam's sheet and every component on it | One vocabulary, the same as Better Design, so a future kit or theme drops in; costs a rename now, cheap while there are ~25 components and every one is restyled anyway. Breaks the M1c rule "token names are a contract: add, do not rename" — replaced by §3.1. |
| B | Keep our names (`--bg`, `--fg`, …) as aliases over Loam | No rename, but two vocabularies forever; every new Loam token duplicated. |
| C | Load Loam's `ds-*` component CSS globally | Pixel-exact preview look, but global CSS over Svelte-scoped styles, two styling systems, bigger bundle. |

The owner chose **A** ("all through CSS tokens").

## 3. Design

### 3.1 Tokens

- `tokens.css` = Loam's sheet from `docs/design/loam/tokens.css`, **without** its Google Fonts
  `@import` (fonts are self-hosted, §3.3), with Loam's `.dark { … }` values moved under the
  theme selector of §3.2. Values are copied verbatim.
- **Kept from Loam:** colours (`--background`, `--foreground`, `--card`, `--popover`,
  `--primary`, `--secondary`, `--muted`, `--accent`, `--destructive`, each with `-foreground`;
  `--border`, `--input`, `--ring`, `--sidebar-*`), the pastel palette `--pop-<hue>-{surface,ink,border}`
  (`pink blue green amber orange purple red neutral`), shadows `--shadow-*`, radii
  (`--radius*`), motion (`--transition-duration-*`, `--ease-*`), `--font-sans`, `--font-mono`.
- **Ours (Loam declares none):** spacing `--space-1..6`, type sizes `--text-13/14/16/18`, layers
  `--z-dialog/menu/toast`, `--scrim`. They keep their current names and values.
- **Rename map** for existing uses — note that Loam's `--muted` and `--accent` are **surfaces**,
  not text or action colours:

  | M1c token | Loam token |
  |---|---|
  | `--bg` | `--background` |
  | `--bg-raised` (menus, toasts, dialog chrome) | `--popover` (menus, toasts), `--card` (dialog) |
  | `--fg` | `--foreground` (on cards/popovers: `--card-foreground` / `--popover-foreground`) |
  | `--muted` (secondary **text**) | `--muted-foreground` |
  | `--border` | `--border` |
  | `--accent` (action, focus, selection) | `--primary` (fills), `--ring` (focus ring) |
  | `--accent-fg` | `--primary-foreground` |
  | `--danger` | `--destructive` (text on it: `--destructive-foreground`) |
  | `--hover` | `--accent` (hover and keyboard-active surface) |
  | `--shadow-pop` | `--shadow-lg` (menus, toasts), `--shadow-xl` (dialog) |
  | `--radius-sm/md/lg` | Loam's `--radius-sm/md/lg`, plus `--radius-control`, `--radius-card`, `--radius-panel`, `--radius-full` where Loam uses them |
  | `--font` | `--font-sans` |

- `app/app.css` imports Tailwind v4, whose theme layer defines variables with the same names
  (`--font-sans`, `--shadow-lg`, `--radius-lg`, …). `tokens.css` stays **unlayered** and is
  imported after Tailwind, so Loam's values win; this is intended (Loam uses the shadcn/Tailwind
  vocabulary). Note it in `ui/AGENTS.md`.
- After the change no old name remains (`grep` for `--bg`, `--fg`, `--accent-fg`, `--danger`,
  `--hover`, `--shadow-pop`, `--bg-raised`, `var(--font)` and `var(--muted)` used as a text
  colour → none). `ui/AGENTS.md` states the new rule: **token names follow Better Design's
  vocabulary; replacing the design system means replacing the sheet**.
- The landing page (`src/landing/landing.css`, script-free, own small copy of tokens) switches
  to the same Loam values (light and dark) so the site and the app match.

### 3.2 Themes

- Light on `:root`. Dark applies when `@media (prefers-color-scheme: dark)` matches **and**
  `<html>` has no `data-theme="light"`, or when `<html data-theme="dark">` is set. Nothing sets
  `data-theme` in M2a; it is the seam for the later manual switch (a command bound to
  `user_settings.theme`). *(Since [ADR 0033](../adr/0033-themes.md): the app always sets `data-theme` to the
  resolved theme, the dark media block applies only without one, and each further theme is a lazy sheet.)*
- `color-scheme` follows the active theme (native controls, scrollbars).

### 3.3 Typography and icons

- **Geist** variable font self-hosted from the npm package `@fontsource-variable/geist` (latin
  subset only), imported in `app/app.css`; `font-display: swap`; `--font-sans` starts with
  `"Geist Variable"` then Loam's fallback stack. The script-free landing uses the same font
  file through its own `@font-face`, or the system stack if that would add a script — builder's
  call, documented in `src/landing`.
- **Feather** icons (MIT) as inline SVG through one `ui/Icon.svelte` (`name`, `size` default 16,
  `stroke="currentColor"`, `aria-hidden="true"` unless given a `label`), with only the icons the
  current screens use (check, trash, plus, more-horizontal, chevron-down, chevron-right, x,
  settings, log-out, user, link, mail, alert-circle, rotate-ccw). Paths copied from the
  `feather-icons` package source; no runtime icon library.
- Existing text glyphs used as icons (×, ⋯, arrows) are replaced by `Icon`.

### 3.4 Density

Loam's look, todopia's density: control heights 32 px (pointer) and 44 px (coarse pointer),
task rows 32 px, base text 14 px, existing `--space-*` scale. Loam's `--layout-*` tokens are
copied but not used for app layout in M2a.

### 3.5 Components (restyled; behaviour unchanged)

- **Button:** Loam's flat near-black pill primary (`--primary` / `--primary-foreground`,
  `--radius-full` or Loam's control radius as its `components.css` shows), secondary, ghost,
  danger variants from Loam tokens; visible focus ring `--ring`.
- **IconButton:** ghost, round, `Icon` inside, hover `--accent`.
- **TextInput / Field:** Loam inputs (`--input` background, `--border`, focus ring `--ring`),
  labels `--foreground` 13 px, hints `--muted-foreground`; 16 px text on coarse pointers stays.
- **Checkbox:** Loam look; the **completion moment** (§3.6).
- **Menu / Dialog / ToastHost:** `--popover`/`--card` surfaces, `--shadow-lg`/`--shadow-xl`,
  Loam radii; error toasts use `--destructive`.
- **Avatar:** Loam neutral pop palette.
- **Widgets and features** (`CommandMenu`, `TaskRow`, `NewTaskInput`, `CodeStep`, sidebar,
  account, auth, app shell): token renames, `Icon` instead of glyphs, Loam surfaces (cream page,
  white cards/panels for the sidebar and dialogs), no layout changes beyond what the material
  needs.

### 3.6 Completion moment

> **Amended 2026-11-18:** replaced by "Sparks" (spring, check draw, rays, drawn strike, 540 ms) and the
> completion sound: see [completion moment v2](2026-11-18-completion-moment-design.md) §1.

When a task's checkbox goes from open to done: the box fills with `--primary` and the check
draws in (stroke animation), with a brief scale pulse (≈ 1 → 1.12 → 1, ≈ 300 ms total,
`--ease-out`), and the title fades to `--muted-foreground` with a strike-through. Pure CSS on
the state change; no layout shift; never delays the store update or the row moving to
"Completed". Under `prefers-reduced-motion: reduce` there is no animation, only the end state.

### 3.7 Accessibility

Every text/background pair used by the components meets WCAG AA (4.5:1 for text, 3:1 for
large text, focus ring and non-text indicators) in **both** themes, including
`--muted-foreground` on `--background`, `--card` and `--popover`. A pair that fails is fixed by
choosing another Loam token, not by inventing a colour; if no Loam token passes, the spec owner
is told before shipping.

## 4. Testing and budgets

- Existing unit and e2e suites stay green (selectors by role and name, not by colour or class).
- **New unit test** (Vitest, pure): a contrast checker over the token pairs of §3.7, parsing
  `tokens.css` (oklch → sRGB → WCAG contrast) for light and dark, failing below the thresholds.
  Pairs are listed explicitly in the test (foreground token × background token × threshold);
  translucent values (`oklch(… / a)`) are composited over their background first.
- **New e2e check:** the app renders in `colorScheme: "dark"` (Playwright `emulateMedia`) with
  the dark `--background` applied, and the Geist font loads from our origin (no request to
  another host during start-up).
- **Visual check:** the controller opens the app in the built-in browser (light and dark,
  desktop and mobile width) and attaches screenshots of sign-in, Inbox, account menu, settings
  and a dialog to the review.
- **Budgets (§12.1):** the shell JS budget (≤ 150 KB gzip) still passes; the font is CSS/asset,
  not JS, and is the only new asset (latin subset ≤ ~60 KB woff2).
- `make check` green.

## 5. Left to the builder

Exact per-component styling within Loam's material (read `docs/design/loam/components.css` for
how Loam draws buttons, inputs, cards, menus), the precise animation curve and timing within
§3.6, and how the landing loads Geist (§3.3).
