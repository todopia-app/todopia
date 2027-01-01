// Command worker runs one-shot todopia subcommands.
package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"math"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"
	_ "time/tzdata" // IANA zones independent of the host

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/assistants/actions"
	"todopia/server/internal/billing"
	"todopia/server/internal/billing/paddle"
	"todopia/server/internal/growth/funnel"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/notify/queue"
	"todopia/server/internal/platform/blob"
	"todopia/server/internal/platform/config"
	"todopia/server/internal/platform/db"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/push"
	"todopia/server/internal/platform/umami"
	"todopia/server/internal/sync/attachments"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
	"todopia/server/internal/sync/lifephotos"
)

const usage = `usage: worker <command>

commands:
  migrate                     apply pending database migrations
  dev-session (--email <addr> [--show-completed] [--onboarding] | --stdio)
                              create a dev user, personal workspace and session; --show-completed turns the
                              user's "hide completed tasks" off (e2e's baseline); --stdio serves JSON-line
                              requests over stdin/stdout on one pool (refused when TP_ENV=prod)
  dev-seed                    bulk-load a serialized pb.Push of OP_CREATE mutations from stdin with COPY
                              (no change rows; for e2e fixtures before bootstrap; refused when TP_ENV=prod)
  dev-age-done --workspace <uuid> --days <n>
                              move the completion of a workspace's done tasks n days into the past (refused when TP_ENV=prod)
  dev-reminders-due --task <uuid>
                              make a task's reminders due now and wake the reminder loop (refused when TP_ENV=prod)
  dev-calendar-seed --email <addr>
                              write a connected Google account (work@example.com) with two calendars and this week's
                              meetings into a dev user's workspace (refused when TP_ENV=prod)
  dev-funnel-event --email <addr> --goal checkout|paid|refund [--product lifetime] [--amount 4900] [--currency USD]
                              send a billing funnel goal of a dev user to Umami, as billing will (refused when TP_ENV=prod)
  trash-purge                 purge trash batches older than 30 days (a production job, daily)
  attachment-gc               purge attachments unreferenced (or never uploaded) and life photos no record mentions for
                              more than 30 days (a production job, daily)
  blob-sweep                  delete the stored objects of every purged attachment now due (the server's loop does it continuously)
  storage-quota <email> <size|default>
                              set a user's attachment quota (<n>B|KB|MB|GB, 1024-based, e.g. 10GB) or clear the override
  billing-grant --email <addr> --lifetime
                              comp a Lifetime to an account (billing must be on)
  billing-events [--since <event id>]
                              replay Paddle's events (all it keeps, or those after the id) through the webhook's
                              processing; idempotent (billing must be on)
  dodo-payments (--id <payment id> | --days <n>)
                              read one payment, or the last days' of Chill's brand, from Dodo's API and apply what no
                              webhook brought; idempotent (TP_DODO_* must be set)
  dev-billing-set --email <addr> --access-until <RFC3339|none>
                              write an account's entitlement through the sync engine: a trial ending then (expired when
                              past) or, for none, a lifetime; for e2e (refused when TP_ENV=prod)
  prune                       delete old changes, applied mutations, expired sessions, email tokens and calendar connects
  vapid-keys                  print a fresh Web Push (VAPID) key pair for server/.env.local (needs no environment)
  weekly-preview --out <file> [--variant full|quiet|selfhost]
                              write the weekly report of a made-up week as HTML, for a look in the browser (needs no
                              environment)
  weekly-report --user <uuid> --now
                              send one account's weekly report of the week that ended at its last Monday now, outside
                              the Monday window and the daily cap, through the configured sender; records the week, so
                              the server's loop does not send it again
  blob-setup [--create]       apply the attachment bucket's CORS rule (TP_BLOB_CORS_ORIGINS); create the bucket first
                              in dev or with --create (the self-host's own SeaweedFS)
  blob-check --origin <url>   check the attachment bucket end to end as a browser at <url> would use it
`

// changesRetention is how long the change log is kept; a client offline for
// longer re-bootstraps. appliedRetention is much longer so that a client that
// was offline for more than changesRetention with a lost ack cannot re-apply an
// old mutation.
const (
	changesRetention = 30 * 24 * time.Hour
	appliedRetention = 365 * 24 * time.Hour
	// trashRetention is how long a deleted batch stays restorable (foundation §5.2).
	trashRetention = 30 * 24 * time.Hour
	// assistantClientRetention is how long a dynamically registered assistant client no grant uses is kept (ADR 0071).
	assistantClientRetention = 30 * 24 * time.Hour
)

// noopPub is the publisher for one-shot commands: the worker has no hub.
type noopPub struct{}

func (noopPub) Publish(uuid.UUID, []*pb.Change) {}
func (noopPub) Reset(uuid.UUID)                 {}

func run(ctx context.Context, args []string, getenv func(string) string, stdout, stderr io.Writer) int {
	return runWithStdin(ctx, args, getenv, bytes.NewReader(nil), stdout, stderr)
}

