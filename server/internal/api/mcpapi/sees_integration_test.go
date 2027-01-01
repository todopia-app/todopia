//go:build integration

package mcpapi_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"todopia/server/internal/api/mcpapi"
	"todopia/server/internal/identity/grant"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
)

// What assistants see of Money and Journal is answered on the consent page (ADR 0103): exactly what is ticked, in one step
// with the connection, and nothing a person did not look at.

type seesJSON struct{ Money, Journal, Shared bool }

// offered opens a request of client and answers it with what the page shows of the two.
func (e *env) offered(client, redirect string) (id, verifier string, sees seesJSON) {
	e.t.Helper()
	verifier, challenge := pkce(e.t)
	id = requestID(e.t, e.authorize(params(client, redirect, challenge), ""))
	rec := e.get("/api/assistants/requests/"+id, e.tok)
	var out struct{ Sees *seesJSON }
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || rec.Code != http.StatusOK || out.Sees == nil {
		e.t.Fatalf("request = %d %s", rec.Code, rec.Body)
	}
	return id, verifier, *out.Sees
}

// doors are the account's two settings as they are.
func (e *env) doors() (money, journal bool) {
	e.t.Helper()
	if err := e.pool.QueryRow(e.ctx, `SELECT assistants_money, assistants_journal FROM user_settings WHERE user_id = $1`, e.user).Scan(&money, &journal); err != nil {
		e.t.Fatal(err)
	}
	return money, journal
}

func (e *env) wantDoors(when string, money, journal bool) {
	e.t.Helper()
	if m, j := e.doors(); m != money || j != journal {
		e.t.Fatalf("%s: money %v, journal %v; want %v, %v", when, m, j, money, journal)
	}
}

// allow answers request id with what is ticked and connects.
func (e *env) allow(id, verifier, client, redirect string, money, journal bool) tokenAnswer {
	e.t.Helper()
	rec := e.answer(id, map[string]any{"allow": true, "write": true, "sees": map[string]bool{"money": money, "journal": journal}}, origin, e.tok)
	code := redirectOf(e.t, rec, redirect).Get("code")
	return tokensOf(e.t, e.form("/oauth/token", exchangeForm(code, verifier, client, redirect), ""))
}

const otherRedirect = "https://planner.example/callback"

func TestConsentOpensWhatIsTicked(t *testing.T) {
	for _, tt := range []struct{ money, journal bool }{{true, true}, {true, false}, {false, true}, {false, false}} {
		e := newEnv(t)
		id, verifier, sees := e.offered(claudeID, claudeRedirect)
		if sees != (seesJSON{Money: true, Journal: true}) {
			t.Fatalf("a first assistant is offered %+v, want both ticked", sees)
		}
		e.wantDoors("the page only opened", false, false)
		e.allow(id, verifier, claudeID, claudeRedirect, tt.money, tt.journal)
		e.wantDoors("allowed", tt.money, tt.journal)
	}
}

func TestConsentOfASecondAssistantStartsAsItIs(t *testing.T) {
	e := newEnv(t)
	id, verifier, _ := e.offered(claudeID, claudeRedirect)
	e.allow(id, verifier, claudeID, claudeRedirect, true, false)
	other := e.registerDCR("Planner Bot", otherRedirect)
	id, verifier, sees := e.offered(other, otherRedirect)
	if sees != (seesJSON{Money: true, Journal: false, Shared: true}) {
		t.Fatalf("a second assistant is offered %+v, want the account's own", sees)
	}
	// Allowed untouched, nothing moves for the first; changed, it is as ticked, for both.
	e.allow(id, verifier, other, otherRedirect, sees.Money, sees.Journal)
	e.wantDoors("allowed untouched", true, false)
	id, verifier, _ = e.offered(other, otherRedirect)
	e.allow(id, verifier, other, otherRedirect, false, true)
	e.wantDoors("allowed changed", false, true)
}

// A person who connected an assistant before the page had the two: nothing opens for it by itself.
func TestConsentLeavesAnOldConnectionAlone(t *testing.T) {
	e := newEnv(t)
	tok := e.exchange(claudeID, claudeRedirect, true) // a page without the two: no "sees"
	e.wantDoors("an answer without them", false, false)
	rec := e.form("/oauth/token", map[string][]string{"grant_type": {"refresh_token"}, "client_id": {claudeID}, "refresh_token": {tok.RefreshToken}}, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("refresh = %d %s", rec.Code, rec.Body)
	}
	e.wantDoors("a renewed token", false, false)
	if _, _, sees := e.offered(claudeID, claudeRedirect); sees != (seesJSON{Shared: true}) {
		t.Fatalf("connecting again is offered %+v, want both as they are: closed", sees)
	}
}

func TestConsentRefusedOpensNothing(t *testing.T) {
	e := newEnv(t)
	both := map[string]bool{"money": true, "journal": true}
	id, _, _ := e.offered(claudeID, claudeRedirect)
	redirectOf(t, e.answer(id, map[string]any{"allow": false, "sees": both}, origin, e.tok), claudeRedirect)
	e.wantDoors("cancelled", false, false)
	// Nobody else's page, and no page of an answered or expired request, opens anything.
	allow := map[string]any{"allow": true, "write": true, "sees": both}
	if rec := e.answer(id, allow, origin, e.tok); rec.Code != http.StatusNotFound {
		t.Fatalf("an answered request = %d, want 404", rec.Code)
	}
	id, _, _ = e.offered(claudeID, claudeRedirect)
	if rec := e.answer(id, allow, "https://evil.example", e.tok); rec.Code != http.StatusForbidden {
		t.Fatalf("a foreign origin = %d, want 403", rec.Code)
	}
	if rec := e.answer(id, allow, origin, ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("signed out = %d, want 401", rec.Code)
	}
	e.clk.add(grant.RequestTTL + 1)
	if rec := e.answer(id, allow, origin, e.tok); rec.Code != http.StatusGone {
		t.Fatalf("an expired request = %d, want 410", rec.Code)
	}
	e.wantDoors("refused", false, false)
}

// atCommit fails the push after everything in it was done.
type atCommit struct{ *engine.Engine }

func (a atCommit) ApplyFn(ctx context.Context, ws, user uuid.UUID, build engine.Build) ([]*pb.MutationResult, error) {
	a.OnApply(func(context.Context, pgx.Tx, []engine.Change) error { return errors.New("broken") })
	return a.Engine.ApplyFn(ctx, ws, user, build)
}

func TestConsentIsOneStep(t *testing.T) {
	e := newEnv(t, func(d *mcpapi.Deps, e *env) { d.Engine = atCommit{e.eng} })
	id, _, _ := e.offered(claudeID, claudeRedirect)
	rec := e.answer(id, map[string]any{"allow": true, "sees": map[string]bool{"money": true, "journal": true}}, origin, e.tok)
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("answer = %d %s, want 500", rec.Code, rec.Body)
	}
	e.wantDoors("failed", false, false)
	var codes int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM assistant_code`).Scan(&codes); err != nil || codes != 0 {
		t.Fatalf("%d codes (%v), want none", codes, err)
	}
	if rec := e.get("/api/assistants/requests/"+id, e.tok); rec.Code != http.StatusOK {
		t.Fatalf("the request = %d, want it still there to answer", rec.Code)
	}
}
