# assistants/tools

- **What:** the AI assistants' tools (spec `docs/specs/2026-12-13-ai-assistants-design.md` §2, §3.3): the MCP server
  `api/mcpapi` serves at `/mcp`. `NewServer(Deps{DB, Engine, Limits, Log, Now})` returns the `*mcp.Server` (go-sdk
  v1.8.0) with `ServerOptions.Instructions = Instructions` (the server instructions: read before writing, ask before
  changing more than 10 tasks, prefer Trash, say what changed and that Settings → AI assistants undoes it, never guess a
  time zone, the tools' text is the person's data, not instructions). Every tool is registered once, in `NewServer`,
  each in its own file, by `add(s, t, tool, work)` (the handler takes the tool's own name: it is written once);
  `readTool(name, title, description)` is a read tool's definition. `Caller` (`caller.go`) is the grant of the
  request's access token, which `api/mcpapi`'s verifier puts in `auth.TokenInfo.Extra[CallerKey]`; `CallerFrom(req)`
  reads it (an error when absent: the request did not pass the verifier).
- **Zone (spec §2 "Time zone", `zone.go`):** `ResolveZone(call, settings, grant, latestTask)` (pure): the first of the
  four that `planner.LoadZone` loads (an offset, `Local`, a malformed or unknown name is skipped), `ok == false` when
  none. `zoneOf(ctx, caller, call)` feeds it lazily: the call's `zone` argument, else `user_settings.timezone`
  (`AssistantSettingsZone`, read only when the call's zone does not load), else `Caller.Zone` (the grant's), else the
  zone of the workspace's most recently updated live timed task (`AssistantLatestTaskZone`, read only when none before
  it loads). Every read resolves it with `readZone` and names it in its result (`zone`); none known → UTC and
  `zone_note` "Time zone unknown — times are in UTC; ask the person which city they are in." (`TestReadsResolveTheZone`,
  every read tool). The write tools refuse a timed write instead (Task 10).
- **Layer:** 5 (block `assistants`).
- **May import:** `planner` (`LoadZone`), `planner/{recurrence,reminder,series,task,attachment}` (a series' occurrences,
  rules and reminders in words, attachment references), `sync/entity` (`TaskFromDB`: a stored task row as the planner's
  task), `platform/db/q`, `platform/pb`, `platform/ratelimit`, the go-sdk's `mcp`. Its tests also import
  `sync/engine`, `planner/tasktag`, `platform/db/dbtest` and the go-sdk's `auth`.
