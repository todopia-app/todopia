# ADR 0103 — Assistants can do what the person can, except widen their own access

- **Status:** accepted 2027-01-01. The owner: assistants "should be able to do absolutely everything in the app, without any
  restrictions"; Money and Journal are asked when connecting, both ticked. The rest is the agent's call and his to change.
- **Amends:** [ADR 0071](0071-assistant-access.md), [ADR 0072](0072-assistant-writes-and-undo.md),
  [ADR 0101](0101-assistants-life.md) §1.

## Money and Journal are asked when connecting

1. The consent page has two checkboxes. **Allow sets exactly what is ticked**, in one transaction with the connection
   (`Engine.ApplyFn` around `grant.ApproveIn`) and as the person, by their signed-in answer. Cancel, closing the page, an expired
   request, a renewed token and every connection made before change nothing. The columns' default stays false.
2. **The two stay the account's, one answer for all assistants.** Kept per connection they would need a second answer to "what does
   the switch in Settings do": closing it there must close it for everybody, and opening it must not open it for a connection
   that was refused it.
3. **With an assistant connected already the boxes show what holds now**, and a line says they are the same for every assistant. Ticked
   from the start they would reopen, for the assistants already there, a page the person had closed, with a press of Allow nobody
   thought about; connecting the same assistant again is the common case. Only a first assistant finds both ticked.
4. No tool and no undo can write the two.

## Everything else a person does here

5. **A tool for every action on the person's content and preferences**, by extending the tool it belongs to; new ones only for a new
   kind of thing: 10 more, 36 in all. What only changes what is on a screen has none.
6. **Settings are a closed list**, written by name (`tools/settings.go`), and only fields an undo knows (`actions.Changed` over
   `actions.Groups`): a column added to `user_settings` is no assistant's until somebody puts it in both.
7. **Everything is undone as before** (one call, one push, one action), settings, check-ins and connected calendars by groups of fields too.
   A file is where a description shows it, so its undo is the description's; the file itself is collected after 30 days (ADR 0022).
8. **Deleting for good is one tool**, `delete_forever`: what is in Trash already, `confirm` after the person's yes, recorded with the names of
   what is gone and without an Undo (`actions.Final`). The record is why it goes through the hook: the person must be able to see it.
   Root invariant 11 and ADR 0072 §4 stand for every other tool.
9. **Any assistant's change can be listed and undone by any** (`get_changes`, `undo_change`), as in Settings. Before, one saw and undid
   only its own (rulings R51, spec §4): with the same right to change a thing, the limit protected nothing and hid what "undo what
   the other one did" needs. Changes of a closed page stay out of both.

## What stays the person's own

An assistant reads texts other people wrote: a shared note, a file, a web page. Text can ask it for things, so nothing it can call may
widen its access, spend money or lock the person out. `get_settings` lists these with where they are in the app.

| Not a tool | Why |
| --- | --- |
| What assistants see of Money and the Journal | It is the assistant's own access. |
| Connecting, disconnecting an assistant | The same. |
| Password, sign-in with Google, GitHub, LinkedIn, sessions, signing out, deleting the account | Whoever can do these can take the account. |
| Paying, changing or cancelling the plan | Money. |
| Connecting, disconnecting, refreshing a calendar | It needs a sign-in or a secret elsewhere; disconnecting deletes what came from it. |
| Events **and names** of connected calendars | `/privacy` promises that what Google, Outlook and iCloud give is used only to show events beside the tasks, and a calendar's name is part of it (R49). So `update_calendars` takes the name in the person's words and never answers with one. |
| Importing a file or an account | The import writes past the engine's push for a person (ADR 0037): no record here, another undo that deletes for good, up to 20 MB. Pasted data an assistant reads itself and gives to `create_tasks`. |
| Exporting everything | The app makes the file in the browser; the tools read the same data piece by piece. |

## The inventory

Every command of the web app (`web/src/lib/commands/defs`), every action of the life planner and every field of `user_settings`.

| In the app | Tool and field, or why none |
| --- | --- |
| task create, rename, description, move, indent, outdent, priority, tags, goal, schedule, shift, repeat, reminders, backlog, done, won't do | `create_tasks`, `update_tasks` |
| task move up, down, drag among its neighbours | `update_tasks` `before`, `after` |
| skip an occurrence, end the repeat, one occurrence apart, this and following | `update_tasks` `skip`, `occurrence`, `scope` |
| delete a repeating task whole | `move_to_trash` |
| duplicate, copy | `create_tasks` with the same values |
| order in the calendar's all-day row (`task.headerMove`) | none yet: the order counts the occurrences drawn on that day, which only the calendar works out |
| cover: pick, move, remove, the list's own | `find_cover_photos`, `set_covers` |
| attach, take off, open a file; record a voice note | `manage_attachments`, `read_attachment` (text only); a recording needs a microphone |
| a file's new name | none in the app either |
| list create, rename, colour, nest, order, goal, cover, delete | `manage_lists`, `set_covers`, `move_to_trash` |
| tag create, rename, colour, delete | `manage_tags` |
| goal create, edit, order, pin, steps' order, delete | `manage_goals`, `move_to_trash` `goals` |
| a goal's number: log, mend, remove | `manage_goals` `log`, `logged`; `get_goals` `goal` lists them |
| note create, pin, convert both ways | `create_tasks` / `update_tasks` `status`, `pinned` |
| Trash: restore, delete one, empty | `restore_from_trash`, `delete_forever` |
| undo what an assistant did | `get_changes`, `undo_change` |
| connected calendars: show, hide, only this one, colour, rename | `update_calendars` |
| the forecast | `get_weather` |
| theme, match system, light and dark pick, language, time zone, time format, week start, default length, default reminders, motto and whether it shows, side menu, celebrations, sound, title case, what the sidebar hides, weekends, grid, day progress, night hours, weather, its place, temperature, mascot and its sounds and light, app icon, cursor, delete key, tab navigation, weekly report | `get_settings`, `update_settings` |
| name on Today, main currency, Today's sky | `update_settings` |
| `onboarding_pending`, `lifetime_offer_seen` | no preference: what the app has shown |
| `done_keeps_date`, `sidebar_covers` | the app offers neither |
| `assistants_money`, `assistants_journal` | the person's own, above |
| habits: tick, amount, past days, create, change, look, order; water and its goal; sleep; breathing | `update_habits` |
| habit, book, pin, entry, account, category, countdown removed | `remove_life_items` |
| books: add, mend, shelf, page, stars, cover, order | `manage_books` |
| money: expense, income, transfer, check | `record_money` |
| money: accounts, closed and opened again, order; categories, look, order; limits; own rates; a line mended | `manage_money` |
| a limit of an earlier month | the app keeps what it was |
| journal and mood | `write_journal` |
| pins: add, words, place, width, over the others; countdown and its picture; weekly check-in, focus, put away | `manage_life_pages` |
| streaks, finished tasks, keepsakes | the app counts them |
| calendar view, days, zoom, scroll, header height; sidebar width, grouping, collapsed; selection; palette, search, dialogs, focus, shortcuts; the tour; install; notifications of a device | what is on one's screen, or kept by the device |

## Rejected

- One tool that writes any field of any row: an assistant chooses by the description, and a new column would be open by accident.
- A tool per setting, or a code the person types to confirm a purge: the first is noise, the second teaches people to type codes.
- The names of connected calendars on request: the promise has no exception for asking.

## Consequences

- No migration, no protocol change.
- `/privacy` still says that Money and the Journal open in Settings only; the owner decides its words.
- The themes, languages and countdown pictures are repeated in Go; `TestTheToolsWordsAreTheWebs` reads the web's.
