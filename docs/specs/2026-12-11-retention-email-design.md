# Retention e-mail: the quiet-user nudges and the weekly report (design, 2026-12-11)

Status: built on branch spec/retention-email; the mail copy and the report look await the owner's approval. Approach chosen by the owner on 2026-12-11 (below, "Approaches").

## Why

A large wave of sign-ups is coming. Many will poke at the app on day one and leave; money comes only when a trial
user reaches day 14 unwilling to plan without todopia. Today a user who places a task (is "activated") and then goes
quiet gets nothing between the 30-minute hello and the trial-ending notice on day 11 (billing spec §5.8): both outside
users seen so far did exactly that.

The goal is a daily habit: open the calendar, plan the day. E-mail's part is to remind people that todopia exists and
to be worth opening on its own — personal, short, a little playful and game-like — without ever feeling like spam,
neither to the reader nor to a spam filter.

**Success:** of the trial users who activated, more open the app on more of their 14 days, and more pay. Read from
the funnel (Umami: the e-mail's links carry their own UTM source, below) and from the database (sessions' last seen,
tasks completed).

## Goals, non-goals, anti-goals

- **Goals:** (1) a short series of plain-text nudges, from the owner, only to trial users who went quiet; (2) a
  weekly report e-mail, every Monday morning in the user's zone, for every user who keeps it on — trial, paid,
  self-hosted alike; (3) every text in the owner's voice and approved by him before it ships.
- **Non-goals:** a daily e-mail (the "your day" agenda: push reminders already do that job, and a daily mail invites
  unsubscribes and spam reports); a marketing newsletter or product-news list; open or click tracking pixels (the
  privacy page promises no third-party trackers); localisation (English only, as the app).
- **Anti-goals (a failure even if it works):** a mail that reads like AI wrote it; a mail to someone who is using the
  app every day and does not need nudging; a report that shames ("0 tasks this week 😢") a user into unsubscribing;
  any mail that lands in Gmail's spam or Promotions because of how it is built; two retention mails (the hello, the
  activation and quiet nudges, the weekly report) to one user within 24 hours — the trial notices are account notices
  and exempt.

## Constraints

- **Delivery:** Resend's free plan is 100 mails a day, shared with sign-in codes; the lifecycle loop caps itself at
  `TP_MAIL_LIFECYCLE_DAILY_CAP` (60). The owner pays for Resend's $20 plan when the cap is reached; the design keeps the
  sign-in codes first (the weekly report has its own cap and is paced, below). The owner (2026-12-11): "when we reach
  it, I'll pay $20" — so the caps' defaults fit the free plan, and raising them is a config change with the paid
  plan.
- **Layering:** `billing/lifecycle` runs only with billing on (hosted); the weekly report must also work on a
  self-host with mail configured, so it cannot live in billing. `notify` and `billing` are both layer 5 and may not
  import each other.
- **Invariants (root AGENTS.md):** a setting is a command (2); every data change is a mutation through the sync
  engine (3), including the one-click unsubscribe's change of the setting; `proto/` changes are additive (9).
- **Time:** only the owner's account has `user_settings.timezone` today; the other accounts have none. Every timed
  task stores its IANA zone.
- **"Opened the app"** is the user's last activity, `greatest(max(session.last_seen_at), max(applied_mutation.created_at)
  of the owner's workspace)`: any authenticated HTTP request — web, and the native clients' bearer tokens (ADR 0044)
  alike — refreshes the session at most hourly (`identity/session`, `touchEvery`), but edits travel over a long-lived
  sync WebSocket that makes no HTTP request, so the latest client push counts too. Not the change log: the server
  writes changes of its own (a calendar sync every few minutes, the entitlement, the unsubscribe), which would keep a
  calendar user "active" forever; `applied_mutation` is written only by client pushes.
- **Voice:** the owner's voice guide (kept privately) is his approved voice for posts; the mails follow it, and every
  text is checked against its list of banned phrases before the merge, as a local step, never a CI job.

## Approaches

1. **Everything in billing:** the weekly report as one more lifecycle kind. Fastest, but no self-host user would get
   it, and `lifecycle_mail` is "at most once per account and kind", which a weekly mail is not.
2. **Split by meaning (chosen):** the quiet-user nudges are new kinds in `billing/lifecycle` (they are about the trial
   and the sale); the weekly report is a product feature in `notify`, with its own hourly loop, its own record of
   sends, a user setting and a one-click unsubscribe. Works on self-host.