func runWithStdin(ctx context.Context, args []string, getenv func(string) string, stdin io.Reader, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		_, _ = fmt.Fprint(stderr, usage)
		return 2
	}
	if args[0] == "vapid-keys" {
		// Before config.Load: it needs no environment (a fresh checkout has no keys yet).
		if len(args) != 1 {
			_, _ = fmt.Fprint(stderr, usage)
			return 2
		}
		return runVapidKeys(stdout, stderr)
	}
	if args[0] == "weekly-preview" {
		// Before config.Load, as vapid-keys: it renders a fixture and touches no database.
		return runWeeklyPreview(args[1:], stdout, stderr)
	}
	var cmd func(context.Context, config.Config, []string, io.Writer, io.Writer) int
	switch args[0] {
	case "migrate":
		cmd = runMigrate
	case "dev-session":
		cmd = runDevSession
	case "dev-seed":
		if len(args) != 1 {
			_, _ = fmt.Fprint(stderr, usage)
			return 2
		}
		cfg, err := config.Load(getenv)
		if err != nil {
			_, _ = fmt.Fprintln(stderr, err)
			return 1
		}
		return runDevSeed(ctx, cfg, stdin, stdout, stderr)
	case "dev-age-done":
		cmd = runDevAgeDone
	case "dev-reminders-due":
		cmd = runDevRemindersDue
	case "dev-calendar-seed":
		cmd = runDevCalendarSeed
	case "dev-funnel-event":
		cmd = runDevFunnelEvent
	case "prune":
		cmd = runPrune
	case "trash-purge":
		cmd = runTrashPurge
	case "attachment-gc":
		cmd = runAttachmentGC
	case "blob-sweep":
		cmd = runBlobSweep
	case "storage-quota":
		cmd = runStorageQuota
	case "billing-grant":
		cmd = runBillingGrant
	case "billing-events":
		cmd = runBillingEvents
	case "dodo-payments":
		cmd = runDodoPayments
	case "dev-billing-set":
		cmd = runDevBillingSet
	case "weekly-report":
		cmd = runWeeklyReport
	case "blob-setup":
		cmd = runBlobSetup
	case "blob-check":
		cmd = runBlobCheck
	default:
		_, _ = fmt.Fprint(stderr, usage)
		return 2
	}
	// --create is the one flag blob-setup takes (the self-host creates its own bucket; production's is made by hand).
	setupCreate := args[0] == "blob-setup" && len(args) == 2 && args[1] == "--create"
	if !setupCreate && (args[0] == "migrate" || args[0] == "prune" || args[0] == "trash-purge" || args[0] == "blob-setup" ||
		args[0] == "attachment-gc" || args[0] == "blob-sweep") {
		if len(args) != 1 {
			_, _ = fmt.Fprint(stderr, usage)
			return 2
		}
	}
	rest := args[1:]
	if args[0] == "dev-session" {
		// Validate flags before touching config so usage errors do not depend on the environment.
		email, showCompleted, onboarding, stdioMode, ok := parseDevFlags(rest)
		if !ok {
			_, _ = fmt.Fprint(stderr, usage)
			return 2
		}
		if stdioMode {
			cfg, err := config.Load(getenv)
			if err != nil {
				_, _ = fmt.Fprintln(stderr, err)
				return 1
			}
			return runDevSessionStdio(ctx, cfg, stdin, stdout, stderr)
		}
		rest = []string{email, strconv.FormatBool(showCompleted), strconv.FormatBool(onboarding)}
	}
	if args[0] == "dev-age-done" {
		ws, days, ok := parseAgeFlags(rest)
		if !ok {
			_, _ = fmt.Fprint(stderr, usage)
			return 2
		}
		rest = []string{ws.String(), strconv.Itoa(days)}
	}
	if args[0] == "dev-reminders-due" {
		id, ok := parseTaskFlag(rest)
		if !ok {
			_, _ = fmt.Fprint(stderr, usage)
			return 2
		}
		rest = []string{id.String()}
	}
	if args[0] == "dev-calendar-seed" {
		email, ok := parseEmailFlag(rest)
		if !ok {
			_, _ = fmt.Fprint(stderr, usage)
			return 2
		}
		rest = []string{email}
	}
	if args[0] == "storage-quota" {
		email, bytes, err := parseQuotaArgs(rest)
		if err != nil {
			_, _ = fmt.Fprintln(stderr, err)
			_, _ = fmt.Fprint(stderr, usage)
			return 2
		}
		rest = []string{email, strconv.FormatInt(bytes, 10)}
	}
	if args[0] == "billing-grant" {
		email, ok := parseGrantFlags(rest)
		if !ok {
			_, _ = fmt.Fprint(stderr, usage)
			return 2
		}
		rest = []string{email}
	}
	if args[0] == "dodo-payments" {
		id, days, ok := parseDodoFlags(rest)
		if !ok {
			_, _ = fmt.Fprint(stderr, usage)
			return 2
		}
		rest = []string{id, strconv.Itoa(days)}
	}
	if args[0] == "billing-events" {
		since, ok := parseEventsFlags(rest)
		if !ok {
			_, _ = fmt.Fprint(stderr, usage)
			return 2
		}
		rest = []string{since}
	}
	if args[0] == "dev-billing-set" {
		email, until, ok := parseBillingSetFlags(rest)
		if !ok {
			_, _ = fmt.Fprint(stderr, usage)
			return 2
		}
		rest = []string{email, until}
	}
	if args[0] == "weekly-report" {
		user, ok := parseWeeklyReportFlags(rest)
		if !ok {
			_, _ = fmt.Fprint(stderr, usage)
			return 2
		}
		rest = []string{user.String()}
	}
	if args[0] == "blob-check" {
		origin, ok := parseOriginFlag(rest)
		if !ok {
			_, _ = fmt.Fprint(stderr, usage)
			return 2
		}
		rest = []string{origin}
	}
	cfg, err := config.Load(getenv)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	return cmd(ctx, cfg, rest, stdout, stderr)
}

// runVapidKeys prints a fresh VAPID key pair as the two lines to paste into server/.env.local (with
// a TP_VAPID_SUBJECT=mailto:… of one's own) or the production environment file.
func runVapidKeys(stdout, stderr io.Writer) int {
	pub, priv, err := push.GenerateVAPIDKeys()
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	_, _ = fmt.Fprintf(stdout, "TP_VAPID_PUBLIC_KEY=%s\nTP_VAPID_PRIVATE_KEY=%s\n", pub, priv)
	return 0
}