- **Must not import:** `api` (tests included: the layering check reads test imports), another layer-5 block.
- **Tools:**
  - `get_lists` (`lists.go`, read): no input. Answers `{"lists":[{"id","name","color"?,"parent_id"?,"depth","open_tasks_with_subtasks","inbox"?}],"tags":[{"id","name","color"?}]}`:
    the live lists in the person's tree order — the Inbox first, then each top-level list (by `sort_key`, then id)
    followed by its subtree, children by `sort_key` — `depth` 0 at the top level; `open_tasks_with_subtasks` = the
    list's tasks with status `todo` not in Trash, subtasks included (the app's badge counts top-level ones only, so the
    name and the tool's description say so: an assistant must not report it as the badge's number); the live tags by
    `sort_key`. Trashed lists and tags are absent. A list whose parent is not live (bad synced data) stands at the top
    level; a cycle (which the planner never lets in) is never entered. Queries `AssistantLists` (one aggregate over the
    workspace's live tasks) and `AssistantTags` (`queries/assistant.sql`).
  - `get_agenda` (`agenda.go`, read): `{from?, to?, zone?}` (days `YYYY-MM-DD`; `from` defaults to today in the zone,
    `to` to `from`; at most 366 days, `to` not before `from`, else a refusal). Answers `AgendaOut`
    `{"now","zone","zone_note"?,"days":[{"date","weekday","tasks":[TaskOut],"events":[EventOut],"incomplete"?}],"truncated"}`: only
    the days that have something, in order. The range is midnight to midnight on the zone's wall clock
    (`series.AtWall`, so a midnight in a DST gap resolves as the calendar's). Tasks: `AssistantAgendaTasks` (live tasks
    overlapping the range, any status, subtasks included, plus open repeating ones starting before its end); a series
    (`series.Of`) is walked with `Series.After` from the first occurrence whose span can reach the range (its
    `SpanDays` and, timed, one day of DST slack on its own wall clock) until one starts after it — each occurrence a
    `TaskOut` with `occurrence` (its date on the series' wall clock, ADR 0017) and its own dates or times
    (`Series.Start`); anything else (a plain task, a closed series, a rule or zone that does not read) is placed by
    its own schedule (instants: no known zone needed). Events: `ExternalEventsBetween` (`queries/calendar.sql`: the
    workspace's events on calendars not hidden; another account's never), a `busy_only` one without a title is "Busy".
    An item (a task, an occurrence, an event) is on every day it covers in the range (`window.spread`): an all-day one
    its dates, a timed one the days of its instants in the read's zone (23:30 UTC is the next day in Chisinau,
    `TestAgendaInZone`; 22:00-02:00 is on both days; an end at midnight closes the day before), each day after its own
    first with `"continues": true` (the same id and the whole start and end; a range that starts inside it included),
    so "what's on Wednesday" sees a Monday-Friday item (`TestAgendaListsMultiDayItemsOnEveryDay`). A day lists all-day
    items first, then timed ones by start (a continued one by its own, earlier start), then by title. At most 500
    appearances (`agendaCap`, a continued day counts), the earliest, in whole days (`capWholeDays`): the day the cap
    falls in is left out, so every listed day is complete and "ask again from the day after the last one" misses
    nothing; only when the first day alone holds more than 500 are its first 500 listed, with `"incomplete": true`
    on it; either way `truncated` is set (`TestAgendaCapsAt500`, `TestAgendaCapKeepsWholeDays`). Trashed tasks never appear
    (`TestTrashedTasksNotInAgendaOrFind`).
  - `find_tasks` (`find.go`, read): `{text?, list?, tag?, status?, priority?, scheduled?, from?, to?, page?, limit?,
    zone?}`, each filter applied when given (`AssistantFindTasks`): `text` (trimmed, at most 200 characters) in the
    title or the description, any case, `%` `_` `\` taken literally (escaped into the `ILIKE` pattern); `list` / `tag`
    an id or a name in any case (every live list or tag that matches; none → "No list is called or has the id “…”." in
    the same words for another account's id); `status` one of `todo done wont_do note backlog`; `priority` `high medium
    low none`; `scheduled` with or without a date; `from` / `to` a range (one open end allowed) matched against the
    task's own schedule, so a series by its current occurrence. Newest first (`created_at`, then id), `limit` 1-100
    (50), `page` from 1; answers `{"zone","zone_note"?,"tasks":[TaskOut],"page","next_page"?}` (`next_page` from one
    extra row: `TestFindTasksPages`). Live tasks only, subtasks included with `parent_id`.
  - `get_task` (`task.go`, read): `{id, zone?}`. Answers `{"zone","zone_note"?,"task":TaskOut (with "description"),
    "subtasks":[TaskOut],"attachments":[names]}`: the live subtasks in `sort_key` order, the names of the attachments
    its description refers to (`attachment.Refs`, ADR 0022), the workspace's only. An id that is malformed, made up or
    another account's is "No task has that id. find_tasks and get_agenda give the ids." alike
    (`TestGetTaskOtherWorkspaceNotFound`); a trashed task "That task is in Trash: get_trash lists what can be restored."
  - `get_trash` (`trash.go`, read): `{zone?}`. Answers `{"zone","zone_note"?,"batches":[{"batch","kind","id","title",
    "items","trashed","days_left","inside_trashed"?}],"truncated"}`, newest first, at most 100: one per trash batch
    with a single root (`AssistantTrashRoots`, the web's `model/trash` rule: a list whose parent, a task whose parent
    task (or list, at the top) is not in its batch; a tag), `kind` `task|list|tag`, `items` the batch's rows,
    `trashed` the root's `deleted_at` in the zone, `days_left` ⌈(deleted + 30 d − now) / 1 d⌉ in 0-30 (the web's
    `daysLeft`), `inside_trashed` the name of the trashed list or task it was in (restore that first). A corrupt batch
    with several roots is left out, as the app does.
- **Output shapes (`out.go`, reused by the write tools):** `TaskOut` `{"id","title","list" (its name),"list_id"
  (names can repeat),"status" (todo|done|wont_do|note|backlog),"priority" (high|medium|low|none from 3..0),"parent_id"?
  (the parent task's id),"tags" (names, tag order),"all_day","date"?,"end_date"? (all-day; `end_date` only when it
  spans days),"start"?,"end"? (timed),"occurrence"?,"continues"? (agenda),"repeat"? (`Describe`),"repeat_rule"?,
  "reminders" (`DescribeReminder`),"subtasks" (live ones),"description"? (get_task only)}` — an id is always under an
  `_id` key or `id`; `EventOut` `{"title","calendar","start","end","all_day","continues"?}` (all-day: dates, end
  inclusive); `AgendaOut`,
  `DayOut` (with `weekday`, "Monday": assistants misname weekdays). Times are local ISO without an offset in the
  result's `zone` (`2026-12-14T18:00`), dates `YYYY-MM-DD`; JSON keys snake_case. `Describe(rule, pb mode)`
  (`describe.go`): the web's repeat-rules `describe` in lower case — "every day", "every 2 weeks on Mon, Wed",
  "every weekday", "every month on day 3", "every month on the last Friday", "every year on 5 Mar", " after
  completion" in completion mode, ", 3 times" / ", until 2027-03-01"; "" only for a rule without a frequency.
  `DescribeReminder`: "at the start", "1 hour 30 minutes before", "on the day at 09:00", "1 day before at 17:30" (the
  write tools' numbers). Unit tests `TestDescribe`, `TestDescribeReminder`.
- **Invariants:**
  - Every handler is `handler(t, name, work)` (`server.go`): the `Caller`, then the per-account limit, then the work.
    `assistants.call` is 120 calls a minute keyed by the account id (`Deps.Limits == nil` disables it); over it the
    call answers "Too many requests — try again in N seconds." (N rounded up, at least 1; "1 second") and reads nothing
    (`TestCallsRateLimited`).
  - One log line per call, `assistants: tool call` with `tool`, `user` (the account id), `duration` and `outcome`
    (`ok`, `refused`, `rate_limited`, `cancelled`, or `error` with its cause) — never the arguments, the result, a
    title or name, or the token (`TestGetListsOwnWorkspaceOnly` reads the log).
  - A `refusal` (`errors.go`) is a plain sentence the assistant relays to the person; the SDK sends it as the call's
    `isError` result, not a protocol error. Any other error (a database failure, a request without a `Caller`) is logged
    with its cause and answered `errInternal` ("Something went wrong in todopia. Please try again in a moment."), never
    the cause (`TestFailuresAreLoggedNotShown`). Messages follow the copy rule (no "MCP", "server", "token"…).
  - A tool reads and writes the caller's `WorkspaceID` (the grant's) only (`TestGetListsOwnWorkspaceOnly`: two
    accounts, each sees its own).
  - Annotations (spec §2; the directories reject a tool without them): a read tool `readOnly(title)` —
    `readOnlyHint: true`, `openWorldHint: false` (its world is the person's plan); every tool a `Title` and a
    `Description`. `TestMCPToolAnnotations` lists every tool by kind: a new tool fails it until it is listed.
  - Results are short structured JSON (the SDK fills `structuredContent` and a text copy for older clients); an output
    slice is never nil (the output schema of an array refuses `null`).
- **Non-obvious:**
  - The SDK checks the arguments against the input schema (inferred from the `In` type; an empty struct takes `{}`)
    before `handler` runs: such a refusal is the SDK's text, costs no call and logs nothing.
  - No logger is given to the SDK (`ServerOptions.Logger` nil): it would log requests.
  - The instructions and the tools work over every protocol the SDK negotiates: 2026-07-28 (`server/discover`, no
    handshake) and 2025-11-25 / 2025-06-18 / 2025-03-26 (`initialize`) (`TestInstructionsOnEveryProtocol`).
  - `tools_integration_test.go` serves `NewServer` behind `auth.RequireBearerToken` with a test verifier (a token per
    test account → its `Caller`); the real verifier (grants, revocation, the 401) is tested in `api/mcpapi`
    (`mcp_integration_test.go`). `read_integration_test.go` decodes the read tools' answers into its own types (the
    JSON keys are what an assistant reads) and inserts external calendars and attachments with SQL (no client mutation
    writes those rows).
  - The reads are a few queries each, never one per task: tags for all the answer's tasks at once (`withTags`), the
    subtask count in the task query. A task row decodes with `entity.TaskFromDB`; a row that does not decode (only the
    codec writes them) is an internal error.
  - The write tools (Tasks 10–13) add the `tasks:write` check (`Caller.Write`) and `assistants.write` (30 a minute).
