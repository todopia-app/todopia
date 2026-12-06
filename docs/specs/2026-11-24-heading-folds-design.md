# Folded headings in the description, and list markers — design

Owner, 2026-11-24: "bullet list и numbered list невидимые; heading 1, 2, 3 можно свернуть — новая фича, web и Android;
покрой тестами, чтобы это больше не повторилось". Decision on storage (owner, the same day): **on the device**.

## 1. The bug: invisible list markers (web)

Tailwind's preflight (`app.css` starts with `@import "tailwindcss"`) sets `list-style: none` on every `ul` / `ol`. The
description's field (`widgets/editor/MarkdownEditor.svelte`) set only the lists' padding, so bullets and numbers were
gone. The browser tests did not see it: they load `tokens.css`, never `app.css`.

Fix: the field brings the markers back — disc, circle, square by level, decimal for ordered lists, a muted `::marker`;
a checklist keeps no marker. Tests: `folds.browser.test.ts` imports `tailwindcss/preflight.css` and fails without the
fix; `e2e-auth/editor.spec.ts` types lists in the real app and reads `list-style-type`.

Android's rendered view draws its own markers (`MarkdownView.kt`) and was not affected.

## 2. Folded headings

- A **top-level heading of level 1–3 with something under it** folds the blocks under it, up to the next heading of its
  level or higher. A folded heading inside a folded section stays hidden; its fold holds when the outer one opens.
- **A view, never data.** The markdown does not change, nothing is a mutation, nothing syncs, nothing is an undo step.
  The folds are **this device's**, per task: web `localStorage` `tp.headingFolds`, Android SharedPreferences
  `heading_folds`; the demo keeps them in its memory storage. At most 200 tasks, least recently changed dropped.
- **A heading's name** is `level|n|text` — `n` counts the earlier headings of the same level and text. Text added above
  a folded heading (here or on another device) keeps it folded; renaming the heading (on Android: after an edit)
  unfolds it. Both platforms name headings the same way (the text as the web editor holds it: escapes and entities
  decoded, link text kept).

### Web (`widgets/editor/folds.ts`)

- A chevron in the gutter at the heading's left (inside the editor's 16 px padding): shown on hover, always while folded
  and on a touch screen. Pointing down when open, right when folded; a folded heading ends in " …".
  `aria-expanded`, "Collapse section" / "Expand section".
- `Mod-.` with the caret in a heading folds or unfolds it.
- No edit out of sight: a caret that lands in a hidden block (Enter at a folded heading's end, a Backspace that joins)
  unfolds what hides it; folding the section that holds the caret moves the caret to the heading's end.
- The folds follow their heading through edits (positions mapped through each transaction); an external change and a
  re-target read them from the device store.

### Android (`feature/editor`: `HeadingFolds.kt`, `description/Folds.kt`, `MarkdownView.kt`)

- In the **rendered** description: a chevron button (44 dp target) at the end of a foldable heading's row; down when
  open, right when folded. Tapping it never opens the field.
- While the description is **edited** the field shows the whole Markdown (folding text inside a text field is out of
  scope).
- The host passes `TaskEditorSheet(…, folds = HeadingFoldPrefs(context))`; without it, folds live while the sheet does.

## 3. Tests

- Web: `model/heading-folds.test.ts` (keys, hidden blocks, the store's format and cap), `app/heading-folds.test.ts`
  (storage, blocked storage), `widgets/editor/folds.browser.test.ts` (markers under the preflight; chevron, nesting,
  stored folds on reopen and after an external change, another task's folds, `Mod-.`, Enter unfolds, caret moves,
  rename and turning into text), `e2e-auth/editor.spec.ts` (markers in the real app, a fold survives a reload).
- Android: `description/FoldsTest.kt` (the same rules, the web's keys for the same Markdown, the cap),
  `description/HeadingFoldViewTest.kt` (the chevrons in the editor, nothing written, stored folds on open, the field
  shows all), `app/.../HeadingFoldPrefsTest.kt` (SharedPreferences round trip, malformed values).