func runMigrate(ctx context.Context, cfg config.Config, _ []string, stdout, stderr io.Writer) int {
	if err := db.Migrate(ctx, cfg.DatabaseURL); err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	_, _ = fmt.Fprintln(stdout, "migrations applied")
	return 0
}

// parseDevFlags returns the normalized (trimmed, lowercased) --email, --show-completed, --onboarding and --stdio.
func parseDevFlags(args []string) (string, bool, bool, bool, bool) {
	fs := flag.NewFlagSet("dev-session", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	email := fs.String("email", "", "user email")
	showCompleted := fs.Bool("show-completed", false, "turn the user's hide_completed off")
	onboarding := fs.Bool("onboarding", false, "leave the welcome tour pending (by default the account has skipped it)")
	stdioMode := fs.Bool("stdio", false, "serve JSON-line requests over stdin/stdout")
	if err := fs.Parse(args); err != nil || fs.NArg() != 0 {
		return "", false, false, false, false
	}
	addr := strings.ToLower(strings.TrimSpace(*email))
	if *stdioMode {
		return "", false, false, true, addr == "" && !*showCompleted && !*onboarding
	}
	return addr, *showCompleted, *onboarding, false, addr != ""
}

// parseAgeFlags returns the --workspace and the positive --days of dev-age-done.
func parseAgeFlags(args []string) (uuid.UUID, int, bool) {
	fs := flag.NewFlagSet("dev-age-done", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	workspace := fs.String("workspace", "", "workspace id")
	days := fs.Int("days", 0, "days to move completions into the past")
	if err := fs.Parse(args); err != nil || fs.NArg() != 0 {
		return uuid.Nil, 0, false
	}
	ws, err := uuid.Parse(*workspace)
	if err != nil || *days <= 0 || *days > 36500 {
		return uuid.Nil, 0, false
	}
	return ws, *days, true
}

// runDevAgeDone backdates completed_at of a workspace's done tasks so e2e can make old completed
// tasks (the server owns completion dates). It writes no change rows: run it before a client
// bootstraps. Refused when TP_ENV=prod.
func runDevAgeDone(ctx context.Context, cfg config.Config, args []string, stdout, stderr io.Writer) int {
	if cfg.Env == "prod" {
		_, _ = fmt.Fprintln(stderr, "dev-age-done is disabled when TP_ENV=prod")
		return 1
	}
	ws := uuid.MustParse(args[0]) // normalized by parseAgeFlags
	days, _ := strconv.Atoi(args[1])

	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	defer pool.Close()
	n, err := q.New(pool).DevAgeDoneTasks(ctx, q.DevAgeDoneTasksParams{WorkspaceID: pgtype.UUID{Bytes: ws, Valid: true}, Days: int32(days)})
	if err != nil {
		_, _ = fmt.Fprintln(stderr, fmt.Errorf("age done tasks: %w", err))
		return 1
	}
	_, _ = fmt.Fprintf(stdout, "aged %d done tasks by %d days\n", n, days)
	return 0
}

// parseTaskFlag returns the --task of dev-reminders-due.
func parseTaskFlag(args []string) (uuid.UUID, bool) {
	fs := flag.NewFlagSet("dev-reminders-due", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	task := fs.String("task", "", "task id")
	if err := fs.Parse(args); err != nil || fs.NArg() != 0 {
		return uuid.Nil, false
	}
	id, err := uuid.Parse(*task)
	return id, err == nil
}

// runDevRemindersDue makes a task's reminder_queue rows due now (leases cleared) and notifies the
// reminder loop, so e2e gets a push without waiting for a real fire (spec §5.9, A38). It writes no
// change rows. Refused when TP_ENV=prod.
func runDevRemindersDue(ctx context.Context, cfg config.Config, args []string, stdout, stderr io.Writer) int {
	if cfg.Env == "prod" {
		_, _ = fmt.Fprintln(stderr, "dev-reminders-due is disabled when TP_ENV=prod")
		return 1
	}
	id := uuid.MustParse(args[0]) // normalized by parseTaskFlag

	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	defer pool.Close()
	var n int64
	err = pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		qs := q.New(tx)
		var err error
		if n, err = qs.DevMakeRemindersDue(ctx, q.DevMakeRemindersDueParams{Now: pgtype.Timestamptz{Time: time.Now(), Valid: true}, TaskID: pgtype.UUID{Bytes: id, Valid: true}}); err != nil {
			return fmt.Errorf("make reminders due: %w", err)
		}
		if err := qs.NotifyReminders(ctx); err != nil {
			return fmt.Errorf("notify reminders: %w", err)
		}
		return nil
	})
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	_, _ = fmt.Fprintf(stdout, "due %d reminders\n", n)
	return 0
}

// runDevSession finds or creates a password-less user with a personal workspace and prints a new
// session for it. With --show-completed it sets the user's user_settings.hide_completed to false
// (a new user starts with it on): the e2e suites' baseline, where every list shows its "Completed"
// block. Like dev-age-done it writes no change row, so it is for a workspace no client has
// bootstrapped yet: the bootstrap reads the table, and a client's cursor starts at its sync_id, past
// the settings row's CREATE change. Refused when TP_ENV=prod.
func runDevSession(ctx context.Context, cfg config.Config, args []string, stdout, stderr io.Writer) int {
	if cfg.Env == "prod" {
		_, _ = fmt.Fprintln(stderr, "dev-session is disabled when TP_ENV=prod")
		return 1
	}
	addr := args[0] // normalized by parseDevFlags
	showCompleted := args[1] == "true"
	onboarding := len(args) > 2 && args[2] == "true"

	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	defer pool.Close()

	fail := func(err error) int {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	qs := q.New(pool)
	eng := engine.New(pool, entity.Default(entity.Options{StorageQuotaDefault: cfg.StorageQuotaBytes, StorageQuotaPaid: cfg.StorageQuotaPaidBytes}), noopPub{}, time.Now)
	res, err := createDevSession(ctx, pool, qs, eng, session.NewStore(pool, time.Now), addr, showCompleted, onboarding)
	if err != nil {
		return fail(err)
	}
	line, err := json.Marshal(res)
	if err != nil {
		return fail(err)
	}
	_, _ = fmt.Fprintf(stdout, "%s\n", line)
	return 0
}

func runPrune(ctx context.Context, cfg config.Config, _ []string, stdout, stderr io.Writer) int {
	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	defer pool.Close()

	now := time.Now()
	changesCutoff := pgtype.Timestamptz{Time: now.Add(-changesRetention), Valid: true}
	appliedCutoff := pgtype.Timestamptz{Time: now.Add(-appliedRetention), Valid: true}
	var changes, muts, sessions, tokens, handoffs, connects, aReqs, aCodes, aToks, aGrants, aClients, aActions int64
	err = pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		qs := q.New(tx)
		var err error
		if changes, err = qs.PruneChanges(ctx, changesCutoff); err != nil {
			return fmt.Errorf("prune changes: %w", err)
		}
		if muts, err = qs.PruneAppliedMutations(ctx, appliedCutoff); err != nil {
			return fmt.Errorf("prune applied mutations: %w", err)
		}
		if sessions, err = qs.DeleteExpiredSessions(ctx); err != nil {
			return fmt.Errorf("delete expired sessions: %w", err)
		}
		if tokens, err = qs.DeleteExpiredEmailTokens(ctx); err != nil {
			return fmt.Errorf("delete expired email tokens: %w", err)
		}
		if handoffs, err = qs.DeleteExpiredAuthHandoffs(ctx); err != nil {
			return fmt.Errorf("delete expired oauth handoffs: %w", err)
		}
		if connects, err = qs.PruneCalendarConnect(ctx, pgtype.Timestamptz{Time: now, Valid: true}); err != nil {
			return fmt.Errorf("prune calendar connects: %w", err)
		}
		// The assistants' access (ADR 0071). Tokens go before grants so a grant's own cascade is not counted, and a
		// rotated or superseded refresh marker goes only past its own expires_at.
		nowTS := pgtype.Timestamptz{Time: now, Valid: true}
		if aReqs, err = qs.PruneAssistantRequests(ctx, nowTS); err != nil {
			return fmt.Errorf("prune assistant requests: %w", err)
		}
		if aCodes, err = qs.PruneAssistantCodes(ctx, nowTS); err != nil {
			return fmt.Errorf("prune assistant codes: %w", err)
		}
		if aToks, err = qs.PruneAssistantTokens(ctx, nowTS); err != nil {
			return fmt.Errorf("prune assistant tokens: %w", err)
		}
		if aGrants, err = qs.PruneAssistantGrants(ctx, nowTS); err != nil {
			return fmt.Errorf("prune assistant grants: %w", err)
		}
		if aClients, err = qs.PruneAssistantClients(ctx, q.PruneAssistantClientsParams{RegisteredBefore: pgtype.Timestamptz{Time: now.Add(-assistantClientRetention), Valid: true}, Now: nowTS}); err != nil {
			return fmt.Errorf("prune assistant clients: %w", err)
		}
		// The action log keeps 30 days (ADR 0072), as long as an action can be undone.
		if aActions, err = qs.PruneAssistantActions(ctx, pgtype.Timestamptz{Time: now.Add(-actions.Window), Valid: true}); err != nil {
			return fmt.Errorf("prune assistant actions: %w", err)
		}
		return nil
	})
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	_, _ = fmt.Fprintf(stdout, "pruned changes=%d applied_mutations=%d sessions=%d email_tokens=%d auth_handoffs=%d calendar_connects=%d assistant_requests=%d assistant_codes=%d assistant_tokens=%d assistant_grants=%d assistant_clients=%d assistant_actions=%d\n", changes, muts, sessions, tokens, handoffs, connects, aReqs, aCodes, aToks, aGrants, aClients, aActions)
	return 0
}

