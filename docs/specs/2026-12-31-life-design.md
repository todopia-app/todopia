# Life pages: Chill Planner inside todopia

Status: written 2026-12-31 from the owner's request of that evening; the owner asked for the build without questions, so
every open point below is a decision of the agent, marked **[agent]**, for the owner to change.
Decisions: [ADR 0096](../adr/0096-life-records.md) (data), [ADR 0097](../adr/0097-pages-and-rail.md) (pages, start,
budgets), [ADR 0098](../adr/0098-interface-languages.md) (languages).

## 1. Why

todopia is a strong calendar for people who plan in a calendar. Most people do not: they keep habits, drink water, read
books, write a diary, count spending. Chill Planner (the owner's MVP, `~/chillplanner`, branch `launch`) shows that such
a planner sells on Instagram because it is calm and beautiful. One product for both: beautiful enough to want, useful
enough to keep, and for a calendar-only person exactly as light as before.

**Success:** a person who never opens the new pages loses nothing (start, memory, attention); a person who lives in Today
never needs the calendar; every theme looks like a place of its own.

**Anti-goals:** a slower calendar start; a second kind of task; a page in a theme's default look; lost entries.

## 2. What is built

- **The rail** on the left: Today, Calendar, Goals, Journal, Books, Money, Wish board, Notes, Weekly reset, life areas,
  Awards. Icons only or with names. On for everybody; Settings → Pages → "Side menu" hides it on every device
  (`user_settings.nav_hidden`). Hidden, the pages stay in ⌘K. A phone has a bar at the bottom instead: Today, Calendar,
  +, Journal, More.
- **Pages** ported from Chill Planner: Today (hero scene, habits, mood, three things, the day, water, breathing,
  sleep, books, balance, counted days, notes, board, countdown), Goals, Journal, Books, Money, Wish board, Notes, Reset,
  Area, Awards, quick add ("jot it down"), the timer.
- **The calendar is todopia's**, unchanged. Chill Planner's own calendar is not ported.
- **Books**: covers from the computer or by link, drag and drop between Reading now, Up next and Read.
- **A look per theme**: all 16 catalogue themes get their own scene on Today and their own dress for the pages.
- **29 languages** for the web app: Chill Planner's list.
- **PWA**: the pages work installed on a phone; Settings offers the install.

Not now: Android and iOS (paused by the owner), the landing and the emails in 29 languages, the live demo's rail.

## 3. One planner, not two (the symbiosis)

| Chill Planner had | Here |
|---|---|
| its own events | todopia's timed and all-day tasks and external events of the day; "Your day" adds a timed task |
| its own three tasks and "later" | todopia's tasks: the three are today's first unfinished tasks, "later" is the Inbox's undated tasks **[agent]** |
| a task ticked | the same completion as in the calendar: `task.toggleDone` |
| its own goals | kept (steps or a count, a reason, a life area), and todopia's number goals stand on the same page as cards that open their road **[agent]** |
| its own notes | none: todopia's notes as cards ([one kind of note](2027-01-01-one-note-design.md), ADR 0102) |
| its own settings page | name, currency and Today's sky (as outside, or an hour of one's own) are in todopia's Settings → Pages |
| its five themes | todopia's 16 |
| ⌘K for quick add | ⌘K stays the palette; quick add is the rail's + and `q` **[agent]** |

"Today's three": the first three *unfinished* tasks of today, all-day ones first in the header's order, then by time; one
with hours shows its start. A finished one makes room: its check is seen for a moment (`SEEN_MS`, and until the pointer
rests, so that several can be ticked where they stand), then it goes below the three, small and struck through, where it
can be unticked, and the next one comes up. Of many finished ones the last two are shown and the rest folded. The
subtitle counts every unfinished task of today and the sun rises by finished / all of today's. A title typed there
becomes an all-day task today while fewer than three are unfinished; then an undated Inbox task. "Later" takes the date
away, "today" gives it back. A task of Later is also carried onto "Across the day" (a finger holds first): it gets that
time today and lasts as long as the person's default duration, one `task.setSchedule` on the drop; without a pointer, its
name opens it, and the time is set there.

## 4. Data (ADR 0096)

One synced kind `life_record`: `{id, collection, key, data}`, `data` a JSON object of at most 128 KB. A habit, a book, a
journal day, a month's budget is one record each, so an edit sends what it touched. The last write by server arrival wins
per record. Two devices that made the same key offline both keep their rows; readers take the later one, writers update
it, a delete removes all of them. A record is never in the trash: a delete is a hard delete with undo, as a link row.

`collection`: `habits tx books goals budgets notes board doc heat moods`. The server checks the collection, the key
(1–128 characters), that `data` is a JSON object, and the size. It does not know what a habit is: the web's `repair`
functions read every record defensively, so a bad one never breaks a page.

Midnight is never written. A habit's record says which day its value belongs to; `assemble` works out what it means
today (Chill Planner's design, with its convergence tests).

**Pictures** (board photos, book covers): made small on the device (longest side 1600 px, WebP), kept in IndexedDB first,
uploaded in the background to `PUT /api/life/photos/{id}`, read from `GET /api/life/photos/{id}`. They count towards the
storage quota. A cover by link goes through `POST /api/life/photos/fetch`: the server downloads the picture (public
addresses only, `platform/safehttp`, 10 MB, image types), the device then treats it as a file. So a link that dies later
does not take the cover with it, and no third party sees who reads what.

## 5. Loading (ADR 0097)

- `/app/today`, `/app/journal`, … are routes. `/app/` opens the page used last on this device (`tp.page`); with none, the
  calendar.
- Each page is a lazy chunk; so are each theme's scene, each theme's dress and each language's words. Nothing of `life`
  is in the shell but the rail and the loaders.
- A start on a life page does not mount the calendar or the lists; they mount on the first visit and then stay.
- A calendar start fetches no life chunk at all. Hovering or focusing a rail item preloads its page.

## 6. The look

`features/life/look/<theme>.css` maps the page variables (`--bg --bg2 --card --ink --mut --line --accent --on-accent
--accent-ink --good --row --row2 --sh --serif --sans --r-*`) onto the theme's tokens and adds its shapes.
`features/life/scenes/<theme>/` holds the hero. A scene gets the habits, the hour (5–24) and a tap callback, and draws a
place with a day and a night, where each habit is something growing or lighting up. Less motion is respected; a scene off
the screen pauses.

## 7. Tests

Domain and records: Chill Planner's unit and convergence tests come with the code. The kind: codec, integration and
convergence tests in Go, engine tests on the web. Pages: component tests. Flows: end-to-end. Contrast of every theme's
dress is a unit test. Run on power only (the owner's rule).

## 8. After the owner's first look (2027-01-01)

- **No level.** Chill Planner's cherry tree, its petals and the level in the menu are gone: points for ticking boxes say
  nothing about a day. The days in a row and the keepsakes stay.
- **What a habit is belongs to the place**: a planet, a shell, a lit cabin; not a flower everywhere.
- **The top bar only over the calendar**; the settings are the gear at the menu's foot, the keepsakes a place like the others.
- A theme's pointer is over every control of the pages, as in the calendar.