3. **As 2, but the report sent by `cmd/worker`** (a cron job like `trash-purge`). Separates load, but hitting 9:00 in
   every zone from a nightly job is awkward, and at today's volume there is no load to separate.

The owner chose 2 ("Да, второй вариант, идём так").

## Part 1 — the quiet-user nudges (`billing/lifecycle`)

Three new kinds in `lifecycle_mail` (a migration widens its `kind` check), plain text, from "Dima from todopia",
`Reply-To` hello@todopia.app, with the opt-out line and `List-Unsubscribe` like the activation mail (they honour
`lifecycle_mail_off`).

| Kind | Due | Sent only if |
|---|---|---|
| `quiet_day3` | sign-up + 3 days | activated, still `TRIAL`, not opened for ≥ 48 h |
| `quiet_day6` | sign-up + 6 days | same |
| `quiet_day9` | sign-up + 9 days | same |

- "Not opened for ≥ 48 h" is `now − last activity ≥ 48 h` (the "Opened the app" constraint above), read in
  `LifecycleCandidates` (one more column). A user who opens the app gets none: a daily user receives no nudge at all.
- A nudge that is due while its condition fails is **dropped**, not held (it is not re-checked later): a user who
  was active on day 3 and went quiet on day 5 gets `quiet_day6`, not a late `quiet_day3`. `MaxLate` (48 h) still
  applies.