// runTrashPurge purges every trash batch deleted more than trashRetention ago (ADR 0016) through the
// sync engine, so connected clients and later pulls see the PURGE changes. The worker has no hub.
// The engine runs the reminder queue's hook as the server's does (A32): the purged tasks' queue rows
// go with them by cascade, and anything else the purge changes is recomputed.
func runTrashPurge(ctx context.Context, cfg config.Config, _ []string, stdout, stderr io.Writer) int {
	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	defer pool.Close()

	now := time.Now
	eng := engine.New(pool, entity.Default(entity.Options{StorageQuotaDefault: cfg.StorageQuotaBytes, StorageQuotaPaid: cfg.StorageQuotaPaidBytes}), noopPub{}, now)
	eng.OnApply(queue.New(now).Hook)
	st, err := eng.PurgeExpiredTrash(ctx, now().Add(-trashRetention))
	// The line comes first: what a run committed shows in the journal even when a workspace failed.
	_, _ = fmt.Fprintf(stdout, "purged workspaces=%d batches=%d rows=%d\n", st.Workspaces, st.Batches, st.Rows)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	return 0
}

// runAttachmentGC purges the attachments unreferenced, or never uploaded, for more than the grace
// period (spec A7) through the sync engine, so connected clients and later pulls see the PURGE
// changes; each purge enqueues its objects for the deletion loop (or blob-sweep). The worker has no hub. The life pages'
// photos no record has mentioned for as long go with them (ADR 0096); one half failing does not stop the other.
func runAttachmentGC(ctx context.Context, cfg config.Config, _ []string, stdout, stderr io.Writer) int {
	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	defer pool.Close()

	now := time.Now
	eng := engine.New(pool, entity.Default(entity.Options{StorageQuotaDefault: cfg.StorageQuotaBytes, StorageQuotaPaid: cfg.StorageQuotaPaidBytes}), noopPub{}, now)
	eng.OnApply(queue.New(now).Hook)
	n, err := attachments.GC(ctx, eng, pool, now())
	// The line comes first: what a run committed shows in the journal even when a chunk failed.
	_, _ = fmt.Fprintf(stdout, "purged attachments=%d\n", n)
	photos, perr := lifephotos.GC(ctx, pool, now())
	_, _ = fmt.Fprintf(stdout, "deleted life photos=%d\n", photos)
	if err = errors.Join(err, perr); err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	return 0
}

