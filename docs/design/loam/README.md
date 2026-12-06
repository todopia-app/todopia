# Loam (Better Design) — reference export

Chosen by the owner on 2026-11-13 as todopia's design system (see docs/HANDOFF.md §4 and the
M2a spec). Exported from Better Design with `get-design-system-kit`:

- `tokens.css` — the CSS variable sheet (`:root` light, `.dark` dark), verbatim.
- `tokens.dtcg.json` — the same tokens as a W3C Design Tokens document.
- `components.css` — the framework-free component CSS (`ds-*` classes), for visual reference only;
  the app does not load it (spec M2a approach A: our Svelte primitives restyled on the tokens).

Icons: Feather (default). Font: Geist (self-hosted in the app, not Google Fonts).
Token scale note from the kit: **Spacing and type scale:** this system declares no spacing or type values, so all of them are Tailwind v4 defaults. Defaults are not in this file.