- At most one nudge per 48 h: a due nudge **waits** while another `quiet_*` mail was sent to the user less than 48 h
  ago (covers an outage that makes two due at once; the nudges are 72 h apart, so a window of 72 h would drop day 6
  whenever day 3 went out a few seconds late — agent's call after the builder check). `MaxLate` still drops it if
  the wait runs past 48 h late.
- No two retention mails within 24 hours: a hello, activation or quiet mail **waits** while the weekly report went
  out to the user less than 24 h ago (`MaxLate` still drops it); the weekly loop holds a user who got one of them in
  the last 24 h for the tick, without writing a row, so a later tick in the 09:00–12:00 window sends the week, and a
  hold that outlasts the window leaves that week unsent (logged). The trial notices neither wait nor hold.
- The never-activated users keep `activation_day1` / `activation_day3`; the two series never overlap (one needs
  `activated`, the other its absence).

**Content, one idea per mail** (drafts written in the owner's voice, approved by the owner before the merge; these are
the ideas, not the texts):

- **Day 3 — the two-minute plan.** His own planning method: tonight, drag tomorrow's three things onto the
  calendar; that's it. The link is plain `/app` (the week view shows tomorrow; a "go to date" link is not part of
  this work — agent's call).
- **Day 6 — one trick.** A thing people miss: ⌘K does everything / drag to stretch over days / import from TickTick.
  One, with a single line on why it's nice.
- **Day 9 — the honest question.** Marc Lou's move from the examples the owner sent: "Yes, this e-mail is automated.
  But when you hit reply, it's me who reads it. What's the one thing missing for you?"

The 30-minute hello gets the same honesty line (its text changes; the owner approves it with the rest).

## Part 2 — the weekly report (`notify/weekly`, a new package)

### What it is

An HTML e-mail (with a plain-text alternative), every Monday at 09:00 in the user's zone, about the week that just
ended (Monday–Sunday in that zone; `week_start` does not move the send day — Monday is when people plan). From:
hosted, "Dima from todopia" (`TP_MAIL_PERSONAL_FROM`); self-host, the instance's `TP_MAIL_FROM`. Reply-To as the
lifecycle mail on hosted, none on self-host. **Two voices of one template:** with `TP_MAIL_PERSONAL_FROM` set, the
personal sign-off ("— Dima") and the P.S. asking for a reply; without it (self-host), no sign-off line and no P.S.,
signed "todopia" (agent's call).

Its sections, top to bottom: "your week as a todopia calendar", the owner's chosen design B (2026-12-11; the mockup
and the previews live in the maintainer's notes, `worker weekly-preview` renders it):

```
┌─ a white rounded card on a warm grey page ───────────────────────────────┐
│ YOUR WEEK · DEC 7 – 13                                                    │
│ You closed 23 tasks. ▲ 35%          (▼ N% orange; ±0% muted; none w/o last week)
│ 🔥 6 days in a row · best streak 9 · Wednesday was your big day           │
│                                                                           │
│  MON    TUE    WED▒   THU    FRI    SAT    SUN                            │
│   7      8      9▒    10     11     12     13                             │
│ ▌Stand ▌Design▌Ship▒ ▌Plan  ▌Demo  ▌Market rest 🌙                        │
│ ▌Write ▌Fix   ▌Team▒ ▌Swim  ▌Gym                                          │
│ …      …      …    ▒ …      …                                             │
│               +1 more▒                                                    │
│ (each done task a pill in its list's colour, struck through; ≤ 6 a day,   │
│  then "+N more"; the busiest day's column highlighted)                    │
│                                                                           │
│ ■ Work 11      ■ Health 7      ■ Home 5                                   │
└───────────────────────────────────────────────────────────────────────────┘
Next week: 8 tasks planned so far. Two minutes now and Monday starts easy.

[ Open next week → ]

— Dima
P.S. What's missing in todopia for you? Hit reply, I read every one.

Weekly report · turn it off · or in todopia: Settings / ⌘K "Weekly report e-mail"
```

The plain-text part says the same with a line per day ("Mon 7 — Standup, Write spec, Review PR, Gym", "Sun 13 —
rest"). Titles are cut to 18 characters, each word to 9 (no word ever breaks inside itself), and escaped (they are
user data). On a phone (a `<style>` media query under 480 px; clients that strip it keep the columns) the week stacks:
a row a day, "WED 9" and its pills wrapping by words.

- **Done tasks keep their list colour** (the owner reviews his week by the colours of done tasks).
- **Numbers** (all in the user's zone, from `task.completed_at`, live tasks of status `done`, not trashed):
  tasks done this week and last week (the change in %, hidden when last week was 0); each day's done tasks (titles
  and list colours, in completion order); the top three lists by done count; the **streak** — the longest run of consecutive days with ≥ 1 task done
  inside this week (so a free Sunday does not erase a five-weekday run; agent's call) — and the best run ever, both
  over completion dates in the user's zone; **next week**: tasks scheduled in the coming Monday–Sunday (timed and all-day, to do, live) and its busiest
  day.
- **A quiet week** (0 done) gets a short, kind variant instead of zeros: the card with "Quiet week." and "Want to
  plan the next one in two minutes?" with next week's planned count if any, no calendar and no legend, then the button. **After three quiet reports in a
  row the report pauses** until a task is completed after the last quiet week (a Monday-morning completion before the
  send resumes that Monday's report, which covers the week before and so is still quiet; the completion counts in the
  NEXT report, the week it lies in) — no mail to someone who left: the anti-spam rule.
- **The first report** waits until the account is at least 3 days old on that Monday (a Sunday sign-up gets its first
  report a week later).
- **The button** links to `/app` with `?utm_source=email&utm_medium=weekly&utm_campaign=weekly` (the funnel already
  reads UTM on visits; no pixel, no click redirect). The nudges' links carry
  `?utm_source=email&utm_medium=nudge&utm_campaign=<kind>` (`quiet_day3`, `quiet_day6`, `quiet_day9`).

### The setting

- `user_settings.weekly_report_off boolean NOT NULL DEFAULT false` (migration), synced like every other preference:
  proto field (additive), `sync/entity/user_settings.go`'s allowed set, the three clients' models.
- A command on the web (`⌘K` "Weekly report: on/off", in Settings → Notifications or the closest existing group), and
  the matching setting on Android and iOS (their settings screens; parity per their `AGENTS.md`).
- **One-click unsubscribe** (`List-Unsubscribe` + `List-Unsubscribe-Post`, and the footer link): a signed token like
  `billing/lifecycle`'s (HMAC over the user id; its own domain string so a lifecycle token cannot turn the report off
  and vice versa). The token code moves to a layer that both can import (a small `platform` helper) rather than being
  copied — the builder's call where exactly. **The key:** `TP_MAIL_UNSUBSCRIBE_KEY` when set (hosted); otherwise a
  random 32-byte key generated once and stored in the database (a one-row table, created on first use), so a
  self-host that upgrades gets the report with no new variable (agent's call). The route applies **a server-originated mutation** of
  `weekly_report_off = true` through the sync engine (as the server-side import does, ADR 0037), so every open client
  sees the change. The confirm page (GET) changes nothing; the POST does.
- `lifecycle_mail_off` does not turn the report off, and the report's unsubscribe does not stop the trial mail: two
  different lists, each with its own link.

### The loop

- `notify/weekly.Loop`, started in `cmd/server` when a mail sender other than the log sender is configured (dev: the
  log sender, so the e2e can read it) and `TP_MAIL_WEEKLY` is not `off`. Ticks at once and every 5 minutes.
- A tick finds the users for whom it is now Monday between 09:00 and 12:00 local and who have no `weekly_report` row
  for that week: `weekly_report (user_id, week_start date, status, attempts, claimed_until, sent_at, PRIMARY KEY
  (user_id, week_start))`, the claim / lease / idempotency pattern of `lifecycle_mail` (Resend `Idempotency-Key:
  weekly/<user>/<week>`). Past 12:00 the week is skipped, never sent late on Tuesday. A tick outside Sunday 19:00 –
  Tuesday 00:00 UTC (the only span in which any zone, UTC−12…+14, has Monday 09:00–12:00) reads nothing.
- **The zone:** `user_settings.timezone`, else the zone of the user's most recently updated timed task, else UTC. (A
  separate, small fix to make every client write `user_settings.timezone` is a follow-up, not part of this work.)
- **Who gets it:** not `weekly_report_off`, a verified e-mail, the account ≥ 3 days old, not paused by three quiet
  weeks, no retention mail of `billing/lifecycle` in the last 24 hours (Part 1). On hosted, an account without access (trial ended, unpaid) still gets it: its data is readable and the
  report is a reason to come back and pay (its button leads to the app, where the paywall explains).
- **Pacing:** sends paced 2 s apart (the lifecycle loop's 1 s and this 2 s leave the sign-in codes half of Resend's
  2 requests a second), newest accounts first (over the cap, the trial users get theirs), and capped by
  `TP_MAIL_WEEKLY_DAILY_CAP` (default 30 so that, with the lifecycle loop's 60, codes keep their room on Resend's free
  100 a day; hosted raises it to a few thousand with the $20 plan; 0 = none); over the cap the rest of that day's
  reports are skipped for the week (logged with a count), so sign-in codes never starve.
- The stats are read in one query per user (or one batched query per tick), never touching the sync hot path.
- Logs carry user ids and week starts, never an address.

### Layering

- `notify/weekly` (layer 5, inside `notify`): may import `platform/db/q`, `platform/mail`, `planner` (zones),
  the shared token helper; must not import `billing`, `api`. Added to `internal/platform/arch/layering` and depguard;
  `notify/AGENTS.md` gains its section.
- The unsubscribe route lives in `api` (beside `billingapi`'s), importing `notify/weekly` and `sync`.

## Testing

- `billing/lifecycle`: `Decide` cases for each quiet kind (due / not due, opened recently → drop, not activated →
  drop, paid → drop, one per 72 h, opt-out); the loop's integration test gains a quiet user and an active user over
  14 days (the active one receives no nudge).
- `notify/weekly`: pure stats (week bounds across DST, streak, quiet week, colours per day, next week) as unit tests;
  the loop as integration tests with a fake clock and fake sender (sent once per week across two ticks and two loops,
  09:00 local in two zones, skipped after 12:00, paused after three quiet weeks and resumed by a completion, the cap,
  the opt-out); templates render (HTML and text) for a full and a quiet week; the unsubscribe route flips the setting
  through a mutation that a connected client receives.
- Web: the command toggles the setting (unit) and the setting survives a reload (e2e). Android / iOS: the setting's
  UI test per their gates.
- Every template text passes the owner's voice check (his list of banned phrases) as a **local step before the
  merge**, noted in the PR. It is not a CI job: the voice guide is private and stays out of the public repository
  (agent's call).

## Rollout

- The owner approves every text (nudges, hello change, report copy) and the report's look on localhost (the
  `scripts`' log sender capture rendered in a browser) before the merge.
- Deploy with the owner's yes. Hosted deploys run with `TP_MAIL_WEEKLY=off` (the operator's switch: `on`, the default,
  | `off`) until the owner has seen his own report via `worker weekly-report --user <id> --now`; then on.

## Left to the builder

The exact query shapes and indexes; where the token helper lives in `platform`; the HTML template engine (Go's
`html/template` with inline styles, table layout, dark-mode-safe colours, ≤ 100 KB so Gmail does not clip it); the
settings group name on each client; the dev command's flags.
