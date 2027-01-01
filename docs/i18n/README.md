# Translating the web app

The web app speaks 29 languages ([ADR 0098](../adr/0098-interface-languages.md)). English lives in the code; every other
language is one file, `web/src/lib/core/i18n/catalogs/<code>.ts`:

```ts
import type { Catalog } from "../catalog";

export default {
  "Add task": "Aufgabe hinzufügen",
  "Move to {list}": "Nach {list} verschieben",
  "{n} task|{n} tasks": { one: "{n} Aufgabe", other: "{n} Aufgaben" },
  "unit|Day": "Tag",
  "copy, clone, duplicate": "kopieren, klonen, duplizieren",
} satisfies Catalog;
```

## Filling a language

1. `cd web && pnpm i18n:check de --missing` prints every text the language lacks as lines of its catalogue, each with the
   file that shows it. Replace the English on the right; never change the key on the left.
2. `pnpm i18n:check de` counts what is there and names what is wrong. No test and no build is needed.
3. When nothing is missing, take the language off `UNFINISHED` in `web/src/lib/core/i18n/catalogs.test.ts`: from then on a
   new English text without its translation fails that test.

Until then a missing text shows in English. Look at it running: Settings → Appearance → Language, or
`/app/demo?lang=de` without an account.

## The keys

- **A text** is its own key. Keep every `{placeholder}`, in the order the language wants. A key with a link or a key name
  inside (`or press {key} to jot one down`) works the same.
- **A plural** is `one|other`; its entry gives exactly the forms the language has (`Intl.PluralRules`: German `one, other`;
  Russian `one, few, many, other`; Japanese `other`; Spanish, French, Italian and Portuguese have a `many`, for millions).
  `one` is not always 1 (Russian 21), so keep `{n}` in it wherever the English has it.
- **`context|text`** tells two meanings apart: `unit|Day` stands after a number field, `view|Day` names the calendar's view.
  Translate only the text.
- **Search words** (`copy, clone, duplicate`) find a command in `⌘K`: write what a person would type, comma-separated, as
  many as fit. The English words keep working.
- `{duration}`, `{when}`, `{rule}`, `{what}`, `{date}` are texts of their own, already in the language: put them where no
  case or gender has to change them ("Reminder: {duration}" beats a preposition that needs another case).

## Voice

Short and plain, as the English is: an action is what the button does, a place is a noun. The product's name stays
`todopia`. Names of other products and keys (`Esc`, `Ctrl`) stay English. Russian terms and tone:
[glossary](glossary.md).

## Not here

The life pages have Chill Planner's own dictionaries (`web/src/lib/life/words`). The landing, the legal pages, the live
demo's plan, the emails, the server's messages and the service worker's notifications are English.