// runBlobSweep drains the object deletion outbox once (spec §5.6): the server's loop does this all
// the time; the command is for a server that is down and for the dev stand-in.
func runBlobSweep(ctx context.Context, cfg config.Config, _ []string, stdout, stderr io.Writer) int {
	s, err := openBlob(ctx, cfg)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	defer pool.Close()
	n, err := attachments.Sweep(ctx, pool, s, time.Now())
	_, _ = fmt.Fprintf(stdout, "deleted prefixes=%d\n", n)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	return 0
}

// parseQuotaArgs returns the normalized (trimmed, lowercased) email and the quota in bytes of
// storage-quota; "default" is 0 (clear the override).
func parseQuotaArgs(args []string) (string, int64, error) {
	if len(args) != 2 {
		return "", 0, errors.New("storage-quota takes an email and a size")
	}
	email := strings.ToLower(strings.TrimSpace(args[0]))
	if email == "" {
		return "", 0, errors.New("storage-quota: the email is empty")
	}
	if strings.EqualFold(args[1], "default") {
		return email, 0, nil
	}
	n, err := parseSize(args[1])
	return email, n, err
}

// sizeUnits are the suffixes parseSize accepts, longest first so "KB" is not read as "B".
var sizeUnits = []struct {
	suffix string
	bytes  int64
}{{"GB", 1 << 30}, {"MB", 1 << 20}, {"KB", 1 << 10}, {"B", 1}}

// parseSize reads <n>B, <n>KB, <n>MB or <n>GB (1024-based, case-insensitive, n a positive integer).
func parseSize(s string) (int64, error) {
	bad := fmt.Errorf("invalid size %q: want <n>B, <n>KB, <n>MB or <n>GB with a whole n above zero, or default", s)
	up := strings.ToUpper(strings.TrimSpace(s))
	for _, u := range sizeUnits {
		digits, ok := strings.CutSuffix(up, u.suffix)
		if !ok {
			continue
		}
		n, err := strconv.ParseInt(digits, 10, 64)
		if err != nil || n <= 0 || digits[0] == '+' {
			return 0, bad
		}
		if n > math.MaxInt64/u.bytes {
			return 0, fmt.Errorf("size %q is too large", s)
		}
		return n * u.bytes, nil
	}
	return 0, bad
}

// humanBytes writes n in the largest unit that holds it (exactly when it divides, else with one
// decimal): 1073741824 is "1 GB".
func humanBytes(n int64) string {
	for _, u := range sizeUnits[:3] {
		if n >= u.bytes {
			if n%u.bytes == 0 {
				return fmt.Sprintf("%d %s", n/u.bytes, u.suffix)
			}
			return fmt.Sprintf("%.1f %s", float64(n)/float64(u.bytes), u.suffix)
		}
	}
	return fmt.Sprintf("%d B", n)
}

// runStorageQuota sets (or, for default, clears) a user's attachment quota override (spec §5.5) and
// prints the old and the new value. The server reads the override at every attachment create.
func runStorageQuota(ctx context.Context, cfg config.Config, args []string, stdout, stderr io.Writer) int {
	email := args[0]                              // normalized by parseQuotaArgs
	bytes, _ := strconv.ParseInt(args[1], 10, 64) // 0 = default

	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	defer pool.Close()
	qs := q.New(pool)
	u, err := qs.GetUserByEmail(ctx, email)
	if errors.Is(err, pgx.ErrNoRows) {
		_, _ = fmt.Fprintln(stderr, "storage-quota: no user with that email address")
		return 1
	}
	if err != nil {
		_, _ = fmt.Fprintln(stderr, fmt.Errorf("user: %w", err))
		return 1
	}
	describe := func(override pgtype.Int8) string {
		if !override.Valid {
			return fmt.Sprintf("default (%s, %d bytes)", humanBytes(cfg.StorageQuotaBytes), cfg.StorageQuotaBytes)
		}
		return fmt.Sprintf("%s (%d bytes)", humanBytes(override.Int64), override.Int64)
	}
	next := pgtype.Int8{Int64: bytes, Valid: bytes > 0}
	if _, err := qs.SetStorageQuota(ctx, q.SetStorageQuotaParams{ID: u.ID, StorageQuotaBytes: next}); err != nil {
		_, _ = fmt.Fprintln(stderr, fmt.Errorf("set storage quota: %w", err))
		return 1
	}
	_, _ = fmt.Fprintf(stdout, "storage quota: %s → %s\n", describe(u.StorageQuotaBytes), describe(next))
	return 0
}

