# ADR 0098 — The web app speaks 29 languages

- **Status:** accepted 2026-12-31 (the owner asked for every language of Chill Planner; the layer is ADR 0059's design,
  approved by the owner 2026-12-01 on `feature/localization` and never merged).
- **Context:** `docs/specs/2026-12-01-localization-design.md` on that branch.

## Decision

1. **English text is the key**: `t("Add task")`, `tn(n, "{n} task", "{n} tasks")`, `tc("menu", "Open")`. English needs no
   catalogue; every other language is one lazy chunk, awaited before the first module that uses `t` runs.
2. **The languages are Chill Planner's 29**: en es de fr it pt pl nl ru uk hi ja ko ro cs sv el hu da fi nb sk bg hr sl lt lv et sr.
3. **The life pages keep Chill Planner's dictionaries** (functions per language, already translated and reviewed): a
   second form, but no text is translated twice. The language is the same one.
4. **The choice** is the synced `user_settings.language` ("" = the device's language), mirrored on the device so the
   first frame is already right. A switch reloads the page.
5. A missing entry shows English and is reported once. A test keeps every finished catalogue complete.

## As built

- Placeholders are typed from the text itself (a template literal type), not from a generated table, so adding a text needs
  no generated file to compile. `keys.gen.ts` is data: the list of texts the catalogues are checked against.
- `tx` gives a text in pieces for a link or a key inside a sentence; `tk` a command's search words.
- One device key, `tp.lang`: the mirror of the synced choice, absent for Auto. No separate choice before sign-in.
- Dates in another language are `Intl.DateTimeFormat`'s whole dates, not a pattern table per language.
- The live demo (`/app/demo`) is English unless its address says `?lang=<code>`: its plan is written in English.
- How to translate: `docs/i18n/README.md`.

Not included: the landing, the legal pages and the emails.

A language is 37–45 KB gzip on top of the shell, for its own readers only; all 28 are 1.1 MB on the server.
