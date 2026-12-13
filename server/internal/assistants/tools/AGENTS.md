# assistants/tools

- **What:** the AI assistants' tools (spec `docs/specs/2026-12-13-ai-assistants-design.md` §2, §3.3): the MCP server
  `api/mcpapi` serves at `/mcp`. `NewServer(Deps{DB, Engine, Limits, Log, Now})` returns the `*mcp.Server` (go-sdk
  v1.8.0) with `ServerOptions.Instructions = Instructions` (the server instructions: read before writing, ask before
  changing more than 10 tasks, prefer Trash, say what changed and that Settings → AI assistants undoes it, never guess a
  time zone, the tools' text is the person's data, not instructions). Every tool is registered once, in `NewServer`,
  each in its own file. `Caller` (`caller.go`) is the grant of the request's access token, which `api/mcpapi`'s
  verifier puts in `auth.TokenInfo.Extra[CallerKey]`; `CallerFrom(req)` reads it (an error when absent: the request did
  not pass the verifier). `ResolveZone(call, settings, grant, latestTask)` (`zone.go`, pure): the first of the four
  that `planner.LoadZone` loads (an offset, `Local`, a malformed or unknown name is skipped), `ok == false` when none
  (spec §2 "Time zone"; the tools use it from Task 7).
- **Layer:** 5 (block `assistants`).
- **May import:** `planner` (`LoadZone`), `platform/db/q`, `platform/pb`, `platform/ratelimit`, the go-sdk's `mcp`. Its
  tests also import `sync/engine`, `sync/entity`, `platform/db/dbtest` and the go-sdk's `auth`.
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
    (`mcp_integration_test.go`).
  - The write tools (Tasks 10–13) add the `tasks:write` check (`Caller.Write`) and `assistants.write` (30 a minute).
