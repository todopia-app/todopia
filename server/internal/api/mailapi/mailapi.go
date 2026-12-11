// Package mailapi is the HTTP surface of the mails' one-click opt-outs: the weekly report's.
package mailapi

import (
	"context"
	"fmt"
	"html"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/api/authapi"
	"todopia/server/internal/notify/weekly"
	"todopia/server/internal/platform/config"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/mailtoken"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/sync/entity"
)

// The opt-out's limits. unsubscribeRule bounds token guessing and confirm pages per client address (a 128-bit MAC: a
// courtesy, not the defence); a valid token's POST counts per token and address instead (unsubscribeTokenRule):
// Gmail's one-click POSTs come from a few shared addresses, so many users unsubscribing at once are never refused.
var (
	unsubscribeRule      = ratelimit.Rule{Name: "mailapi.ip.unsubscribe", Burst: 30, Per: time.Minute}
	unsubscribeTokenRule = ratelimit.Rule{Name: "mailapi.token.unsubscribe", Burst: 10, Per: time.Minute}
)

// Applier applies the server's own mutations to a workspace through the sync engine (*engine.Engine).
type Applier interface {
	ApplySystem(ctx context.Context, ws uuid.UUID, muts []*pb.Mutation) error
}

// Deps are the collaborators of the mail routes.
type Deps struct {
	Engine Applier
	DB     q.DBTX
	// Key is TP_MAIL_UNSUBSCRIBE_KEY; unset, the key stored under weekly.UnsubscribeKeyName signs the links.
	Key config.SecretKey
	// Limits holds the buckets; nil disables the limits.
	Limits *ratelimit.Limiter
	Log    *slog.Logger
}

type api struct {
	d   Deps
	mu  sync.Mutex
	key config.SecretKey // the resolved key, kept once read
}

// Register mounts GET and POST /api/mail/weekly/unsubscribe (retention-email spec, Part 2). GET (and HEAD: a link
// scanner's fetch) changes nothing: a good token gets a confirm form that posts to the same URL. POST (the form's
// button, or a mail client's one-click, RFC 8058) sets the account's weekly_report_off through the sync engine, so
// every client sees the change. Already off: 200 and no new change. A token this server did not sign for the report
// (a lifecycle mail's included) is 400 and changes nothing. No session: the token is the proof. Limits: a valid
// token's POST per token and client address, everything else per client address.
func Register(mux *http.ServeMux, d Deps) {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	a := &api{d: d}
	mux.HandleFunc("GET "+weekly.UnsubscribePath, a.weeklyUnsubscribe)
	mux.HandleFunc("POST "+weekly.UnsubscribePath, a.weeklyUnsubscribe)
}

// signingKey is the key the report's links are signed with, read once (the first of the loop and this route to run
// stores it).
func (a *api) signingKey(ctx context.Context) (config.SecretKey, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.key != nil {
		return a.key, nil
	}
	k, err := mailtoken.Key(ctx, q.New(a.d.DB), a.d.Key, weekly.UnsubscribeKeyName)
	if err != nil {
		return nil, err
	}
	a.key = k
	return k, nil
}

func (a *api) weeklyUnsubscribe(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Referrer-Policy", "no-referrer") // the token is in the URL
	token := r.URL.Query().Get("t")
	key, err := a.signingKey(r.Context())
	if err != nil {
		a.fail(w, r, err)
		return
	}
	user, err := mailtoken.Parse(key, weekly.UnsubscribeDomain, token)
	check := ratelimit.Check{Rule: unsubscribeRule, Key: authapi.ClientIP(r)}
	if err == nil && r.Method == http.MethodPost {
		check = ratelimit.Check{Rule: unsubscribeTokenRule, Key: check.Key + " " + user.String()}
	}
	if !a.allow(w, check) {
		return
	}
	if err != nil {
		write(w, http.StatusBadRequest, badLinkPage)
		return
	}
	if r.Method != http.MethodPost {
		action := html.EscapeString("?t=" + url.QueryEscape(token))
		write(w, http.StatusOK, strings.Replace(confirmPage, "%ACTION%", action, 1))
		return
	}
	if err := a.turnOff(r.Context(), user); err != nil {
		a.fail(w, r, err)
		return
	}
	write(w, http.StatusOK, unsubscribedPage)
}

// turnOff sets weekly_report_off on the user's settings row, unless it is already on (no change row then). A user
// with no personal workspace (deleted meanwhile) has nothing to turn off.
func (a *api) turnOff(ctx context.Context, user uuid.UUID) error {
	qs := q.New(a.d.DB)
	wss, err := qs.ListWorkspacesForUser(ctx, pgtype.UUID{Bytes: user, Valid: true})
	if err != nil {
		return fmt.Errorf("list workspaces: %w", err)
	}
	for _, ws := range wss {
		if ws.OwnerID.Bytes != user {
			continue
		}
		rows, err := qs.UserSettingsByWorkspace(ctx, ws.ID)
		if err != nil {
			return fmt.Errorf("settings: %w", err)
		}
		for _, s := range rows {
			if s.UserID.Bytes != user || s.WeeklyReportOff {
				continue
			}
			err := a.d.Engine.ApplySystem(entity.WithActor(ctx, user), ws.ID.Bytes, []*pb.Mutation{{
				Entity: pb.EntityKind_ENTITY_KIND_USER_SETTINGS, Id: uuid.UUID(s.ID.Bytes).String(), Op: pb.Op_OP_UPDATE,
				Mask:  &fieldmaskpb.FieldMask{Paths: []string{"weekly_report_off"}},
				Patch: &pb.Mutation_UserSettings{UserSettings: &pb.UserSettings{WeeklyReportOff: true}},
			}})
			if err != nil {
				return fmt.Errorf("apply: %w", err)
			}
		}
	}
	return nil
}

func (a *api) fail(w http.ResponseWriter, r *http.Request, err error) {
	if r.Context().Err() == nil {
		a.d.Log.ErrorContext(r.Context(), "mailapi: weekly unsubscribe failed", "err", err)
	}
	write(w, http.StatusInternalServerError, failedPage)
}

// allow spends a token of c's bucket; out of tokens it answers 429 with Retry-After and reports false.
func (a *api) allow(w http.ResponseWriter, c ratelimit.Check) bool {
	if a.d.Limits == nil {
		return true
	}
	ok, wait := a.d.Limits.Allow(c)
	if !ok {
		secs := max(int64((wait+time.Second-1)/time.Second), 1)
		w.Header().Set("Retry-After", fmt.Sprint(secs))
		http.Error(w, "rate_limited", http.StatusTooManyRequests)
	}
	return ok
}

func write(w http.ResponseWriter, status int, body string) {
	w.WriteHeader(status)
	_, _ = w.Write([]byte(body))
}
