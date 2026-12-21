# billing/lifecycle

- **What:** billing's lifecycle mail (spec `docs/specs/2026-12-04-billing-design.md` §5.8): ten kinds (the three `quiet_day3/6/9` and the two pass notices below), each at most
  once per account (one `lifecycle_mail` row per account and kind; a pass notice once per end of access, its row keyed by
  `ends_at` too — the epoch for every other kind, migration 00058): `personal_hello` (sign-up + 30 min),
  `activation_day1` / `activation_day3` (sign-up + 24 h / 72 h, only while never activated and not paid),
  `trial_ending` (trial end − 3 days, still `TRIAL`), `trial_ended` (the trial's end, still `TRIAL`), and the year pass
  notices (pay once, ADR 0088) `pass_ending` (the end of access − `PassEndingLead`, 7 days) and `pass_ended` (the end of
  access), from a `year_pass` entitlement's `access_until` (the stacked chain's end, never an inner pass's), sent only
  while the plan is still `year_pass` (a Lifetime since drops them); like the trial notices they ignore the opt-out and
  the retention gap, and their idempotency key carries the end's Unix time (next year's notice is another mail). Plain text
  only, `From` = `TP_MAIL_PERSONAL_FROM` ("Dima from todopia <…>", the owner's own address), `Reply-To` = `TP_MAIL_REPLY_TO`
  (hello@todopia.app); never noreply.
- **Layer:** 5 (inside billing). **May import:** `billing` (the `Offer` type: the Lifetime's price and Pro's),
  `billing/ladder`, `platform/config` (`SecretKey`), `platform/db/q`, `platform/mail`. **Must not import:** api, notify, imports, calendars; nothing in
  billing imports it (`cmd/server` and `api/billingapi` do).
- **Files:**
  - `schedule.go` (pure): `Candidate`, `Decide(c, now, sentToday, cap)` → `Send | Wait | Drop | Skip`. Not due →
    Wait; the condition gone (opted out, activated, paid, no longer / not yet the trial, no address, attempts
    spent) or more than `MaxLate` (48 h) late → Drop; at or over the day's cap (`cap > 0`) the personal mail →
    Skip for good, the others → Wait for the next UTC day. Day 1 is dropped once day 3 is due (sign-up + 72 h), so
    the two never go back to back after an outage. The trial notices ignore the opt-out. No two retention mails within
    `RetentionGap` (24 h): every kind but the trial notices waits while the weekly report (`notify/weekly`, the
    candidate's `LastWeeklySent` = `max(weekly_report.sent_at)` of sent rows) went out less than 24 h ago; `MaxLate`
    still drops it. The weekly loop keeps the same gap from these mails.
  - Quiet nudges (`quiet_day3` / `quiet_day6` / `quiet_day9`, sign-up + 3 / 6 / 9 days): only for an activated account
    on the trial, not opted out, whose last activity (`greatest(max(session.last_seen_at), max(applied_mutation.created_at) of the owner's workspaces)`: the session is refreshed by HTTP requests only, edits ride a long-lived WebSocket; `applied_mutation` is written only by client pushes, never by `ApplySystem`, so the server's own changes — a calendar sync every few minutes, the entitlement, the unsubscribe — are not activity; index `applied_mutation_workspace_created_idx`, migration 00045) is 48 h old (`QuietAfter`; never seen counts as
    quiet); `QuietGap` (48 h) between two nudges, a nudge inside it → Wait (the candidate query carries `LastSeen` and
    `LastQuietSent`). Migration 00045 widens the kind check. One idea per mail (retention spec Part 1): day 3 the two-minute plan for
    tomorrow, day 6 the ⌘K palette, day 9 the honest question ("What's the one thing missing for you?"); their app link
    carries `NudgeUTM(kind)` (`?utm_source=email&utm_medium=nudge&utm_campaign=<kind>`, set in `loop.go`), the other kinds' stays plain.
  - `templates.go`: `Compose(kind, Envelope, Data)`. The personal body starts with `PersonalLine` ("Hi, I'm Dima, I
    made todopia. Can I help you get started?"), then `HonestyLine` ("Yes, this e-mail is automated. But when you hit
    reply, it comes straight to me, and I read every one."). Every text is in the owner's voice and passes the voice
    kit's lint before it changes; the owner approves the copy. The personal and activation mail end with the opt-out line and
    carry `List-Unsubscribe: <url>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`; the trial notices never
    (they are about the account). The trial notices offer the Founding Lifetime, named "Lifetime Pro" as on the
    landing (owner 2026-12-01: no "Founding" in the name), at the ladder's price at send time with the seats left at
    it and the next price ("- Lifetime Pro: $49 once, yours for good. 25 left at this price, then $59."; at the cap
    no next price; omitted when sold out), then a year once ("- One year: $29 once, no subscription."; the pass
    notices, which offer the same, say "- Another year: …"); no mail offers a subscription (ADR 0088).
  - `loop.go`: `Loop.Run(ctx)` passes at once and every minute (`Tick`): one query `LifecycleCandidates(now, now −
    7 days)` (sign-ups of `billing_account.source = 'signup'` only — the reconcile's older accounts get no personal
    or activation mail — and every account's trial end; "activated" = the funnel's `app_user.activated_at`, which
    `growth/funnel` sets on the first live, scheduled non-note task or an import that created rows, once and never
    cleared: an undone import still counts), the day's
    count `CountLifecycleSentSince(UTC midnight)`, then `Decide` per row. Drop / Skip close the row
    (`CloseLifecycleMail`, never over a sent one); Send claims one attempt for a lease (`ClaimLifecycleMail` sets
    `claimed_until` = now + `DefaultLease` 2 min: the first by `INSERT … ON CONFLICT`, a retry by the attempt count
    it saw once the last lease ran out; the candidates skip a row under lease), sends with `Idempotency-Key:
    lifecycle/<user>/<kind>` (Resend dedupes a retry after a lost answer), then `MarkLifecycleMailSent`. Two passes
    (two servers, or a pass during another's send) never send the same mail (`TestConcurrentTicksSendOnce`). A
    failed send stays `pending` under its lease and is tried on the first tick after it; the third failure drops
    it; a crash between the send and the mark is retried after the lease. Sends are paced (`DefaultPace` 1 s: Resend's 2 requests a second are shared with the codes).
    A send in flight finishes past a cancel, so its outcome is recorded.
  - `unsubscribe.go`: `Token(key, user)` = base64url(user id ‖ HMAC-SHA256(key, domain ‖ user id)[:16]),
    `ParseToken` (`hmac.Equal`, `ErrBadToken`), `UnsubscribeURL(origin, key, user)` (`/api/mail/unsubscribe?t=`),
    `Unsubscriber.Check(token)` (the confirm page: changes nothing), `Unsubscriber.Unsubscribe(ctx, token)` sets
    `app_user.lifecycle_mail_off` (an unknown account is no error). The key is `TP_MAIL_UNSUBSCRIBE_KEY` (required
    with `TP_MAIL_PERSONAL_FROM`), held as `config.SecretKey` in `Loop.Key` and `Unsubscriber.Key` so no `%v`
    prints it.
- **Invariants:** sign-up codes never go through the loop, so they never count against the cap and are never
  delayed by it (`TP_MAIL_LIFECYCLE_DAILY_CAP`, default 60, 0 = no cap). Logs carry user ids and kinds, never an
  address. The loop runs only when `TP_MAIL_PERSONAL_FROM` is set (`cmd/server`'s `newLifecycle`); with billing
  off there is no `billing_account`, so nothing is sent.
- **Tests:** `schedule_test.go` (`TestDecideEachKindDue`, `TestDecideEachKindNotDue`, `TestDecideLateDrop`,
  `TestDecideConditionGone`, `TestDecideCap`, `TestDecideDay1DroppedOnceDay3IsDue`, `TestDecideQuiet`, `TestDecideQuietNotDue`, `TestDecideWaitsAfterWeeklyReport`), `templates_test.go`
  (`TestTemplates`, `TestTemplatesQuiet`), `unsubscribe_test.go` (`TestToken`, `TestKeysNotPrinted`); `loop_integration_test.go` (dbtest, a fake sender): `TestLoopSendsOnceWithFakeSender` (two ticks
  at every step → one mail per kind), `TestLoopRetriesThenDrops`, `TestLoopDailyCap`,
  `TestActivatedAccountGetsNoActivationMail` (`activated_at` set), `TestPaidAccountGetsNoTrialMail`,
  `TestReconciledAccountGetsOnlyTrialMail`, `TestUnsubscribedGetsOnlyTrialNotices`, `TestLateMailDropped`,
  `TestDay1NotSentOnceDay3IsDue`, `TestConcurrentTicksSendOnce`, `TestQuietNudges` (also: only the nudges carry `NudgeUTM`, each with its own kind as the campaign), `TestQuietNudgeGap`, `TestQuietNudgeGapAfterOutage`, `TestQuietEditsCountAsActivity` (a client push), `TestQuietServerChangesDoNotCountAsActivity` (an `ApplySystem` change), `TestQuietNudgeWaitsAfterWeeklyReport`; the route's
  `TestUnsubscribe` in `api/billingapi`.
