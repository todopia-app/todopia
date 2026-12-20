# Microsoft To Do import — moving a To Do account in

The third reader of the import pipeline ([TickTick import](2026-11-22-ticktick-import-design.md) §5,
[Todoist import](2026-12-20-todoist-import-design.md), [ADR 0037](../adr/0037-server-imports.md)). Approved by the
owner on 2026-12-20: sign in, read once, import, keep no access. What those specs decide holds here too (a preview that
writes nothing, one all-or-nothing import, a report that accounts for every task, "Undo import"); this one says only
what is different. **Status:** built on its branch on 2026-12-20, its tests green against a stand-in Microsoft; **no real
account was read yet** (§10). **[agent]** marks calls made while writing, for the owner to check.

## 1. Intent

Microsoft [retires the To Do apps on 30 June 2027](https://support.microsoft.com/en-us/planner/to-do-to-planner) and
gives personal accounts no replacement; its promised export has no published format. A person signs in with Microsoft,
allows todopia to read their tasks, sees what would come in, and has it here a minute later.

**Non-goals:** keeping the two in sync, writing to To Do, reading again later without a new sign-in, updating tasks
imported before, bringing files over (§3).

**Anti-goals:** a due date one day off; a repeat that silently changed; a token or a person's tasks left on our disk.

## 2. The source

[Microsoft Graph's To Do API](https://learn.microsoft.com/en-us/graph/api/resources/todo-overview), v1.0. Pages read on
2026-12-20. **[doc]** is Microsoft's page, **[measured]** a measurement published by another project in 2026.

- **Permission:** `Tasks.Read`, delegated, for personal and for work or school accounts
  ([doc](https://learn.microsoft.com/en-us/graph/permissions-reference#tasksread)). Nothing else is asked for: no name,
  no email, and no `offline_access`, so Microsoft gives no refresh token
  ([doc](https://learn.microsoft.com/en-us/entra/identity-platform/scopes-oidc)).
- **Work and school accounts** mostly cannot allow it alone: Microsoft's default policy now wants an administrator for
  `Tasks.Read` ([doc](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-app-consent-policies)), and
  stops new apps of an unverified publisher
  ([doc](https://learn.microsoft.com/en-us/entra/identity-platform/publisher-verification-overview)). Such a person may
  stay on Microsoft's page and never come back, so the screen says it **before** they leave. Personal accounts allow it
  themselves; the page shows "Unverified" in place of our name's check mark.
- **Lists:** [`/me/todo/lists`](https://learn.microsoft.com/en-us/graph/api/todo-list-lists) has been reported since 2021 to
  leave lists out; Microsoft's staff [answer](https://learn.microsoft.com/en-us/answers/questions/594742/microsoft-graph-todo-api-doesnt-return-all-task-li)
  is `/me/todo/lists/delta`. Both are read and joined by id. The built-in list cannot be deleted, so an account with no
  list at all is an answer that failed, never "nothing to import".
- **Tasks:** [`/me/todo/lists/{id}/tasks`](https://learn.microsoft.com/en-us/graph/api/todotasklist-list-tasks), 100 a page,
  [`@odata.nextLink`](https://learn.microsoft.com/en-us/graph/paging) until there is none. Steps and links come inside.
  `$select` is refused [measured].
- **Broken pages [measured]:** Graph can answer 200 and stop in the middle of a task whose link it cannot write. The
  tasks before it are whole; of that one the fields already sent are read and it is reported (`details_lost`); the
  next request starts after it.
- **Limits:** 4 requests at a time and 10 000 in 10 minutes for an app and a mailbox
  ([doc](https://learn.microsoft.com/en-us/graph/throttling-limits#outlook-service-limits)). We send one at a time, wait as
  long as `Retry-After` says ([doc](https://learn.microsoft.com/en-us/graph/throttling)), and give up after six tries.
- **The end:** the API retires later than the apps, without a date. When it does, the option is taken off.

## 3. The mapping

| Microsoft To Do | todopia |
|---|---|
| the built-in list "Tasks" (`defaultList`, whatever its name in the person's language) | the Inbox |
| a list | a top-level list; a live list of the same name takes the tasks |
| a list shared with or by the person | the same: their own copy, counted in the report (`shared_lists`). Who shares it is not in the API |
| **Flagged email** (`flaggedEmails`) | not read at all **[agent]**: those are emails, they stay in Outlook, which does not retire; the report says so (`flagged_emails`). Their subjects and previews never reach us |
| list groups, colours, icons, the order of lists and tasks, My Day | not in the API. Tasks keep the order they were made in |
| title | title |
| note (`body`) | the description; HTML becomes plain text |
| step (`checklistItems`) | a subtask, done or not |
| `importance` high (the star), normal, low | High, None, Low |
| `categories` | tags |
| `status` completed | done, on the day it was completed (§4) |
| `inProgress`, `waitingOnOthers`, `deferred` (only Outlook sets them) | an open task, with a line in the description (`status_kept`) |
| due date | an all-day task on that day (§4) |
| start date, when it is not the due date (only Outlook sets it) | a line in the description (`start_kept`) |
| reminder | a reminder at that day and time (§4) |
| repeat | §5 |
| links (`linkedResources`) | links at the end of the description |
| files | stay in To Do, with a line in the description, reported (`files_left`) **[agent]** |

**Files.** Microsoft documents that `Tasks.Read` may read them, but one measurement of 2026 was refused, and the next
permission up would ask the person to let todopia *change* their tasks. The report names every task that has files, so
they can be saved by hand before the apps retire. Once a real account shows that reading works, copying them is the
next step (§10).

## 4. Dates

**A due date** is a date, sent as midnight in the zone where it was set, in UTC: 15 April set in Chișinău is
`2023-04-14T21:00Z`. A repeating task that moved on is sent as `00:00Z` of the day itself [measured]. So neither the UTC day
nor the day in the person's zone is right for both. The reader asks which midnight it was: from 00:00 to 10:00 UTC, a
midnight west of Greenwich, so the day is the UTC one; later, a midnight east of it, so the next one. The two halves
overlap only at 11:00, where New Zealand's summer (UTC+13) is chosen over American Samoa (UTC−11), and at 10:00, where
Hawaii is chosen over Kiribati's Line Islands (UTC+14). A date written in another zone than UTC is the date as written.

**Completed** is a date without a time too. The task's last change is the time, when it falls on that day (a day's width
around it, for the zone); otherwise noon UTC, which is that day almost everywhere.

**A reminder** is a real moment, and here a reminder belongs to a date. The planner, which knows the person's zone, turns it
into "so many days before, at that time":

- with a due date on or after it: that reminder;
- after the due date: dropped and reported with its day and time (`reminder_dropped`);
- without a due date: the task gets the reminder's day, reported (`date_from_reminder`) **[agent]**. Without a date the
  person would not be reminded at all.

## 5. Repeats

A repeat is read only for an open task: a completed occurrence still carries it [measured]. `type` says which fields
count ([doc](https://learn.microsoft.com/en-us/graph/api/resources/recurrencepattern)); the others hold defaults.

| Pattern | Rule |
|---|---|
| daily, weekly (its days, its first day of the week), every N | the same |
| monthly on day 1 to 28 | the same |
| monthly on day 31 | the last day of the month: what [Exchange](https://learn.microsoft.com/en-us/exchange/client-developer/web-service-reference/dayofmonth) documents for a day the month lacks |
| monthly on day 29 or 30, yearly on 29 February | the same, reported (`short_month`): todopia skips a month without that day |
| monthly on the first to fourth or last weekday | the same; first or last of all seven days is the first or last day |
| yearly on a date | the same |
| yearly on such a weekday | every 12 months on it, when the due date is in that month |
| any other set of days ("the first weekday") | kept as text with its date, reported (`repeat_as_text`) |
| an end date | the same |
| an end after N times | kept as text: the API does not say whether N counts what is done |

## 6. How it works

```
Settings → Import → Microsoft To Do → "Sign in with Microsoft"
  GET  /api/import/microsoft-todo/connect?ws=    302 to Microsoft (state, PKCE)
  GET  /api/import/microsoft-todo/callback       302 to /app/settings#import=microsoft-todo; the read starts
  GET  /api/import/microsoft-todo/status?ws=     off | none | reading (tasks so far) | ready | failed (reason)
  POST /api/import/microsoft-todo/preview?ws=    the summary
  POST /api/import/microsoft-todo?ws=            the run; what was read is forgotten
  DELETE /api/import/microsoft-todo?ws=          the person left: forgotten
```

- **Why the read is in the background:** a large account takes minutes, longer than one request may; the screen shows
  how many tasks came so far, and after a reload Import finds the read again.
- **Memory only.** The sign-in in flight (10 minutes), the access token (while the read runs, 15 minutes at most) and
  what was read (gzipped, until it is imported, left, or 30 minutes old) live in the server's memory, one for each
  person. Nothing is written to the database, so there is no migration and nothing to clean up; a restart means signing
  in again. It rests on what the import's guard rests on: one server process.
- **No revocation:** Microsoft has no endpoint for it. The token is thrown away and dies within 90 minutes; the report says where
  the person removes todopia from their account (https://account.live.com/consent/Manage).
- **The packages:** `platform/msgraph` (the sign-in and reads of Graph; the permissions and the return address are the
  caller's), `imports/pull` (the sign-in in flight, the read, the
  answer kept), `imports/mstodo` (the pure reader of that answer), `api/importapi/microsoft.go`.
- **Keys:** `TP_MICROSOFT_CLIENT_ID` and `TP_MICROSOFT_CLIENT_SECRET`, both or neither. Without them the status is `off` and
  the choice does not show.
- **Checks:** the same as the other imports': a member of the workspace, with access (asked before the person leaves for
  Microsoft), the hourly limits. The state is bound to the person, used once, and compared in constant time; a forged
  return changes nothing. The token goes to Graph's own host only, also when an answer names another address.
- **Never logged:** tokens, codes, titles, Microsoft's messages. Ids of ours and Microsoft's short codes only.

## 7. A second import

To Do has ids, so a task is recognised by its own, not by when it was made: `Snapshot.Keyed` tells the planner to look only
at the keys earlier, not undone runs imported. A list that Graph left out the first time, or one shared since, so comes in
whole. Deleted here stays deleted. A task moved to another list in To Do gets a new id there and comes as a new one, which
the preview shows.

## 8. The client

Settings → Import offers **TickTick | Todoist | Microsoft To Do**, a tile each (the third only when the server has the
keys). Where the others have the drop zone, To Do has the same frame with its mark, the dots and todopia's logo, and one
button, "Sign in with Microsoft". Under it, in place of "Where to find it": that the tasks are read once, nothing is
changed at Microsoft and no access is kept, and that a work or school account may need its administrator. While the
account is read the dots run and the frame says "Reading your tasks… 1,240 so far", with Cancel. Then the preview (no file
name in its head), the report and the undo as for the others. The sign-in is the command `import.connectMicrosoft`. Two
web budgets grow ([ADR 0085](../adr/0085-budgets-microsoft-todo-import.md)).

## 9. Testing

- `imports/mstodo`: unit tests of every row of §3 to §5, `FuzzRead` (no panic, every task accounted for), 100 % statements
  with the directory's rule.
- `platform/msgraph`, `imports/pull`: against `msgraphtest`, a stand-in Microsoft (sign-in, pages, limits, failures).
- `api/importapi`: the whole flow with the database: refused, expired, forged and repeated returns, limits, paging, import,
  undo, import again, no keys.
- e2e: the flow in the browser against a stand-in (`e2e-auth/fake-microsoft.ts`).

## 10. What only a real account can settle

1. A due date set on a phone, once and repeating, before and after the first completion.
2. Whether `Tasks.Read` alone lists and reads files.
3. What comes back after Cancel, and what a work account sees.
4. Whether `numberOfOccurrences` counts down.
5. Whether a note ever comes as HTML.
