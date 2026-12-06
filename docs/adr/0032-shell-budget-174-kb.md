# ADR 0032 — The app shell budget is 174 KB gz

- **Status:** Accepted (owner, 2026-11-21: "Approve, ADR 174 KB", with the themes foundation's A/B approve).
  Amends [ADR 0031](0031-shell-budget-171-kb.md) (171 KB) and §12.1 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** themes ([spec](../specs/2026-11-21-themes-design.md), branch `feat/themes`), the foundation step.

## Context

ADR 0031 set the shell at ≤ 171 KB gz. `main` measures **170.96 KB** (40 B of headroom). The themes foundation adds,
in the shell, only what must run before or at first paint:

- the theme catalog (`ui/themes/catalog.ts`: id, title, scheme, the boot background and the sheet's loader per theme)
  and `resolveTheme`;
- the boot (`app/theme-apply.ts`, `app/theme-mirror.ts`): the mirrored theme's sheet awaited before `mount`, so no
  other theme flashes; the device mirror rewritten from the synced row;
- applying in `Shell` (`app/theme.svelte.ts`): the OS's scheme followed live in Match system, the try-on state;
- the Theme button in the top bar and the theme window's chunk loader;
- the five commands in the registry (`⌘K` "Theme: …", "Light mode theme: …", "Dark mode theme: …", "Theme: Match
  system", "Choose theme…") and their settings builders.

With it the shell measures **172.60 KB gz**: about 1.6 KB over.

Already lazy: the theme window and the picker (`theme-window`, `theme-picker` chunks, 2.2 KB), Settings → Appearance
(the settings chunk), every later theme's sheet and font. Tried: the picker's tile colours moved out of the catalog into
the picker's chunk (`ui/themes/tiles.ts`, 0.1 KB). The boot, the catalog, applying and the registry run at first paint
and cannot be a lazy chunk without a flash of another theme or a `⌘K` that loads in two steps.

Each later theme adds its catalog entry and its sheet's loader to the shell: measured **about 60 B gz** per theme (a
test entry with a one-rule sheet). The twelve remaining themes add about 0.7 KB, about **173.3 KB** in all.

## Decision

1. **The app shell budget is 174 KB gz** (`web/.size-limit.json` "app shell"), enforced by `make check` as before. It
   covers the foundation and the twelve themes after it, so the theme rounds need no further raise.
2. **The lazy-chunk discipline stays** (ADRs 0019, 0024, 0026, 0027, 0028, 0029, 0031, unchanged). A theme's sheet and
   font are always lazy; its picker tile colours live in the picker's chunk.

## Consequences

- The shell is about 172.6 KB gz at this decision: 1.4 KB of headroom, about 0.7 KB once all fourteen themes are in.
- First load grows by about 1.6 KB gz over ADR 0031's limit (2.3 KB with every theme); warm starts are unaffected (the
  shell is cached).
- The next raise needs an ADR again: the owner's decision.
