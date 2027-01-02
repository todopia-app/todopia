# life/

**What it is:** the life pages without their looks (ADR 0096; [spec](../../../../docs/specs/2026-12-31-life-design.md)): the domain (habits, water, sleep, journal, books, spending, pins, keepsakes), its records in the sync engine, the pages' planner, their pictures and their words in 29 languages. Ported from Chill Planner (`~/chillplanner`, branch `launch`).
**Layer:** life/, rank 3 in `scripts/layers.mjs`, beside `model`, `search` and `surf` (never importing them).
**May import:** core, sync, `blob/name` (the database's name).
**Must not import:** model, ui, commands, widgets, features, app.
**Files:**
- `domain/`: pure rules over `State`, replaced and never mutated. `repair.ts` reads every record defensively: the server does not know what a habit is. `currencies.ts` is apart from `currency.ts` because the shell's commands read the list and must not bring the words with it.
- `domain/accounts.ts`, `domain/rates.ts` (ADR 0099): what is on each account, worked out from checks, income, transfers and expenses; a balance is never stored. `accountsNow` has the closed ones too (what their checks found missing was spent), `Planner.accounts` and `isOpen` leave them out of the present, `accountsAt` shows the end of a past day. Money is converted first and rounded last; no rate is `null`, never 1.
- `domain/limits.ts`: a limit with the months it was in force. Every limit is written by `withLimit`; a page of a past month reads `budgetsOf`.
- `domain/expense-line.ts`: one line that is a whole expense, its account and its category (`categoryFor`). The words are the language's (`capture.ts`: `categories`, `beforeAccount`, `afterAccount`); the longest piece found decides, and `expense-line.test.ts` finds a word that another category swallows.
- `rates.ts`, `device.ts`: the day's rates from our server with their copy in local storage (at most two requests a day, only with accounts in two currencies), and those of past days, asked for once (`Planner.ratesOn`); the account this device used last.
- `records/`: `assemble(entries, now)` makes the state of today from the records, `draftsOf(previous, next, entries)` the records a change touched. **Midnight is never written:** a habit's record says which day its value belongs to; only the day streak is settled now and then (`doc/progress`), and its first record waits until the engine has caught up (`Book.caughtUp`; ADR 0096, "Written by nobody's hand").
- `book.ts`: both directions between the planner and the engine. Rows → records (of two rows of one name the later counts, `latest.ts`; a delete purges all); changes wait 300 ms for the next one, at most 1.5 s, then go as one `life.change`. `flush()` before an undo, on hide and at the end.
- `planner.svelte.ts`: the pages' one object: state, actions, moments (toast, timer). Texts are `planner.t`, formats `planner.f`.
- `plan.ts`: todopia's tasks, events and number goals as the pages see them. The implementation is `features/life/todopia-plan.svelte.ts`; there is no second kind of task.
- `photos.ts`, `photo-disk.ts`, `photo-api.ts`, `shrink.ts`: a picture is made small, kept in `todopia-life-photos`, then sent. The server clears away what no record names; it looks for the id's lower-case text in `data`.
- `reading/` (ADR 0114): the person's own books. `format.ts` tells a file by its bytes; `open.ts` opens it (`epub.ts`, `fb2.ts`, `txt.ts` as a `TextBook`, `pdf.ts` with pdf.js), each format a chunk; `factsOf` is what the shelf learns. **A book is untrusted:** `clean.ts` builds its markup anew from a list of elements, `book-css.ts` keeps only typography, class names get `b-`. A place is `Spot {s, o}`: section and character as `TextIndex` counts them over the cleaned markup, so a change of what `clean.ts` keeps moves every stored place and quote. `search.ts` and the voice read `readable()` text (blocks apart) and come back by `origin`.
- `stored-files.ts`: a file on this device first, on the server in the background; `photos.ts` and `book-files.ts` are the two kinds, each with its own database (`blob/name`, wiped at sign-out). A book's bytes go to the store by a presigned address.
- `Planner.readTo` (origin `reading`): the place of a book; no undo step, finishes nothing. `marks` are records of their own, one a bookmark or quote.
- `preferences.ts`: name, currency and the living sky read and written without the planner, for Settings and `⌘K`; the id of the list "Notes" (`doc/notes`), which the planner never touches.
- `words/<language>/`: `planner.ts`, `moments.ts`, `capture.ts` (how quick add reads a line), `sample.ts` (the filled example), each a chunk. English is the source; a missing text or plural does not compile, `texts.test.ts` finds dropped parameters. The rest of the app speaks through `core/i18n`; both follow the same choice.
**Non-obvious:** finished tasks are kept as a count per day (`doneTasks`), not as events: two devices that count the same day write the same number.

**Goals (ADR 0100):** the pages keep none; `Plan.goals` (`PlanGoal`) are todopia's, a step is a task. `Planner.noticeGoals` says when one is reached and gives its keepsakes; `domain/goals.ts` has a goal's sign and colour.

**Notes (ADR 0102):** the pages keep none; `Plan.notes` (`PlanNote`) are todopia's. A jotted one goes through `plan.addNote` (`noteOf`: a short line is the title, a longer one the text).