// parseGrantFlags returns the normalized (trimmed, lowercased) --email of billing-grant; --lifetime is required
// (the only grant there is).
func parseGrantFlags(args []string) (string, bool) {
	fs := flag.NewFlagSet("billing-grant", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	email := fs.String("email", "", "")
	lifetime := fs.Bool("lifetime", false, "")
	if err := fs.Parse(args); err != nil || fs.NArg() != 0 || !*lifetime || strings.TrimSpace(*email) == "" {
		return "", false
	}
	return strings.ToLower(strings.TrimSpace(*email)), true
}

// runBillingGrant comps a Lifetime to the account (billing spec §5.1): its billing_account's comp_lifetime, then the
// entitlement recomputed through the sync engine. The worker has no hub: connected devices see the change on their
// next pull or reconnect.
func runBillingGrant(ctx context.Context, cfg config.Config, args []string, stdout, stderr io.Writer) int {
	email := args[0] // normalized by parseGrantFlags
	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	defer pool.Close()
	now := time.Now
	eng := engine.New(pool, entity.Default(entity.Options{StorageQuotaDefault: cfg.StorageQuotaBytes, StorageQuotaPaid: cfg.StorageQuotaPaidBytes}), noopPub{}, now)
	eng.OnApply(queue.New(now).Hook)
	bill := billing.New(billing.Deps{Pool: pool, Engine: eng, Config: cfg.Billing, Now: now})
	if err := bill.GrantLifetime(ctx, email); err != nil {
		_, _ = fmt.Fprintln(stderr, "billing-grant:", err)
		return 1
	}
	_, _ = fmt.Fprintf(stdout, "billing-grant: %s now has a lifetime\n", email)
	return 0
}

// parseDodoFlags returns dodo-payments' --id or --days: exactly one of them.
func parseDodoFlags(args []string) (id string, days int, ok bool) {
	fs := flag.NewFlagSet("dodo-payments", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	fs.StringVar(&id, "id", "", "one payment of Dodo's (pay_…)")
	fs.IntVar(&days, "days", 0, "every payment of the last n days")
	if err := fs.Parse(args); err != nil || fs.NArg() > 0 {
		return "", 0, false
	}
	return id, days, (id != "") != (days > 0)
}

// runDodoPayments reads payments from Dodo's API and applies them, for events that never came (ADR 0113): what an event
// brought already changes nothing.
func runDodoPayments(ctx context.Context, cfg config.Config, args []string, stdout, stderr io.Writer) int {
	if cfg.Billing == nil || cfg.Billing.Dodo == nil {
		_, _ = fmt.Fprintln(stderr, "dodo-payments: TP_DODO_* is not set")
		return 1
	}
	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, "dodo-payments:", err)
		return 1
	}
	defer pool.Close()
	bill, done := replayBilling(cfg, pool, stderr)
	defer done()
	ours := 0
	if args[0] != "" {
		var ok bool
		if ok, err = bill.ReadDodoPayment(ctx, args[0]); ok {
			ours = 1
		}
	} else {
		var days int
		if days, err = strconv.Atoi(args[1]); err == nil {
			ours, err = bill.DodoPaidSince(ctx, time.Now().AddDate(0, 0, -days))
		}
	}
	if err != nil {
		_, _ = fmt.Fprintf(stderr, "dodo-payments: after %d payments: %v\n", ours, err)
		return 1
	}
	_, _ = fmt.Fprintf(stdout, "dodo-payments: %d payments of this server read\n", ours)
	return 0
}

// parseEventsFlags returns billing-events' --since ("" = from the oldest event Paddle keeps).
func parseEventsFlags(args []string) (string, bool) {
	fs := flag.NewFlagSet("billing-events", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	since := fs.String("since", "", "")
	if err := fs.Parse(args); err != nil || fs.NArg() != 0 {
		return "", false
	}
	return strings.TrimSpace(*since), true
}

// eventLister is Paddle's events list (*paddle.Client).
type eventLister interface {
	ListEvents(ctx context.Context, after string) ([]paddle.Event, string, error)
}

// runBillingEvents replays Paddle's events through the webhook's processing (billing spec §5.6, "Missed webhooks"):
// the events after --since (all Paddle keeps without it), page after page, each through billing.Process, idempotent
// by event id. How a dev stand without a public URL receives sandbox events, and production's safety net. The worker
// has no hub: devices see a changed entitlement on their next pull or reconnect.
func runBillingEvents(ctx context.Context, cfg config.Config, args []string, stdout, stderr io.Writer) int {
	if cfg.Billing == nil {
		_, _ = fmt.Fprintln(stderr, "billing-events:", billing.ErrBillingOff)
		return 1
	}
	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	defer pool.Close()
	bill, done := replayBilling(cfg, pool, stderr)
	defer done()
	n, err := replayEvents(ctx, billing.PaddleClient(cfg.Billing), bill, args[0])
	if err != nil {
		_, _ = fmt.Fprintf(stderr, "billing-events: after %d events: %v\n", n, err)
		return 1
	}
	_, _ = fmt.Fprintf(stdout, "billing-events: %d events read\n", n)
	return 0
}

// replayBilling is billing as the server has it, for the commands that replay a till's payments; done sends what is queued.
func replayBilling(cfg config.Config, pool *pgxpool.Pool, stderr io.Writer) (bill *billing.Service, done func()) {
	now := time.Now
	eng := engine.New(pool, entity.Default(entity.Options{StorageQuotaDefault: cfg.StorageQuotaBytes, StorageQuotaPaid: cfg.StorageQuotaPaidBytes}), noopPub{}, now)
	eng.OnApply(queue.New(now).Hook)
	// The funnel's recorder, as in cmd/server: a replayed payment is a payment (Umami off: nothing is sent). Process is
	// idempotent by event id, so an event the server already took records nothing again.
	log := slog.New(slog.NewTextHandler(stderr, nil))
	stats := umami.New(umami.Config{URL: cfg.Umami.URL, WebsiteID: cfg.Umami.WebsiteID, Hostname: originHost(cfg.PublicOrigin)}, log)
	return billing.New(billing.Deps{Pool: pool, Engine: eng, Config: cfg.Billing, Now: now, Paddle: billing.PaddleClient(cfg.Billing),
		Dodo: billing.DodoClient(cfg.Billing.Dodo), Log: log, Funnel: funnel.New(pool, stats, log, now)}), func() { stats.Close(5 * time.Second) }
}

// replayEvents feeds every event after since to bill.Process, oldest first; it stops at the first failure (a later
// run from the same --since takes it again) and returns how many events it read.
func replayEvents(ctx context.Context, list eventLister, bill *billing.Service, since string) (int, error) {
	n := 0
	for after := since; ; {
		events, next, err := list.ListEvents(ctx, after)
		if err != nil {
			return n, err
		}
		for _, e := range events {
			if err := bill.Process(ctx, e); err != nil {
				return n, fmt.Errorf("event %s: %w", e.ID, err)
			}
			n++
		}
		if next == "" {
			return n, nil
		}
		after = next
	}
}

// parseBillingSetFlags returns the normalized (trimmed, lower-cased) --email and --access-until: an RFC 3339 instant
// in UTC, or "none".
func parseBillingSetFlags(args []string) (string, string, bool) {
	fs := flag.NewFlagSet("dev-billing-set", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	email := fs.String("email", "", "")
	until := fs.String("access-until", "", "")
	if err := fs.Parse(args); err != nil || fs.NArg() != 0 || strings.TrimSpace(*email) == "" {
		return "", "", false
	}
	v := strings.TrimSpace(*until)
	if v != "none" {
		t, err := time.Parse(time.RFC3339, v)
		if err != nil {
			return "", "", false
		}
		v = t.UTC().Format(time.RFC3339Nano)
	}
	return strings.ToLower(strings.TrimSpace(*email)), v, true
}

// runDevBillingSet writes the account's entitlement as given (billing spec §5.3, ruling R9): the e2e suites expire an
// account (a trial ending in the past) and restore it ("none": a lifetime). Through the sync engine, so connected
// devices pull the change; the worker has no hub, so they see it on their next pull or reconnect. Refused when
// TP_ENV=prod.
func runDevBillingSet(ctx context.Context, cfg config.Config, args []string, stdout, stderr io.Writer) int {
	if cfg.Env == "prod" {
		_, _ = fmt.Fprintln(stderr, "dev-billing-set is disabled when TP_ENV=prod")
		return 1
	}
	email := args[0] // normalized by parseBillingSetFlags
	var until *time.Time
	if args[1] != "none" {
		t, err := time.Parse(time.RFC3339Nano, args[1])
		if err != nil {
			_, _ = fmt.Fprintln(stderr, "dev-billing-set:", err)
			return 1
		}
		until = &t
	}
	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	defer pool.Close()
	now := time.Now
	eng := engine.New(pool, entity.Default(entity.Options{StorageQuotaDefault: cfg.StorageQuotaBytes, StorageQuotaPaid: cfg.StorageQuotaPaidBytes}), noopPub{}, now)
	eng.OnApply(queue.New(now).Hook)
	bill := billing.New(billing.Deps{Pool: pool, Engine: eng, Config: cfg.Billing, Now: now})
	if err := bill.DevSetAccess(ctx, email, until); err != nil {
		_, _ = fmt.Fprintln(stderr, "dev-billing-set:", err)
		return 1
	}
	if until == nil {
		_, _ = fmt.Fprintf(stdout, "dev-billing-set: %s has access with no end\n", email)
	} else {
		_, _ = fmt.Fprintf(stdout, "dev-billing-set: %s has access until %s\n", email, until.Format(time.RFC3339Nano))
	}
	return 0
}

// openBlob opens the attachment store of cfg; attachments off (no TP_BLOB_*) is an error.
func openBlob(ctx context.Context, cfg config.Config) (*blob.Store, error) {
	if cfg.Blob == nil {
		return nil, errors.New("attachments are off: set the five TP_BLOB_* variables")
	}
	b := cfg.Blob
	return blob.New(ctx, blob.Config{Endpoint: b.Endpoint, Region: b.Region, Bucket: b.Bucket, AccessKeyID: b.AccessKeyID, SecretAccessKey: b.SecretAccessKey, PublicEndpoint: b.PublicEndpoint})
}

// runBlobSetup prepares the attachment bucket (spec A32): it creates the bucket in dev or with --create (the
// self-host's SeaweedFS; production's R2 bucket is made by hand) and replaces its CORS rule with cfg.Blob.CORSOrigins.
func runBlobSetup(ctx context.Context, cfg config.Config, args []string, stdout, stderr io.Writer) int {
	s, err := openBlob(ctx, cfg)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	if cfg.Env == "dev" || slices.Contains(args, "--create") {
		if err := s.EnsureBucket(ctx); err != nil {
			_, _ = fmt.Fprintln(stderr, err)
			return 1
		}
		_, _ = fmt.Fprintf(stdout, "bucket %s ready\n", cfg.Blob.Bucket)
	}
	if err := s.PutCORS(ctx, cfg.Blob.CORSOrigins); err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	_, _ = fmt.Fprintf(stdout, "cors: %s\n", strings.Join(cfg.Blob.CORSOrigins, ", "))
	return 0
}

// parseOriginFlag returns the --origin of blob-check: a serialized origin, scheme://host[:port].
func parseOriginFlag(args []string) (string, bool) {
	fs := flag.NewFlagSet("blob-check", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	origin := fs.String("origin", "", "the app's origin")
	if err := fs.Parse(args); err != nil || fs.NArg() != 0 {
		return "", false
	}
	u, err := url.Parse(*origin)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.Path != "" || u.RawQuery != "" || u.Fragment != "" || u.User != nil {
		return "", false
	}
	return *origin, true
}

// blobCheckTTL bounds the presigned URLs of blob-check.
const blobCheckTTL = 5 * time.Minute

// runBlobCheck walks the path a browser's attachment takes (spec A32), printing each step: presign a
// PUT of 16 random bytes, the CORS preflight a browser at origin sends first, the PUT from origin,
// HEAD, a presigned GET from origin compared with what was sent, and the prefix delete. It stops at the
// first failure (exit 1) and still deletes what it uploaded. Run against a real R2 bucket before
// production (a deploy checklist item).
func runBlobCheck(ctx context.Context, cfg config.Config, args []string, stdout, stderr io.Writer) int {
	origin := args[0] // validated by parseOriginFlag
	s, err := openBlob(ctx, cfg)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	data := make([]byte, 16)
	_, _ = rand.Read(data)
	prefix := "blob-check/" + uuid.NewString() + "/"
	key := prefix + "o"
	client := &http.Client{Timeout: 30 * time.Second}
	cleanup := false
	defer func() {
		if cleanup {
			_, _ = s.DeletePrefix(context.WithoutCancel(ctx), prefix)
		}
	}()

	var put blob.Presigned
	steps := []struct {
		name string
		do   func() error
	}{
		{"presign put", func() (err error) {
			put, err = s.PresignPut(ctx, key, "application/octet-stream", int64(len(data)), blobCheckTTL)
			return err
		}},
		{"preflight", func() error {
			res, err := send(ctx, client, http.MethodOptions, put.URL, map[string]string{
				"Origin": origin, "Access-Control-Request-Method": http.MethodPut, "Access-Control-Request-Headers": "content-type",
			}, nil)
			if err != nil {
				return err
			}
			if got := res.header.Get("Access-Control-Allow-Origin"); got != origin && got != "*" {
				return fmt.Errorf("status %d, Access-Control-Allow-Origin %q: %s is not in the bucket's CORS rule (run blob-setup)", res.status, got, origin)
			}
			return nil
		}},
		{"put", func() error {
			cleanup = true
			h := map[string]string{"Origin": origin}
			for k, v := range put.Headers {
				h[k] = v
			}
			res, err := send(ctx, client, http.MethodPut, put.URL, h, data)
			if err != nil {
				return err
			}
			return expect(res, http.StatusOK, origin)
		}},
		{"head", func() error {
			n, err := s.Head(ctx, key)
			if err == nil && n != int64(len(data)) {
				err = fmt.Errorf("size %d, want %d", n, len(data))
			}
			return err
		}},
		{"presigned get", func() error {
			u, err := s.PresignGet(ctx, key, blobCheckTTL, "", "")
			if err != nil {
				return err
			}
			res, err := send(ctx, client, http.MethodGet, u, map[string]string{"Origin": origin}, nil)
			if err != nil {
				return err
			}
			if err := expect(res, http.StatusOK, origin); err != nil {
				return err
			}
			if !bytes.Equal(res.body, data) {
				return fmt.Errorf("body %x, want %x", res.body, data)
			}
			return nil
		}},
		{"delete prefix", func() error {
			n, err := s.DeletePrefix(ctx, prefix)
			if err == nil && n != 1 {
				err = fmt.Errorf("deleted %d objects, want 1", n)
			}
			cleanup = err != nil
			return err
		}},
	}
	for _, st := range steps {
		if err := st.do(); err != nil {
			_, _ = fmt.Fprintf(stderr, "%s: FAILED: %v\n", st.name, err)
			return 1
		}
		_, _ = fmt.Fprintf(stdout, "%s: ok\n", st.name)
	}
	return 0
}

// response is what blob-check keeps of an HTTP answer.
type response struct {
	status int
	header http.Header
	body   []byte
}

// send makes one request with headers and returns the answer, its body read whole.
func send(ctx context.Context, c *http.Client, method, u string, headers map[string]string, body []byte) (response, error) {
	var r io.Reader
	if body != nil {
		r = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, u, r)
	if err != nil {
		return response{}, err
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := c.Do(req)
	if err != nil {
		return response{}, err
	}
	defer func() { _ = res.Body.Close() }()
	b, err := io.ReadAll(res.Body)
	if err != nil {
		return response{}, err
	}
	return response{res.StatusCode, res.Header, b}, nil
}

// expect checks a cross-origin answer: the status, and that origin may read it (else a browser
// would see a network error).
func expect(res response, status int, origin string) error {
	if res.status != status {
		return fmt.Errorf("status %d, want %d: %s", res.status, status, bytes.TrimSpace(res.body))
	}
	if got := res.header.Get("Access-Control-Allow-Origin"); got != origin && got != "*" {
		return fmt.Errorf("Access-Control-Allow-Origin %q: a browser at %s could not read the answer (run blob-setup)", got, origin)
	}
	return nil
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	code := runWithStdin(ctx, os.Args[1:], os.Getenv, os.Stdin, os.Stdout, os.Stderr)
	stop()
	os.Exit(code)
}
